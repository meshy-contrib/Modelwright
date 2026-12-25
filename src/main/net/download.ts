// Attempts write to `<dest>.part`, `<dest>.part.json` keeps the validator (ETag / Last-Modified) for a resume.
//   retry    connection lost, stall, 5xx, 429: back off and resume
//   restart  416, changed entity, unusable 206: from zero
//   refresh  401 / 403 / 404: fresh signed URL from `refreshUrl`
//   failure  cancelled, disk error, other client errors
// fetch decodes a content-encoded body while Content-Length and Range count encoded bytes: no total, no resume.

import { createHash } from 'node:crypto'
import type { Hash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, appError, detailsOf, errnoCode } from '@shared/common'
import type { AppError, Clock, Logger } from '@shared/common'
import { renameWithRetry } from '../core/library/fsx'
import { hostOf, netErrorCode, networkError } from './errors'
import { DOWNLOAD_MAX_BYTES, ERROR_BODY_MAX_BYTES, downloadAddressProblem } from './limits'
import type { DownloadOptions, DownloadResult, FetchLike, TransferProgress, TransferRetryReason } from './types'

export interface DownloadDeps {
  fetch: FetchLike
  clock: Pick<Clock, 'sleep'>
  log: Logger
}

const MAX_ATTEMPTS = 8
/** Without a byte. */
const IDLE_TIMEOUT_MS = 120_000

/** Answers of an expired signed URL. */
const REFRESHABLE = new Set([401, 403, 404])
const TRANSIENT = new Set([408, 425, 429])

interface PartMeta {
  etag: string | null
  lastModified: string | null
  total: number | null
}

type Outcome =
  | { type: 'done'; result: DownloadResult }
  | { type: 'retry'; error: AppError }
  | { type: 'restart' }
  | { type: 'refresh' }
  | { type: 'again' }

interface Session {
  url: string
  allowResume: boolean
  identity: boolean
  hash: Hash
  hashed: number
  progress: TransferProgress
}

export async function downloadFile(deps: DownloadDeps, options: DownloadOptions): Promise<DownloadResult> {
  const part = `${options.dest}.part`
  const metaPath = `${options.dest}.part.json`
  const session: Session = { url: options.url, allowResume: true, identity: true, hash: createHash('sha256'), hashed: 0, progress: { done: 0, total: null } }
  const host = hostOf(options.url)
  // Electron's session fetch also reads `file:`
  if (!isHttpUrl(options.url)) {
    throw new AppFailure(appError('validation', 'Only http(s) URLs can be downloaded', { messageZh: '只允许下载 http(s) 地址', messageJa: 'ダウンロードできるのは http(s) のアドレスだけです' }))
  }
  const refused = downloadAddressProblem(options.url, options.plainHttpHosts, options.privateOrigins ?? null)
  if (refused !== null) throw new AppFailure(addressRefused(host, refused))

  try {
    await mkdir(path.dirname(options.dest), { recursive: true })
  } catch (cause) {
    throw ioFailure(cause, options.dest)
  }

  let backoff = false
  try {
    for (let attempt = 1; ; attempt++) {
      throwIfCancelled(options.signal)
      if (backoff) {
        try {
          await deps.clock.sleep(Math.min(30_000, 500 * 2 ** (attempt - 1)), options.signal)
        } catch {
          throwIfCancelled(options.signal)
        }
      }
      backoff = false
      let refreshed = false
      for (;;) {
        const outcome = await runAttempt(deps, options, session, part, metaPath)
        if (outcome.type === 'done') return outcome.result
        if (outcome.type === 'again') continue
        if (outcome.type === 'refresh') {
          if (!options.refreshUrl || refreshed) throw new AppFailure(expiredError(host))
          refreshed = true
          const fresh = await options.refreshUrl()
          if (!isHttpUrl(fresh)) throw new AppFailure(expiredError(host))
          const refusedFresh = downloadAddressProblem(fresh, options.plainHttpHosts, options.privateOrigins ?? null)
          if (refusedFresh !== null) throw new AppFailure(addressRefused(hostOf(fresh), refusedFresh))
          session.url = fresh
          continue
        }
        let error: AppError
        if (outcome.type === 'retry') {
          error = outcome.error
          backoff = true
          deps.log.warn('download attempt failed', { host, attempt, kind: outcome.error.kind, message: outcome.error.message })
          if (attempt < MAX_ATTEMPTS) {
            options.onProgress?.({
              ...session.progress,
              retrying: { attempt: attempt + 1, maxAttempts: MAX_ATTEMPTS, host, reason: retryReason(outcome.error), httpStatus: httpStatusOf(outcome.error) }
            })
          }
        } else {
          error = appError('network', `The download could not be resumed (${host})`, { messageZh: `下载无法续传（${host}）`, messageJa: `ダウンロードを再開できませんでした（${host}）` })
        }
        if (attempt === MAX_ATTEMPTS) throw new AppFailure(error)
        break
      }
    }
  } catch (error) {
    if (!(await readMeta(metaPath))) await rm(part, { force: true }).catch(() => undefined)
    throw error
  }
}

