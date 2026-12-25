// 在 Unity 中定位 (`engine:reveal`)

import type { AppError, DeliveryId } from '@shared/common'
import { describeError } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { isRevealDeferred } from './model'

export type RevealOutcome =
  | { kind: 'done' }
  | { kind: 'deferred'; message: string }
  | { kind: 'failed'; error: AppError }

/** Does not reject. */
export async function revealInUnity(deliveryId: DeliveryId): Promise<RevealOutcome> {
  try {
    await invoke('engine:reveal', { deliveryId })
    return { kind: 'done' }
  } catch (thrown) {
    const error = asAppError(thrown)
    return isRevealDeferred(error) ? { kind: 'deferred', message: describeError(error).message } : { kind: 'failed', error }
  }
}
