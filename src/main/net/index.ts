// Requests run on the in-memory session `m3d-api` (Chromium stack: system proxy, PAC / WPAD, OS certificates).
// Billed requests (`fetchOnce`) go out in separate sessions, see ./once.ts.

import { net as electronNet, session } from 'electron'
import { AppFailure, appError, detailsOf, toAppError } from '@shared/common'
import type { AppError, Clock, Logger } from '@shared/common'
import type { ProxySettings } from '@shared/domain/settings'
import type { NetProbeResult } from '@shared/ipc/contract'
import { downloadFile } from './download'
import { displayPacUrl, hostOf, isLoopbackUrl, offlineFailure, PAC_UNAVAILABLE, toFetchFailure } from './errors'
import type { NetFailureContext } from './errors'
import { createFetchOnce } from './once'
import type { OnceChannel } from './once'
import { proxyCredentials, toProxyConfig } from './proxy'
import type { ProxyConfigLike } from './proxy'
import { installRedirectGuard, keepOnHost } from './redirects'
import type { RedirectRefusal } from './redirects'
import { createRequestFetch } from './requestFetch'
import type { ProxyCredentials } from './requestFetch'
import { quicDisabled } from './switches'
import type { DownloadOptions, FetchLike, Net } from './types'

export interface NetDeps {
  log: Logger
  clock: Clock
  partition?: string
}

/** In-memory, there is no `persist:` prefix. */
const API_PARTITION = 'm3d-api'

function oncePartition(partition: string, index: number): string {
  return `${partition}-once-${index}`
}

const DEFAULT_PROBE_TIMEOUT_MS = 10_000

const UNKNOWN_ROUTE = 'UNKNOWN'

/** Electron's session fetch would also read `file:` URLs. */
function assertHttpUrl(input: string | URL): string {
  const text = String(input)
  let protocol = ''
  try {
    protocol = new URL(text).protocol
  } catch {
    // reported below
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new AppFailure(
      appError('validation', `Only http(s) URLs can be requested (${protocol || 'invalid URL'})`, { messageZh: '只允许请求 http(s) 地址', messageJa: 'リクエストできるのは http(s) のアドレスだけです' })
    )
  }
  return text
}

function redirectRefusedError(url: string, refusal: RedirectRefusal): AppError {
  const host = hostOf(url)
  return appError('network', `The server redirected to an unsafe address, so the request was stopped: ${refusal.problem} (${host} → ${refusal.toHost})`, {
    messageZh: `服务器将请求重定向到不安全的地址，已停止（${host} → ${refusal.toHost}）`,
    messageJa: `サーバーが安全でないアドレスへ転送しようとしたため、中止しました（${host} → ${refusal.toHost}）`,
    retryable: false,
    details: { host, reason: 'redirect_refused', toHost: refusal.toHost, problem: refusal.problem }
  })
}

interface OnceProxy {
  config: ProxyConfigLike
  credentials: ProxyCredentials | null
}