async function runAttempt(
  deps: DownloadDeps,
  options: DownloadOptions,
  session: Session,
  part: string,
  metaPath: string
): Promise<Outcome> {
  const host = hostOf(session.url)
  const meta = session.allowResume ? await readMeta(metaPath) : null
  const validator = meta ? strongValidator(meta) : null
  let offset = validator ? await sizeOf(part) : 0
  const maxBytes = options.maxBytes ?? DOWNLOAD_MAX_BYTES
  const tooLarge = async (bytes: number, declared: boolean): Promise<never> => {
    await discard(part, metaPath)
    throw new AppFailure(
      appError('invalid_input', `The file is larger than the size limit, so the download was stopped (${host})`, {
        messageZh: `文件超过大小上限，已停止下载（${host}）`,
        messageJa: `ファイルがサイズの上限を超えているため、ダウンロードを中止しました（${host}）`,
        retryable: false,
        details: { host, reason: 'too_large', limitBytes: maxBytes, bytes, declared }
      })
    )
  }

  const headers: Record<string, string> = session.identity ? { 'Accept-Encoding': 'identity' } : {}
  if (offset > 0 && validator) {
    headers['Range'] = `bytes=${offset}-`
    headers['If-Range'] = validator
  }

  const attempt = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, attempt.signal]) : attempt.signal
  let stalled = false
  let complete = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const kick = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      stalled = true
      attempt.abort(new DOMException('No data received', 'TimeoutError'))
    }, IDLE_TIMEOUT_MS)
  }
  const interrupted = async (thrown: unknown): Promise<Outcome> => {
    throwIfCancelled(options.signal)
    if (thrown instanceof AppFailure && thrown.error.kind === 'io') throw thrown
    const code = thrown instanceof AppFailure ? detailsOf(thrown.error)['code'] : netErrorCode(thrown)
    if (session.identity && code === 'ERR_CONTENT_DECODING_FAILED') {
      // the server compresses although identity was requested, and Chromium refuses to decode it
      session.identity = false
      session.allowResume = false
      await discard(part, metaPath)
      return { type: 'again' }
    }
    if (stalled) {
      const seconds = IDLE_TIMEOUT_MS / 1000
      return {
        type: 'retry',
        error: appError('timeout', `The download timed out: no data for ${seconds} s (${host})`, { messageZh: `下载超时：${seconds} 秒内未收到数据（${host}）`, messageJa: `ダウンロードがタイムアウトしました。${seconds} 秒間データを受信していません（${host}）` })
      }
    }
    if (thrown instanceof AppFailure) {
      if (!thrown.error.retryable) throw thrown
      return { type: 'retry', error: thrown.error }
    }
    return { type: 'retry', error: networkError(thrown, session.url) }
  }

  kick()
  try {
    let res: Response
    try {
      res = await raceAbort(
        deps.fetch(session.url, { headers, signal, cache: 'no-store', credentials: 'omit', redirect: 'follow' }),
        signal
      )
    } catch (thrown) {
      return interrupted(thrown)
    }
    kick()

    const status = res.status
    if (status !== 200 && status !== 206) {
      const serverCode = status >= 400 && status < 500 && status !== 416 && !REFRESHABLE.has(status) && status !== 410 ? await serverCodeOf(res) : null
      await res.body?.cancel().catch(() => undefined)
      if (status === 416) {
        await discard(part, metaPath)
        return { type: 'restart' }
      }
      if (REFRESHABLE.has(status)) return { type: 'refresh' }
      if (status === 410) throw new AppFailure(expiredError(host))
      const error = appError('network', `The download server returned HTTP ${status} (${host})`, {
        messageZh: `下载服务器返回 HTTP ${status}（${host}）`,
        messageJa: `ダウンロードサーバーが HTTP ${status} を返しました（${host}）`,
        retryable: TRANSIENT.has(status) || status >= 500,
        details: serverCode === null ? { host, httpStatus: status } : { host, httpStatus: status, serverCode }
      })
      if (error.retryable) return { type: 'retry', error }
      throw new AppFailure(error)
    }

    const encoding = (res.headers.get('content-encoding') ?? '').trim().toLowerCase()
    const encoded = encoding !== '' && encoding !== 'identity'
    let total: number | null
    if (status === 206) {
      const range = parseContentRange(res.headers.get('content-range'))
      if (range === null || offset === 0 || encoded || range.start !== offset || !sameEntity(meta, res.headers, range.total)) {
        await res.body?.cancel().catch(() => undefined)
        session.allowResume = false
        await discard(part, metaPath)
        return { type: 'restart' }
      }
      total = range.total
    } else {
      // 200: Range was ignored, or If-Range did not match
      offset = 0
      // Content-Length is usable only for an identity-coded body
      total = encoded || !session.identity ? null : parseLength(res.headers.get('content-length'))
    }
    if (total !== null && total > maxBytes) {
      await res.body?.cancel().catch(() => undefined)
      return tooLarge(total, true)
    }

    try {
      if (offset === 0) {
        const fresh: PartMeta = { etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'), total }
        if (!encoded && strongValidator(fresh)) await writeFile(metaPath, JSON.stringify(fresh))
        else await rm(metaPath, { force: true })
        session.hash = createHash('sha256')
        session.hashed = 0
      } else if (session.hashed !== offset) {
        session.hash = await hashFile(part, offset)
        session.hashed = offset
      }
    } catch (cause) {
      await res.body?.cancel().catch(() => undefined)
      throw ioFailure(cause, options.dest)
    }

    let done = offset
    let overBudget: number | null = null
    const file = await open(part, offset > 0 ? 'a' : 'w').catch((cause: unknown) => {
      throw ioFailure(cause, options.dest)
    })
    const reader = res.body?.getReader() ?? null
    try {
      report(options, session, done, total)
      while (reader) {
        const chunk = await raceAbort(reader.read(), signal)
        if (chunk.done) break
        kick()
        const bytes = chunk.value
        if (done + bytes.byteLength > maxBytes) {
          overBudget = done + bytes.byteLength
          break
        }
        try {
          await file.write(bytes)
        } catch (cause) {
          throw ioFailure(cause, options.dest)
        }
        session.hash.update(bytes)
        done += bytes.byteLength
        session.hashed = done
        report(options, session, done, total)
      }
      if (overBudget === null) {
        if (signal.aborted) throw toError(signal.reason)
        await file.sync()
      }
    } catch (thrown) {
      await reader?.cancel().catch(() => undefined)
      await file.close().catch(() => undefined)
      return interrupted(thrown)
    }
    if (overBudget !== null) {
      await reader?.cancel().catch(() => undefined)
      await file.close().catch(() => undefined)
      return tooLarge(overBudget, false)
    }
    await file.close().catch((cause: unknown) => {
      throw ioFailure(cause, options.dest)
    })

    if (total !== null && done !== total) {
      if (done > total) {
        await discard(part, metaPath)
        return { type: 'restart' }
      }
      return {
        type: 'retry',
        error: appError('network', `The connection closed before the download finished (${host})`, {
          messageZh: `连接提前断开，下载未完成（${host}）`,
          messageJa: `接続が途中で切れたため、ダウンロードが完了しませんでした（${host}）`,
          details: { host, received: done, expected: total }
        })
      }
    }

    clearTimeout(timer)
    complete = true
    try {
      await renameWithRetry(part, options.dest)
      await rm(metaPath, { force: true })
    } catch (cause) {
      throw ioFailure(cause, options.dest)
    }
    return {
      type: 'done',
      result: {
        path: options.dest,
        bytes: done,
        // digest() finalises the hash, so take it from a copy
        sha256: session.hash.copy().digest('hex'),
        urlExtension: urlExtension(res.url || session.url)
      }
    }
  } finally {
    clearTimeout(timer)
    // on Chromium's stack the sender keeps sending after `reader.cancel()` alone
    if (!complete) attempt.abort(new DOMException('The download attempt ended', 'AbortError'))
  }
}

