// Subscribes the stores to main's events and fetches their first data.

import { useCallback } from 'react'
import type { AppError } from '@shared/common'
import { accountStamp } from '@shared/domain/provider'
import type { Model3dProviderId } from '@shared/domain/provider'
import { isJobSettled } from '@shared/domain/job'
import type { AppSettings } from '@shared/domain/settings'
import { pickText, setLanguage } from '@/i18n'
import { on } from '@/ipc/client'
import { toast } from '@/ui'
import { useAppStore } from './app'
import { useConnectStore } from './connect'
import { useEngineStore } from './engine'
import { onJobTransition, useJobsStore } from './jobs'
import { cancelLibraryRefetch, useLibraryStore } from './library'
import { usePresetsStore } from './presets'
import { useProvidersStore } from './providers'
import { useSecretsStore } from './secrets'
import { useSettingsStore } from './settings'

const BALANCE_DEBOUNCE_MS = 1500

const NOBODY: ReadonlySet<Model3dProviderId> = new Set()

export function startStores(): () => void {
  let stopped = false
  const balanceTimers = new Map<Model3dProviderId, ReturnType<typeof setTimeout>>()

  const refreshBalanceSoon = (provider: Model3dProviderId): void => {
    if (stopped || balanceTimers.has(provider)) return
    balanceTimers.set(
      provider,
      setTimeout(() => {
        balanceTimers.delete(provider)
        void useProvidersStore.getState().refreshBalance(provider, true)
      }, BALANCE_DEBOUNCE_MS)
    )
  }

  let balanceFor: string | null = null
  const syncActiveBalance = (alreadyAsked: ReadonlySet<Model3dProviderId>): void => {
    const provider = useSettingsStore.getState().settings?.model3d.defaultProvider
    if (provider === undefined) return
    const { statuses } = useProvidersStore.getState()
    const row = statuses.find((s) => s.ref.family === 'model3d' && s.ref.id === provider)
    const signature = `${provider}:${row?.configured === true ? row.keyHint ?? 'nokey' : 'off'}`
    if (signature === balanceFor) return
    balanceFor = signature
    if (row?.configured === true && !alreadyAsked.has(provider)) void useProvidersStore.getState().refreshBalance(provider)
  }

  // account behind each cached balance: a new key, region or address makes the balance stale
  const accounts = new Map<Model3dProviderId, string>()
  const staleBalances = new Set<Model3dProviderId>()
  const syncAccounts = (): void => {
    const providers = useProvidersStore.getState()
    const secrets = useSecretsStore.getState()
    const settings = useSettingsStore.getState().settings
    if (providers.catalogs === null || secrets.status !== 'ready' || settings === null) return
    for (const catalog of providers.catalogs.model3d) {
      const stamp = accountStamp(catalog, secrets.statuses, settings)
      const before = accounts.get(catalog.id)
      accounts.set(catalog.id, stamp)
      if (before === undefined || before === stamp) continue
      if (providers.balances[catalog.id] !== undefined) staleBalances.add(catalog.id)
      providers.dropBalance(catalog.id)
    }
  }
  const refetchStaleBalances = (): Set<Model3dProviderId> => {
    const asked = new Set<Model3dProviderId>()
    const { statuses, catalogs } = useProvidersStore.getState()
    for (const provider of [...staleBalances]) {
      const row = statuses.find((s) => s.ref.family === 'model3d' && s.ref.id === provider)
      if (row === undefined) continue
      staleBalances.delete(provider)
      if (!row.configured || catalogs?.model3d.find((c) => c.id === provider)?.balance === false) continue
      asked.add(provider)
      void useProvidersStore.getState().refreshBalance(provider)
    }
    return asked
  }

  let overrides: string | null = null
  let providerConfig: string | null = null
  const onSettings = (settings: AppSettings | null): void => {
    if (settings === null) return
    setLanguage(settings.language)
    const nextOverrides = JSON.stringify(settings.presetOverrides)
    if (overrides !== null && overrides !== nextOverrides) void usePresetsStore.getState().load(true)
    overrides = nextOverrides
    const nextConfig = JSON.stringify([settings.model3d.providers, settings.image, settings.llm])
    if (providerConfig !== null && providerConfig !== nextConfig) void useProvidersStore.getState().refreshStatus()
    providerConfig = nextConfig
    syncAccounts()
    syncActiveBalance(NOBODY)
  }

  const offs: Array<() => void> = [
    useSettingsStore.subscribe((state, previous) => {
      if (state.settings !== previous.settings) onSettings(state.settings)
    }),
    useProvidersStore.subscribe((state, previous) => {
      if (state.catalogs !== previous.catalogs) syncAccounts()
      if (state.statuses !== previous.statuses) syncActiveBalance(refetchStaleBalances())
    }),
    useSecretsStore.subscribe((state, previous) => {
      if (state.statuses !== previous.statuses || state.status !== previous.status) syncAccounts()
    }),
    onJobTransition((job, previous) => {
      const failedNow = job.status === 'failed' && previous?.status !== 'failed'
      // the project folder may have been moved
      if (failedNow && job.steps.some((step) => step.kind === 'deliver' && step.status === 'failed')) void useEngineStore.getState().refreshProjects(true)
      if (job.provider === null) return
      const settledNow = isJobSettled(job.status) && !(previous !== undefined && isJobSettled(previous.status))
      const spent = job.cost.actualCredits !== (previous?.cost.actualCredits ?? null)
      const ranOut = job.attention?.type === 'insufficient_credits' && previous?.attention?.type !== 'insufficient_credits'
      if (settledNow || spent || ranOut) refreshBalanceSoon(job.provider)
    }),
    on('settings:changed', (settings) => useSettingsStore.getState().apply(settings)),
    on('secrets:changed', (statuses) => {
      useSecretsStore.getState().apply(statuses)
      balanceFor = null
      void useProvidersStore.getState().refreshStatus()
    }),
    // before the snapshot is requested: the jobs store buffers until it lands
    on('jobs:event', (event) => {
      useJobsStore.getState().applyEvent(event)
    }),
    on('library:changed', (event) => useLibraryStore.getState().handleChanged(event)),
    on('engine:changed', (state) => useEngineStore.getState().applyState(state)),
    on('engine:delivery', (delivery) => useEngineStore.getState().applyDelivery(delivery)),
    on('engine:projectChanged', (project) => useEngineStore.getState().applyProject(project)),
    on('engine:connectProgress', (progress) => useConnectStore.getState().take(progress)),
    on('app:notice', (notice) => {
      const message = pickText(notice.message)
      if (notice.level === 'error') toast.error(message, { duration: 10000 })
      else if (notice.level === 'warn') toast.warning(message, { duration: 8000 })
      else toast.info(message)
    })
  ]

  // StrictMode restarts the shell without a store reset
  onSettings(useSettingsStore.getState().settings)

  void useSettingsStore.getState().load()
  void useAppStore.getState().load()
  void useSecretsStore.getState().load()
  void useProvidersStore.getState().loadCatalogs()
  void useProvidersStore.getState().refreshStatus()
  void usePresetsStore.getState().load()
  void useJobsStore.getState().load()
  void useEngineStore.getState().load()

  return () => {
    if (stopped) return
    stopped = true
    for (const off of offs) off()
    for (const timer of balanceTimers.values()) clearTimeout(timer)
    balanceTimers.clear()
    cancelLibraryRefetch()
  }
}

export interface BootState {
  status: 'loading' | 'ready' | 'error'
  error: AppError | null
  retry: () => void
}

export function useBootState(): BootState {
  const settingsReady = useSettingsStore((s) => s.settings !== null)
  const settingsError = useSettingsStore((s) => (s.status === 'error' ? s.error : null))
  const infoReady = useAppStore((s) => s.info !== null)
  const infoError = useAppStore((s) => (s.status === 'error' ? s.error : null))
  const retry = useCallback(() => {
    if (useSettingsStore.getState().settings === null) void useSettingsStore.getState().load()
    if (useAppStore.getState().info === null) void useAppStore.getState().load()
  }, [])
  const error = settingsError ?? infoError
  return { status: settingsReady && infoReady ? 'ready' : error !== null ? 'error' : 'loading', error, retry }
}
