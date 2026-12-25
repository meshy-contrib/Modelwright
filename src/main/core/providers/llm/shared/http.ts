import { AppFailure, appError, detailsOf, isRecord } from '@shared/common'
import type { JsonValue } from '@shared/common'
import type { FetchLike } from '../../../../net/types'
import { API_ANSWER_MAX_BYTES, AnswerTooLarge, onCutOff, readTextCapped } from '../../../../net/body'

export interface FetchContext {
  fetch: FetchLike
  signal: AbortSignal
}

export function cancelledFailure(): AppFailure {
  return new AppFailure(appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' }))
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw cancelledFailure()
}

/** HTTP error statuses are returned. Throws `cancelled`, `timeout`, `network` or the transport's own `AppFailure`. */
export async function timedFetch(ctx: FetchContext, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  throwIfAborted(ctx.signal)
  const timer = AbortSignal.timeout(timeoutMs)
  // cancelling a body reader does not end the transfer on Chromium's stack, aborting the request does
  const cut = new AbortController()
  const signal = AbortSignal.any([ctx.signal, timer, cut.signal])
  try {
    return onCutOff(await ctx.fetch(url, { ...init, signal }), () => cut.abort())
  } catch (thrown) {
    if (ctx.signal.aborted) throw cancelledFailure()
    if (timer.aborted) {
      throw new AppFailure(
        appError('timeout', `No response from ${hostOf(url)} within ${Math.round(timeoutMs / 1000)} s`, {
          messageZh: `${hostOf(url)} 在 ${Math.round(timeoutMs / 1000)} 秒内未响应`,
          messageJa: `${hostOf(url)} から ${Math.round(timeoutMs / 1000)} 秒以内に応答がありませんでした`
        }),
        { cause: thrown }
      )
    }
    if (thrown instanceof AppFailure) throw thrown
    throw new AppFailure(
      appError('network', `Could not reach ${hostOf(url)}. Check the network or the proxy settings.`, {
        messageZh: `无法连接 ${hostOf(url)}，请检查网络或代理设置`,
        messageJa: `${hostOf(url)} に接続できません。ネットワークまたはプロキシの設定を確認してください。`
      }),
      { cause: thrown }
    )
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return 'the server'
  }
}

export function isAnswerTooLarge(thrown: unknown): boolean {
  return thrown instanceof AppFailure && detailsOf(thrown.error)['reason'] === 'answer_too_large'
}

function brokenOff(thrown: unknown, signal: AbortSignal): AppFailure {
  if (signal.aborted) return cancelledFailure()
  const name = thrown instanceof Error ? thrown.name : ''
  const error =
    name === 'TimeoutError' || name === 'AbortError'
      ? appError('timeout', 'The service did not send its full answer in time. Try again', {
          messageZh: '服务未在限定时间内返回完整内容，请重试',
          messageJa: 'サービスの応答が時間内に完了しませんでした。もう一度お試しください'
        })
      : appError('network', 'The connection broke while the answer was being read. Check the network or the proxy settings, then try again', {
          messageZh: '读取响应时连接中断，请检查网络或代理设置后重试',
          messageJa: '応答の受信中に接続が切れました。ネットワークまたはプロキシの設定を確認してから、もう一度お試しください'
        })
  return new AppFailure(error, { cause: thrown })
}

/**
 * Throws `cancelled`, `timeout` or `network` when the body breaks off (an error answer reads as '' instead), and a
 * `provider` failure with `details.reason: 'answer_too_large'` above `maxBytes`. `signal` is the caller's.
 */
export async function readBodyText(response: Response, signal: AbortSignal, maxBytes = API_ANSWER_MAX_BYTES): Promise<string> {
  try {
    return await readTextCapped(response, maxBytes)
  } catch (thrown) {
    if (!(thrown instanceof AnswerTooLarge)) {
      if (response.ok) throw brokenOff(thrown, signal)
      return ''
    }
    const mib = Math.round(maxBytes / (1024 * 1024))
    throw new AppFailure(
      appError('provider', `The service's answer is larger than ${mib} MiB and was not read`, {
        messageZh: `服务返回的内容超过 ${mib} MiB，已停止读取`,
        messageJa: `サービスの応答が ${mib} MiB を超えたため、読み込みを停止しました`,
        retryable: false,
        details: { reason: 'answer_too_large', limitBytes: maxBytes }
      }),
      { cause: thrown }
    )
  }
}

export function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

export function requestIdOf(headers: Headers): string | null {
  for (const name of ['request-id', 'x-request-id', 'x-tripo-trace-id', 'x-tt-logid', 'x-goog-request-id']) {
    const value = headers.get(name)
    if (value) return value
  }
  return null
}

export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

/** Numbers are stringified: provider error codes come in both forms. */
export function stringField(value: unknown, key: string): string | null {
  const v = field(value, key)
  if (typeof v === 'string') return v
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return null
}

export function clip(text: string, max = 400): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat
}

/** shorter keys are placeholders ("ollama", "none") */
const MIN_SECRET_CHARS = 8

/** Removes the given secrets, and anything that follows an auth scheme or a key header name. Call before `clip`. */
export function scrubSecrets(text: string, secrets: ReadonlyArray<string | null | undefined> = []): string {
  let out = text
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= MIN_SECRET_CHARS) out = out.split(secret).join('***')
  }
  // tokens contain a digit or a separator, unlike prose ("Bearer authentication failed")
  return out
    .replace(/\b(Bearer)\s+(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=-])[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(
      /\b(x-api-key|x-goog-api-key|api[-_]key|authorization)(["']?\s*[:=]\s*["']?)(?!Bearer\b)(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=-])[A-Za-z0-9._~+/=-]{8,}/gi,
      '$1$2***'
    )
}

export function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function jsonInit(body: JsonValue, headers: Record<string, string>): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }
}