// helpers

function report(options: DownloadOptions, session: Session, done: number, total: number | null): void {
  session.progress = { done, total }
  options.onProgress?.({ done, total })
}

/** `<Code>` of an object store's XML error (Tencent COS, S3 style), from a body of at most 16 KiB. Else null. */
async function serverCodeOf(res: Response): Promise<string | null> {
  const length = Number(res.headers.get('content-length') ?? '0')
  if (!Number.isFinite(length) || length > ERROR_BODY_MAX_BYTES) return null
  const reader = res.body?.getReader() ?? null
  if (reader === null) return null
  const slices: Uint8Array[] = []
  let received = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      received += chunk.value.byteLength
      if (received > ERROR_BODY_MAX_BYTES) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      slices.push(chunk.value)
    }
    const text = Buffer.concat(slices).toString('utf8')
    return /<Code>([A-Za-z0-9_.-]{1,80})<\/Code>/.exec(text)?.[1] ?? null
  } catch {
    await reader.cancel().catch(() => undefined)
    return null
  }
}

function httpStatusOf(error: AppError): number | null {
  const status = detailsOf(error)['httpStatus']
  return typeof status === 'number' ? status : null
}

function retryReason(error: AppError): TransferRetryReason {
  if (error.kind === 'timeout') return 'timeout'
  return httpStatusOf(error) !== null ? 'server' : 'network'
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new AppFailure(appError('cancelled', 'Download canceled', { messageZh: '下载已取消', messageJa: 'ダウンロードをキャンセルしました' }), { cause: signal.reason })
  }
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function addressRefused(host: string, problem: string): AppError {
  return appError('validation', `The download address was refused: ${problem} (${host})`, {
    messageZh: `下载地址不安全，已停止下载（${host}）`,
    messageJa: `ダウンロード先のアドレスが安全ではないため、中止しました（${host}）`,
    retryable: false,
    details: { host, reason: 'address_refused', problem }
  })
}

