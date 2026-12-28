// Saves a provider result to disk right away: result URLs live from ten minutes to a day. The format comes from the
// magic bytes, and one full decode catches truncated downloads and 1×1 placeholders.

import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { AppFailure, appError, toAppError } from '@shared/common'
import type { ImageMime, ViewSlot } from '@shared/domain/image'
import { IMAGE_DOWNLOAD_MAX_BYTES } from '../../../../net/limits'
import { ioFailure } from '../../../library/errors'
import type { ImageProviderContext, ImageRunFile, ImageRunResult, Progress } from '../types'
import { extensionOf, sniffImage, storableMime } from './sniff'

const MIN_RESULT_EDGE_PX = 64

function notAnImage(provider: string, reason: string | null = null): AppFailure {
  return new AppFailure(
    appError('provider', `The provider returned a file that is not a readable image${reason ? ` (${reason})` : ''}`, {
      messageZh: `服务商返回的文件不是可读取的图片${reason ? `（${reason}）` : ''}`,
      messageJa: `プロバイダーから返されたファイルを画像として読み込めませんでした${reason ? `（${reason}）` : ''}`,
      retryable: true,
      provider: { provider, code: 'bad_image', httpStatus: null, requestId: null, message: reason }
    })
  )
}

/** Decodes the whole file, `metadata()` reads only the header. */
async function decodeFully(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  // the default `warning` also rejects PNGs with a harmless colour-profile warning
  const meta = await sharp(bytes, { failOn: 'error' }).metadata()
  await sharp(bytes, { failOn: 'error' }).resize(16, 16, { fit: 'inside' }).raw().toBuffer()
  return { width: meta.width, height: meta.height }
}

async function finalise(rawPath: string, outDir: string, stem: string, view: ViewSlot | null, provider: string): Promise<ImageRunFile> {
  try {
    let bytes: Uint8Array = await readFile(rawPath)
    const kind = sniffImage(bytes.subarray(0, 32))
    if (kind === null) throw notAnImage(provider)
    let mime: ImageMime | null = storableMime(kind)
    if (mime === null) {
      bytes = await sharp(bytes).png().toBuffer()
      mime = 'image/png'
    }

    let info: { width: number; height: number }
    try {
      info = await decodeFully(bytes)
    } catch {
      throw notAnImage(provider, 'the image data is incomplete or damaged')
    }
    if (Math.min(info.width, info.height) < MIN_RESULT_EDGE_PX) {
      throw notAnImage(provider, `${info.width}×${info.height} px is a placeholder, not an image`)
    }

    const finalPath = join(outDir, `${stem}.${extensionOf(mime)}`)
    if (storableMime(kind) === null) {
      await writeFile(finalPath, bytes)
      await rm(rawPath, { force: true })
    } else if (finalPath !== rawPath) {
      await rename(rawPath, finalPath)
    }
    return { path: finalPath, mime, view }
  } catch (thrown) {
    await rm(rawPath, { force: true })
    const failure = ioFailure(thrown, 'Saving the image')
    if (failure instanceof AppFailure) throw failure
    throw notAnImage(provider)
  }
}

export async function saveResultBytes(
  bytes: Uint8Array,
  outDir: string,
  stem: string,
  view: ViewSlot | null,
  provider: string
): Promise<ImageRunFile> {
  const raw = join(outDir, `${stem}.raw`)
  await writeFile(raw, bytes)
  return finalise(raw, outDir, stem, view, provider)
}

export async function saveResultUrl(
  url: string,
  outDir: string,
  stem: string,
  view: ViewSlot | null,
  provider: string,
  ctx: Pick<ImageProviderContext, 'download' | 'signal'>,
  refreshUrl?: () => Promise<string>
): Promise<ImageRunFile> {
  const raw = join(outDir, `${stem}.raw`)
  await ctx.download({ url, dest: raw, signal: ctx.signal, maxBytes: IMAGE_DOWNLOAD_MAX_BYTES, ...(refreshUrl ? { refreshUrl } : {}) })
  return finalise(raw, outDir, stem, view, provider)
}

export async function saveEachResult<T>(
  items: readonly T[],
  save: (item: T, index: number) => Promise<ImageRunFile>,
  provider: string,
  ctx: Pick<ImageProviderContext, 'log' | 'signal'>,
  onProgress?: Progress
): Promise<ImageRunResult> {
  const files: ImageRunFile[] = []
  let firstFailure: unknown = null
  let lost = 0
  for (const [index, item] of items.entries()) {
    onProgress?.({ stage: 'downloading', progress: Math.round((index / items.length) * 100) })
    try {
      files.push(await save(item, index))
    } catch (thrown) {
      if (ctx.signal.aborted || toAppError(thrown).kind === 'cancelled') throw thrown
      firstFailure ??= thrown
      lost++
    }
  }
  if (files.length === 0 && firstFailure !== null) throw firstFailure
  if (lost > 0) {
    const error = toAppError(firstFailure)
    ctx.log.warn(`${provider}: ${lost} of ${items.length} result images could not be saved`, {
      kind: error.kind,
      message: error.message
    })
  }
  return { files, lost }
}

function decodeBase64(payload: string): Uint8Array {
  const comma = payload.startsWith('data:') ? payload.indexOf(',') : -1
  return new Uint8Array(Buffer.from(comma >= 0 ? payload.slice(comma + 1) : payload, 'base64'))
}

export type ListedResult = { base64: string; url: null } | { base64: null; url: string }

/** The answer listed a picture, so it was generated and billed. Only fetching it failed. */
function lostDownload(thrown: unknown): unknown {
  const error = toAppError(thrown)
  if (error.kind !== 'network' && error.kind !== 'timeout' && error.kind !== 'expired' && error.kind !== 'not_found') return thrown
  return new AppFailure(
    appError(error.kind, `The image was generated, but downloading it failed (${error.message}). Generating again is billed again.`, {
      messageZh: `图片已经生成，但下载失败（${error.messageZh ?? error.message}）。重新生成会再次计费。`,
      messageJa: `画像は生成されましたが、ダウンロードに失敗しました（${error.messageJa ?? error.message}）。もう一度生成すると、再度課金されます。`,
      retryable: false,
      ...(error.provider === undefined ? {} : { provider: error.provider })
    }),
    { cause: thrown }
  )
}

/** For generations answered in one request: there is no task to read the pictures from again. */
export async function saveListedResults(items: readonly ListedResult[], outDir: string, provider: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
  const save = (item: ListedResult, index: number): Promise<ImageRunFile> => {
    const stem = `image-${index + 1}`
    if (item.base64 !== null) return saveResultBytes(decodeBase64(item.base64), outDir, stem, null, provider)
    return saveResultUrl(item.url, outDir, stem, null, provider, ctx).catch((thrown: unknown) => {
      throw lostDownload(thrown)
    })
  }
  const saved = await saveEachResult(items, save, provider, ctx, onProgress)
  onProgress?.({ stage: 'downloading', progress: 100 })
  return saved
}

export async function fileAsDataUrl(path: string, mime: ImageMime): Promise<string> {
  const bytes = await readFile(path)
  return `data:${mime};base64,${bytes.toString('base64')}`
}

export async function fileAsBase64(path: string): Promise<string> {
  return (await readFile(path)).toString('base64')
}
