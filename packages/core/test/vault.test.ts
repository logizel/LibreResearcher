import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createKeyVault,
  type KeyVaultCrypto,
  VaultCorruptError,
  VaultUnavailableError,
} from '../src/index'

/** Reversible stand-in for safeStorage. Reversal is the point: ciphertext must differ from plaintext. */
function fakeCrypto(opts: { available?: boolean; backend?: string } = {}): KeyVaultCrypto {
  return {
    isAvailable: () => opts.available ?? true,
    backend: () => opts.backend ?? 'gnome_libsecret',
    encrypt: (s) => Buffer.from([...Buffer.from(s)].reverse()),
    decrypt: (b) => Buffer.from([...b].reverse()).toString(),
  }
}

let dir: string
let file: string
const tmpDirs: string[] = []
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vault-'))
  tmpDirs.push(dir)
  file = join(dir, 'keys.json')
})
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

describe('createKeyVault', () => {
  it('round-trips a key and file never contains plaintext', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    expect(vault.set('openai', 'sk-test-123')).toEqual({ stored: true })
    expect(vault.get('openai')).toBe('sk-test-123')
    const raw = readFileSync(file, 'utf8')
    expect(raw).not.toContain('sk-test-123')
    expect(raw).toContain(Buffer.from('321-tset-ks').toString('base64'))
    // a fresh vault over the same file reads it back
    expect(createKeyVault({ file, crypto: fakeCrypto() }).get('openai')).toBe('sk-test-123')
  })

  it('warns when backend is basic_text', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto({ backend: 'basic_text' }) })
    expect(vault.set('openai', 'sk-test-123')).toEqual({ stored: false, warning: 'weak_backend' })
    expect(vault.set('openai', 'sk-test-123', { allowWeak: false })).toEqual({
      stored: false,
      warning: 'weak_backend',
    })
    expect(existsSync(file)).toBe(false)
    expect(vault.get('openai')).toBeNull()
    expect(vault.backend()).toBe('basic_text')
    expect(vault.set('openai', 'sk-test-123', { allowWeak: true })).toEqual({
      stored: true,
      warning: 'weak_backend',
    })
    expect(vault.get('openai')).toBe('sk-test-123')
  })

  it('treats backend unknown as weak too', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto({ backend: 'unknown' }) })
    expect(vault.set('openai', 'sk-test-123')).toEqual({ stored: false, warning: 'weak_backend' })
    expect(existsSync(file)).toBe(false)
    expect(vault.set('openai', 'sk-test-123', { allowWeak: true })).toEqual({
      stored: true,
      warning: 'weak_backend',
    })
  })

  it('a refused weak set does not encrypt or change an existing file', () => {
    const strong = createKeyVault({ file, crypto: fakeCrypto() })
    strong.set('openai', 'sk-old')
    const before = readFileSync(file, 'utf8')
    const encrypt = vi.fn((s: string) => Buffer.from(s))
    const weak = createKeyVault({
      file,
      crypto: { ...fakeCrypto({ backend: 'basic_text' }), encrypt },
    })
    expect(weak.set('openai', 'sk-new')).toEqual({ stored: false, warning: 'weak_backend' })
    expect(encrypt).not.toHaveBeenCalled()
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('checks weakness before availability', () => {
    const vault = createKeyVault({
      file,
      crypto: fakeCrypto({ available: false, backend: 'basic_text' }),
    })
    expect(vault.set('openai', 'sk-test-123')).toEqual({ stored: false, warning: 'weak_backend' })
    // once the user confirms, an unavailable backend is still refused
    expect(() => vault.set('openai', 'sk-test-123', { allowWeak: true })).toThrow(
      VaultUnavailableError,
    )
    expect(existsSync(file)).toBe(false)
  })

  it('trims surrounding whitespace before storing', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    vault.set('openai', '  sk-test-123\n')
    expect(vault.get('openai')).toBe('sk-test-123')
  })

  it('rejects an empty or all-whitespace key', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    expect(() => vault.set('openai', '')).toThrow(/empty/i)
    expect(() => vault.set('openai', ' \n\t ')).toThrow(/empty/i)
    expect(existsSync(file)).toBe(false)
  })

  it('refuses when encryption unavailable', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto({ available: false }) })
    expect(() => vault.set('openai', 'sk-test-123')).toThrow(VaultUnavailableError)
    expect(existsSync(file)).toBe(false)
  })

  it('status lists providers without keys', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    expect(vault.status()).toEqual([])
    vault.set('openai', 'sk-test-123')
    vault.set('anthropic', 'sk-ant-456')
    const status = vault.status()
    expect(status).toEqual(
      expect.arrayContaining([
        { providerId: 'openai', stored: true },
        { providerId: 'anthropic', stored: true },
      ]),
    )
    const json = JSON.stringify(status)
    expect(json).not.toContain('sk-test-123')
    expect(json).not.toContain('sk-ant-456')
  })

  it('treats a missing file as empty', () => {
    const vault = createKeyVault({ file: join(dir, 'nested', 'none.json'), crypto: fakeCrypto() })
    expect(vault.get('openai')).toBeNull()
    expect(vault.status()).toEqual([])
    vault.delete('openai')
  })

  it('delete removes the key', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    vault.set('a', 'k1')
    vault.set('b', 'k2')
    vault.delete('a')
    expect(vault.get('a')).toBeNull()
    expect(vault.get('b')).toBe('k2')
    expect(vault.status()).toEqual([{ providerId: 'b', stored: true }])
  })

  it('raises a clear error on a corrupt file and never overwrites it', () => {
    for (const content of ['{not json', '[]', '{"version":1,"keys":{"a":5}}', '']) {
      writeFileSync(file, content)
      const vault = createKeyVault({ file, crypto: fakeCrypto() })
      expect(() => vault.get('a')).toThrow(VaultCorruptError)
      expect(() => vault.status()).toThrow(VaultCorruptError)
      expect(() => vault.set('a', 'sk-x')).toThrow(VaultCorruptError)
      expect(() => vault.delete('a')).toThrow(VaultCorruptError)
      expect(readFileSync(file, 'utf8')).toBe(content)
    }
  })

  it('corrupt-file error names the file but never its contents', () => {
    writeFileSync(file, '{"version":1,"keys":{"a":"c2VjcmV0"}} trailing')
    const error = (() => {
      try {
        createKeyVault({ file, crypto: fakeCrypto() }).get('a')
      } catch (e) {
        return e as Error
      }
    })()
    expect(error?.message).toContain(file)
    expect(error?.message).not.toContain('c2VjcmV0')
  })

  it('writes atomically without leaving temp files, and restricts the mode', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    vault.set('a', 'k1')
    vault.set('a', 'k2')
    expect(readdirSync(dir)).toEqual(['keys.json'])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('cannot decrypt when a stored key exists but encryption is unavailable', () => {
    createKeyVault({ file, crypto: fakeCrypto() }).set('a', 'k1')
    const locked = createKeyVault({ file, crypto: fakeCrypto({ available: false }) })
    expect(() => locked.get('a')).toThrow(VaultUnavailableError)
    expect(locked.get('missing')).toBeNull()
    expect(locked.status()).toEqual([{ providerId: 'a', stored: true }])
  })

  it('decrypt failure names the provider, not the key', () => {
    const crypto = fakeCrypto()
    createKeyVault({ file, crypto }).set('a', 'sk-test-123')
    const broken: KeyVaultCrypto = {
      ...crypto,
      decrypt: () => {
        throw new Error('Error while decrypting the ciphertext')
      },
    }
    expect(() => createKeyVault({ file, crypto: broken }).get('a')).toThrow(/"a"/)
  })

  it('handles provider ids like __proto__ as plain data', () => {
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    vault.set('__proto__', 'k1')
    expect(vault.get('__proto__')).toBe('k1')
    expect(vault.get('toString')).toBeNull()
    expect(({} as Record<string, unknown>).k1).toBeUndefined()
  })

  it('remembers which keys were stored with consent to weak storage', () => {
    let backend = 'basic_text'
    const crypto = { ...fakeCrypto(), backend: () => backend }
    const vault = createKeyVault({ file, crypto })
    vault.set('weak', 'a', { allowWeak: true })
    backend = 'gnome_libsecret'
    vault.set('strong', 'b', { allowWeak: true })
    const reopened = createKeyVault({ file, crypto })
    expect(reopened.storedWeakly('weak')).toBe(true)
    expect(reopened.storedWeakly('strong')).toBe(false)
    expect(reopened.storedWeakly('missing')).toBe(false)

    reopened.set('weak', 'c')
    expect(reopened.storedWeakly('weak')).toBe(false)
    reopened.delete('strong')
    expect(reopened.status()).toEqual([{ providerId: 'weak', stored: true }])
  })

  it('a file without consent records counts as stored without consent', () => {
    writeFileSync(file, JSON.stringify({ version: 1, keys: { old: 'YQ==' } }))
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    expect(vault.storedWeakly('old')).toBe(false)
    expect(vault.get('old')).toBe('a')
  })

  it('a malformed consent list is a corrupt file', () => {
    writeFileSync(file, JSON.stringify({ version: 1, keys: {}, weak: 'all' }))
    const vault = createKeyVault({ file, crypto: fakeCrypto() })
    expect(() => vault.storedWeakly('x')).toThrow(VaultCorruptError)
  })
})
