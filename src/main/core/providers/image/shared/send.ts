// The billed POST of a synchronous generation (openai-compat, gemini).

import { AppFailure, appError, messageOf } from '@shared/common'
import { API_PICTURE_ANSWER_MAX_BYTES } from '../../../../net/body'
import { hostOf, readBodyText, timedFetch } from '../../llm/shared/http'
import type { FetchContext } from '../../llm/shared/http'
import { provesRequestNotSent } from '../../model3d/shared/errors'

/** A missing or cut off answer to a request that may have gone out is `submit_indeterminate`. */
export async function sendGeneration(ctx: FetchContext, url: string, init: RequestInit, timeoutMs: number): Promise<{ response: Response; text: string }> {
  try {
    const response = await timedFetch(ctx, url, init, timeoutMs)
    return { response, text: await readBodyText(response, ctx.signal, API_PICTURE_ANSWER_MAX_BYTES) }
  } catch (thrown) {
    if (!(thrown instanceof AppFailure) || (thrown.error.kind !== 'network' && thrown.error.kind !== 'timeout') || provesRequestNotSent(thrown)) throw thrown
    throw new AppFailure(
      appError('submit_indeterminate', 'The image may have been billed. Check the provider console before generating again.', {
        messageZh: '可能已计费。请先在服务商控制台核对，再决定是否重新生成。',
        messageJa: '課金されている可能性があります。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。',
        provider: { provider: hostOf(url), code: null, httpStatus: null, requestId: null, message: messageOf(thrown.cause ?? thrown) }
      }),
      { cause: thrown }
    )
  }
}
