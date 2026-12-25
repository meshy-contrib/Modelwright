// Error bodies look like those of the chat endpoints. A 400 means the user's input was rejected.

import { AppFailure, appError, detailsOf } from '@shared/common'
import type { AppError, ErrorKind, LocalizedText } from '@shared/common'
import { BILLING_MESSAGE } from '../../llm/shared/errors'
import type { HttpErrorFacts } from '../../llm/shared/errors'

const POLICY_CODE = /sensitive|inspection|moderation|content_policy|content_filter|safety|risk|^1301$/i
const BILLING_CODE = /insufficient_(?:user_)?quota|insufficient_balance|billing|arrearage|accountoverdue/i

export function imageErrorKind(facts: HttpErrorFacts): keyof typeof KIND_TEXT {
  const code = facts.code ?? ''
  if (BILLING_CODE.test(code)) return 'insufficient_credits'
  if (POLICY_CODE.test(code)) return 'content_policy'
  if (facts.status < 500 && facts.message !== null && BILLING_MESSAGE.test(facts.message)) return 'insufficient_credits'
  switch (facts.status) {
    case 401:
    case 403:
      return 'auth'
    case 402:
      return 'insufficient_credits'
    case 404:
      return 'not_found'
    case 408:
    case 504:
      return 'timeout'
    case 429:
      return 'rate_limited'
    default:
      return facts.status >= 500 ? 'provider' : 'invalid_input'
  }
}

const KIND_TEXT = {
  auth: { en: 'The image API key was rejected', ja: '画像 API の API キーが無効か、権限がありません', zh: '图像接口的 API 密钥无效或没有权限' },
  insufficient_credits: { en: 'The image account has no remaining balance', ja: '画像 API アカウントの残高が不足しています', zh: '图像接口账户余额不足' },
  rate_limited: { en: 'Too many image requests. Try again shortly', ja: '画像リクエストが多すぎます。しばらくしてからもう一度お試しください', zh: '图像请求过于频繁，请稍后再试' },
  content_policy: { en: 'The image request was blocked by the content filter. Change the description or the reference image', ja: '画像リクエストがコンテンツフィルターでブロックされました。説明文または参考画像を修正してください', zh: '图像请求被内容安全策略拦截，请修改描述或参考图' },
  not_found: { en: 'The image model or endpoint was not found. Check the model name and the endpoint address', ja: 'この画像モデルまたはエンドポイントが見つかりません。モデル名とエンドポイントのアドレスを確認してください', zh: '找不到该图像模型或接口地址，请检查模型名称和接口地址' },
  timeout: { en: 'The image service timed out', ja: '画像サービスの応答がタイムアウトしました', zh: '图像服务响应超时' },
  invalid_input: { en: 'The image service rejected the request', ja: '画像サービスがこのリクエストを拒否しました', zh: '图像服务拒绝了本次请求' },
  provider: { en: 'The image service returned an error', ja: '画像サービスがエラーを返しました', zh: '图像服务返回了错误' }
} satisfies Partial<Record<ErrorKind, LocalizedText>>

/** `details.taskFinal`: the provider itself reported the task as failed, refused or expired. */
export function isTaskFinalVerdict(error: AppError): boolean {
  return detailsOf(error)['taskFinal'] === true
}

export function imageHttpFailure(provider: string, facts: HttpErrorFacts): AppFailure {
  const kind = imageErrorKind(facts)
  const text = KIND_TEXT[kind]
  return new AppFailure(
    appError(kind, `${text.en} (HTTP ${facts.status})${facts.message ? `: ${facts.message}` : ''}`, {
      messageZh: `${text.zh}（HTTP ${facts.status}）${facts.message ? `：${facts.message}` : ''}`,
      messageJa: `${text.ja}（HTTP ${facts.status}）${facts.message ? `：${facts.message}` : ''}`,
      ...(facts.retryAfterMs === undefined ? {} : { retryAfterMs: facts.retryAfterMs }),
      provider: { provider, code: facts.code, httpStatus: facts.status, requestId: facts.requestId, message: facts.message }
    })
  )
}

export function noImageFailure(provider: string, message: string | null): AppFailure {
  return new AppFailure(
    appError('provider', `The image service answered without an image${message ? `: ${message}` : ''}`, {
      messageZh: `图像服务未返回图片${message ? `：${message}` : ''}`,
      messageJa: `画像サービスから画像が返されませんでした${message ? `：${message}` : ''}`,
      retryable: true,
      provider: { provider, code: 'no_image', httpStatus: 200, requestId: null, message }
    })
  )
}
