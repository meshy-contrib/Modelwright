import type { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequestFetch } from '@main/net/requestFetch'

type FakeOutgoing = EventEmitter & { aborted: number }

const state = vi.hoisted(() => ({ requests: [] as unknown[] }))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  return {
    net: {
      request: (): unknown => {
        const outgoing = Object.assign(new Emitter(), {
          aborted: 0,
          setHeader: () => undefined,
          write: () => undefined,
          end: () => undefined,
          abort: () => void outgoing.aborted++
        })
        state.requests.push(outgoing)
        return outgoing
      }
    }
  }
})

const fetchViaRequest = createRequestFetch({} as never, () => null)

function start(init?: RequestInit): { pending: Promise<Response>; outgoing: FakeOutgoing } {
  const pending = fetchViaRequest('https://api.example.com/v1/tasks', init)
  expect(state.requests.length).toBe(1)
  return { pending, outgoing: state.requests[0] as FakeOutgoing }
}

function answer(statusCode: number, statusMessage: string, body = ''): Readable {
  return Object.assign(Readable.from(body === '' ? [] : [Buffer.from(body)]), { statusCode, statusMessage, headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  state.requests.length = 0
})

describe('createRequestFetch', () => {
  it('rejects a status outside the range of a Response', async () => {
    const controller = new AbortController()
    const { pending, outgoing } = start({ signal: controller.signal })
    const incoming = answer(999, 'Denied', 'no')
    expect(() => outgoing.emit('response', incoming)).not.toThrow()
    await expect(pending).rejects.toBeInstanceOf(RangeError)
    expect(outgoing.aborted).toBe(1)
    expect(incoming.destroyed).toBe(true)
    controller.abort()
    expect(outgoing.aborted).toBe(1)
  })

  it('rejects an informational status', async () => {
    const { pending, outgoing } = start()
    expect(() => outgoing.emit('response', answer(101, 'Switching Protocols'))).not.toThrow()
    await expect(pending).rejects.toBeInstanceOf(RangeError)
    expect(outgoing.aborted).toBe(1)
  })

  it('drops a status text that is not a valid reason phrase', async () => {
    for (const text of ['成功', 'line\nbreak', 'del\u007f']) {
      state.requests.length = 0
      const { pending, outgoing } = start()
      expect(() => outgoing.emit('response', answer(200, text, '{"ok":true}'))).not.toThrow()
      const response = await pending
      expect(response.status).toBe(200)
      expect(response.statusText).toBe('')
      expect(await response.json()).toEqual({ ok: true })
      expect(outgoing.aborted).toBe(0)
    }
  })

  it('keeps an ASCII or Latin-1 status text', async () => {
    for (const text of ['Not Found', 'Pas trouv\u00e9', 'tab\there', '']) {
      state.requests.length = 0
      const { pending, outgoing } = start()
      outgoing.emit('response', answer(404, text, '{"found":false}'))
      const response = await pending
      expect(response.status).toBe(404)
      expect(response.statusText).toBe(text)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(await response.json()).toEqual({ found: false })
    }
  })
})
