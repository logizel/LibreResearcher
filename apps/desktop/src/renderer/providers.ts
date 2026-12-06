import type { ProviderConfig } from '@libre/contracts'

/** The provider types the app can call, with the model family each one usually serves. */
export const PROVIDER_KINDS: { id: ProviderConfig['kind']; label: string; family: string }[] = [
  { id: 'openai', label: 'OpenAI', family: 'gpt' },
  { id: 'anthropic', label: 'Anthropic', family: 'claude' },
  { id: 'google', label: 'Google', family: 'gemini' },
  { id: 'openai-compatible', label: 'OpenAI-compatible server', family: '' },
]

/** The usual model family of a provider type. Empty for a server that may serve any model. */
export const familyOf = (kind: ProviderConfig['kind']) =>
  PROVIDER_KINDS.find((k) => k.id === kind)?.family ?? ''
