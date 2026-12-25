import { create } from 'zustand'
import type { JobId } from '@shared/common'
import { registerReset } from './registry'

interface UiState {
  queueOpen: boolean
  /** Scrolled to and highlighted when the drawer opens, then cleared. */
  queueFocusJobId: JobId | null
  openQueue: (focusJobId?: JobId | null) => void
  closeQueue: () => void
  toggleQueue: () => void
  clearQueueFocus: () => void
}

const initial = { queueOpen: false, queueFocusJobId: null }

export const useUiStore = create<UiState>()((set, get) => ({
  ...initial,
  openQueue: (focusJobId = null) => set({ queueOpen: true, queueFocusJobId: focusJobId }),
  closeQueue: () => set({ queueOpen: false, queueFocusJobId: null }),
  toggleQueue: () => set({ queueOpen: !get().queueOpen, queueFocusJobId: null }),
  clearQueueFocus: () => set({ queueFocusJobId: null })
}))

registerReset(() => useUiStore.setState(initial))

export function openQueue(focusJobId: JobId | null = null): void {
  useUiStore.getState().openQueue(focusJobId)
}

export function closeQueue(): void {
  useUiStore.getState().closeQueue()
}
