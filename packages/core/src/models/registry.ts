import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type {
  AgentId,
  ModelAssignments,
  ModelRef,
  ModelRegistry,
  ProviderConfig,
} from '@libre/contracts'
import {
  extractJsonMiddleware,
  generateText,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from 'ai'
import { createKeyRedactor } from '../keys/redact'
import { createFakeModel } from './fake'
import { patientFetch } from './patientFetch'

/** Providers plus per-agent assignments. Same shape the contracts validate; holds no keys. */
export type ModelSettings = ModelAssignments

export class MissingKeyError extends Error {
  constructor(readonly providerId: string) {
    super(`No API key is stored for provider "${providerId}"`)
    this.name = 'MissingKeyError'
  }
}

export class UnassignedAgentError extends Error {
  constructor(readonly agentId: AgentId) {
    super(`No model is assigned to agent "${agentId}"`)
    this.name = 'UnassignedAgentError'
  }
}

export interface ModelRegistryOptions {
  settings: ModelSettings
  getKey: (providerId: string) => string | null
  /** Every agent gets an offline fake model; no keys are read. */
  fake?: boolean
  /** Responses for fake models, in order (each fake model replays its own copy). */
  fakeScript?: string[]
}

const FAKE_REF: ModelRef = { providerId: 'fake', modelId: 'fake' }

const DEFAULT_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
}

/**
 * What a model wrote, made readable as JSON when it wrapped JSON in something else. Free and open
 * models often think aloud in <think> tags, or put the object in a ```json fence or after a line of
 * prose; the structured output would then fail to parse. Prose without JSON stays as it is.
 */
