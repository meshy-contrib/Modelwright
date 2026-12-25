import { AppFailure, abortError, appError, detailsOf, messageOf } from '@shared/common'
import type { AppError, ErrorKind, JsonValue } from '@shared/common'
import type { Model3dProviderId } from '@shared/domain/provider'
import { retryAfterMs } from '../../../../net/body'

export interface FailureFacts {
  messageZh: string
  messageJa: string
  code?: string | null
  httpStatus?: number | null
  requestId?: string | null
  /** The service's own text. */
  providerMessage?: string | null
  retryable?: boolean
  retryAfterMs?: number | null
  details?: JsonValue
  cause?: unknown
}

export function providerError(provider: Model3dProviderId, kind: ErrorKind, message: string, facts: FailureFacts): AppError {
  const extra: Partial<Omit<AppError, 'kind' | 'message'>> = {
    messageZh: facts.messageZh,
    messageJa: facts.messageJa,
    provider: {
      provider,
      code: facts.code ?? null,
      httpStatus: facts.httpStatus ?? null,
      requestId: facts.requestId ?? null,
      message: facts.providerMessage ?? null
    }
  }
  if (facts.retryable !== undefined) extra.retryable = facts.retryable
  if (facts.retryAfterMs !== undefined && facts.retryAfterMs !== null) extra.retryAfterMs = facts.retryAfterMs
  if (facts.details !== undefined) extra.details = facts.details
  return appError(kind, message, extra)
}

export function fail(provider: Model3dProviderId, kind: ErrorKind, message: string, facts: FailureFacts): AppFailure {
  return new AppFailure(providerError(provider, kind, message, facts), facts.cause === undefined ? undefined : { cause: facts.cause })
}

/** `AbortSignal.timeout()` gives a `timeout` failure, a stop an AbortError. */
export function abortReasonError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error && reason.name === 'TimeoutError') {
    return new AppFailure(appError('timeout', 'The operation timed out. Retry later.', { messageZh: '操作超时，请稍后重试', messageJa: '操作がタイムアウトしました。しばらくしてからもう一度お試しください。' }), { cause: reason })
  }
  return abortError()
}

/** An aborted signal does not fire `abort` again, a listener alone would miss it. */
export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReasonError(signal)
}

/** For a request that the provider's rules block before its body is built. */
export function unplannable(what: string): AppFailure {
  return new AppFailure(appError('internal', `Cannot build the request: ${what}`))
}

/**
 * Transport errors that come only from opening a connection. Not among them: ERR_INTERNET_DISCONNECTED,
 * ERR_ADDRESS_UNREACHABLE, ENETDOWN and EHOSTDOWN, which established sockets raise too.
 */
const NOT_SENT_TOKENS: readonly string[] = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_TIMED_OUT',
  'ERR_NETWORK_ACCESS_DENIED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_NAME_RESOLUTION_FAILED',
  'ERR_DNS_TIMED_OUT',
  'ERR_PROXY_CONNECTION_FAILED',
  'ERR_TUNNEL_CONNECTION_FAILED',
  'ERR_NO_SUPPORTED_PROXIES',
  'ERR_PROXY_AUTH_UNSUPPORTED',
  'ERR_PROXY_AUTH_REQUESTED',
  'ERR_PROXY_CERTIFICATE_INVALID',
  'ERR_SOCKS_CONNECTION_FAILED',
  'ERR_SOCKS_CONNECTION_HOST_UNREACHABLE'
]

/** Raised in the TLS handshake, except the two names Chromium uses when its certificate store or verifier changes. */
const CERT_VERDICT = /(?<![A-Z0-9_])ERR_CERT_(?!DATABASE_CHANGED|VERIFIER_CHANGED)[A-Z0-9_]+/

/** Count only when the failing system call was `connect`. */
const NOT_SENT_ON_CONNECT: readonly string[] = ['EHOSTUNREACH', 'ENETUNREACH']

const CAUSE_DEPTH = 4

function collectErrorText(thrown: unknown, out: string[], depth: number): void {
  if (depth > CAUSE_DEPTH || thrown === null || thrown === undefined) return
  if (typeof thrown === 'string') {
    out.push(thrown)
    return
  }
  if (typeof thrown !== 'object') return
  const e = thrown as {
    message?: unknown
    code?: unknown
    cause?: unknown
    error?: { message?: unknown; details?: unknown; provider?: { code?: unknown; message?: unknown } }
  }
  if (typeof e.message === 'string') out.push(e.message)
  if (typeof e.code === 'string') out.push(e.code)
  if (e.error && typeof e.error === 'object') {
    if (typeof e.error.message === 'string') out.push(e.error.message)
    if (e.error.details !== undefined) {
      try {
        out.push(JSON.stringify(e.error.details))
      } catch {
        // not serialisable: no code in it
      }
    }
    if (typeof e.error.provider?.code === 'string') out.push(e.error.provider.code)
  }
  collectErrorText(e.cause, out, depth + 1)
}

