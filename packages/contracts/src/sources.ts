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

/** Settings that are not about models and are not secret. Worker code reads `ctx.settings`. */
export const AppSettingsSchema = z.object({
  unpaywallEmail: z.string().optional(),
})
export type AppSettings = z.infer<typeof AppSettingsSchema>

export const APP_SETTING_LABELS: Record<keyof AppSettings, string> = {
  unpaywallEmail: 'Email address for Unpaywall',
}

/** Source keys are kept in the vault under this prefix, so they never mix with provider keys. */
export const SECRET_VAULT_PREFIX = 'source:'
