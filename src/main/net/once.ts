// Fetch for billed POSTs. Chromium re-sends a request when a reused keep-alive connection breaks before any response
// byte, which creates a second task. Each request here goes out on a fresh connection.

import { API_PICTURE_ANSWER_MAX_BYTES, AnswerTooLarge, NULL_BODY_STATUS } from './body'
import type { FetchLike } from './types'

export interface OnceChannel {
  fetch: FetchLike
  closeAllConnections(): Promise<void>
}

export interface FetchOnceDeps {
  open(index: number): OnceChannel
  maxBytes?: number
}

interface Slot {
  channel: OnceChannel
  busy: boolean
}

const ONCE_RELAY_MAX_BYTES = API_PICTURE_ANSWER_MAX_BYTES

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | null): Promise<T> {
  if (signal === null) return work
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** One request per channel at a time. A channel is free again when the response body has ended. */
export function createFetchOnce(deps: FetchOnceDeps): FetchLike {
  const maxBytes = deps.maxBytes ?? ONCE_RELAY_MAX_BYTES
  const slots: Slot[] = []

  const acquire = (): Slot => {
    let slot = slots.find((s) => !s.busy)
    if (slot === undefined) {
      slot = { channel: deps.open(slots.length), busy: false }
      slots.push(slot)
    }
    slot.busy = true
    return slot
  }

  return async (input, init) => {
    const signal = init?.signal ?? null
    if (signal?.aborted) throw abortReason(signal)
    const slot = acquire()
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      slot.busy = false
    }
    // cancelling a reader does not end the transfer in Chromium, aborting does
    const cut = new AbortController()
    try {
      await unlessAborted(slot.channel.closeAllConnections(), signal)
      const response = await slot.channel.fetch(input, { ...init, signal: signal === null ? cut.signal : AbortSignal.any([signal, cut.signal]) })
      const body = response.body
      // the Response constructor throws on a body for these statuses
      if (body === null || NULL_BODY_STATUS.has(response.status)) {
        release()
        return response
      }
      // read whole here: the channel's next request closes its connections
      const reader = body.getReader()
      let cancelled = false
      let relayed = 0
      const relay = new ReadableStream<Uint8Array>({
        start(controller) {
          void (async () => {
            try {
              for (;;) {
                const { done, value } = await reader.read()
                if (cancelled) return
                if (done) break
                relayed += value.byteLength
                if (relayed > maxBytes) {
                  cancelled = true
                  release()
                  controller.error(new AnswerTooLarge(maxBytes))
                  await reader.cancel().catch(() => undefined)
                  cut.abort()
                  return
                }
                controller.enqueue(value)
              }
              release()
              controller.close()
            } catch (thrown) {
              release()
              if (!cancelled) controller.error(thrown)
            }
          })()
        },
        async cancel(reason) {
          cancelled = true
          release()
          try {
            await reader.cancel(reason)
          } finally {
            cut.abort()
          }
        }
      })
      return new Response(relay, { status: response.status, statusText: response.statusText, headers: response.headers })
    } catch (thrown) {
      release()
      throw thrown
    }
  }
}
