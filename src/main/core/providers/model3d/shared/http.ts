import { AppFailure, messageOf } from '@shared/common'
import type { Model3dProviderId } from '@shared/domain/provider'
import { API_ANSWER_MAX_BYTES, AnswerTooLarge, onCutOff, readTextCapped } from '../../../../net/body'
import type { ProviderContext } from '../types'
import { abortReasonError, fail, indeterminateFailure, notSentFailure, provesRequestNotSent, throwIfAborted } from './errors'

export interface HttpReply {
  ok: boolean
  status: number
  headers: Headers
  text: string
  /** undefined for a non-JSON body. */
  json: unknown
}

function replyOf(res: Response, text: string): HttpReply {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { ok: res.ok, status: res.status, headers: res.headers, text, json }
}

/** A creation without a readable answer. */
export interface LostAnswer {
  /** The success status whose body could not be read, null when nothing arrived. */
  status: number | null
  timedOut: boolean
  cause: unknown
}

export interface CreationRequest {
  provider: Model3dProviderId
  url: string
  headers: Record<string, string>
  /** JSON text. */
  body: string
  timeoutMs: number
  /** The `submit_indeterminate` failure for a task that may exist. */
  lost: (answer: LostAnswer) => AppFailure
}

function assertSendable(provider: Model3dProviderId, url: string): void {
  const protocol = URL.canParse(url) ? new URL(url).protocol : ''
  if (protocol === 'https:' || protocol === 'http:') return
  throw fail(provider, 'validation', 'The provider address is not a valid http(s) URL. Check the custom address in Settings → 3D providers.', {
    messageZh: '服务商接口地址无效，请检查「设置 → 生成服务」中的自定义地址。',
    messageJa: 'プロバイダーのアドレスが無効です。「設定 → 生成サービス」のカスタムアドレスを確認してください。'
  })
}

/**
 * Sends one billed creation, without retries and detached from `ctx.signal`. A failure before the connection stood
 * is a retryable `network` error; any later one, or an unreadable 2xx, is `submit_indeterminate`.
 */
export async function sendCreation(ctx: Pick<ProviderContext, 'fetchOnce' | 'signal'>, request: CreationRequest): Promise<HttpReply> {
  throwIfAborted(ctx.signal)
  assertSendable(request.provider, request.url)
  const timeout = AbortSignal.timeout(request.timeoutMs)
  const cut = new AbortController()
  let res: Response | null = null
  try {
    res = await ctx.fetchOnce(request.url, { method: 'POST', headers: request.headers, body: request.body, signal: AbortSignal.any([timeout, cut.signal]) })
    return replyOf(res, await readTextCapped(onCutOff(res, () => cut.abort()), API_ANSWER_MAX_BYTES))
  } catch (thrown) {
    // a non-2xx needs no body; a 2xx without one has lost its task id
    if (res !== null && !res.ok) return replyOf(res, '')
    if (res === null) {
      // the registry refused the address
      if (thrown instanceof AppFailure && thrown.error.kind === 'validation') throw thrown
      if (provesRequestNotSent(thrown)) throw notSentFailure(request.provider, thrown)
    }
    throw request.lost({ status: res?.status ?? null, timedOut: timeout.aborted, cause: thrown })
  }
}

/** Meshy and Hunyuan. 429 = not processed, retryable. 408 and 5xx = the task may exist. */
export function creationStatusKind(status: number): 'ok' | 'rejected' | 'not_processed' | 'indeterminate' {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 429) return 'not_processed'
  if (status >= 500 || status === 408) return 'indeterminate'
  return 'rejected'
}

/** Meshy and Hunyuan. `unusable`: the words for a success without the expected content. */
export function lostCreation(provider: 'meshy' | 'hunyuan', { status, cause }: LostAnswer, unusable: string): AppFailure {
  const what = status === null ? 'the connection failed and the request may already have been delivered' : cause instanceof AnswerTooLarge ? 'the answer was too large to read' : unusable
  return indeterminateFailure(provider, what, { httpStatus: status, cause })
}

export interface ReadRequest {
  provider: Model3dProviderId
  url: string
  /** GET when absent. */
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  headers: Record<string, string>
  body?: RequestInit['body']
  timeoutMs: number
}

function readFailure(request: ReadRequest, thrown: unknown, timedOut: boolean): AppFailure {
  if (thrown instanceof AppFailure) return thrown
  if (thrown instanceof AnswerTooLarge) {
    return fail(request.provider, 'provider', `The provider’s answer is larger than ${Math.round(thrown.limitBytes / (1024 * 1024))} MB. Retry later.`, {
      messageZh: '服务商返回的内容过大，无法读取，请稍后重试。',
      messageJa: 'プロバイダーの応答が大きすぎて読み込めません。しばらくしてからもう一度お試しください。',
      retryable: false,
      details: { reason: 'answer_too_large', limitBytes: thrown.limitBytes },
      cause: thrown
    })
  }
  if (timedOut) {
    return fail(request.provider, 'timeout', `The provider did not answer within ${Math.round(request.timeoutMs / 1000)} s`, {
      messageZh: '服务商响应超时',
      messageJa: 'プロバイダーの応答がタイムアウトしました',
      cause: thrown
    })
  }
  return fail(request.provider, 'network', 'Could not reach the provider. Check the network or the proxy.', {
    messageZh: '无法连接到服务商，请检查网络或代理。',
    messageJa: 'プロバイダーに接続できません。ネットワークまたはプロキシを確認してください。',
    providerMessage: messageOf(thrown),
    cause: thrown
  })
}

/** Rejects when no answer arrives or a success cannot be read. `text` of an unreadable error answer is empty. */
export async function sendRead(ctx: Pick<ProviderContext, 'fetch' | 'signal'>, request: ReadRequest): Promise<HttpReply> {
  throwIfAborted(ctx.signal)
  const timeout = AbortSignal.timeout(request.timeoutMs)
  const cut = new AbortController()
  let res: Response | null = null
  try {
    res = await ctx.fetch(request.url, {
      method: request.method ?? 'GET',
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.any([ctx.signal, timeout, cut.signal])
    })
    return replyOf(res, await readTextCapped(onCutOff(res, () => cut.abort()), API_ANSWER_MAX_BYTES))
  } catch (thrown) {
    if (ctx.signal.aborted) throw abortReasonError(ctx.signal)
    if (res !== null && !res.ok) return replyOf(res, '')
    throw readFailure(request, thrown, timeout.aborted)
  }
}

/** One line of the service's own text, null when empty. */
export function excerpt(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length === 0) return null
  return flat.length > 300 ? flat.slice(0, 300) + '…' : flat
}
