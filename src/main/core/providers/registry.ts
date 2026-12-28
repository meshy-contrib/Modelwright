// Provider adapters of all three families, their per-call contexts and which of them are configured.
// With region `auto`, the region an adapter probed is remembered next to its key (`SecretMeta.region`).

import path from 'node:path'
import { AppFailure, appError } from '@shared/common'
import type { Clock, Logger } from '@shared/common'
import type { ImageProviderCatalog } from '@shared/domain/image'
import { IMAGE_PROVIDER_IDS, LLM_PROVIDER_IDS, MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import type {
  CloudOp,
  ImageProviderId,
  LlmProviderCatalog,
  LlmProviderId,
  Model3dProviderCatalog,
  Model3dProviderId,
  ProviderConfigStatus
} from '@shared/domain/provider'
import { endpointProblem, endpointProblemText, ownPrivateOrigins } from '@shared/domain/endpoint'
import type { EndpointProblem } from '@shared/domain/endpoint'
import { SECRET_SLOTS } from '@shared/domain/settings'
import type { AppSettings, Model3dProviderSettings, SecretSlot, SecretStatus } from '@shared/domain/settings'
import type { Db, Migration } from '../../db/types'
import type { FetchLike, Net } from '../../net/types'
import { scrubbing } from '../../secrets/scrub'
import type { SecretReader, SecretStore } from '../../secrets/types'
import type { ProviderRegistry } from '../../services'
import type { AppPaths, SettingsStore } from '../../settings/types'
import { createGeminiImageProvider } from './image/gemini/index'
import { createOpenAiCompatImageProvider } from './image/openai-compat/index'
import { createTripoImageProvider } from './image/tripo-image/index'
import type { ImageProvider, ImageProviderContext } from './image/types'
import { createAnthropicProvider } from './llm/anthropic/index'
import { createOpenAiCompatLlmProvider } from './llm/openai-compat/index'
import type { LlmContext, LlmProvider } from './llm/types'
import { createDemoProvider } from './model3d/demo/index'
import { createHunyuanProvider } from './model3d/hunyuan/index'
import { MESHY_BASE_URL } from './model3d/meshy/catalog'
import { createMeshyProvider } from './model3d/meshy/index'
import { createTripoProvider } from './model3d/tripo/index'
import type { Model3dProvider, ProviderCache, ProviderContext } from './model3d/types'

export interface ProviderRegistryDeps {
  settings: Pick<SettingsStore, 'get'>
  secrets: Pick<SecretStore, 'get' | 'status' | 'setMeta' | 'onChanged'>
  net: Pick<Net, 'fetch' | 'fetchOnce' | 'keepOnHost' | 'download' | 'resolveProxy'>
  db: Db
  log: Logger
  clock: Clock
  paths: Pick<AppPaths, 'temp' | 'resources'>
  localInputRoots: () => readonly string[]
  appVersion: string
  adapters?: { model3d?: readonly Model3dProvider[]; image?: readonly ImageProvider[]; llm?: readonly LlmProvider[] }
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'provider-cache',
    sql:
      'CREATE TABLE provider_cache (' +
      'provider TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, expires_at INTEGER, ' +
      'PRIMARY KEY (provider, key)) WITHOUT ROWID'
  }
]

const LLM_SLOTS: Record<LlmProviderId, SecretSlot> = { anthropic: 'llm.anthropic', 'openai-compat': 'llm.openai-compat' }

function unknownProvider(family: string, id: string): AppFailure {
  return new AppFailure(appError('unsupported', `Unknown ${family} provider "${id}"`, { messageZh: `未知的服务商：${id}`, messageJa: `不明なプロバイダーです：${id}` }))
}

function isSecretSlot(value: string): value is SecretSlot {
  return SECRET_SLOTS.some((s) => s.slot === value)
}

function trimBase(url: string | null | undefined): string | null {
  const text = url?.trim().replace(/\/+$/, '')
  return text ? text : null
}

