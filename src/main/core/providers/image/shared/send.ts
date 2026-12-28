// The billed POST of a synchronous generation (openai-compat, gemini).

import { AppFailure, appError, messageOf } from '@shared/common'
import { API_PICTURE_ANSWER_MAX_BYTES } from '../../../../net/body'
import { hostOf, readBodyText, timedFetch } from '../../llm/shared/http'
import type { FetchContext } from '../../llm/shared/http'
import { provesRequestNotSent } from '../../model3d/shared/errors'

/** Answers a gateway gives in place of the service. The generation may have run behind it. */
const GATEWAY_STATUS: ReadonlySet<number> = new Set([408, 502, 504, 524])

function mayBeBilled(url: string, httpStatus: number | null, said: string, cause?: unknown): AppFailure {
  const answered = httpStatus === null ? { en: '', zh: '', ja: '' } : { en: `The image service answered HTTP ${httpStatus}. `, zh: `图像服务返回了 HTTP ${httpStatus}。`, ja: `画像サービスが HTTP ${httpStatus} を返しました。` }
  return new AppFailure(
    appError('submit_indeterminate', `${answered.en}The image may have been billed. Check the provider console before generating again.`, {
      messageZh: `${answered.zh}可能已计费。请先在服务商控制台核对，再决定是否重新生成。`,
      messageJa: `${answered.ja}課金されている可能性があります。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。`,
      provider: { provider: hostOf(url), code: null, httpStatus, requestId: null, message: said }
    }),
    cause === undefined ? undefined : { cause }
  )
}

/** A missing or cut off answer to a request that may have gone out is `submit_indeterminate`, and so is a gateway's answer. */
export async function sendGeneration(ctx: FetchContext, url: string, init: RequestInit, timeoutMs: number): Promise<{ response: Response; text: string }> {
  let answer: { response: Response; text: string }
  try {
    const response = await timedFetch(ctx, url, init, timeoutMs)
    answer = { response, text: await readBodyText(response, ctx.signal, API_PICTURE_ANSWER_MAX_BYTES) }
  } catch (thrown) {
    if (!(thrown instanceof AppFailure) || (thrown.error.kind !== 'network' && thrown.error.kind !== 'timeout') || provesRequestNotSent(thrown)) throw thrown
    throw mayBeBilled(url, null, messageOf(thrown.cause ?? thrown), thrown)
  }
  if (GATEWAY_STATUS.has(answer.response.status)) throw mayBeBilled(url, answer.response.status, `HTTP ${answer.response.status}`)
  return answer
}
