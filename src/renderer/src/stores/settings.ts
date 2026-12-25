import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { AppSettings, SettingsPatch } from '@shared/domain/settings'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'

interface SettingsState {
  settings: AppSettings | null
  status: LoadStatus
  error: AppError | null
  load: () => Promise<void>
  patch: (patch: SettingsPatch) => Promise<AppSettings>
  resetToDefaults: () => Promise<AppSettings>
  apply: (settings: AppSettings) => void
}

const initial = { settings: null, status: 'idle' as LoadStatus, error: null }

let revision = 0

// `settings:changed` events arrive in order, a patch is answered only after the file was written. An answer is applied
// when no event arrived in between.
let announced = 0

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  ...initial,
  load: async () => {
    const mine = ++revision
    set({ status: get().settings === null ? 'loading' : 'ready', error: null })
    try {
      const settings = await invoke('settings:get')
      if (mine === revision) set({ settings, status: 'ready', error: null })
    } catch (thrown) {
      if (mine === revision && get().settings === null) set({ status: 'error', error: asAppError(thrown) })
    }
  },
  patch: async (patch) => {
    const before = announced
    const settings = await invoke('settings:patch', patch)
    if (announced === before) {
      revision++
      set({ settings, status: 'ready', error: null })
    }
    return settings
  },
  resetToDefaults: async () => {
    const before = announced
    const settings = await invoke('settings:reset')
    if (announced === before) {
      revision++
      set({ settings, status: 'ready', error: null })
    }
    return settings
  },
  apply: (settings) => {
    revision++
    announced++
    set({ settings, status: 'ready', error: null })
  }
}))

registerReset(() => {
  revision++
  announced++
  useSettingsStore.setState(initial)
})

export function useSettings(): AppSettings | null {
  return useSettingsStore((s) => s.settings)
}

/**
 * For everything below the routes, which App renders once the settings are loaded.
 * Select primitives or references from the settings tree; use `useShallow` for a freshly built object.
 */
export function useSetting<T>(selector: (settings: AppSettings) => T): T {
  return useSettingsStore((s) => selector(s.settings!))
}

/** 高级 mode, true until the settings are loaded. */
export function useAdvanced(): boolean {
  return useSettingsStore((s) => s.settings?.ui.advanced ?? true)
}

export function setAdvanced(advanced: boolean): Promise<AppSettings> {
  return useSettingsStore.getState().patch({ ui: { advanced } })
}