/** One per partition, the `fetchOnce` sessions are found by name. */
export function createNet(deps: NetDeps): Net {
  const log = deps.log.child('net')
  const partition = deps.partition ?? API_PARTITION
  const ses = session.fromPartition(partition)
  let credentials: ProxyCredentials | null = null

  if (!quicDisabled()) {
    log.error('QUIC is still enabled, applyNetSwitches() has to run before the app is ready')
  }

  /** Settings `applyProxy` applied last, null = Chromium's default (system proxy). */
  let appliedProxy: ProxySettings | null = null
  const failureContext = (): NetFailureContext => ({ pacUrl: appliedProxy?.mode === 'pac' ? appliedProxy.url : null })

  const plainFetch: FetchLike = (input, init) => ses.fetch(String(input), init)
  const authFetch = createRequestFetch(ses, () => credentials)

  const redirects = installRedirectGuard(ses.webRequest, (refusal) => log.warn('a redirect was not followed', { from: refusal.fromHost, to: refusal.toHost, problem: refusal.problem }))

  const fetch: FetchLike = async (input, init) => {
    const url = assertHttpUrl(input)
    try {
      // an authenticating proxy needs the request-based fetch (./requestFetch.ts)
      return await (credentials ? authFetch(url, init) : plainFetch(url, init))
    } catch (thrown) {
      // Chromium only reports "blocked by client"
      const refused = redirects.takeRefusal(url)
      if (refused !== null) throw new AppFailure(redirectRefusedError(url, refused), { cause: thrown })
      throw toFetchFailure(thrown, url, init?.signal, failureContext())
    }
  }

  // fetchOnce

  /** Each `fetchOnce` session takes it over right before its next request. null = system proxy. */
  let onceProxy: OnceProxy | null = null

  const openOnce = (index: number): OnceChannel => {
    const once = session.fromPartition(oncePartition(partition, index), { cache: false })
    let applied: OnceProxy | null = null
    const requestFetch = createRequestFetch(once, () => applied?.credentials ?? null)
    const guard = installRedirectGuard(once.webRequest, (refusal) => log.warn('a redirect of a billed request was not followed', { from: refusal.fromHost, to: refusal.toHost, problem: refusal.problem }))
    return {
      fetch: async (input, init) => {
        const sealed: RequestInit = { ...init, credentials: 'omit', cache: 'no-store' }
        try {
          return await (applied?.credentials ? requestFetch(input, sealed) : once.fetch(String(input), sealed))
        } catch (thrown) {
          const refused = guard.takeRefusal(String(input))
          if (refused !== null) throw new AppFailure(redirectRefusedError(String(input), refused), { cause: thrown })
          throw thrown
        }
      },
      async closeAllConnections(): Promise<void> {
        while (applied !== onceProxy) {
          const next = onceProxy
          if (next === null) break
          await once.setProxy(next.config)
          await once.clearAuthCache()
          applied = next
        }
        await once.closeAllConnections()
      }
    }
  }

  const once = createFetchOnce({ open: openOnce })
  let warnedPlainHttpBehindAuthProxy = false

  const fetchOnce: FetchLike = async (input, init) => {
    const url = assertHttpUrl(input)
    if (!isLoopbackUrl(url) && !electronNet.isOnline()) throw offlineFailure(url)
    if (credentials !== null && /^http:/i.test(url) && !warnedPlainHttpBehindAuthProxy) {
      // plain HTTP: the proxy's 407 is answered on the same connection, which Chromium then counts as reused
      warnedPlainHttpBehindAuthProxy = true
      log.warn('billed request to a plain-HTTP address through an authenticating proxy', { host: hostOf(url) })
    }
    try {
      return await once(url, init)
    } catch (thrown) {
      throw toFetchFailure(thrown, url, init?.signal, failureContext())
    }
  }

  const resolveProxy = (url: string): Promise<string> => ses.resolveProxy(url)

  return {
    fetch,
    fetchOnce,
    keepOnHost,

    async download(options: DownloadOptions) {
      assertHttpUrl(options.url)
      return downloadFile({ fetch, clock: deps.clock, log }, options)
    },

    async applyProxy(proxy: ProxySettings, password: string | null, directHosts: readonly string[] = []): Promise<void> {
      const config = toProxyConfig(proxy, directHosts)
      await ses.setProxy(config)
      appliedProxy = proxy
      credentials = proxyCredentials(proxy, password)
      // `fetchOnce` sessions switch before their next request, so requests in flight can finish
      onceProxy = { config, credentials }
      await ses.clearAuthCache()
      // open keep-alive sockets would use the old configuration
      await ses.closeAllConnections()
      log.info('proxy applied', { mode: proxy.mode, rules: config.proxyRules ?? config.pacScript ?? null, auth: credentials !== null })
    },

    resolveProxy,

    async probe(url: string, timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS): Promise<NetProbeResult> {
      let resolvedProxy = UNKNOWN_ROUTE
      try {
        resolvedProxy = (await resolveProxy(url)).trim()
      } catch {
        // fails again below, with a proper error
      }
      // the route is empty when a PAC script could not be loaded
      const pacUrl = failureContext().pacUrl
      if (resolvedProxy === '') resolvedProxy = pacUrl ? `PAC ${displayPacUrl(pacUrl)}` : UNKNOWN_ROUTE
      const started = deps.clock.now()
      try {
        const response = await fetch(url, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) })
        const ms = Math.max(0, Math.round(deps.clock.now() - started))
        await response.body?.cancel().catch(() => undefined)
        if (response.status === 407) {
          const host = hostOf(url)
          return {
            url,
            resolvedProxy,
            ok: false,
            httpStatus: 407,
            ms,
            error: appError('network', `The proxy server requires authentication. Check the user name and password in the proxy settings (${host})`, {
              messageZh: `代理服务器要求身份验证，请检查代理设置中的用户名和密码（${host}）`,
              messageJa: `プロキシサーバーが認証を求めています。プロキシ設定のユーザー名とパスワードを確認してください（${host}）`,
              retryable: false,
              details: { host, httpStatus: 407 }
            })
          }
        }
        return { url, resolvedProxy, ok: true, httpStatus: response.status, ms, error: null }
      } catch (thrown) {
        const error = toAppError(thrown)
        if (pacUrl && detailsOf(error)['code'] === PAC_UNAVAILABLE) resolvedProxy = `PAC ${displayPacUrl(pacUrl)}`
        return { url, resolvedProxy, ok: false, httpStatus: null, ms: Math.max(0, Math.round(deps.clock.now() - started)), error }
      }
    }
  }
}

export { applyNetSwitches } from './switches'
