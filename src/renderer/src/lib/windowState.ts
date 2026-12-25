// Minimised as main reports it: with `backgroundThrottling: false` a minimised window keeps
// `visibilityState === 'visible'` and its animation frames.

import { on } from '@/ipc/client'

export interface WindowState {
  minimized: boolean
}

let current: WindowState = { minimized: false }
const listeners = new Set<(state: WindowState) => void>()
let subscribed = false

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  on('window:state', (state) => {
    current = { minimized: state.minimized }
    for (const listener of listeners) listener(current)
  })
}

export function windowState(): WindowState {
  ensureSubscribed()
  return current
}

export function subscribeWindowState(listener: (state: WindowState) => void): () => void {
  ensureSubscribed()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
