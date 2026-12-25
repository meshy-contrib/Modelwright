// Fakes for the image adapters: a recording fetch that reads multipart bodies, a `download` serving bytes per URL,
// real image bytes made with sharp.

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { AppFailure, appError } from '@shared/common'
import type { Clock, ImageId, Logger } from '@shared/common'
import type { ConceptEditRequest, ConceptGenerateRequest, ImageMime } from '@shared/domain/image'
import type { ImageSettings } from '@shared/domain/settings'
import { findImageModel } from '@main/core/providers/image'
import { GEMINI_IMAGE_CATALOG } from '@main/core/providers/image/gemini/catalog'
import { OPENAI_COMPAT_IMAGE_CATALOG } from '@main/core/providers/image/openai-compat/catalog'
import { TRIPO_IMAGE_CATALOG } from '@main/core/providers/image/tripo-image/catalog'
import type { ImageProviderContext, ImageRunRequest, ResolvedImageRef } from '@main/core/providers/image/types'
import type { DownloadOptions, DownloadResult, FetchLike } from '@main/net/types'

export interface FormPart {
  name: string
  filename: string | null
  contentType: string | null
  value: string
  bytes: number
}

export interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  json: Record<string, unknown> | null
  form: FormPart[] | null
  signal: AbortSignal | null
}

export type Reply = Response | Error | ((call: RecordedCall) => Response | Promise<Response>)

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(init?.headers).forEach((value, key) => {
    out[key.toLowerCase()] = value
  })
  return out
}

/** latin1 keeps the byte offsets intact. */
function parseMultipart(body: Uint8Array, contentType: string): FormPart[] {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1]
  if (!boundary) throw new Error('multipart body without a boundary')
  const text = Buffer.from(body).toString('latin1')
  const parts: FormPart[] = []
  for (const chunk of text.split(`--${boundary}`)) {
    if (chunk === '' || chunk.startsWith('--')) continue
    const [rawHeaders, ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n')
    const content = rest.join('\r\n\r\n').replace(/\r\n$/, '')
    const name = /name="([^"]*)"/.exec(rawHeaders ?? '')?.[1] ?? ''
    const filename = /filename="([^"]*)"/.exec(rawHeaders ?? '')?.[1] ?? null
    const type = /Content-Type: (.+)/i.exec(rawHeaders ?? '')?.[1]?.trim() ?? null
    parts.push({ name, filename, contentType: type, value: filename === null ? Buffer.from(content, 'latin1').toString('utf8') : '', bytes: content.length })
  }
  return parts
}

/** Answers from a queue, the last reply repeats. */
export function scriptedFetch(replies: Reply[]): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  let next = 0
  const fetch: FetchLike = async (input, init) => {
    const headers = headersOf(init)
    let json: Record<string, unknown> | null = null
    let form: FormPart[] | null = null
    if (typeof init?.body === 'string') {
      try {
        json = JSON.parse(init.body) as Record<string, unknown>
      } catch {
        json = null
      }
    } else if (init?.body instanceof Uint8Array) {
      form = parseMultipart(init.body, headers['content-type'] ?? '')
    }
    const call: RecordedCall = { url: String(input), method: init?.method ?? 'GET', headers, json, form, signal: init?.signal ?? null }
    calls.push(call)
    if (call.signal?.aborted) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
    const reply = replies[Math.min(next, replies.length - 1)]
    next++
    if (reply === undefined) throw new Error('scriptedFetch: no reply scripted')
    if (reply instanceof Error) throw reply
    return typeof reply === 'function' ? reply(call) : reply.clone()
  }
  return { fetch, calls }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

export const silentLog: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silentLog
  }
}

export function fakeClock(start = 1_790_000_000_000): Clock {
  let now = start
  return {
    now: () => now,
    async sleep(ms: number, signal?: AbortSignal) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      now += ms
    }
  }
}

export async function makeImage(options: { width?: number; height?: number; alpha?: boolean; format?: 'png' | 'jpeg' | 'webp' | 'gif' } = {}): Promise<Buffer> {
  const { width = 64, height = 64, alpha = false, format = 'png' } = options
  const image = sharp({
    create: { width, height, channels: alpha ? 4 : 3, background: alpha ? { r: 200, g: 60, b: 60, alpha: 0.5 } : { r: 200, g: 60, b: 60 } }
  })
  if (format === 'jpeg') return image.jpeg().toBuffer()
  if (format === 'webp') return image.webp().toBuffer()
  if (format === 'gif') return image.gif().toBuffer()
  return image.png().toBuffer()
}

