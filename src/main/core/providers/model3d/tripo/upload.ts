// Uploads local files for Tripo: multipart `POST /files` up to 60 MB, presign + PUT above, tokens cached by hash.
// A token can expire early (error 2019 when a task is created); the next attempt uploads the file again.

import { openAsBlob } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, failure } from '@shared/common'
import type { ProviderInputRef, ResolvedCloudRequest, ResolvedImageInput, ResolvedModelInput, TexturePrompt } from '@shared/domain/provider'
import type { ViewSlot } from '@shared/domain/image'
import { hashFile } from '@main/core/library/fsx'
import { isAbortError } from '../../../../net/errors'
import type { TransferProgress } from '../../../../net/types'
import { fail } from '../shared/errors'
import { urlWithoutQuery } from '../shared/files'
import { sendRead } from '../shared/http'
import type { LocalInputFile, ProviderContext } from '../types'
import { apiRead } from './client'
import type { TripoEndpoint } from './client'
import { IMAGE_MAX_BYTES, MODEL_MAX_BYTES, UPLOADS_PER_MINUTE, presignSchema, uploadSchema } from './wire'

/** Token lifetime is undocumented on V3 (24 h on V2). Also the `expiresAt` of the refs, which the job engine keeps. */
const TOKEN_CACHE_TTL_MS = 3600 * 1000
const TOKEN_MEMORY_MS = 2 * TOKEN_CACHE_TTL_MS
const UPLOAD_WINDOW_MS = 60_000
const UPLOAD_TIMEOUT_MS = 10 * 60_000

const IMAGE_EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

interface CachedToken {
  token: string
  uploadedAt: number
}

type TokenSource = Pick<LocalInputFile, 'path' | 'mime' | 'bytes' | 'sha256' | 'purpose'>

/** Lock so that two concurrent uploads do not take the same slot. */
export interface UploadGate {
  run<T>(task: () => Promise<T>): Promise<T>
}

export function createUploadGate(): UploadGate {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const result = tail.then(task)
      tail = result.catch(() => undefined)
      return result
    }
  }
}

function tokenCacheKey(ep: TripoEndpoint, sha256: string): string {
  return `upload:${ep.region}:${ep.keyFp}:${sha256}`
}

/** Keyed by the token alone: the file can be uploaded again to the other region. */
function sourceKey(token: string): string {
  return `upload-source:${token}`
}

function deadKey(ep: TripoEndpoint, token: string): string {
  return `upload-dead:${ep.region}:${ep.keyFp}:${token}`
}

function replacementKey(ep: TripoEndpoint, token: string): string {
  return `upload-replaced:${ep.region}:${ep.keyFp}:${token}`
}

function checkedExtension(file: LocalInputFile): string {
  if (file.purpose === 'image') {
    const ext = IMAGE_EXTENSION[file.mime]
    if (!ext) throw failure('invalid_input', `Tripo takes PNG, JPEG or WebP reference images only (got ${file.mime})`, 'Tripo 的参考图只支持 PNG / JPEG / WebP', 'Tripo の参考画像は PNG / JPEG / WebP のみ対応しています')
    if (file.bytes > IMAGE_MAX_BYTES) throw failure('invalid_input', 'The reference image is larger than 20 MB. Reduce it first', '参考图超过 20 MB，请先缩小', '参考画像が 20 MB を超えています。先に小さくしてください')
    return ext
  }
  if (file.bytes > MODEL_MAX_BYTES) throw failure('invalid_input', 'The model file exceeds 150 MB', '模型文件超过 150 MB', 'モデルファイルが 150 MB を超えています')
  return path.extname(file.path).slice(1).toLowerCase()
}

async function takeUploadSlot(ctx: ProviderContext, ep: TripoEndpoint, gate: UploadGate): Promise<void> {
  const key = `uploads:${ep.region}:${ep.keyFp}`
  await gate.run(async () => {
    for (;;) {
      const now = ctx.clock.now()
      const stored = (await ctx.cache.get<number[]>(key)) ?? []
      const stamps = (Array.isArray(stored) ? stored : []).filter((t) => typeof t === 'number' && t <= now && now - t < UPLOAD_WINDOW_MS)
      if (stamps.length < UPLOADS_PER_MINUTE) {
        stamps.push(now)
        await ctx.cache.set(key, stamps, 2 * UPLOAD_WINDOW_MS)
        return
      }
      const oldest = Math.min(...stamps)
      ctx.log.debug('tripo upload throttled', { waitMs: oldest + UPLOAD_WINDOW_MS - now })
      await ctx.clock.sleep(oldest + UPLOAD_WINDOW_MS - now + 50, ctx.signal)
    }
  })
}

