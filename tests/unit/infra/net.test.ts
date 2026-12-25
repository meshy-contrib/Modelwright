import { describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { hostOf, netErrorCode, networkError, toFetchFailure } from '@main/net/errors'
import { DEFAULT_PROXY_BYPASS, normalizeProxyHost, proxyCredentials, toProxyConfig } from '@main/net/proxy'

describe('toProxyConfig', () => {
  it('maps the system and direct modes', () => {
    expect(toProxyConfig({ mode: 'system' })).toEqual({ mode: 'system' })
    expect(toProxyConfig({ mode: 'direct' })).toEqual({ mode: 'direct' })
  })

  it('maps a manual HTTP proxy with the default bypass list', () => {
    expect(toProxyConfig({ mode: 'manual', scheme: 'http', host: '127.0.0.1', port: 7890, username: null, bypass: null })).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:7890',
      proxyBypassRules: DEFAULT_PROXY_BYPASS
    })
  })

  it('maps a manual SOCKS5 proxy and keeps a custom bypass list', () => {
    expect(
      toProxyConfig({ mode: 'manual', scheme: 'socks5', host: ' proxy.lan ', port: 1080, username: 'u', bypass: ' *.corp.example;<local> ' })
    ).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://proxy.lan:1080', proxyBypassRules: '*.corp.example;<local>' })
  })

  it('uses the default bypass list for a blank one', () => {
    expect(toProxyConfig({ mode: 'manual', scheme: 'http', host: 'h', port: 1, username: null, bypass: '   ' }).proxyBypassRules).toBe('<local>')
  })

  it('maps a PAC URL', () => {
    expect(toProxyConfig({ mode: 'pac', url: ' http://127.0.0.1:7890/proxy.pac ' })).toEqual({
      mode: 'pac_script',
      pacScript: 'http://127.0.0.1:7890/proxy.pac'
    })
  })

  it('keeps credentials out of the proxy rules', () => {
    const cfg = toProxyConfig({ mode: 'manual', scheme: 'http', host: 'user:pw@proxy.lan:3128/path', port: 8080, username: 'user', bypass: null })
    expect(cfg.proxyRules).toBe('http://proxy.lan:8080')
  })
})

describe('normalizeProxyHost', () => {
  it('strips scheme, port and spaces from a pasted host', () => {
    expect(normalizeProxyHost('http://127.0.0.1:7890/')).toBe('127.0.0.1')
    expect(normalizeProxyHost('socks5://proxy.lan')).toBe('proxy.lan')
    expect(normalizeProxyHost('::1')).toBe('[::1]')
    expect(normalizeProxyHost('[fe80::1]:1080')).toBe('[fe80::1]')
    expect(normalizeProxyHost('  host.example  ')).toBe('host.example')
  })
})

describe('proxyCredentials', () => {
  it('returns credentials only for a manual proxy with a user name', () => {
    expect(proxyCredentials({ mode: 'system' }, 'pw')).toBeNull()
    expect(proxyCredentials({ mode: 'manual', scheme: 'http', host: 'h', port: 1, username: null, bypass: null }, 'pw')).toBeNull()
    expect(proxyCredentials({ mode: 'manual', scheme: 'http', host: 'h', port: 1, username: ' ', bypass: null }, 'pw')).toBeNull()
    expect(proxyCredentials({ mode: 'manual', scheme: 'http', host: 'h', port: 1, username: 'bob', bypass: null }, 'pw')).toEqual({
      username: 'bob',
      password: 'pw'
    })
    expect(proxyCredentials({ mode: 'manual', scheme: 'http', host: 'h', port: 1, username: 'bob', bypass: null }, null)?.password).toBe('')
  })
})

describe('transport errors', () => {
  it('reads Chromium and Node error codes', () => {
    expect(netErrorCode(new Error('net::ERR_PROXY_CONNECTION_FAILED'))).toBe('ERR_PROXY_CONNECTION_FAILED')
    expect(netErrorCode(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))).toBe('ECONNREFUSED')
    expect(netErrorCode(new Error('whatever'))).toBeNull()
    expect(netErrorCode('string')).toBeNull()
  })

  it('reports network failures with the host only', () => {
    const url = 'https://cdn.example.com/models/a.glb?X-Amz-Signature=SECRET'
    const refused = networkError(new Error('net::ERR_CONNECTION_REFUSED'), url)
    expect(refused).toMatchObject({ kind: 'network', retryable: true, details: { host: 'cdn.example.com', code: 'ERR_CONNECTION_REFUSED' } })
    expect(JSON.stringify(refused)).not.toContain('SECRET')
    expect(JSON.stringify(refused)).not.toContain('a.glb')
    expect(networkError(new Error('net::ERR_CONNECTION_TIMED_OUT'), url).kind).toBe('timeout')
    expect(networkError(new Error('net::ERR_NAME_NOT_RESOLVED'), url).messageZh).toContain('域名解析失败')
    expect(networkError(new Error('net::ERR_TUNNEL_CONNECTION_FAILED'), url).messageZh).toContain('代理')
    expect(networkError(new Error('net::ERR_CERT_AUTHORITY_INVALID'), url).messageZh).toContain('证书')
    expect(hostOf('not a url')).toBe('invalid-url')
  })

  it('passes aborts through and wraps other failures', () => {
    const url = 'https://api.example.com/v3/task'
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    const controller = new AbortController()
    controller.abort()
    expect(toFetchFailure(abort, url, controller.signal)).toBe(abort)

    const timeoutSignal = AbortSignal.abort(new DOMException('timed out', 'TimeoutError'))
    const timedOut = toFetchFailure(new DOMException('The operation was aborted.', 'AbortError'), url, timeoutSignal)
    expect(timedOut).toBeInstanceOf(AppFailure)
    expect((timedOut as AppFailure).error.kind).toBe('timeout')

    const wrapped = toFetchFailure(new Error('net::ERR_INTERNET_DISCONNECTED'), url)
    expect(wrapped).toBeInstanceOf(AppFailure)
    expect((wrapped as AppFailure).error).toMatchObject({ kind: 'network', retryable: true })

    const own = new AppFailure({ kind: 'auth', message: 'x', retryable: false })
    expect(toFetchFailure(own, url)).toBe(own)
  })
})
