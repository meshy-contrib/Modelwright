import type { InvokeChannel, IpcReq, IpcRes } from '@shared/ipc/contract'
import { invoke } from '@/ipc/client'
import { useAsync, useAsyncCallback } from './useAsync'
import type { AsyncAction, AsyncState, UseAsyncCallbackOptions, UseAsyncOptions } from './useAsync'

function call<C extends InvokeChannel>(channel: C, req: IpcReq<C>): Promise<IpcRes<C>> {
  return (invoke as (channel: C, req?: IpcReq<C>) => Promise<IpcRes<C>>)(channel, req)
}

function requestKey(req: unknown): string {
  return req === undefined ? '' : JSON.stringify(req)
}

/** Runs on mount and when the payload changes (compared by value). null = nothing to ask. */
export function useInvoke<C extends InvokeChannel>(channel: C, req: IpcReq<C> | null, options: UseAsyncOptions = {}): AsyncState<IpcRes<C>> {
  return useAsync(() => call(channel, req as IpcReq<C>), [channel, requestKey(req)], { ...options, enabled: req !== null && options.enabled !== false })
}

export function useInvokeAction<C extends InvokeChannel>(
  channel: C,
  options?: UseAsyncCallbackOptions<IpcRes<C>>
): AsyncAction<[req: IpcReq<C>], IpcRes<C>> {
  return useAsyncCallback((req: IpcReq<C>) => call(channel, req), options)
}
