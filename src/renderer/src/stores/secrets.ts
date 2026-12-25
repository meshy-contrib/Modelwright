// Status of each key: present, last four characters, last test.

import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { KeySlot, SecretSlot, SecretStatus, SecretTestResult } from '@shared/domain/settings'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'

interface SecretsState {
  statuses: SecretStatus[]
  status: LoadStatus
  error: AppError | null
  load: () => Promise<void>
  /** `region` is the region setting to save with a slot that `hasRegion`. */
  setSecret: (slot: SecretSlot, value: string, region: string | null) => Promise<SecretStatus>
  deleteSecret: (slot: SecretSlot) => Promise<void>
  /** Tests the stored key (free call). Rejects when the test could not run. */
  testSecret: (slot: KeySlot) => Promise<SecretTestResult>
  apply: (statuses: SecretStatus[]) => void
}

const initial = { statuses: [] as SecretStatus[], status: 'idle' as LoadStatus, error: null }

let request = 0

export const useSecretsStore = create<SecretsState>()((set, get) => ({
  ...initial,
  load: async () => {
    const mine = ++request
    set({ status: get().status === 'ready' ? 'ready' : 'loading', error: null })
    try {
      const statuses = await invoke('secrets:status')
      if (mine === request) set({ statuses, status: 'ready', error: null })
    } catch (thrown) {
      if (mine === request) set({ status: 'error', error: asAppError(thrown) })
    }
  },
  setSecret: async (slot, value, region) => {
    const updated = await invoke('secrets:set', { slot, value, region })
    set({ statuses: upsert(get().statuses, updated) })
    return updated
  },
  deleteSecret: async (slot) => {
    await invoke('secrets:delete', { slot })
  },
  testSecret: async (slot) => {
    const result = await invoke('secrets:test', { slot })
    void get().load()
    return result
  },
  apply: (statuses) => {
    request++
    set({ statuses, status: 'ready', error: null })
  }
}))

function upsert(list: SecretStatus[], row: SecretStatus): SecretStatus[] {
  return list.some((s) => s.slot === row.slot) ? list.map((s) => (s.slot === row.slot ? row : s)) : [...list, row]
}

registerReset(() => {
  request++
  useSecretsStore.setState(initial)
})

export function useSecretStatus(slot: SecretSlot): SecretStatus | undefined {
  return useSecretsStore((s) => s.statuses.find((row) => row.slot === slot))
}