function expiredError(host: string): AppError {
  return appError('expired', `The download link has expired (${host})`, { messageZh: `下载链接已失效（${host}）`, messageJa: `ダウンロードリンクの有効期限が切れています（${host}）`, details: { host } })
}

function ioFailure(cause: unknown, dest: string): AppFailure {
  if (cause instanceof AppFailure) return cause
  const code = errnoCode(cause)
  const zh = code === 'ENOSPC' ? '磁盘空间不足，无法保存下载的文件' : '无法写入下载的文件，请检查资产库目录是否可写'
  const ja = code === 'ENOSPC' ? 'ディスクの空き容量が足りないため、ダウンロードしたファイルを保存できません' : 'ダウンロードしたファイルを書き込めません。アセットライブラリのフォルダーに書き込めるか確認してください'
  return new AppFailure(
    appError('io', `Could not write the downloaded file${code ? ` (${code})` : ''}`, { messageZh: zh, messageJa: ja, details: { file: dest, code } }),
    { cause }
  )
}

/** Rejects on abort, also when `promise` does not settle. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined)
    return Promise.reject(toError(signal.reason))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(toError(signal.reason))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : new DOMException('The operation was aborted.', 'AbortError')
}

async function readMeta(metaPath: string): Promise<PartMeta | null> {
  try {
    const doc: unknown = JSON.parse(await readFile(metaPath, 'utf8'))
    if (typeof doc !== 'object' || doc === null) return null
    const d = doc as Record<string, unknown>
    return {
      etag: typeof d['etag'] === 'string' ? d['etag'] : null,
      lastModified: typeof d['lastModified'] === 'string' ? d['lastModified'] : null,
      total: typeof d['total'] === 'number' ? d['total'] : null
    }
  } catch {
    return null
  }
}

/** If-Range needs a strong ETag or Last-Modified. Weak ETags (`W/"…"`) do not qualify. */
function strongValidator(meta: PartMeta): string | null {
  if (meta.etag && !meta.etag.startsWith('W/')) return meta.etag
  return meta.lastModified
}

/**
 * Compares the validator when the 206 has one, and the total size. A CDN node may ignore If-Range and serve a replaced
 * file.
 */
function sameEntity(meta: PartMeta | null, headers: Headers, total: number | null): boolean {
  if (!meta) return false
  if (meta.total !== null && total !== null && total !== meta.total) return false
  const etag = headers.get('etag')
  if (etag && meta.etag) return etag === meta.etag
  const lastModified = headers.get('last-modified')
  if (lastModified && meta.lastModified) return lastModified === meta.lastModified
  return true
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size
  } catch {
    return 0
  }
}

async function discard(part: string, metaPath: string): Promise<void> {
  await rm(part, { force: true }).catch(() => undefined)
  await rm(metaPath, { force: true }).catch(() => undefined)
}

function hashFile(file: string, length: number): Promise<Hash> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file, { start: 0, end: length - 1 })
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash))
  })
}

/** `bytes 100-999/1000`, total null for `/*`. */
function parseContentRange(value: string | null): { start: number; end: number; total: number | null } | null {
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec((value ?? '').trim())
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  const total = m[3] === '*' ? null : Number(m[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null
  if (total !== null && (!Number.isSafeInteger(total) || end >= total)) return null
  return { start, end, total }
}

function parseLength(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null
  const n = Number(value.trim())
  return Number.isSafeInteger(n) ? n : null
}

/** "glb", "fbx", "zip", …, lowercase. Null without one. */
export function urlExtension(url: string): string | null {
  let pathname: string
  try {
    pathname = new URL(url).pathname
  } catch {
    return null
  }
  const name = pathname.slice(pathname.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  const ext = name.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : null
}
