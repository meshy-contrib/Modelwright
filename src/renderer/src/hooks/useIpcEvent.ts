import { useEffect, useRef } from 'react'
import type { EventChannel, IpcEvents } from '@shared/ipc/contract'
import { on } from '@/ipc/client'

/** Subscribes once while mounted and calls the latest handler. */
export function useIpcEvent<C extends EventChannel>(channel: C, handler: (payload: IpcEvents[C]) => void): void {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => on(channel, (payload) => latest.current(payload)), [channel])
}
