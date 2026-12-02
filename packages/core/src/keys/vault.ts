import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { KeySetResult } from '@libre/contracts'

/** The slice of Electron `safeStorage` the vault needs. Injected so core never imports Electron. */
export interface KeyVaultCrypto {
  isAvailable(): boolean
  backend(): string
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

export interface KeyVault {
  set(providerId: string, key: string, opts?: { allowWeak?: boolean }): KeySetResult
  get(providerId: string): string | null
  delete(providerId: string): void
  /** Which providers have a key. Never decrypts and never returns key material. */
  status(): { providerId: string; stored: boolean }[]
  backend(): string
  /** True if this key was stored without real encryption, which needs the researcher's consent. */
  storedWeakly(providerId: string): boolean
}

export class VaultUnavailableError extends Error {
  constructor() {
    super('Secure key storage is not available on this system')
    this.name = 'VaultUnavailableError'
  }
}

export class VaultCorruptError extends Error {
  constructor(readonly file: string) {
    super(`Key vault file is unreadable or corrupt, and was left untouched: ${file}`)
    this.name = 'VaultCorruptError'
  }
}

const VERSION = 1

/** `basic_text` stores keys unencrypted; `unknown` gives no guarantee, so it counts as weak. */
const isWeak = (backend: string) => backend === 'basic_text' || backend === 'unknown'

interface Entries {
  /** providerId -> base64 ciphertext */
  keys: Map<string, string>
  /** Providers whose key was stored without real encryption. */
  weak: Set<string>
}

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string')

/** Reads the vault file. A missing file is empty. */
function load(file: string): Entries {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return { keys: new Map(), weak: new Set() }
    }
    throw e
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new VaultCorruptError(file)
  }
  const keys = (parsed as { version?: unknown; keys?: unknown } | null)?.keys
  // Written since consent is recorded. Without it, no key counts as stored with consent.
  const weak = (parsed as { weak?: unknown } | null)?.weak ?? []
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== VERSION ||
    typeof keys !== 'object' ||
    keys === null ||
    Array.isArray(keys) ||
    !Object.values(keys).every((v) => typeof v === 'string') ||
    !isStrings(weak)
  ) {
    throw new VaultCorruptError(file)
  }
  return { keys: new Map(Object.entries(keys as Record<string, string>)), weak: new Set(weak) }
}

/** Temp file in the same directory, then rename, so a crash never leaves a half-written vault. */
function save(file: string, entries: Entries): void {
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.${randomBytes(6).toString('hex')}.tmp`)
  const body = JSON.stringify({
    version: VERSION,
    keys: Object.fromEntries(entries.keys),
    weak: [...entries.weak],
  })
  try {
    writeFileSync(tmp, body, { mode: 0o600 })
    renameSync(tmp, file)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

export function createKeyVault(opts: { file: string; crypto: KeyVaultCrypto }): KeyVault {
  const { file, crypto } = opts
  return {
    set(providerId, key, setOpts) {
      // Weakness first: on Linux, Electron may report "unavailable" for basic_text until the app opts in.
      const weak = isWeak(crypto.backend())
      if (weak && !setOpts?.allowWeak) return { stored: false, warning: 'weak_backend' }
      if (!crypto.isAvailable()) throw new VaultUnavailableError()
      const trimmed = key.trim()
      if (!trimmed) throw new Error('Key must not be empty')
      const entries = load(file)
      entries.keys.set(providerId, crypto.encrypt(trimmed).toString('base64'))
      if (weak) entries.weak.add(providerId)
      else entries.weak.delete(providerId)
      save(file, entries)
      return weak ? { stored: true, warning: 'weak_backend' } : { stored: true }
    },
    get(providerId) {
      const cipher = load(file).keys.get(providerId)
      if (cipher === undefined) return null
      if (!crypto.isAvailable()) throw new VaultUnavailableError()
      try {
        return crypto.decrypt(Buffer.from(cipher, 'base64'))
      } catch {
        // Deliberately drop the underlying error text.
        throw new Error(`Could not decrypt the stored key for provider "${providerId}"`)
      }
    },
    delete(providerId) {
      const entries = load(file)
      entries.weak.delete(providerId)
      if (entries.keys.delete(providerId)) save(file, entries)
    },
    status() {
      return [...load(file).keys.keys()].map((providerId) => ({ providerId, stored: true }))
    },
    backend: () => crypto.backend(),
    storedWeakly: (providerId) => load(file).weak.has(providerId),
  }
}
