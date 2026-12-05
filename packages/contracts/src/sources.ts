import { z } from 'zod'

// Keys and settings for scholarly sources. To add one, add it here: the Settings screen, the vault
// and the worker all follow these lists.

/** Source keys. They live in the key vault. Worker code reads one with `ctx.secret(id)`. */
export const SecretIdSchema = z.enum(['core', 'semanticScholar', 'zotero'])
export type SecretId = z.infer<typeof SecretIdSchema>

export const SECRET_LABELS: Record<SecretId, string> = {
  core: 'CORE API key',
  semanticScholar: 'Semantic Scholar API key',
  zotero: 'Zotero API key',
}

/** A short note on the Settings screen that says where to get a key, or what a setting is for. */
export interface SettingHelp {
  text: string
  /** The page to get it from. */
  url?: string
}

export const SECRET_HELP: Record<SecretId, SettingHelp> = {
  core: {
    text: 'Free. Enter your email address on the CORE API page, and the key is sent to you.',
    url: 'https://core.ac.uk/services/api',
  },
  semanticScholar: {
    text: 'Free. Ask for one with the form on the Semantic Scholar API page. The key arrives by email.',
    url: 'https://www.semanticscholar.org/product/api#api-key-form',
  },
  zotero: {
    text: 'Create a private key in your Zotero account settings. You must be logged in.',
    url: 'https://www.zotero.org/settings/keys/new',
  },
}

/** Settings that are not about models and are not secret. Worker code reads `ctx.settings`. */
export const AppSettingsSchema = z.object({
  unpaywallEmail: z.string().optional(),
})
export type AppSettings = z.infer<typeof AppSettingsSchema>

export const APP_SETTING_LABELS: Record<keyof AppSettings, string> = {
  unpaywallEmail: 'Email address for Unpaywall',
}

export const APP_SETTING_HELP: Record<keyof AppSettings, SettingHelp> = {
  unpaywallEmail: {
    text: 'Unpaywall asks for an email address with every request, to know who is asking. No account or key is needed.',
    url: 'https://unpaywall.org/products/api',
  },
}

/** Source keys are kept in the vault under this prefix, so they never mix with provider keys. */
export const SECRET_VAULT_PREFIX = 'source:'
