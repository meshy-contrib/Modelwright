// 「连接此项目」: latest state of each project's connection, by `projectKey`.

import { create } from 'zustand'
import type { ConnectProgress, ConnectPurpose } from '@shared/domain/engine'
import { invoke } from '@/ipc/client'
import { projectKey } from './engine'
import { registerReset } from './registry'

interface ConnectState {
  byKey: Record<string, ConnectProgress>
  take: (progress: ConnectProgress) => void
  connect: (path: string, purpose: ConnectPurpose) => Promise<ConnectProgress>
  load: (path: string) => Promise<void>
  cancel: (path: string) => Promise<void>
}

export const useConnectStore = create<ConnectState>((set, get) => ({
  byKey: {},
  take: (progress) => set((state) => ({ byKey: { ...state.byKey, [projectKey(progress.projectPath)]: progress } })),
  async connect(path, purpose) {
    const progress = await invoke('engine:connectProject', { path, purpose })
    get().take(progress)
    return progress
  },
  async load(path) {
    const progress = await invoke('engine:connectState', { path }).catch(() => null)
    if (progress !== null) get().take(progress)
  },
  async cancel(path) {
    await invoke('engine:cancelConnect', { path })
  }
}))

registerReset(() => {
  useConnectStore.setState({ byKey: {} })
})

export function useConnectProgress(path: string | null): ConnectProgress | null {
  return useConnectStore((state) => (path === null ? null : (state.byKey[projectKey(path)] ?? null)))
}

export function useRunningConnection(purpose: ConnectPurpose): ConnectProgress | null {
  return useConnectStore(
    (state) =>
      Object.values(state.byKey)
        .filter((progress) => progress.purpose === purpose && isConnecting(progress))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
  )
}

export function isConnecting(progress: ConnectProgress | null): boolean {
  return progress !== null && progress.step !== 'ready' && progress.step !== 'failed' && progress.step !== 'cancelled'
}
