// LLM HTTP failures as AppFailure.
//   Anthropic          { "type": "error", "error": { "type": "rate_limit_error", "message": "…" }, "request_id": "…" }
//   OpenAI-compatible  { "error": { "message": "…", "type": "…", "code": "…" } }   (some relays: { "message", "code" })

import { AppFailure, appError } from '@shared/common'
import type { ErrorKind, LocalizedText } from '@shared/common'
import { retryAfterMs } from '../../../../net/body'
import { clip, field, parseJsonSafe, requestIdOf, scrubSecrets, stringField } from './http'

export interface HttpErrorFacts {
  status: number
  code: string | null
  message: string | null
  requestId: string | null
  retryAfterMs: number | undefined
}

export function httpErrorFacts(
  response: Response,
  bodyText: string,
  nowMs: number,
  secrets: ReadonlyArray<string | null | undefined> = []
): HttpErrorFacts {
  const json = parseJsonSafe(bodyText)
  const inner = field(json, 'error')
  const code =
    stringField(inner, 'code') ?? stringField(inner, 'type') ?? stringField(inner, 'status') ?? stringField(json, 'code')
  const stated = stringField(inner, 'message') ?? (typeof inner === 'string' ? inner : null) ?? stringField(json, 'message')
  const message =
    stated !== null
      ? clip(scrubSecrets(stated, secrets))
      : bodyText.trim().length > 0
        ?
          clip(scrubSecrets(bodyText.slice(0, 4_000), secrets), 300)
        : null
  return {
    status: response.status,
    code: code === null ? null : scrubSecrets(code, secrets),
    message,
    requestId: stringField(json, 'request_id') ?? requestIdOf(response.headers),
    retryAfterMs: retryAfterMs(response.headers, nowMs)
  }
}

const BILLING_CODES = new Set(['billing_error', 'insufficient_quota', 'insufficient_user_quota', 'Arrearage', 'AccountOverdueError'])
const POLICY_CODES = new Set([
  'content_filter',
  'content_policy_violation',
  'data_inspection_failed',
  'DataInspectionFailed',
  'SensitiveContentDetected',
  'moderation_blocked'
])
/** An empty balance worded in prose (Anthropic: HTTP 400 `invalid_request_error`). */
export const BILLING_MESSAGE = /credit balance is too low|insufficient (?:balance|credits?|quota|funds)|余额不足|账户已欠费/i

export function llmErrorKind(facts: HttpErrorFacts): keyof typeof KIND_TEXT {
  const { status, code, message } = facts
  if (code !== null && BILLING_CODES.has(code)) return 'insufficient_credits'
  if (code !== null && POLICY_CODES.has(code)) return 'content_policy'
  if (status === 401 || status === 403) return 'auth'
  if (status === 402) return 'insufficient_credits'
  if (message !== null && status < 500 && BILLING_MESSAGE.test(message)) return 'insufficient_credits'
  if (status === 429) return 'rate_limited'
  if (status === 408 || status === 504) return 'timeout'
  return 'provider'
}

const KIND_TEXT = {
  auth: { en: 'The API key was rejected', ja: 'API キーが無効か、権限がありません', zh: 'API 密钥无效或没有权限' },
  insufficient_credits: { en: 'The account has no remaining balance or billing is not set up', ja: 'アカウントの残高が不足しているか、課金が有効になっていません', zh: '账户余额不足或尚未开通计费' },
  rate_limited: { en: 'Too many requests. Try again shortly', ja: 'リクエストが多すぎます。しばらくしてからもう一度お試しください', zh: '请求过于频繁，请稍后再试' },
  content_policy: { en: 'The request was blocked by the content filter', ja: 'リクエストがコンテンツフィルターでブロックされました', zh: '请求被内容安全策略拦截' },
  timeout: { en: 'The model service timed out', ja: 'モデルサービスの応答がタイムアウトしました', zh: '模型服务响应超时' },
  provider: { en: 'The model service returned an error', ja: 'モデルサービスがエラーを返しました', zh: '模型服务返回了错误' }
} satisfies Partial<Record<ErrorKind, LocalizedText>>

export function llmHttpFailure(provider: string, facts: HttpErrorFacts): AppFailure {
  const kind = llmErrorKind(facts)
  const text = KIND_TEXT[kind]
  const detail = facts.message ? `: ${facts.message}` : ''
  const retryable = kind === 'provider' ? facts.status >= 500 : undefined
  return new AppFailure(
    appError(kind, `${text.en} (HTTP ${facts.status})${detail}`, {
      messageZh: `${text.zh}（HTTP ${facts.status}）${facts.message ? `：${facts.message}` : ''}`,
      messageJa: `${text.ja}（HTTP ${facts.status}）${facts.message ? `：${facts.message}` : ''}`,
      ...(retryable === undefined ? {} : { retryable }),
      ...(facts.retryAfterMs === undefined ? {} : { retryAfterMs: facts.retryAfterMs }),
      provider: { provider, code: facts.code, httpStatus: facts.status, requestId: facts.requestId, message: facts.message }
    })
  )
}

export function truncatedFailure(provider: string, code: string): AppFailure {
  return new AppFailure(
    appError('provider', 'The model’s answer was cut off at the length limit and cannot be used. Simplify the description and retry.', {
      messageZh: '模型的回答被长度上限截断，结果不可用。请简化描述后重试。',
      messageJa: 'モデルの回答が長さの上限で途切れたため、使えません。説明文を簡単にしてから、もう一度お試しください。',
      retryable: false,
      provider: { provider, code, httpStatus: 200, requestId: null, message: null }
    })
  )
}

/** 400 / 422: unsupported `response_format` / `output_config`, empty balance, oversized image or wrong model id. */
export function isShapeRejection(status: number): boolean {
  return status === 400 || status === 422
}

const UNKNOWN_PARAMETER =
  /\b(?:unknown|unsupported|unrecognized|unrecognised|unexpected|extra|additional)\s+(?:parameters?|fields?|arguments?|keys?|inputs?|propert(?:y|ies))\b|不支持的?参数|未知的?参数/i

export function isTierShapeRejection(facts: HttpErrorFacts, tierFields: RegExp): boolean {
  if (!isShapeRejection(facts.status)) return false
  if (facts.message === null) return true
  return tierFields.test(facts.message) || UNKNOWN_PARAMETER.test(facts.message)
}
