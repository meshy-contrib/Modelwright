import type { Clock } from '@shared/common'

/** `sleep` rejects with an AbortError when its signal aborts. */
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      const abortError = (): DOMException => new DOMException('The operation was aborted.', 'AbortError')
      if (signal?.aborted) {
        reject(abortError())
        return
      }
      const onAbort = (): void => {
        clearTimeout(timer)
        reject(abortError())
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, Math.max(0, ms))
      signal?.addEventListener('abort', onAbort, { once: true })
    })
}
