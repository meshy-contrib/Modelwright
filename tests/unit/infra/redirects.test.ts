import { describe, expect, it } from 'vitest'
import { hostKind, isLoopbackHost } from '@shared/hosts'
import { installRedirectGuard, keepOnHost, redirectProblem } from '@main/net/redirects'
import type { WebRequestLike } from '@main/net/redirects'

describe('redirectProblem', () => {
  it.each([
    ['https://api.example.com/v1/task', 'https://cdn.example.com/files/model.glb?sig=1'],
    ['https://cdn.example.com/a', 'https://cdn.example.com/b'],
    ['https://cdn.example.com/a', 'https://xn--fiq228c.example/b'],
    ['http://relay.lan:3000/v1', 'https://relay.example.com/v1'],
    ['http://relay.lan:3000/v1', 'http://relay.lan:3000/v2'],
    ['http://RELAY.lan:3000/v1', 'http://relay.lan:3000/v2'],
    ['http://192.168.1.5:8080/a', 'http://192.168.1.5:8080/b'],
    ['http://127.0.0.1:8000/a', 'http://localhost:8000/b'],
    ['http://[::1]:8000/a', 'http://127.0.0.1:8000/b'],
    ['https://nas.lan/a', 'https://NAS.lan:443/b'],
    ['https://localhost:8443/a', 'https://127.0.0.1:8443/b'],
    ['https://127.0.0.1:8443/a', 'https://cdn.example.com/b']
  ])('follows a redirect from %s to %s', (from, to) => {
    expect(redirectProblem(from, to)).toBeNull()
  })

  it.each([
    ['https://cdn.example.com/a', 'http://cdn.example.com/a', 'it leads from https back to plain http'],
    ['https://cdn.example.com/a', 'http://other.example.net/a', 'it leads from https back to plain http'],
    ['https://127.0.0.1:8443/a', 'http://127.0.0.1:8000/a', 'it leads from https back to plain http'],
    ['https://cdn.example.com/a', 'https://127.0.0.1:8443/a', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://localhost/a', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://192.168.1.1/admin', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://10.0.0.8/x', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://169.254.169.254/latest/meta-data', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://[::1]/x', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://[fd00::1]/x', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://[::ffff:127.0.0.1]/x', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://router/x', 'it leads from a public address to this machine or a private network'],
    ['https://cdn.example.com/a', 'https://nas.local/x', 'it leads from a public address to this machine or a private network'],
    ['http://public.example.com/a', 'http://127.0.0.1:8000/a', 'it leads from a public address to this machine or a private network'],
    ['http://relay.lan:3000/v1', 'http://other.lan:3000/v1', 'it hands a plain http request on to another host'],
    ['http://relay.lan:3000/v1', 'http://evil.example.com/v1', 'it hands a plain http request on to another host'],
    ['http://127.0.0.1:8000/a', 'http://192.168.1.5/a', 'it hands a plain http request on to another host'],
    ['http://relay.lan:3000/v1', 'http://relay.lan:9000/v2', 'it hands a plain http request on to another port'],
    ['http://127.0.0.1:11434/api', 'http://127.0.0.1:9999/admin', 'it hands a plain http request on to another port'],
    ['http://127.0.0.1:11434/api', 'http://localhost:9999/admin', 'it hands a plain http request on to another host'],
    ['http://192.168.1.5:8080/a', 'http://127.0.0.1:8000/b', 'it hands a plain http request on to another host'],
    ['https://nas.lan/a', 'https://192.168.1.9/b', 'it leads to another address on this machine or a private network'],
    ['https://nas.lan/a', 'https://nas.lan:8443/b', 'it leads to another address on this machine or a private network'],
    ['https://127.0.0.1:8443/a', 'https://127.0.0.1:9443/b', 'it leads to another address on this machine or a private network'],
    ['https://cdn.example.com/a', 'https://user:pw@cdn.example.com/a', 'it carries a user name or password'],
    ['http://127.0.0.1:8000/a', 'http://user@127.0.0.1:8000/a', 'it carries a user name or password'],
    ['https://cdn.example.com/a', 'file:///C:/Windows/win.ini', 'the scheme file: is not requested'],
    ['https://cdn.example.com/a', 'ftp://cdn.example.com/a', 'the scheme ftp: is not requested'],
    ['https://cdn.example.com/a', 'data:text/plain,hello', 'the scheme data: is not requested'],
    ['https://cdn.example.com/a', 'not an address', 'it is not an address']
  ])('refuses a redirect from %s to %s', (from, to, problem) => {
    expect(redirectProblem(from, to)).toBe(problem)
  })
})

describe('hostKind', () => {
  it.each([
    ['localhost', 'loopback'],
    ['LOCALHOST.', 'loopback'],
    ['dev.localhost', 'loopback'],
    ['127.0.0.1', 'loopback'],
    ['127.255.0.9', 'loopback'],
    ['[::1]', 'loopback'],
    ['10.0.0.8', 'lan'],
    ['172.16.4.1', 'lan'],
    ['172.31.255.255', 'lan'],
    ['192.168.1.5', 'lan'],
    ['100.64.0.1', 'lan'],
    ['100.127.255.254', 'lan'],
    ['[fd12:3456::1]', 'lan'],
    ['nas', 'lan'],
    ['relay.lan', 'lan'],
    ['printer.local', 'lan'],
    ['gw.internal', 'lan'],
    ['box.home.arpa', 'lan'],
    ['0.0.0.0', 'special'],
    ['169.254.169.254', 'special'],
    ['224.0.0.1', 'special'],
    ['255.255.255.255', 'special'],
    ['[::]', 'special'],
    ['[fe80::1]', 'special'],
    ['[ff02::1]', 'special'],
    ['[::ffff:127.0.0.1]', 'special'],
    ['[::ffff:192.168.1.5]', 'special'],
    ['[not-an-address]', 'special'],
    ['', 'special'],
    ['172.32.0.1', 'public'],
    ['100.128.0.1', 'public'],
    ['8.8.8.8', 'public'],
    ['[2001:4860:4860::8888]', 'public'],
    ['[::ffff:8.8.8.8]', 'public'],
    ['api.example.com', 'public'],
    ['localhost.example.com', 'public'],
    ['127.0.0.1.example.com', 'public']
  ])('classifies %s as %s', (host, kind) => {
    expect(hostKind(host)).toBe(kind)
  })

  it('recognises loopback hosts with and without brackets', () => {
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('[::1]')).toBe(true)
    expect(isLoopbackHost('0:0:0:0:0:0:0:1')).toBe(true)
    expect(isLoopbackHost('Localhost')).toBe(true)
    expect(isLoopbackHost('127.1.2.3')).toBe(true)
    expect(isLoopbackHost('192.168.0.1')).toBe(false)
    expect(isLoopbackHost('::ffff:127.0.0.1')).toBe(false)
  })
})

