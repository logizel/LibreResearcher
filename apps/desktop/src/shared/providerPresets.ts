import type { ProviderConfig } from '@libre/contracts'

/**
 * Providers a researcher can add with one click. Groq, OpenRouter and Ollama speak OpenAI's API,
 * so they are OpenAI-compatible servers with a fixed address. Main imports `keyPage` too: only
 * these pages may open in the researcher's browser.
 */
export interface ProviderPreset {
  /** Also the provider's name in settings, such as `groq`. */
  id: string
  label: string
  kind: ProviderConfig['kind']
  baseURL?: string
  /** The model family most of its models belong to. The claim checker needs two families. */
  family: string
  /** Where to create a key. */
  keyPage?: string
  /** A local server that accepts any key. */
  noKey?: boolean
  /** One line under its name. */
  blurb: string
  /** Usable without paying: a free tier, free models, or local. */
  free?: boolean
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai-compatible',
    baseURL: 'https://openrouter.ai/api/v1',
    family: 'openrouter',
    keyPage: 'https://openrouter.ai/settings/keys',
    blurb: 'Free models (names end in :free) and paid ones, one key',
    free: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai-compatible',
    baseURL: 'https://api.groq.com/openai/v1',
    family: 'llama',
    keyPage: 'https://console.groq.com/keys',
    blurb: 'Free tier, fast open models such as Llama',
    free: true,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    kind: 'google',
    family: 'gemini',
    keyPage: 'https://aistudio.google.com/apikey',
    blurb: 'Free tier from Google AI Studio',
    free: true,
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    kind: 'openai-compatible',
    baseURL: 'https://api.cerebras.ai/v1',
    family: 'cerebras',
    keyPage: 'https://cloud.cerebras.ai',
    blurb: 'Free tier, very fast open models',
    free: true,
  },
  {
    id: 'mistral',
    label: 'Mistral',
    kind: 'openai-compatible',
    baseURL: 'https://api.mistral.ai/v1',
    family: 'mistral',
    keyPage: 'https://console.mistral.ai/api-keys',
    blurb: 'Free experiment plan',
    free: true,
  },
  {
    id: 'ollama',
    label: 'Ollama',
    kind: 'openai-compatible',
    baseURL: 'http://localhost:11434/v1',
    family: 'local',
    noKey: true,
    blurb: 'Free, runs on this computer, no key',
    free: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    kind: 'openai-compatible',
    baseURL: 'http://localhost:1234/v1',
    family: 'local',
    noKey: true,
    blurb: 'Free, runs on this computer, no key',
    free: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    family: 'gpt',
    keyPage: 'https://platform.openai.com/api-keys',
    blurb: 'GPT models, paid',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'anthropic',
    family: 'claude',
    keyPage: 'https://console.anthropic.com/settings/keys',
    blurb: 'Claude models, paid',
  },
  {
    // Kilo Code's gateway speaks OpenAI's API. Keys are made at app.kilo.ai, under API Keys.
    id: 'kilo',
    label: 'Kilo Code',
    kind: 'openai-compatible',
    baseURL: 'https://api.kilo.ai/api/gateway',
    family: 'kilo',
    keyPage: 'https://app.kilo.ai',
    blurb: 'Kilo Gateway: many models, one key',
  },
]

/** Stored as the key of a local server that needs none, so it counts as set up everywhere. */
export const NO_KEY = 'no-key-needed'

/** Any OpenAI-compatible server, by its address. */
export const OTHER_SERVER: ProviderPreset = {
  id: 'server',
  label: 'Other server',
  kind: 'openai-compatible',
  family: 'server',
  blurb: 'Any OpenAI-compatible address',
}

/** The model to offer first from a provider's list: a free one when the list marks them. */
export function suggestModel(models: string[]): string {
  return models.find((m) => m.endsWith(':free')) ?? models[0] ?? ''
}

/** Free models first, so they are the easiest to pick. */
export function sortModels(models: string[]): string[] {
  const free = models.filter((m) => m.endsWith(':free'))
  return [...free, ...models.filter((m) => !m.endsWith(':free'))]
}

export const PROVIDER_KEY_PAGES = PROVIDER_PRESETS.flatMap((p) => (p.keyPage ? [p.keyPage] : []))

const trimSlash = (url: string | undefined) => (url ?? '').replace(/\/+$/, '')

/** The preset a provider was made from, found by where it sends requests. */
export function presetOf(p: Pick<ProviderConfig, 'kind' | 'baseURL'>): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find(
    (x) => x.kind === p.kind && trimSlash(x.baseURL) === trimSlash(p.baseURL),
  )
}
