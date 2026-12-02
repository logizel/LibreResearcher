import { createKeyVault, type KeyVault } from '@libre/core'

/** The part of Electron's `safeStorage` we use. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend(): string
  setUsePlainTextEncryption(on: boolean): void
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

/**
 * The key vault on top of Electron's `safeStorage`.
 *
 * On Linux without a keyring the backend is `basic_text`, and Electron refuses to store or read
 * anything until plain text storage is switched on. We switch it on only while storing a key the
 * researcher agreed to store that way (`allowWeak`), or while reading such a key back.
 */
export function createDesktopVault(opts: {
  file: string
  safeStorage: SafeStorageLike
  platform: NodeJS.Platform
}): KeyVault {
  const { safeStorage, platform } = opts
  const backend = () => {
    if (platform === 'linux') return safeStorage.getSelectedStorageBackend()
    return platform === 'darwin' ? 'keychain' : 'dpapi'
  }
  function withPlainText<T>(allowed: boolean, action: () => T): T {
    if (!allowed || backend() !== 'basic_text') return action()
    safeStorage.setUsePlainTextEncryption(true)
    try {
      return action()
    } finally {
      safeStorage.setUsePlainTextEncryption(false)
    }
  }

  const vault = createKeyVault({
    file: opts.file,
    crypto: {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      backend,
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (cipher) => safeStorage.decryptString(cipher),
    },
  })
  return {
    ...vault,
    set: (providerId, key, setOpts) =>
      withPlainText(setOpts?.allowWeak === true, () => vault.set(providerId, key, setOpts)),
    get: (providerId) => withPlainText(vault.storedWeakly(providerId), () => vault.get(providerId)),
  }
}