async function uploadMultipart(ctx: ProviderContext, ep: TripoEndpoint, file: LocalInputFile, ext: string): Promise<string> {
  const blob = await openAsBlob(file.path, { type: file.mime })
  const form = new FormData()
  form.append('file', blob, `input.${ext}`)
  const { data } = await apiRead(ctx, ep, { method: 'POST', path: '/files', schema: uploadSchema, form, timeoutMs: UPLOAD_TIMEOUT_MS })
  return data.file_token
}

async function uploadViaPresign(ctx: ProviderContext, ep: TripoEndpoint, file: LocalInputFile, ext: string): Promise<string> {
  const { data } = await apiRead(ctx, ep, { method: 'POST', path: '/files/presign', schema: presignSchema, json: { format: ext } })
  const uploadUrl = data.upload_url ?? data.presigned_url
  if (!uploadUrl) {
    throw failure('provider', 'Tripo returned no upload URL', 'Tripo 没有返回上传地址', 'Tripo からアップロード先の URL が返されませんでした')
  }
  // The docs send octet-stream, the Java SDK the real type. A signature over the content type answers 403 to one.
  const put = async (contentType: string): Promise<number> => {
    const blob = await openAsBlob(file.path)
    const reply = await sendRead(ctx, {
      provider: 'tripo',
      url: uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: blob,
      timeoutMs: UPLOAD_TIMEOUT_MS
    })
    return reply.status
  }
  let status = await put('application/octet-stream')
  if (status === 403 && file.mime !== 'application/octet-stream') status = await put(file.mime)
  if (status < 200 || status >= 300) {
    ctx.log.warn('tripo presigned upload failed', { status, url: urlWithoutQuery(uploadUrl) })
    throw fail('tripo', 'provider', `Upload to Tripo storage failed (HTTP ${status})`, {
      messageZh: `上传到 Tripo 存储失败（HTTP ${status}）`,
      messageJa: `Tripo のストレージへのアップロードに失敗しました（HTTP ${status}）`,
      httpStatus: status,
      retryable: status >= 500 || status === 429
    })
  }
  return data.file_token
}

export async function prepareTripoInput(
  file: LocalInputFile,
  ctx: ProviderContext,
  ep: TripoEndpoint,
  gate: UploadGate,
  presignThresholdBytes: number,
  onProgress?: (p: TransferProgress) => void
): Promise<ProviderInputRef> {
  const ext = checkedExtension(file)
  const ref = (cached: CachedToken): ProviderInputRef => ({
    provider: 'tripo',
    kind: 'token',
    value: cached.token,
    mime: file.mime,
    bytes: file.bytes,
    sha256: file.sha256,
    expiresAt: new Date(cached.uploadedAt + TOKEN_CACHE_TTL_MS).toISOString(),
    region: ep.region
  })

  const cacheKey = tokenCacheKey(ep, file.sha256)
  const cached = await ctx.cache.get<CachedToken>(cacheKey)
  if (cached && typeof cached.token === 'string' && typeof cached.uploadedAt === 'number' && ctx.clock.now() - cached.uploadedAt < TOKEN_CACHE_TTL_MS) {
    onProgress?.({ done: file.bytes, total: file.bytes })
    return ref(cached)
  }

  await takeUploadSlot(ctx, ep, gate)
  onProgress?.({ done: 0, total: file.bytes })
  const token = file.bytes > presignThresholdBytes ? await uploadViaPresign(ctx, ep, file, ext) : await uploadMultipart(ctx, ep, file, ext)
  const entry: CachedToken = { token, uploadedAt: ctx.clock.now() }
  await ctx.cache.set(cacheKey, entry, TOKEN_CACHE_TTL_MS)
  const source: TokenSource = { path: file.path, mime: file.mime, bytes: file.bytes, sha256: file.sha256, purpose: file.purpose }
  await ctx.cache.set(sourceKey(token), source, TOKEN_MEMORY_MS)
  onProgress?.({ done: file.bytes, total: file.bytes })
  return ref(entry)
}

type TokenInput = { kind: 'provider'; ref: ProviderInputRef }

function isTokenInput(input: ResolvedImageInput | ResolvedModelInput | null | undefined): input is TokenInput {
  return input !== null && input !== undefined && input.kind === 'provider' && input.ref.kind === 'token'
}

function tokenInputs(request: ResolvedCloudRequest): TokenInput[] {
  const found: TokenInput[] = []
  const visit = (input: ResolvedImageInput | ResolvedModelInput | null | undefined): void => {
    if (isTokenInput(input)) found.push(input)
  }
  switch (request.op) {
    case 'text_to_3d':
      break
    case 'image_to_3d':
      visit(request.image)
      break
    case 'multiview_to_3d':
      Object.values(request.views).forEach(visit)
      break
    case 'texture':
      visit(request.source)
      if (request.prompt.kind === 'text') visit(request.prompt.styleImage)
      else if (request.prompt.kind === 'image') visit(request.prompt.image)
      else if (request.prompt.kind === 'multiview') Object.values(request.prompt.views).forEach(visit)
      break
    default:
      visit(request.source)
  }
  return found
}

