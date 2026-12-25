// Typed IPC client over `window.modelwright`.

import type { AppError, ErrorKind } from '@shared/common'
import { appError, isAppError } from '@shared/common'
import type { EventChannel, InvokeChannel, IpcEvents, IpcReq, IpcRes, IpcResult } from '@shared/ipc/contract'

export class IpcError extends Error {
  readonly error: AppError

  constructor(error: AppError) {
    super(error.message)
    this.name = 'IpcError'
    this.error = error
  }
}

export function isIpcError(value: unknown, kind: ErrorKind): value is IpcError {
  return value instanceof IpcError && value.error.kind === kind
}

type InvokeArgs<C extends InvokeChannel> = [IpcReq<C>] extends [void] ? [] : [req: IpcReq<C>]

export async function invoke<C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<IpcRes<C>> {
  let raw: unknown
  try {
    raw = await window.modelwright.invoke(channel, args[0])
  } catch (thrown) {
    // the IPC layer itself failed (window closing, clone error)
    throw new IpcError(appError('internal', thrown instanceof Error ? thrown.message : String(thrown)))
  }
  const result = raw as IpcResult<IpcRes<C>> | null | undefined
  if (typeof result !== 'object' || result === null || typeof result.ok !== 'boolean') {
    throw new IpcError(appError('internal', `Malformed IPC response on ${channel}`))
  }
  if (result.ok) return result.data
  throw new IpcError(isAppError(result.error) ? result.error : appError('internal', `Malformed IPC error on ${channel}`))
}

type Listener = (payload: unknown) => void

const listeners = new Map<string, Set<Listener>>()
let attached = false

function ensureAttached(): void {
  if (attached) return
  attached = true
  window.modelwright.on((channel, payload) => {
    const set = listeners.get(channel)
    if (set === undefined) return
    // copied: a listener may unsubscribe during the loop
    for (const listener of [...set]) {
      try {
        listener(payload)
      } catch (thrown) {
        console.error(`[ipc] listener for ${channel} threw`, thrown)
      }
    }
  })
}

export function on<C extends EventChannel>(channel: C, listener: (payload: IpcEvents[C]) => void): () => void {
  ensureAttached()
  let set = listeners.get(channel)
  if (set === undefined) {
    set = new Set<Listener>()
    listeners.set(channel, set)
  }
  const wrapped = listener as Listener
  set.add(wrapped)
  return () => {
    const current = listeners.get(channel)
    if (current === undefined) return
    current.delete(wrapped)
    if (current.size === 0) listeners.delete(channel)
  }
}

/** Electron removed `File.path`. Empty string for in-memory files. */
export function pathForFile(file: File): string {
  return window.modelwright.pathForFile(file)
}
