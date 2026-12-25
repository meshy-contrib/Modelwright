// Main → renderer: `webContents.send('m3d:event', channel, payload)` to every live window.

import { messageOf } from '@shared/common'
import type { Logger } from '@shared/common'
import { IPC_EVENT } from '@shared/ipc/contract'
import type { EventChannel, IpcEvents } from '@shared/ipc/contract'
import { scrubSecretsDeep } from '../secrets/scrub'
import type { IpcEventEmitter } from '../services'

export interface EventTargetLike {
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
}

export interface IpcEventEmitterDeps {
  targets: () => Iterable<EventTargetLike>
  log: Logger
}

export interface FramedEventTargetLike extends EventTargetLike {
  /** null, or a throwing getter, once the page is gone */
  readonly mainFrame: { readonly url: string; readonly parent: object | null } | null
}

export function trustedEventTargets<T extends FramedEventTargetLike>(
  candidates: Iterable<T>,
  isTrusted: (frame: { readonly url: string; readonly parent: object | null } | null) => boolean
): T[] {
  const out: T[] = []
  for (const candidate of candidates) {
    try {
      if (!candidate.isDestroyed() && isTrusted(candidate.mainFrame)) out.push(candidate)
    } catch {
      // destroyed meanwhile
    }
  }
  return out
}

export function createIpcEventEmitter(deps: IpcEventEmitterDeps): IpcEventEmitter {
  return {
    emit<C extends EventChannel>(channel: C, payload: IpcEvents[C]): void {
      // job errors quote providers and may contain a key
      const clean = scrubSecretsDeep(payload)
      for (const target of deps.targets()) {
        try {
          if (!target.isDestroyed()) target.send(IPC_EVENT, channel, clean)
        } catch (error) {
          deps.log.warn('ipc event could not be delivered', { channel, error: messageOf(error) })
        }
      }
    }
  }
}
