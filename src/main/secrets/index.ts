import type { Clock, Logger } from '@shared/common'
import type { AppPaths } from '../settings/types'
import { safeStorageCipher } from './safeStorageCipher'
import { rememberSecret } from './scrub'
import { createSecretStoreCore } from './store'
import type { SecretCipher } from './store'
import type { SecretStore } from './types'

export interface SecretStoreDeps {
  paths: Pick<AppPaths, 'data'>
  log: Logger
  clock?: Pick<Clock, 'now'>
  cipher?: SecretCipher
}

/** Call after `app.whenReady()`. API keys are scrubbed everywhere, the proxy password in error texts and logs. */
export function createSecretStore(deps: SecretStoreDeps): SecretStore {
  return createSecretStoreCore({
    ...deps,
    cipher: deps.cipher ?? safeStorageCipher(),
    onPlain: (value, slot) => {
      rememberSecret(value, slot === 'proxy.password' ? 'text' : 'everywhere')
    }
  })
}