function recorder(): {
  webRequest: WebRequestLike
  hop(id: number, url: string): { cancel?: boolean }
  completed(id: number): void
  failed(id: number): void
} {
  let before: Parameters<WebRequestLike['onBeforeRequest']>[0] | null = null
  let completed: Parameters<WebRequestLike['onCompleted']>[0] | null = null
  let failed: Parameters<WebRequestLike['onErrorOccurred']>[0] | null = null
  return {
    webRequest: {
      onBeforeRequest: (listener) => void (before = listener),
      onCompleted: (listener) => void (completed = listener),
      onErrorOccurred: (listener) => void (failed = listener)
    },
    hop(id, url) {
      let answer: { cancel?: boolean } | null = null
      before?.({ id, url }, (response) => (answer = response))
      if (answer === null) throw new Error('the guard did not answer')
      return answer
    },
    completed: (id) => completed?.({ id }),
    failed: (id) => failed?.({ id })
  }
}

describe('installRedirectGuard', () => {
  it('lets allowed redirects through and forgets ended requests', () => {
    const chromium = recorder()
    const guard = installRedirectGuard(chromium.webRequest)
    expect(chromium.hop(1, 'https://api.example.com/task/1')).toEqual({})
    expect(chromium.hop(1, 'https://cdn.example.com/a.glb')).toEqual({})
    expect(chromium.hop(1, 'https://cdn2.example.com/a.glb')).toEqual({})
    chromium.completed(1)
    // the id starts over, so this is no redirect
    expect(chromium.hop(1, 'http://127.0.0.1:8000/x')).toEqual({})
    expect(guard.takeRefusal('https://api.example.com/task/1')).toBeNull()
  })

  it('cancels a refused hop and returns the refusal once', () => {
    const chromium = recorder()
    const told: unknown[] = []
    const guard = installRedirectGuard(chromium.webRequest, (refusal) => told.push(refusal))
    expect(chromium.hop(5, 'https://cdn.example.com/a.glb?sig=abc#part')).toEqual({})
    expect(chromium.hop(5, 'http://cdn.example.com/a.glb?sig=abc')).toEqual({ cancel: true })
    chromium.failed(5)
    expect(told).toEqual([{ toHost: 'cdn.example.com', fromHost: 'cdn.example.com', problem: 'it leads from https back to plain http' }])
    expect(guard.takeRefusal('https://cdn.example.com/a.glb?sig=abc')).toEqual({ toHost: 'cdn.example.com', problem: 'it leads from https back to plain http' })
    expect(guard.takeRefusal('https://cdn.example.com/a.glb?sig=abc')).toBeNull()
  })

  it('checks each hop against the previous one', () => {
    const chromium = recorder()
    const guard = installRedirectGuard(chromium.webRequest)
    expect(chromium.hop(9, 'http://relay.lan:3000/files/1')).toEqual({})
    expect(chromium.hop(9, 'https://cdn.example.com/files/1')).toEqual({})
    expect(chromium.hop(9, 'https://192.168.1.1/admin')).toEqual({ cancel: true })
    expect(guard.takeRefusal('http://relay.lan:3000/files/1')).toMatchObject({ toHost: '192.168.1.1' })
  })

  it('keeps requests apart by id', () => {
    const chromium = recorder()
    const guard = installRedirectGuard(chromium.webRequest)
    expect(chromium.hop(1, 'https://a.example.com/x')).toEqual({})
    expect(chromium.hop(2, 'http://127.0.0.1:8000/y')).toEqual({})
    // allowed from its own address, not from request 1's
    expect(chromium.hop(2, 'http://127.0.0.1:8000/z')).toEqual({})
    expect(chromium.hop(1, 'https://127.0.0.1:8443/x')).toEqual({ cancel: true })
    expect(guard.takeRefusal('http://127.0.0.1:8000/y')).toBeNull()
    expect(guard.takeRefusal('https://a.example.com/x')).not.toBeNull()
  })

  it('keeps a request with a key on its host', () => {
    const chromium = recorder()
    const guard = installRedirectGuard(chromium.webRequest)
    const release = keepOnHost('https://api.example.com/v1/messages')
    expect(chromium.hop(1, 'https://api.example.com/v1/messages')).toEqual({})
    expect(chromium.hop(1, 'https://API.example.com/v2/messages')).toEqual({})
    expect(chromium.hop(1, 'https://elsewhere.example.net/v1/messages')).toEqual({ cancel: true })
    expect(guard.takeRefusal('https://api.example.com/v1/messages')).toEqual({ toHost: 'elsewhere.example.net', problem: 'it hands a request with a key on to another host' })
    // a download from the same service goes where it is sent
    expect(chromium.hop(2, 'https://api.example.com/files/1')).toEqual({})
    expect(chromium.hop(2, 'https://cdn.example.com/files/1')).toEqual({})
    release()
    release()
    expect(chromium.hop(3, 'https://api.example.com/v1/messages')).toEqual({})
    expect(chromium.hop(3, 'https://elsewhere.example.net/v1/messages')).toEqual({})
  })

  it('counts two requests with a key to one address', () => {
    const chromium = recorder()
    installRedirectGuard(chromium.webRequest)
    const first = keepOnHost('https://api.example.com/v1/tasks')
    const second = keepOnHost('https://api.example.com/v1/tasks')
    first()
    expect(chromium.hop(1, 'https://api.example.com/v1/tasks')).toEqual({})
    expect(chromium.hop(1, 'https://elsewhere.example.net/v1/tasks')).toEqual({ cancel: true })
    second()
    expect(chromium.hop(2, 'https://api.example.com/v1/tasks')).toEqual({})
    expect(chromium.hop(2, 'https://elsewhere.example.net/v1/tasks')).toEqual({})
  })

  it('cancels a refused hop when reporting throws', () => {
    const chromium = recorder()
    installRedirectGuard(chromium.webRequest, () => {
      throw new Error('log is full')
    })
    expect(chromium.hop(3, 'https://cdn.example.com/a')).toEqual({})
    expect(chromium.hop(3, 'https://user:pw@cdn.example.com/a')).toEqual({ cancel: true })
  })

  it('limits the number of tracked requests', () => {
    const chromium = recorder()
    installRedirectGuard(chromium.webRequest)
    for (let id = 1; id <= 6000; id++) chromium.hop(id, `https://cdn.example.com/${id}`)
    // the oldest is forgotten and counts as a first request
    expect(chromium.hop(1, 'http://cdn.example.com/1')).toEqual({})
    expect(chromium.hop(6000, 'http://cdn.example.com/6000')).toEqual({ cancel: true })
  })
})
