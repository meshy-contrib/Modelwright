import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { AppInfo } from '@shared/ipc/contract'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'
import { useSettingsStore } from './settings'

interface AppState {
  info: AppInfo | null
  status: LoadStatus
  error: AppError | null
  load: () => Promise<void>
}

const initial = { info: null, status: 'idle' as LoadStatus, error: null }

export const useAppStore = create<AppState>()((set, get) => ({
  ...initial,
  load: async () => {
    set({ status: get().info === null ? 'loading' : 'ready', error: null })
    try {
      set({ info: await invoke('app:info'), status: 'ready', error: null })
    } catch (thrown) {
      if (get().info === null) set({ status: 'error', error: asAppError(thrown) })
    }
  }
}))

registerReset(() => useAppStore.setState(initial))

export function useAppInfo(): AppInfo | null {
  return useAppStore((s) => s.info)
}

/** Onboarding still to do; false while booting. */
export function useFirstRun(): boolean {
  const startedFirstRun = useAppStore((s) => s.info?.firstRun ?? false)
  const completed = useSettingsStore((s) => s.settings?.ui.onboardingCompleted ?? false)
  return startedFirstRun && !completed
}

export function logToMain(level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string): void {
  invoke('app:log', { level, scope: scope.slice(0, 64), message: message.slice(0, 8000) }).catch(() => undefined)
}