function failedInConnect(thrown: unknown, codes: readonly string[], depth = 0): boolean {
  if (depth > CAUSE_DEPTH || typeof thrown !== 'object' || thrown === null) return false
  const e = thrown as { code?: unknown; syscall?: unknown; cause?: unknown; errors?: unknown }
  if (typeof e.code === 'string' && codes.includes(e.code) && e.syscall === 'connect') return true
  // happy eyeballs: one error per address family in an AggregateError
  if (Array.isArray(e.errors) && e.errors.length > 0 && e.errors.every((inner) => failedInConnect(inner, [...codes, 'ECONNREFUSED'], depth + 1))) return true
  return failedInConnect(e.cause, codes, depth + 1)
}

function statedNotSent(thrown: unknown, depth = 0): boolean {
  if (depth > CAUSE_DEPTH || !(thrown instanceof AppFailure)) return false
  if (detailsOf(thrown.error)['sent'] === false) return true
  return statedNotSent(thrown.cause, depth + 1)
}

/**
 * The error came before a connection was open: offline, refused, name not resolved, proxy, certificate, no route.
 * Holds for `fetchOnce` requests; Chromium can re-send a plain fetch.
 */
export function provesRequestNotSent(thrown: unknown): boolean {
  if (statedNotSent(thrown)) return true
  const texts: string[] = []
  collectErrorText(thrown, texts, 0)
  const haystack = texts.join(' | ')
  for (const token of NOT_SENT_TOKENS) {
    if (new RegExp(`(^|[^A-Z_])${token}($|[^A-Z_])`).test(haystack)) return true
  }
  if (CERT_VERDICT.test(haystack)) return true
  return failedInConnect(thrown, NOT_SENT_ON_CONNECT)
}

/** Where the user can look a task up, worded for the texts below. */
const CONSOLE = {
  tripo: { zh: '服务商', en: 'provider', ja: 'プロバイダー' },
  meshy: { zh: ' Meshy ', en: 'Meshy', ja: 'Meshy ' },
  hunyuan: { zh: ' TokenHub ', en: 'TokenHub', ja: 'TokenHub ' }
} as const

/** The billed creation may have been accepted. `detail` goes in brackets into the English text. */
export function indeterminateFailure(provider: keyof typeof CONSOLE, detail: string, facts: Omit<FailureFacts, 'messageZh' | 'messageJa' | 'retryable'> = {}): AppFailure {
  const site = CONSOLE[provider]
  const what = provider === 'tripo' ? 'The task may have been created and billed' : 'Credits may have been charged'
  return fail(provider, 'submit_indeterminate', `${what} (${detail}). Check the ${site.en} console before generating again.`, {
    ...facts,
    messageZh: `可能已计费。请先在${site.zh}控制台核对，再决定是否重新生成。`,
    messageJa: `課金されている可能性があります。${site.ja}のコンソールで確認してから、生成し直すかどうかを決めてください。`
  })
}

export function notSentFailure(provider: Model3dProviderId, thrown: unknown): AppFailure {
  // net/errors.ts names the cause: proxy not running, DNS, certificate
  const known = thrown instanceof AppFailure ? thrown.error : null
  return fail(provider, 'network', known?.message ?? 'Could not reach the provider. Check the network or the proxy and retry.', {
    messageZh: known?.messageZh ?? '无法连接到服务商，请检查网络或代理后重试。',
    messageJa: known?.messageJa ?? 'プロバイダーに接続できません。ネットワークまたはプロキシを確認してから、もう一度お試しください。',
    providerMessage: messageOf(thrown),
    cause: thrown
  })
}

function secretHint(secret: string): string {
  return secret.length >= 12 ? `…${secret.slice(-4)}` : '***'
}

/** Relays behind a custom base URL can echo the rejected key in their 401 message. */
export function scrubSecrets(text: string, secrets: ReadonlyArray<string | null | undefined>): string
export function scrubSecrets(text: string | null, secrets: ReadonlyArray<string | null | undefined>): string | null
export function scrubSecrets(text: string | null, secrets: ReadonlyArray<string | null | undefined>): string | null {
  if (text === null || text === '') return text
  let out = text
  for (const secret of secrets) {
    const value = secret?.trim()
    // short values would match ordinary words
    if (!value || value.length < 8) continue
    if (!out.includes(value)) continue
    out = out.split(value).join(secretHint(value))
  }
  return out
}

/** From `Retry-After` (seconds or HTTP date) or `X-RateLimit-Reset` (unix seconds). */
export function retryAfterMsFromHeaders(headers: Headers, nowMs: number): number | undefined {
  const stated = retryAfterMs(headers, nowMs)
  if (stated !== undefined) return stated
  const reset = Number(headers.get('x-ratelimit-reset'))
  if (Number.isFinite(reset) && reset > 0) {
    // unix seconds as documented, or "seconds from now"
    return reset > 1e9 ? Math.max(1000, reset * 1000 - nowMs) : Math.round(reset * 1000)
  }
  return undefined
}
