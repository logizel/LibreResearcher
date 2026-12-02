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
 * anything until plain text storage is switched on. We switch it on only when the researcher agreed
 * (`allowWeak`), or to read back a key. A stored key means they agreed earlier.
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
  const allowPlainText = () => {
    if (backend() === 'basic_text') safeStorage.setUsePlainTextEncryption(true)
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
    set(providerId, key, setOpts) {
      if (setOpts?.allowWeak) allowPlainText()
      return vault.set(providerId, key, setOpts)
    },
    get(providerId) {
      if (vault.status().some((k) => k.providerId === providerId)) allowPlainText()
      return vault.get(providerId)
    },
  }
}