export function createProviderRegistry(deps: ProviderRegistryDeps): ProviderRegistry {
  const log = deps.log.child('providers')
  const { clock, db } = deps

  // stored keys are masked in answers and errors (secrets/scrub.ts)
  const model3dAdapters = new Map<Model3dProviderId, Model3dProvider>()
  for (const adapter of deps.adapters?.model3d ?? [createTripoProvider(), createMeshyProvider({ baseUrl: () => settingsOf(deps.settings.get(), 'meshy').baseUrl ?? null }), createHunyuanProvider(), createDemoProvider()]) {
    model3dAdapters.set(adapter.id, scrubbing(adapter))
  }
  const imageAdapters = new Map<ImageProviderId, ImageProvider>()
  for (const adapter of deps.adapters?.image ?? [createOpenAiCompatImageProvider(), createTripoImageProvider(), createGeminiImageProvider()]) {
    imageAdapters.set(adapter.id, scrubbing(adapter))
  }
  const llmAdapters = new Map<LlmProviderId, LlmProvider>()
  for (const adapter of deps.adapters?.llm ?? [createAnthropicProvider(), createOpenAiCompatLlmProvider()]) {
    llmAdapters.set(adapter.id, scrubbing(adapter))
  }

  // provider cache (SQLite)

  db.migrate('providers', MIGRATIONS)
  try {
    db.run('DELETE FROM provider_cache WHERE expires_at IS NOT NULL AND expires_at <= ?', clock.now())
  } catch (thrown) {
    log.warn('could not purge the provider cache', { error: thrown instanceof Error ? thrown.message : String(thrown) })
  }

  const cacheFor = (provider: string): ProviderCache => ({
    async get<T>(key: string): Promise<T | null> {
      const row = db.get<{ value: string; expires_at: number | bigint | null }>('SELECT value, expires_at FROM provider_cache WHERE provider = ? AND key = ?', provider, key)
      if (!row) return null
      if (row.expires_at !== null && Number(row.expires_at) <= clock.now()) {
        db.run('DELETE FROM provider_cache WHERE provider = ? AND key = ?', provider, key)
        return null
      }
      try {
        return JSON.parse(row.value) as T
      } catch {
        return null
      }
    },
    async set<T>(key: string, value: T, ttlMs?: number): Promise<void> {
      db.run(
        'INSERT INTO provider_cache (provider, key, value, expires_at) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT (provider, key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
        provider,
        key,
        JSON.stringify(value ?? null),
        ttlMs === undefined ? null : Math.round(clock.now() + ttlMs)
      )
    },
    async delete(key: string): Promise<void> {
      db.run('DELETE FROM provider_cache WHERE provider = ? AND key = ?', provider, key)
    }
  })

  let statuses: SecretStatus[] | null = null
  deps.secrets.onChanged((next) => {
    statuses = next
  })
  void deps.secrets
    .status()
    .then((first) => {
      statuses ??= first
    })
    .catch((thrown: unknown) => {
      log.warn('could not read the secret status', { error: thrown instanceof Error ? thrown.message : String(thrown) })
    })

  const secretReader: SecretReader = { get: (slot) => deps.secrets.get(slot) }

  const billedFetch: FetchLike = (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    return method === 'GET' || method === 'HEAD' ? deps.net.fetch(input, init) : deps.net.fetchOnce(input, init)
  }

  /** Origins on this PC or the local network that are configured for one service. */
  type Scope = () => readonly string[]
  const scopeOfModel3d =
    (id: Model3dProviderId): Scope =>
    () =>
      ownPrivateOrigins([deps.settings.get().model3d.providers[id]?.baseUrl])
  const scopeOfImage =
    (id: ImageProviderId): Scope =>
    () => {
      const settings = deps.settings.get()
      // Tripo's image API uses the address configured for Tripo
      return ownPrivateOrigins([id === 'openai-compat' ? settings.image.openaiCompat.baseUrl : id === 'gemini' ? settings.image.gemini.baseUrl : settings.model3d.providers.tripo?.baseUrl])
    }
  const scopeOfLlm =
    (id: LlmProviderId): Scope =>
    () => {
      const settings = deps.settings.get()
      return ownPrivateOrigins([id === 'anthropic' ? settings.llm.anthropic.baseUrl : settings.llm.openaiCompat.baseUrl])
    }

  const goesDirect = async (url: string): Promise<boolean> => {
    try {
      const route = await deps.net.resolveProxy(url)
      return route
        .split(';')
        .map((part) => part.trim().toUpperCase())
        .filter((part) => part !== '')
        .every((part) => part === 'DIRECT')
    } catch {
      return false
    }
  }

  const refusedFailure = (problem: EndpointProblem, url: string): AppFailure => {
    const text = endpointProblemText(problem, url)
    let host = '?'
    try {
      host = new URL(url).host
    } catch {
      // unknown
    }
    return new AppFailure(
      appError('validation', text.en, {
        messageZh: text.zh,
        messageJa: text.ja,
        retryable: false,
        details: { reason: 'endpoint_refused', problem, host, sent: false }
      })
    )
  }

  /** Checks the address before a request with a key leaves: https, or the service's own local origin. The key stays on that host. */
  const keyed =
    (send: FetchLike, scope: Scope): FetchLike =>
    async (input, init) => {
      const url = String(input)
      let problem = endpointProblem(url, deps.settings.get().network.plainHttpHosts, scope())
      if (problem === null && /^http:/i.test(url) && !(await goesDirect(url))) problem = 'plain_via_proxy'
      if (problem !== null) throw refusedFailure(problem, url)
      const release = deps.net.keepOnHost(url)
      try {
        return await send(input, init)
      } finally {
        release()
      }
    }
  const downloadFor =
    (scope: Scope): Net['download'] =>
    async (options) => {
      const settings = deps.settings.get()
      if (/^http:/i.test(options.url) && endpointProblem(options.url, settings.network.plainHttpHosts, scope()) === null && !(await goesDirect(options.url))) {
        throw refusedFailure('plain_via_proxy', options.url)
      }
      return deps.net.download({ ...options, plainHttpHosts: settings.network.plainHttpHosts, privateOrigins: scope() })
    }

  // helpers

  const model3d = (id: Model3dProviderId): Model3dProvider => {
    const adapter = model3dAdapters.get(id)
    if (!adapter) throw unknownProvider('3D', String(id))
    return adapter
  }
  const image = (id: ImageProviderId): ImageProvider => {
    const adapter = imageAdapters.get(id)
    if (!adapter) throw unknownProvider('image', String(id))
    return adapter
  }
  const llm = (id: LlmProviderId): LlmProvider => {
    const adapter = llmAdapters.get(id)
    if (!adapter) throw unknownProvider('LLM', String(id))
    return adapter
  }

  const regionSlot = (catalog: Model3dProviderCatalog): SecretSlot | null => {
    for (const mode of catalog.credentials) {
      for (const slot of mode.slots) {
        if (SECRET_SLOTS.find((s) => s.slot === slot)?.hasRegion) return slot
      }
    }
    return null
  }

  const statusOfSlot = (list: readonly SecretStatus[] | null, slot: SecretSlot | null): SecretStatus | null =>
    slot === null ? null : (list?.find((s) => s.slot === slot) ?? null)

  /** The user's choice, else the region remembered with the key; null = not known yet. */
  const effectiveRegion = (catalog: Model3dProviderCatalog, settings: Model3dProviderSettings, list: readonly SecretStatus[] | null): string | null => {
    if (catalog.regions.length === 0) return null
    if (settings.region !== 'auto' && catalog.regions.some((r) => r.id === settings.region)) return settings.region
    const bound = catalog.credentials.find((mode) => mode.region !== undefined && mode.slots.length > 0 && mode.slots.every((slot) => statusOfSlot(list, slot)?.present ?? false))
    if (bound?.region !== undefined && catalog.regions.some((r) => r.id === bound.region)) return bound.region
    const remembered = statusOfSlot(list, regionSlot(catalog))?.region ?? null
    return remembered !== null && catalog.regions.some((r) => r.id === remembered) ? remembered : null
  }

  /** Slot of the key in use: the one bound to the effective region, else a stored key of that region, else any stored key. */
  const keySlotOf = (catalog: Model3dProviderCatalog, settings: Model3dProviderSettings, list: readonly SecretStatus[] | null): SecretSlot | null => {
    const slots = catalog.credentials.flatMap((mode) => mode.slots)
    const present = slots.filter((slot) => statusOfSlot(list, slot)?.present ?? false)
    const region = effectiveRegion(catalog, settings, list)
    const bound = catalog.credentials.find((mode) => mode.region === region && mode.slots.every((slot) => present.includes(slot)))?.slots[0]
    return bound ?? present.find((slot) => statusOfSlot(list, slot)?.region === region) ?? present[0] ?? slots[0] ?? null
  }

  const baseUrlOf = (catalog: Model3dProviderCatalog, settings: Model3dProviderSettings, region: string | null): string | null => {
    const override = trimBase(settings.baseUrl)
    if (override) return override
    const entry = catalog.regions.find((r) => r.id === region) ?? catalog.regions[0]
    return entry ? entry.baseUrl : null
  }

  const settingsOf = (app: AppSettings, id: Model3dProviderId): Model3dProviderSettings =>
    app.model3d.providers[id] ?? { region: 'auto', baseUrl: null, defaultModel: null, poolLimits: {} }

  const context = (id: Model3dProviderId, signal: AbortSignal): ProviderContext => {
    const adapter = model3d(id)
    const catalog = adapter.catalog()
    const stored = settingsOf(deps.settings.get(), id)
    const region = effectiveRegion(catalog, stored, statuses)
    return {
      fetch: keyed(deps.net.fetch, scopeOfModel3d(id)),
      fetchOnce: keyed(deps.net.fetchOnce, scopeOfModel3d(id)),
      download: downloadFor(scopeOfModel3d(id)),
      secrets: secretReader,
      settings: { ...stored, region: region ?? stored.region },
      rememberRegion: async (probed, forSlot) => {
        const slot = forSlot ?? regionSlot(catalog)
        if (slot === null || !catalog.regions.some((r) => r.id === probed)) return
        await deps.secrets.setMeta(slot, { region: probed })
      },
      cache: cacheFor(id),
      log: log.child(id),
      signal,
      clock,
      localInputRoots: deps.localInputRoots(),
      resourcesDir: deps.paths.resources,
      appVersion: deps.appVersion
    }
  }

  const tripoEndpoint = (): { region: string; baseUrl: string; slot?: SecretSlot } | null => {
    const tripo = model3dAdapters.get('tripo')
    if (!tripo) return null
    const catalog = tripo.catalog()
    const stored = settingsOf(deps.settings.get(), 'tripo')
    const slot = keySlotOf(catalog, stored, statuses)
    if (statuses !== null && !statusOfSlot(statuses, slot)?.present) return null
    const region = effectiveRegion(catalog, stored, statuses)
    const override = trimBase(stored.baseUrl)
    if (override !== null) return { region: 'custom', baseUrl: override, ...(slot ? { slot } : {}) }
    if (region === null) return null
    const baseUrl = baseUrlOf(catalog, stored, region)
    return baseUrl !== null ? { region, baseUrl, ...(slot ? { slot } : {}) } : null
  }

  const imageContext = (id: ImageProviderId, signal: AbortSignal): ImageProviderContext => {
    image(id)
    return {
      fetch: keyed(billedFetch, scopeOfImage(id)),
      download: downloadFor(scopeOfImage(id)),
      secrets: secretReader,
      settings: deps.settings.get().image,
      tripo: id === 'tripo-image' ? tripoEndpoint() : null,
      log: log.child(`image:${id}`),
      signal,
      clock,
      tempDir: path.join(deps.paths.temp, 'providers', `image-${id}`)
    }
  }

  const llmContext = (id: LlmProviderId, signal: AbortSignal): LlmContext => {
    llm(id)
    return { fetch: keyed(billedFetch, scopeOfLlm(id)), secrets: secretReader, settings: deps.settings.get().llm, log: log.child(`llm:${id}`), signal, clock }
  }

  const model3dStatus = (adapter: Model3dProvider, app: AppSettings, list: readonly SecretStatus[]): ProviderConfigStatus => {
    const catalog = adapter.catalog()
    const present = (slot: SecretSlot): boolean => list.find((s) => s.slot === slot)?.present ?? false
    const rejected = (slot: SecretSlot): boolean => list.find((s) => s.slot === slot)?.valid === false
    const satisfied = catalog.credentials.filter((mode) => mode.slots.every(present))
    const stored = settingsOf(app, adapter.id)
    const region = effectiveRegion(catalog, stored, list)

    let ops: CloudOp[] = []
    let models: string[] | null = []
    if (satisfied.some((mode) => mode.ops === null)) ops = [...catalog.ops]
    else {
      const reach = new Set(satisfied.flatMap((mode) => mode.ops ?? []))
      ops = catalog.ops.filter((op) => reach.has(op))
    }
    if (satisfied.some((mode) => mode.models === null)) models = null
    else {
      const reach = new Set(satisfied.flatMap((mode) => mode.models ?? []))
      models = catalog.models.map((m) => m.id).filter((m) => reach.has(m))
    }

    const primary = statusOfSlot(list, keySlotOf(catalog, stored, list))
    return {
      ref: { family: 'model3d', id: adapter.id },
      label: catalog.label,
      configured: satisfied.length > 0,
      keyRejected: satisfied.length > 0 && satisfied.every((mode) => mode.slots.some(rejected)),
      credentials: satisfied.map((mode) => mode.id),
      ops,
      models,
      keyHint: primary?.hint ?? null,
      region,
      // Meshy has no regions
      baseUrl: baseUrlOf(catalog, stored, region) ?? (adapter.id === 'meshy' ? MESHY_BASE_URL : null)
    }
  }

  const imageStatus = (adapter: ImageProvider, app: AppSettings, list: readonly SecretStatus[]): ProviderConfigStatus => {
    const catalog: ImageProviderCatalog = adapter.catalog()
    let slot = isSecretSlot(catalog.secretSlot) ? catalog.secretSlot : null
    let baseUrl: string | null = null
    let region: string | null = null
    let complete = true
    if (adapter.id === 'openai-compat') {
      baseUrl = trimBase(app.image.openaiCompat.baseUrl)
      complete = baseUrl !== null && app.image.openaiCompat.model.trim() !== ''
    } else if (adapter.id === 'gemini') {
      baseUrl = trimBase(app.image.gemini.baseUrl) ?? trimBase(catalog.profiles[0]?.baseUrl)
    } else {
      const tripo = model3dAdapters.get('tripo')
      if (tripo) {
        const stored = settingsOf(app, 'tripo')
        region = effectiveRegion(tripo.catalog(), stored, list)
        baseUrl = baseUrlOf(tripo.catalog(), stored, region)
        slot = keySlotOf(tripo.catalog(), stored, list)
      }
    }
    const key = statusOfSlot(list, slot)
    const present = key?.present ?? false
    return {
      ref: { family: 'image', id: adapter.id },
      label: catalog.label,
      configured: present && complete,
      keyRejected: key?.valid === false,
      credentials: [],
      ops: null,
      models: null,
      keyHint: key?.hint ?? null,
      region,
      baseUrl
    }
  }

  const llmStatus = (adapter: LlmProvider, app: AppSettings, list: readonly SecretStatus[]): ProviderConfigStatus => {
    const catalog = adapter.catalog()
    const key = statusOfSlot(list, LLM_SLOTS[adapter.id])
    const present = key?.present ?? false
    let baseUrl: string | null
    let complete = true
    // local runtimes such as Ollama need no key
    let keyOptional = false
    if (adapter.id === 'anthropic') {
      baseUrl = trimBase(app.llm.anthropic.baseUrl) ?? trimBase(catalog.profiles[0]?.baseUrl)
    } else {
      baseUrl = trimBase(app.llm.openaiCompat.baseUrl)
      complete = baseUrl !== null && app.llm.openaiCompat.model.trim() !== ''
      keyOptional = catalog.profiles.find((profile) => profile.id === app.llm.openaiCompat.profile)?.keyOptional === true
    }
    return {
      ref: { family: 'llm', id: adapter.id },
      label: catalog.label,
      configured: (present || keyOptional) && complete,
      keyRejected: key?.valid === false,
      credentials: [],
      ops: null,
      models: null,
      keyHint: key?.hint ?? null,
      region: null,
      baseUrl
    }
  }

  const inOrder = <Id extends string, A extends { id: Id }>(ids: readonly Id[], adapters: Map<Id, A>): A[] =>
    ids.flatMap((id) => {
      const adapter = adapters.get(id)
      return adapter ? [adapter] : []
    })

  return {
    model3d,
    image,
    llm,

    catalogs(): { model3d: Model3dProviderCatalog[]; image: ImageProviderCatalog[]; llm: LlmProviderCatalog[] } {
      return {
        model3d: inOrder(MODEL3D_PROVIDER_IDS, model3dAdapters).map((a) => a.catalog()),
        image: inOrder(IMAGE_PROVIDER_IDS, imageAdapters).map((a) => a.catalog()),
        llm: inOrder(LLM_PROVIDER_IDS, llmAdapters).map((a) => a.catalog())
      }
    },

    catalog(id: Model3dProviderId): Model3dProviderCatalog {
      return model3d(id).catalog()
    },

    async status(): Promise<ProviderConfigStatus[]> {
      const list = await deps.secrets.status()
      statuses = list
      const app = deps.settings.get()
      return [
        ...inOrder(MODEL3D_PROVIDER_IDS, model3dAdapters).map((a) => model3dStatus(a, app, list)),
        ...inOrder(IMAGE_PROVIDER_IDS, imageAdapters).map((a) => imageStatus(a, app, list)),
        ...inOrder(LLM_PROVIDER_IDS, llmAdapters).map((a) => llmStatus(a, app, list))
      ]
    },

    context,
    imageContext,
    llmContext
  }
}