export function cleanModelText(text: string): string {
  const unthought = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fence = unthought.match(/```(?:json)?[ \t]*\n?([\s\S]*?)```/i)
  const fenced = fence?.[1]?.trim()
  if (fenced && /^[[{]/.test(fenced)) return fenced
  if (!/^[[{]/.test(unthought) && /[}\]]$/.test(unthought)) {
    const start = unthought.search(/[[{]/)
    const candidate = start >= 0 ? unthought.slice(start) : ''
    try {
      JSON.parse(candidate)
      return candidate
    } catch {
      // Not one JSON value after all: leave the text alone.
    }
  }
  return unthought === text.trim() ? text : unthought
}

const jsonCleanup = extractJsonMiddleware({ transform: cleanModelText })

/**
 * Some servers, such as Groq, refuse JSON mode unless the prompt says "json" somewhere. A job
 * asking for structured output gets a short system line saying so when its prompt does not.
 */
export const jsonHint: LanguageModelMiddleware = {
  transformParams: async ({ params }) => {
    if (params.responseFormat?.type !== 'json') return params
    if (JSON.stringify(params.prompt).toLowerCase().includes('json')) return params
    return {
      ...params,
      prompt: [{ role: 'system', content: 'Answer with one JSON object only.' }, ...params.prompt],
    }
  },
}

function buildModel(
  cfg: ProviderConfig,
  key: string,
  modelId: string,
  fetch: typeof globalThis.fetch = patientFetch,
): LanguageModel {
  const model = buildProviderModel(cfg, key, modelId, fetch)
  return typeof model === 'string'
    ? model
    : wrapLanguageModel({ model, middleware: [jsonHint, jsonCleanup] })
}

function buildProviderModel(
  cfg: ProviderConfig,
  key: string,
  modelId: string,
  fetch?: typeof globalThis.fetch,
): LanguageModel {
  // baseURL is always explicit: the SDKs would otherwise read OPENAI_BASE_URL and friends from the
  // environment, which could send a researcher's key to another host.
  switch (cfg.kind) {
    case 'openai':
      return createOpenAI({ apiKey: key, baseURL: cfg.baseURL ?? DEFAULT_URLS.openai, fetch })(
        modelId,
      )
    case 'anthropic':
      return createAnthropic({
        apiKey: key,
        baseURL: cfg.baseURL ?? DEFAULT_URLS.anthropic,
        fetch,
      })(modelId)
    case 'google':
      return createGoogleGenerativeAI({
        apiKey: key,
        baseURL: cfg.baseURL ?? DEFAULT_URLS.google,
        fetch,
      })(modelId)
    case 'openai-compatible': {
      if (!cfg.baseURL) throw new Error(`Provider "${cfg.id}" needs a baseURL`)
      return createOpenAICompatible({ baseURL: cfg.baseURL, name: cfg.id, apiKey: key, fetch })(
        modelId,
      )
    }
  }
}

export function createModelRegistry(opts: ModelRegistryOptions): ModelRegistry {
  const fakes = new Map<string, LanguageModel>()
  const fakeFor = (agentId: AgentId, index: number) => {
    const slot = `${agentId}:${index}`
    let model = fakes.get(slot)
    if (!model) {
      model = createFakeModel(opts.fakeScript)
      fakes.set(slot, model)
    }
    return model
  }

  return {
    forAgent(agentId) {
      const assignment = opts.settings.assignments.find((a) => a.agentId === agentId)
      if (opts.fake) {
        const count = assignment?.models.length || (agentId === 'claimChecker' ? 2 : 1)
        return Array.from({ length: count }, (_, i) => ({
          ref: FAKE_REF,
          model: fakeFor(agentId, i),
        }))
      }
      if (!assignment || assignment.models.length === 0) throw new UnassignedAgentError(agentId)

      return assignment.models.map((ref) => {
        const cfg = opts.settings.providers.find((p) => p.id === ref.providerId)
        if (!cfg) throw new Error(`Unknown provider "${ref.providerId}" assigned to "${agentId}"`)
        const key = opts.getKey(cfg.id)
        if (!key) throw new MissingKeyError(cfg.id)
        return { ref, model: buildModel(cfg, key, ref.modelId) }
      })
    },
  }
}

export interface TestProviderKeyOptions {
  /** Replaces the network, for tests. */
  fetch?: typeof globalThis.fetch
  /** Skips building a provider model altogether, for tests. */
  model?: LanguageModel
}

/**
 * OpenAI's Responses API rejects `max_output_tokens` below 16, so every provider gets 16.
 */
const TEST_MAX_OUTPUT_TOKENS = 16

/** One tiny call to prove the key works ("Each key is tested with a small call when it's added"). */
export async function testProviderKey(
  cfg: ProviderConfig,
  rawKey: string,
  modelId: string,
  opts: TestProviderKeyOptions = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Providers echo the key they received, so redact the same trimmed value we send.
  const key = rawKey.trim()
  if (!key) return { ok: false, error: 'Key must not be empty' }
  try {
    const model = opts.model ?? buildModel(cfg, key, modelId, opts.fetch)
    await generateText({
      model,
      prompt: 'ping',
      maxOutputTokens: TEST_MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000),
    })
    return { ok: true }
  } catch (e) {
    const redactor = createKeyRedactor()
    redactor.add(key)
    const message = redactor.redact(e instanceof Error ? e.message : String(e)).trim()
    if (message) return { ok: false, error: message }
    const status = (e as { statusCode?: unknown } | null)?.statusCode
    return { ok: false, error: typeof status === 'number' ? `HTTP ${status}` : 'Key test failed' }
  }
}

/**
 * The model ids a provider offers, from its own list endpoint, so the researcher picks a model
 * instead of typing its name. The key goes only into a header, and errors never contain it.
 * Chat models come first; ids that are clearly not for text (embeddings, speech, images) are left
 * out.
 */
export async function listProviderModels(
  cfg: ProviderConfig,
  rawKey: string,
  opts: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  const key = rawKey.trim()
  const doFetch = opts.fetch ?? globalThis.fetch
  const signal = opts.signal ?? AbortSignal.timeout(20_000)
  const redactor = createKeyRedactor()
  redactor.add(key)
  try {
    let url: string
    const headers: Record<string, string> = {}
    if (cfg.kind === 'anthropic') {
      url = `${cfg.baseURL ?? DEFAULT_URLS.anthropic}/models?limit=1000`
      headers['x-api-key'] = key
      headers['anthropic-version'] = '2023-06-01'
    } else if (cfg.kind === 'google') {
      url = `${cfg.baseURL ?? DEFAULT_URLS.google}/models?pageSize=1000`
      headers['x-goog-api-key'] = key
    } else {
      const base = cfg.kind === 'openai' ? (cfg.baseURL ?? DEFAULT_URLS.openai) : cfg.baseURL
      if (!base) return { ok: false, error: 'This provider needs a server address.' }
      url = `${base.replace(/\/+$/, '')}/models`
      if (key) headers.Authorization = `Bearer ${key}`
    }
    const res = await doFetch(url, { headers, signal })
    if (!res.ok) {
      const body = redactor.redact((await res.text().catch(() => '')).slice(0, 300)).trim()
      return { ok: false, error: `The provider answered ${res.status}${body ? `: ${body}` : ''}` }
    }
    const json = (await res.json()) as {
      data?: { id?: unknown }[]
      models?: { name?: unknown; supportedGenerationMethods?: unknown }[]
    }
    const ids =
      cfg.kind === 'google'
        ? (json.models ?? [])
            .filter(
              (m) =>
                !Array.isArray(m.supportedGenerationMethods) ||
                m.supportedGenerationMethods.includes('generateContent'),
            )
            .map((m) => String(m.name ?? '').replace(/^models\//, ''))
        : (json.data ?? []).map((m) => String(m.id ?? ''))
    const NOT_CHAT =
      /embed|whisper|tts|speech|transcri|dall-e|image|moderation|audio|guard|rerank|orpheus|playai/i
    const models = [...new Set(ids.filter((id) => id && !NOT_CHAT.test(id)))].sort()
    return { ok: true, models }
  } catch (e) {
    const message = redactor.redact(e instanceof Error ? e.message : String(e)).trim()
    return { ok: false, error: message || 'Could not list the models' }
  }
}
