import path from 'node:path'
import type { Logger } from '@shared/common'
import { SECRET_SLOTS } from '@shared/domain/settings'
import type { AppSettings, Model3dProviderSettings, SecretSlot, SecretStatus } from '@shared/domain/settings'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { createProviderRegistry } from '@main/core/providers/registry'
import type { ProviderRegistryDeps } from '@main/core/providers/registry'
import type { FetchLike } from '@main/net/types'
import type { SecretMeta, SecretStore } from '@main/secrets/types'
import type { ProviderRegistry } from '@main/services'
import { fakeClock, fakeDownloader, memoryLogger, tempDir } from '../providers-tripo/helpers'
import type { FakeClock, LogLine } from '../providers-tripo/helpers'

export interface FakeSecrets extends SecretStore {
  values: Map<SecretSlot, string>
  meta: Map<SecretSlot, SecretMeta & { updatedAt: string }>
}

export function fakeSecrets(clock: FakeClock, initial: Partial<Record<SecretSlot, string>> = {}): FakeSecrets {
  const values = new Map<SecretSlot, string>()
  const meta = new Map<SecretSlot, SecretMeta & { updatedAt: string }>()
  const listeners = new Set<(status: SecretStatus[]) => void>()
  const statusOf = (slot: SecretSlot): SecretStatus => {
    const value = values.get(slot)
    const m = meta.get(slot)
    return {
      slot,
      present: value !== undefined,
      hint: value === undefined ? null : value.slice(-4),
      updatedAt: m?.updatedAt ?? null,
      valid: m?.valid ?? null,
      lastTestedAt: m?.lastTestedAt ?? null,
      region: m?.region ?? null,
      needsReentry: false
    }
  }
  const all = (): SecretStatus[] => SECRET_SLOTS.map((s) => statusOf(s.slot))
  const notify = (): void => {
    for (const listener of listeners) listener(all())
  }
  const store: FakeSecrets = {
    values,
    meta,
    get: async (slot) => values.get(slot) ?? null,
    set: async (slot, value) => {
      values.set(slot, value)
      meta.set(slot, { valid: null, lastTestedAt: null, region: null, updatedAt: new Date(clock.now()).toISOString() })
      notify()
      return statusOf(slot)
    },
    delete: async (slot) => {
      values.delete(slot)
      meta.delete(slot)
      notify()
    },
    setMeta: async (slot, patch) => {
      const current = meta.get(slot) ?? { valid: null, lastTestedAt: null, region: null, updatedAt: new Date(clock.now()).toISOString() }
      meta.set(slot, { ...current, ...patch })
      notify()
      return statusOf(slot)
    },
    status: async () => all(),
    statusOf: async (slot) => statusOf(slot),
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  for (const [slot, value] of Object.entries(initial) as Array<[SecretSlot, string]>) {
    values.set(slot, value)
    meta.set(slot, { valid: null, lastTestedAt: null, region: null, updatedAt: new Date(clock.now()).toISOString() })
  }
  return store
}

const providerDefaults = (): Model3dProviderSettings => ({ region: 'auto', baseUrl: null, defaultModel: null, poolLimits: {} })

export function fakeSettings(): { get(): AppSettings; value: Pick<AppSettings, 'network' | 'model3d' | 'image' | 'llm'> } {
  const value: Pick<AppSettings, 'network' | 'model3d' | 'image' | 'llm'> = {
    network: { plainHttpHosts: [] },
    model3d: {
      defaultProvider: 'tripo',
      providers: { tripo: providerDefaults(), meshy: providerDefaults(), hunyuan: providerDefaults(), demo: providerDefaults() }
    },
    image: {
      defaultProvider: null,
      openaiCompat: { dialect: 'ark', baseUrl: '', model: '' },
      tripoImage: { model: 'seedream_v5' },
      gemini: { baseUrl: null, model: 'gemini-image' }
    },
    llm: {
      defaultProvider: null,
      anthropic: { baseUrl: null, model: 'claude-opus-5-5' },
      openaiCompat: { profile: 'custom', baseUrl: '', model: '', visionModel: null, unlisted: { vision: false, structured: 'json_object' } }
    }
  }
  return { value, get: () => value as AppSettings }
}

export interface Harness {
  registry: ProviderRegistry
  clock: FakeClock
  secrets: FakeSecrets
  settings: ReturnType<typeof fakeSettings>
  log: LogLine[]
  /** `METHOD host/path` of the `net.fetchOnce` requests. */
  once: string[]
  paths: { temp: string; resources: string }
  deps: ProviderRegistryDeps
}

export interface HarnessOptions {
  fetch?: FetchLike
  secrets?: Partial<Record<SecretSlot, string>>
  adapters?: ProviderRegistryDeps['adapters']
  db?: Db
  clock?: FakeClock
}

const openDbs: Db[] = []

export function closeDbs(): void {
  for (const db of openDbs.splice(0)) db.close()
}

export function makeHarness(options: HarnessOptions = {}): Harness {
  const clock = options.clock ?? fakeClock()
  const secrets = fakeSecrets(clock, options.secrets)
  const settings = fakeSettings()
  const log: LogLine[] = []
  const logger: Logger = memoryLogger(log)
  const db = options.db ?? openDb(':memory:')
  if (!options.db) openDbs.push(db)
  const fetch: FetchLike =
    options.fetch ??
    (async () => {
      throw new Error('no network in this test')
    })
  const once: string[] = []
  const fetchOnce: FetchLike = (input, init) => {
    const url = new URL(String(input))
    once.push(`${(init?.method ?? 'GET').toUpperCase()} ${url.host}${url.pathname}`)
    return fetch(input, init)
  }
  const paths = { temp: path.join(tempDir('m3d-reg-'), 'temp'), resources: tempDir('m3d-reg-res-') }
  const deps: ProviderRegistryDeps = {
    settings,
    secrets,
    net: { fetch, fetchOnce, keepOnHost: () => () => {}, download: fakeDownloader(fetch), resolveProxy: async () => 'DIRECT' },
    db,
    log: logger,
    clock,
    paths,
    localInputRoots: () => [],
    appVersion: '9.9.9-test',
    adapters: options.adapters
  }
  const registry = createProviderRegistry(deps)
  return { registry, clock, secrets, settings, log, once, paths, deps }
}

