// Fetch for proxies with a user name. `session.fetch` gives no access to the `login` event and ends in 407 there.

import { net } from 'electron'
import type { Session } from 'electron'
import { Readable } from 'node:stream'
import { NULL_BODY_STATUS } from './body'
import type { FetchLike } from './types'

const STATUS_TEXT = /^[\t\x20-\x7e\x80-\xff]*$/

export interface ProxyCredentials {
  username: string
  password: string
}

export function createRequestFetch(session: Session, credentials: () => ProxyCredentials | null): FetchLike {
  return async (input, init) => {
    const request = new Request(input, init)
    const signal = request.signal
    const abortReason = (): unknown => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
    if (signal.aborted) throw abortReason()
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : null

    return new Promise<Response>((resolve, reject) => {
      const outgoing = net.request({
        session,
        method: request.method,
        url: request.url,
        // 'manual' counts as 'error': an opaque redirect response cannot be built from a ClientRequest
        redirect: request.redirect === 'follow' ? 'follow' : 'error',
        credentials: request.credentials === 'omit' ? 'omit' : 'include',
        cache: request.cache
      })
      for (const [name, value] of request.headers) outgoing.setHeader(name, value)

      let offered = false
      outgoing.on('login', (authInfo, callback) => {
        const found = authInfo.isProxy ? credentials() : null
        // a second challenge means the credentials were rejected
        if (found && !offered) {
          offered = true
          callback(found.username, found.password)
        } else {
          callback()
        }
      })

      let incomingBody: Readable | null = null
      const onAbort = (): void => {
        const reason = abortReason()
        reject(reason)
        incomingBody?.destroy(reason instanceof Error ? reason : new DOMException('The operation was aborted.', 'AbortError'))
        outgoing.abort()
      }
      signal.addEventListener('abort', onAbort, { once: true })

      outgoing.on('response', (incoming) => {
        const headers = new Headers()
        for (const [name, value] of Object.entries(incoming.headers)) {
          try {
            headers.set(name, Array.isArray(value) ? value.join(', ') : value)
          } catch {
            // value the Headers class does not accept
          }
        }
        const noBody = NULL_BODY_STATUS.has(incoming.statusCode) || request.method === 'HEAD'
        let stream: ReadableStream<Uint8Array> | null = null
        if (!noBody) {
          if (incoming instanceof Readable) incomingBody = incoming
          stream =
            incoming instanceof Readable
              ? (Readable.toWeb(incoming) as ReadableStream<Uint8Array>)
              : new ReadableStream<Uint8Array>({
                  start(controller) {
                    incoming.on('data', (chunk) => controller.enqueue(new Uint8Array(chunk)))
                    incoming.on('end', () => controller.close())
                    incoming.on('error', (error) => controller.error(error))
                    incoming.on('aborted', () => controller.error(abortReason()))
                  }
                })
        }
        // Response throws outside 200–599
        let response: Response
        try {
          response = new Response(stream, {
            status: incoming.statusCode,
            statusText: STATUS_TEXT.test(incoming.statusMessage) ? incoming.statusMessage : '',
            headers
          })
        } catch (error) {
          signal.removeEventListener('abort', onAbort)
          incomingBody?.destroy()
          outgoing.abort()
          reject(error)
          return
        }
        resolve(response)
      })
      outgoing.on('error', (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      })

      if (body) outgoing.write(body)
      outgoing.end()
    })
  }
}