/** Drops tokens Tripo rejected (2019, or 1004 naming a file) and marks them as expired. */
export async function forgetUploads(ctx: Pick<ProviderContext, 'cache'>, ep: TripoEndpoint, request: ResolvedCloudRequest): Promise<void> {
  for (const { ref } of tokenInputs(request)) {
    if (ref.sha256) await ctx.cache.delete(tokenCacheKey(ep, ref.sha256))
    await ctx.cache.set(deadKey(ep, ref.value), true, TOKEN_MEMORY_MS)
  }
}

function deadTokenFailure(cause?: unknown): AppFailure {
  return fail('tripo', 'expired', 'A file uploaded to Tripo has expired and could not be uploaded again. Choose the file again.', {
    messageZh: '上传到 Tripo 的文件已失效，无法重新上传。请重新选择文件。',
    messageJa: 'Tripo にアップロードしたファイルの期限が切れ、再アップロードできませんでした。ファイルを選び直してください。',
    code: '2019',
    cause
  })
}

/** Uploads files again whose token expired or belongs to the other region (Tripo answers 1004 for those). */
export async function replaceDeadTokens(
  request: ResolvedCloudRequest,
  ctx: ProviderContext,
  ep: TripoEndpoint,
  upload: (file: LocalInputFile) => Promise<ProviderInputRef>
): Promise<ResolvedCloudRequest> {
  const fresh = new Map<string, ProviderInputRef>()
  for (const { ref } of tokenInputs(request)) {
    if (fresh.has(ref.value)) continue
    const foreign = typeof ref.region === 'string' && ref.region !== ep.region
    if (!foreign && (await ctx.cache.get<boolean>(deadKey(ep, ref.value))) !== true) continue
    const source = await ctx.cache.get<TokenSource>(sourceKey(ref.value))
    if (!source || typeof source.path !== 'string') throw deadTokenFailure()
    try {
      const info = await stat(source.path)
      if (info.size !== source.bytes || (await hashFile(source.path)).sha256 !== source.sha256) throw deadTokenFailure()
    } catch (thrown) {
      if (thrown instanceof AppFailure) throw thrown
      throw deadTokenFailure(thrown)
    }
    let replacement: ProviderInputRef
    try {
      replacement = await upload(source)
    } catch (thrown) {
      if (isAbortError(thrown) || thrown instanceof AppFailure) throw thrown
      throw deadTokenFailure(thrown)
    }
    ctx.log.info('tripo input uploaded again, token expired', { purpose: source.purpose, bytes: source.bytes })
    await ctx.cache.set(replacementKey(ep, ref.value), replacement.value, TOKEN_MEMORY_MS)
    fresh.set(ref.value, replacement)
  }
  return withTokens(request, fresh)
}

export async function withRecordedReplacements(request: ResolvedCloudRequest, ctx: Pick<ProviderContext, 'cache'>, ep: TripoEndpoint): Promise<ResolvedCloudRequest> {
  const fresh = new Map<string, ProviderInputRef>()
  for (const { ref } of tokenInputs(request)) {
    const replacement = await ctx.cache.get<string>(replacementKey(ep, ref.value))
    if (typeof replacement === 'string' && replacement !== '') fresh.set(ref.value, { ...ref, value: replacement })
  }
  return withTokens(request, fresh)
}

function withTokens(request: ResolvedCloudRequest, fresh: ReadonlyMap<string, ProviderInputRef>): ResolvedCloudRequest {
  if (fresh.size === 0) return request
  const image = <T extends ResolvedImageInput | ResolvedModelInput>(input: T): T => {
    if (!isTokenInput(input)) return input
    const replacement = fresh.get(input.ref.value)
    return replacement ? { ...input, ref: replacement } : input
  }
  const views = (set: Partial<Record<ViewSlot, ResolvedImageInput>>): Partial<Record<ViewSlot, ResolvedImageInput>> => {
    const out: Partial<Record<ViewSlot, ResolvedImageInput>> = {}
    for (const [slot, input] of Object.entries(set) as Array<[ViewSlot, ResolvedImageInput]>) out[slot] = image(input)
    return out
  }
  const prompt = (p: TexturePrompt<ResolvedImageInput>): TexturePrompt<ResolvedImageInput> => {
    if (p.kind === 'text') return { ...p, styleImage: p.styleImage === null ? null : image(p.styleImage) }
    if (p.kind === 'image') return { ...p, image: image(p.image) }
    if (p.kind === 'multiview') return { ...p, views: views(p.views) }
    return p
  }
  switch (request.op) {
    case 'text_to_3d':
      return request
    case 'image_to_3d':
      return { ...request, image: image(request.image) }
    case 'multiview_to_3d':
      return { ...request, views: views(request.views) }
    case 'texture':
      return { ...request, source: image(request.source), prompt: prompt(request.prompt) }
    default:
      return { ...request, source: image(request.source) }
  }
}
