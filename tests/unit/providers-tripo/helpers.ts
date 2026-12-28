import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { AppFailure, appError } from '@shared/common'
import type { Clock, Logger } from '@shared/common'
import type { GenerationParams, ProviderInputRef, TaskHandle } from '@shared/domain/provider'
import type { Model3dProviderSettings, SecretSlot } from '@shared/domain/settings'
import type { LocalInputFile, ProviderCache, ProviderContext } from '@main/core/providers/model3d/types'
import type { DownloadOptions, DownloadResult, FetchLike } from '@main/net/types'

export interface FakeClock extends Clock {
  advance(ms: number): void
  set(ms: number): void
}

/** `sleep` returns at once and moves the time forward. */
export function fakeClock(startMs = Date.UTC(2026, 9, 4, 9, 0, 0)): FakeClock {
  let now = startMs
  return {
    now: () => now,
    advance: (ms) => {
      now += ms
    },
    set: (ms) => {
      now = ms
    },
    sleep: async (ms, signal) => {
      if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' })
      now += ms
    }
  }
}

function memoryCache(clock: Clock): ProviderCache {
  const entries = new Map<string, { value: unknown; expiresAt: number | null }>()
  return {
    async get<T>(key: string): Promise<T | null> {
      const hit = entries.get(key)
      if (!hit) return null
      if (hit.expiresAt !== null && hit.expiresAt <= clock.now()) {
        entries.delete(key)
        return null
      }
      return structuredClone(hit.value) as T
    },
    async set<T>(key: string, value: T, ttlMs?: number): Promise<void> {
      entries.set(key, { value: structuredClone(value), expiresAt: ttlMs === undefined ? null : clock.now() + ttlMs })
    },
    async delete(key: string): Promise<void> {
      entries.delete(key)
    }
  }
}

export interface LogLine {
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  data: unknown
}

export function memoryLogger(lines: LogLine[] = []): Logger & { lines: LogLine[] } {
  const logger: Logger & { lines: LogLine[] } = {
    lines,
    debug: (message, data) => void lines.push({ level: 'debug', message, data }),
    info: (message, data) => void lines.push({ level: 'info', message, data }),
    warn: (message, data) => void lines.push({ level: 'warn', message, data }),
    error: (message, data) => void lines.push({ level: 'error', message, data }),
    child: () => logger
  }
  return logger
}

/** Like `Net.download`: plain GET, one `refreshUrl` round on 401 / 403 / 404. */
export function fakeDownloader(fetch: FetchLike, calls: DownloadOptions[] = []): (options: DownloadOptions) => Promise<DownloadResult> {
  return async (options) => {
    calls.push(options)
    let url = options.url
    for (let round = 0; ; round++) {
      const res = await fetch(url, { signal: options.signal })
      if ((res.status === 401 || res.status === 403 || res.status === 404) && options.refreshUrl && round === 0) {
        url = await options.refreshUrl()
        continue
      }
      if (!res.ok) {
        throw new AppFailure(appError(res.status === 403 || res.status === 404 ? 'expired' : 'network', `download failed: HTTP ${res.status}`))
      }
      const bytes = new Uint8Array(await res.arrayBuffer())
      writeFileSync(options.dest, bytes)
      options.onProgress?.({ done: bytes.length, total: bytes.length })
      const name = new URL(url).pathname.split('/').pop() ?? ''
      const dot = name.lastIndexOf('.')
      return {
        path: options.dest,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        urlExtension: dot > 0 ? name.slice(dot + 1).toLowerCase() : null
      }
    }
  }
}

const tempDirs: string[] = []

export function tempDir(prefix = 'm3d-prov-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
}

export interface TestContext {
  ctx: ProviderContext
  clock: FakeClock
  log: LogLine[]
  abort: AbortController
  downloads: DownloadOptions[]
}

export interface ContextOptions {
  fetch: FetchLike
  key?: string | null
  /** Added to `key`, which goes into the `tripo` (China) slot. */
  secrets?: Partial<Record<SecretSlot, string>>
  settings?: Partial<Model3dProviderSettings>
  resourcesDir?: string
}

export function makeContext(options: ContextOptions): TestContext {
  const clock = fakeClock()
  const log: LogLine[] = []
  const abort = new AbortController()
  const downloads: DownloadOptions[] = []
  const secrets: Partial<Record<SecretSlot, string>> = { ...options.secrets }
  if (options.key !== null) secrets.tripo = options.key ?? 'tsk_cn_test'
  const ctx: ProviderContext = {
    fetch: options.fetch,
    fetchOnce: options.fetch,
    download: fakeDownloader(options.fetch, downloads),
    secrets: { get: async (slot) => secrets[slot] ?? null },
    settings: { region: 'cn', baseUrl: null, defaultModel: null, poolLimits: {}, ...options.settings },
    rememberRegion: async () => {},
    cache: memoryCache(clock),
    log: memoryLogger(log),
    signal: abort.signal,
    clock,
    localInputRoots: [],
    resourcesDir: options.resourcesDir ?? tempDir('m3d-prov-res-'),
    appVersion: '0.1.0-test'
  }
  return { ctx, clock, log, abort, downloads }
}

/** Smallest thing that sniffs as a GLB. */
export function glbBytes(payload = 'demo'): Uint8Array {
  return new Uint8Array([...Buffer.from('glTF'), 2, 0, 0, 0, ...Buffer.from(payload)])
}

export function fbxBytes(): Uint8Array {
  return new Uint8Array([...Buffer.from('Kaydara FBX Binary  '), 0, 0x1a, 0, 1, 2, 3])
}

export function pngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
}

export function zipBytes(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(files)
}

export function localFile(name: string, bytes: Uint8Array, mime: string, purpose: LocalInputFile['purpose'] = 'image'): LocalInputFile {
  const dir = tempDir('m3d-prov-in-')
  const file = path.join(dir, name)
  writeFileSync(file, bytes)
  return { path: file, mime, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), purpose }
}

export function tokenRef(): ProviderInputRef {
  return { provider: 'tripo', kind: 'token', value: 'file_11111111-2222-3333-4444-555555555555', mime: 'image/png', bytes: 1000, sha256: 'a'.repeat(64), expiresAt: null }
}

export function params(overrides: Partial<GenerationParams> = {}): GenerationParams {
  return {
    model: 'v3.1-20260211',
    texture: true,
    pbr: true,
    textureQuality: 'standard',
    geometryQuality: 'standard',
    targetFaces: null,
    topology: 'triangle',
    lowPoly: false,
    parts: false,
    pose: null,
    autoSize: false,
    delight: null,
    enhanceInput: null,
    seed: null,
    textureSeed: null,
    alsoFormats: [],
    extra: {},
    ...overrides
  }
}

export function tripoHandle(op: TaskHandle['op'], taskId: string, data: TaskHandle['data'] = {}, region = 'cn'): TaskHandle {
  return { provider: 'tripo', op, taskId, region, expiresAt: null, data: { strikes: 0, lastStatus: 'queued', stage: null, ...data } }
}