export async function scratch(): Promise<{ dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'modelwright-img-test-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export function fakeDownloads(files: Record<string, Uint8Array>): {
  download(options: DownloadOptions): Promise<DownloadResult>
  requests: DownloadOptions[]
} {
  const requests: DownloadOptions[] = []
  return {
    requests,
    async download(options) {
      requests.push(options)
      if (options.signal?.aborted) throw new AppFailure(appError('cancelled', 'Cancelled'))
      const bytes = files[options.url]
      if (!bytes) throw new AppFailure(appError('expired', `no fake file for ${options.url}`))
      await writeFile(options.dest, bytes)
      return { path: options.dest, bytes: bytes.byteLength, sha256: 'fake', urlExtension: null }
    }
  }
}

export const DEFAULT_IMAGE_SETTINGS: ImageSettings = {
  defaultProvider: 'openai-compat',
  openaiCompat: { dialect: 'ark', baseUrl: '', model: 'doubao-seedream-5-0-pro-260628' },
  tripoImage: { model: 'seedream_v5' },
  gemini: { baseUrl: null, model: 'gemini-3.1-flash-image' }
}

export function imageContext(options: {
  fetch: FetchLike
  tempDir: string
  download?: (o: DownloadOptions) => Promise<DownloadResult>
  settings?: Partial<ImageSettings>
  keys?: Record<string, string>
  signal?: AbortSignal
  clock?: Clock
}): ImageProviderContext {
  const keys = options.keys ?? { 'image.openai-compat': 'sk-image-key', 'image.gemini': 'gm-key', tripo: 'tsk_test_key' }
  return {
    fetch: options.fetch,
    download: options.download ?? fakeDownloads({}).download,
    secrets: { get: async (slot) => keys[slot] ?? null },
    settings: { ...DEFAULT_IMAGE_SETTINGS, ...options.settings },
    tripo: { region: 'cn', baseUrl: 'https://openapi.tripo3d.com/v3' },
    log: silentLog,
    signal: options.signal ?? new AbortController().signal,
    clock: options.clock ?? fakeClock(),
    tempDir: options.tempDir
  }
}

const BASE_REQUEST = {
  requestId: 'req-1',
  aspectRatio: '1:1',
  resolutionTier: '1K',
  background: 'opaque',
  count: 1,
  seed: null,
  quality: 'standard',
  assetType: null,
  style: null
} as const

export function generateRequest(overrides: Partial<ConceptGenerateRequest> = {}): ConceptGenerateRequest {
  return {
    ...BASE_REQUEST,
    task: 'generate',
    provider: 'openai-compat',
    model: 'doubao-seedream-5-0-pro-260628',
    prompt: '一把矮人战锤',
    negativePrompt: null,
    ...overrides
  }
}

export function editRequest(overrides: Partial<ConceptEditRequest> = {}): ConceptEditRequest {
  return {
    ...BASE_REQUEST,
    task: 'edit',
    provider: 'openai-compat',
    model: 'doubao-seedream-5-0-pro-260628',
    template: 'clean_up',
    refs: [{ imageId: 'img_00000000000000000001' as ImageId, role: 'subject' }],
    prompt: '',
    negativePrompt: null,
    view: null,
    pose: null,
    ...overrides
  }
}

export async function makeRef(
  dir: string,
  name: string,
  options: { width?: number; height?: number; alpha?: boolean; format?: 'png' | 'jpeg' | 'webp'; role?: ResolvedImageRef['role'] } = {}
): Promise<ResolvedImageRef> {
  const format = options.format ?? 'png'
  const bytes = await makeImage({ ...options, format })
  const path = join(dir, name)
  await writeFile(path, bytes)
  const mime: ImageMime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp'
  return {
    imageId: `img_${name.replace(/[^a-z0-9]/g, '').padEnd(20, '0').slice(0, 20)}` as ImageId,
    path,
    mime,
    width: options.width ?? 64,
    height: options.height ?? 64,
    hasAlpha: options.alpha === true && format !== 'jpeg',
    bytes: bytes.byteLength,
    role: options.role ?? 'subject'
  }
}

const CATALOGS = { 'openai-compat': OPENAI_COMPAT_IMAGE_CATALOG, gemini: GEMINI_IMAGE_CATALOG, 'tripo-image': TRIPO_IMAGE_CATALOG }

export function runOf(request: ConceptGenerateRequest | ConceptEditRequest, refs: ResolvedImageRef[] = [], prompt?: string): ImageRunRequest {
  const model = findImageModel(CATALOGS[request.provider], request.model)!
  return { request, model, prompt: prompt ?? (request.prompt.length > 0 ? request.prompt : 'expanded template text'), negativePrompt: request.negativePrompt, refs }
}
