// `effective` = built-in tables merged with the user's overrides.

import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { PresetTables } from '@shared/domain/preset'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'

interface PresetsState {
  effective: PresetTables | null
  builtin: PresetTables | null
  status: LoadStatus
  error: AppError | null
  load: (force?: boolean) => Promise<void>
}

const initial = { effective: null, builtin: null, status: 'idle' as LoadStatus, error: null }

let request = 0

export const usePresetsStore = create<PresetsState>()((set, get) => ({
  ...initial,
  load: async (force = false) => {
    const { status } = get()
    if (!force && (status === 'ready' || status === 'loading')) return
    const mine = ++request
    set({ status: get().effective === null ? 'loading' : 'ready', error: null })
    try {
      const tables = await invoke('presets:tables')
      if (mine === request) set({ effective: tables.effective, builtin: tables.builtin, status: 'ready' })
    } catch (thrown) {
      if (mine === request) set({ status: 'error', error: asAppError(thrown) })
    }
  }
}))

registerReset(() => {
  request++
  usePresetsStore.setState(initial)
})

export function usePresetTables(): PresetTables | null {
  return usePresetsStore((s) => s.effective)
}
