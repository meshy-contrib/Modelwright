import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { Balance, Model3dProviderCatalog, Model3dProviderId, ProviderConfigStatus } from '@shared/domain/provider'
import type { ProviderCatalogs } from '@shared/ipc/contract'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'
import { useSettingsStore } from './settings'

export interface BalanceEntry {
  /** null = not fetched, failed, or no balance API (see `supported`) */
  balance: Balance | null
  supported: boolean
  loading: boolean
  error: AppError | null
}

const NO_BALANCE: BalanceEntry = { balance: null, supported: true, loading: false, error: null }

interface ProvidersState {
  catalogs: ProviderCatalogs | null
  catalogsStatus: LoadStatus
  catalogsError: AppError | null
  statuses: ProviderConfigStatus[]
  statusState: LoadStatus
  statusError: AppError | null
  balances: Partial<Record<Model3dProviderId, BalanceEntry>>
  loadCatalogs: (force?: boolean) => Promise<void>
  refreshStatus: () => Promise<void>
  /** `force` bypasses main's 60 s cache. */
  refreshBalance: (provider: Model3dProviderId, force?: boolean) => Promise<void>
  /** For a change of account: forgets the balance and ignores an answer in flight. */
  dropBalance: (provider: Model3dProviderId) => void
}

const initial = {
  catalogs: null,
  catalogsStatus: 'idle' as LoadStatus,
  catalogsError: null,
  statuses: [] as ProviderConfigStatus[],
  statusState: 'idle' as LoadStatus,
  statusError: null,
  balances: {} as Partial<Record<Model3dProviderId, BalanceEntry>>
}

let statusRequest = 0
const balanceRequest = new Map<Model3dProviderId, number>()

export const useProvidersStore = create<ProvidersState>()((set, get) => ({
  ...initial,
  loadCatalogs: async (force = false) => {
    const state = get()
    if (!force && (state.catalogsStatus === 'ready' || state.catalogsStatus === 'loading')) return
    set({ catalogsStatus: 'loading', catalogsError: null })
    try {
      set({ catalogs: await invoke('providers:catalog'), catalogsStatus: 'ready' })
    } catch (thrown) {
      set({ catalogsStatus: 'error', catalogsError: asAppError(thrown) })
    }
  },
  refreshStatus: async () => {
    const request = ++statusRequest
    if (get().statusState === 'idle') set({ statusState: 'loading' })
    try {
      const statuses = await invoke('providers:status')
      if (request === statusRequest) set({ statuses, statusState: 'ready', statusError: null })
    } catch (thrown) {
      if (request === statusRequest) set({ statusState: 'error', statusError: asAppError(thrown) })
    }
  },
  refreshBalance: async (provider, force = false) => {
    const request = (balanceRequest.get(provider) ?? 0) + 1
    balanceRequest.set(provider, request)
    const patch = (entry: Partial<BalanceEntry>): void => {
      if (balanceRequest.get(provider) !== request) return
      const current = get().balances[provider] ?? NO_BALANCE
      set({ balances: { ...get().balances, [provider]: { ...current, ...entry } } })
    }
    patch({ loading: true })
    try {
      const balance = await invoke('providers:balance', { provider, force })
      patch({ balance, supported: balance !== null, loading: false, error: null })
    } catch (thrown) {
      patch({ loading: false, error: asAppError(thrown) })
    }
  },
  dropBalance: (provider) => {
    balanceRequest.set(provider, (balanceRequest.get(provider) ?? 0) + 1)
    if (get().balances[provider] === undefined) return
    const balances = { ...get().balances }
    delete balances[provider]
    set({ balances })
  }
}))

registerReset(() => {
  statusRequest++
  balanceRequest.clear()
  useProvidersStore.setState(initial)
})

export function useProviderCatalogs(): ProviderCatalogs | null {
  return useProvidersStore((s) => s.catalogs)
}

export function useModel3dCatalog(provider: Model3dProviderId | null | undefined): Model3dProviderCatalog | undefined {
  return useProvidersStore((s) => (provider ? s.catalogs?.model3d.find((c) => c.id === provider) : undefined))
}

export function useModel3dStatus(provider: Model3dProviderId | null | undefined): ProviderConfigStatus | undefined {
  return useProvidersStore((s) =>
    provider ? s.statuses.find((row) => row.ref.family === 'model3d' && row.ref.id === provider) : undefined
  )
}

export function useBalance(provider: Model3dProviderId | null | undefined): BalanceEntry {
  return useProvidersStore((s) => (provider ? (s.balances[provider] ?? NO_BALANCE) : NO_BALANCE))
}

export function useActiveProviderId(): Model3dProviderId | null {
  return useSettingsStore((s) => s.settings?.model3d.defaultProvider ?? null)
}
