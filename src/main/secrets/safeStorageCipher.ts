// DPAPI on Windows. The sync safeStorage methods go away in Electron 46.

import { safeStorage } from 'electron'
import type { SecretCipher } from './store'

export function safeStorageCipher(): SecretCipher {
  return {
    isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: async (data) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(data))
      return { result, shouldReEncrypt }
    }
  }
}
