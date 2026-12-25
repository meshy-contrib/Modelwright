// Reads API answers up to a byte limit. Cancelling a reader does not end the transfer on Chromium's stack, so a
// cut-off also aborts the request (`onCutOff`).

/** JSON answers. The largest in use, a provider's model list, is a few hundred KB. */
export const API_ANSWER_MAX_BYTES = 8 * 1024 * 1024
export const API_PICTURE_ANSWER_MAX_BYTES = 256 * 1024 * 1024

export class AnswerTooLarge extends Error {
  readonly limitBytes: number
  constructor(limitBytes: number) {
    super(`The answer is larger than ${limitBytes} bytes; reading it was stopped`)
    this.name = 'AnswerTooLarge'
    this.limitBytes = limitBytes
  }
}

/** The Response constructor throws on a body for these. */
export const NULL_BODY_STATUS: ReadonlySet<number> = new Set([101, 204, 205, 304])

const cutters = new WeakMap<Response, () => void>()

export function onCutOff<R extends Response>(response: R, cut: () => void): R {
  cutters.set(response, cut)
  return response
}

export function cutOff(response: Response): void {
  try {
    cutters.get(response)?.()
  } catch {
    // already over
  }
}

/** Rejects with `AnswerTooLarge` above `maxBytes` (decoded), by declared length or by what arrives. */
export async function readTextCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '')
  const body = response.body
  if (Number.isFinite(declared) && declared > maxBytes) {
    await body?.cancel().catch(() => undefined)
    cutOff(response)
    throw new AnswerTooLarge(maxBytes)
  }
  if (body === null) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value === undefined) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      cutOff(response)
      throw new AnswerTooLarge(maxBytes)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

/** `Retry-After` (seconds or an HTTP date) in ms; undefined when absent or unparsable. */
export function retryAfterMs(headers: Headers, nowMs: number): number | undefined {
  const raw = headers.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000))
  const date = Date.parse(raw)
  return Number.isFinite(date) ? Math.max(0, date - nowMs) : undefined
}
