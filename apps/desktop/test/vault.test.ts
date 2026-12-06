import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDesktopVault, type SafeStorageLike } from '../src/main/vault'

const tmpDirs: string[] = []
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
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

/** Behaves like Electron on Linux: without a keyring nothing works until plain text is allowed. */
function linuxSafeStorage(backend: string) {
  let plainText = false
  const usable = () => backend !== 'basic_text' || plainText
  const storage = {
    isEncryptionAvailable: () => usable(),
    getSelectedStorageBackend: () => backend,
    setUsePlainTextEncryption: vi.fn((on: boolean) => {
      plainText = on
    }),
    encryptString: (s: string) => {
      if (!usable()) throw new Error('not available')
      return Buffer.from(`v10${s}`)
    },
    decryptString: (b: Buffer) => {
      if (!usable()) throw new Error('not available')
      return b.toString().slice(3)
    },
  }
  return storage satisfies SafeStorageLike
}

const vaultFile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-vault-'))
  tmpDirs.push(dir)
  return path.join(dir, 'keys.json')
}

describe('desktop key vault on Linux without a keyring', () => {
  it('never enables plain text storage before the researcher agreed', () => {
    const storage = linuxSafeStorage('basic_text')
    const vault = createDesktopVault({ file: vaultFile(), safeStorage: storage, platform: 'linux' })
    expect(vault.backend()).toBe('basic_text')
    expect(vault.set('oa', 'k')).toEqual({ stored: false, warning: 'weak_backend' })
    expect(vault.get('oa')).toBeNull()
    vault.status()
    expect(storage.setUsePlainTextEncryption).not.toHaveBeenCalled()
  })

  it('stores after the confirmation, and reads it back after a restart', () => {
    const file = vaultFile()
    const first = linuxSafeStorage('basic_text')
    const vault = createDesktopVault({ file, safeStorage: first, platform: 'linux' })
    expect(vault.set('oa', 'k', { allowWeak: true })).toMatchObject({ stored: true })
    expect(first.setUsePlainTextEncryption).toHaveBeenCalledWith(true)

    const second = linuxSafeStorage('basic_text')
    const restarted = createDesktopVault({ file, safeStorage: second, platform: 'linux' })
    expect(restarted.get('oa')).toBe('k')
  })

  it('a later key still needs its own confirmation', () => {
    const storage = linuxSafeStorage('basic_text')
    const vault = createDesktopVault({ file: vaultFile(), safeStorage: storage, platform: 'linux' })
    vault.set('oa', 'k', { allowWeak: true })
    expect(vault.set('an', 'k2')).toEqual({ stored: false, warning: 'weak_backend' })
    expect(vault.status()).toEqual([{ providerId: 'oa', stored: true }])
  })
})

describe('desktop key vault when the keyring disappears', () => {
  it('a key stored on a real keyring never turns plain text storage on', () => {
    const file = vaultFile()
    const strong = linuxSafeStorage('gnome_libsecret')
    createDesktopVault({ file, safeStorage: strong, platform: 'linux' }).set('oa', 'k')

    const gone = linuxSafeStorage('basic_text')
    const vault = createDesktopVault({ file, safeStorage: gone, platform: 'linux' })
    expect(() => vault.get('oa')).toThrow(/not available/)
    expect(gone.setUsePlainTextEncryption).not.toHaveBeenCalled()
  })

  it('reading a key stored with consent does not open the door for the other one', () => {
    const file = vaultFile()
    const strong = linuxSafeStorage('gnome_libsecret')
    createDesktopVault({ file, safeStorage: strong, platform: 'linux' }).set('strong', 'k')

    const gone = linuxSafeStorage('basic_text')
    const vault = createDesktopVault({ file, safeStorage: gone, platform: 'linux' })
    vault.set('weak', 'w', { allowWeak: true })
    expect(vault.get('weak')).toBe('w')
    expect(() => vault.get('strong')).toThrow(/not available/)
    expect(gone.setUsePlainTextEncryption).toHaveBeenLastCalledWith(false)
  })
})

describe('desktop key vault with a real keyring', () => {
  it('never touches the plain text switch', () => {
    const storage = linuxSafeStorage('gnome_libsecret')
    const vault = createDesktopVault({ file: vaultFile(), safeStorage: storage, platform: 'linux' })
    expect(vault.set('oa', 'k', { allowWeak: true })).toEqual({ stored: true })
    expect(vault.get('oa')).toBe('k')
    expect(storage.setUsePlainTextEncryption).not.toHaveBeenCalled()
  })

  it.each([
    ['darwin', 'keychain'],
    ['win32', 'dpapi'],
  ] as const)('%s reports %s and does not call the Linux-only backend API', (platform, name) => {
    const storage = linuxSafeStorage('basic_text')
    storage.setUsePlainTextEncryption(true)
    const vault = createDesktopVault({
      file: vaultFile(),
      safeStorage: {
        ...storage,
        getSelectedStorageBackend: () => {
          throw new Error('Linux only')
        },
      },
      platform,
    })
    expect(vault.backend()).toBe(name)
    expect(vault.set('oa', 'k')).toEqual({ stored: true })
  })
})
