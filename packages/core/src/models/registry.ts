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
import { generateText, type LanguageModel } from 'ai'
import { createFakeModel } from './fake'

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

function buildModel(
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

const REDACTED = '[redacted]'

/** Providers sometimes echo the key in error text, raw or URL-encoded. */
function redact(text: string, key: string): string {
  if (!key) return text
  let out = text
  for (const form of new Set([key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)])) {
    out = out.split(form).join(REDACTED)
  }
  return out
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
    const message = redact(e instanceof Error ? e.message : String(e), key).trim()
    if (message) return { ok: false, error: message }
    const status = (e as { statusCode?: unknown } | null)?.statusCode
    return { ok: false, error: typeof status === 'number' ? `HTTP ${status}` : 'Key test failed' }
  }
}
