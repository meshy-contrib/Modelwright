// Chromium reports `Error: net::ERR_…`, Node's fetch (unit tests) a TypeError with `cause.code`. The code goes to
// `details.code`, where the provider adapters read it. Result URLs are signed, so messages name only the host.

import { AppFailure, appError } from '@shared/common'
import type { AppError, LocalizedText } from '@shared/common'

export const PAC_UNAVAILABLE = 'pac_unavailable'

export interface NetFailureContext {
  pacUrl?: string | null
}

export function hostOf(url: string | URL): string {
  try {
    return new URL(String(url)).host
  } catch {
    return 'invalid-url'
  }
}

export function netErrorCode(thrown: unknown): string | null {
  if (!(thrown instanceof Error)) return null
  const chromium = /net::(ERR_[A-Z0-9_]+)/.exec(thrown.message)
  if (chromium?.[1]) return chromium[1]
  const own = (thrown as { code?: unknown }).code
  if (typeof own === 'string') return own
  const cause = (thrown as { cause?: unknown }).cause
  if (typeof cause === 'object' && cause !== null) {
    const code = (cause as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return null
}

const TIMEOUT_CODES = new Set([
  'ERR_TIMED_OUT',
  'ERR_CONNECTION_TIMED_OUT',
  'ERR_DNS_TIMED_OUT',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT'
])

function isPacFailure(code: string | null): boolean {
  return code !== null && (code === 'ERR_MANDATORY_PROXY_CONFIGURATION_FAILED' || /(^|_)PAC_/.test(code))
}

const GENERIC: LocalizedText = { en: 'The network request failed. Check the network or proxy settings', ja: 'ネットワークリクエストに失敗しました。ネットワークまたはプロキシの設定を確認してください', zh: '网络请求失败，请检查网络或代理设置' }

/** Proxy failures come first, their codes share words with others. */
function describe(code: string | null): LocalizedText {
  if (code === null) return GENERIC
  if (isPacFailure(code)) {
    return {
      en: 'The PAC script could not be loaded. Check the PAC URL and that the proxy app that serves the script is running',
      ja: 'PAC スクリプトを読み込めません。PAC の URL と、スクリプトを提供するプロキシソフトが起動しているかを確認してください',
      zh: 'PAC 脚本加载失败，请检查 PAC 地址，并确认提供脚本的代理软件已启动'
    }
  }
  if (TIMEOUT_CODES.has(code)) {
    return {
      en: 'The connection timed out. Check the network or proxy settings',
      ja: '接続がタイムアウトしました。ネットワークまたはプロキシの設定を確認してください',
      zh: '连接超时，请检查网络或代理设置'
    }
  }

  // the proxy
  if (code === 'ERR_PROXY_CONNECTION_FAILED' || code === 'ERR_SOCKS_CONNECTION_FAILED') {
    return {
      en: 'Could not connect to the proxy server. Check that the proxy app is running and that the address and port are correct',
      ja: 'プロキシサーバーに接続できません。プロキシソフトが起動していて、アドレスとポートが正しいか確認してください',
      zh: '无法连接代理服务器，请确认代理软件已启动，且地址和端口正确'
    }
  }
  if (code === 'ERR_TUNNEL_CONNECTION_FAILED' || code === 'ERR_SOCKS_CONNECTION_HOST_UNREACHABLE') {
    return {
      en: 'The proxy server could not connect to this address. Check the proxy’s node or rules, or use another proxy mode',
      ja: 'プロキシサーバーがこのアドレスに接続できませんでした。プロキシのノードやルールを確認するか、プロキシの方式を変更してください',
      zh: '代理服务器无法连接此地址，请检查代理的节点或规则，或更换代理方式'
    }
  }
  if (code === 'ERR_PROXY_AUTH_REQUESTED' || code === 'ERR_PROXY_AUTH_UNSUPPORTED') {
    return {
      en: 'The proxy server requires authentication. Check the user name and password in the proxy settings',
      ja: 'プロキシサーバーが認証を求めています。プロキシ設定のユーザー名とパスワードを確認してください',
      zh: '代理服务器要求身份验证，请检查代理设置中的用户名和密码'
    }
  }
  if (code === 'ERR_PROXY_CERTIFICATE_INVALID') {
    return { en: 'The proxy server’s own certificate is not trusted. Check the proxy address', ja: 'プロキシサーバー自体の証明書が信頼されていません。プロキシのアドレスを確認してください', zh: '代理服务器自身的证书不受信任，请检查代理地址' }
  }
  if (code === 'ERR_NO_SUPPORTED_PROXIES') {
    return {
      en: 'The proxy configuration has no usable proxy type (HTTP, HTTPS or SOCKS)',
      ja: 'プロキシの構成に、使用できる種類のプロキシ（HTTP、HTTPS、SOCKS）がありません',
      zh: '代理配置中没有可用的代理类型（HTTP、HTTPS 或 SOCKS）'
    }
  }
  if (code.includes('PROXY') || code.includes('TUNNEL') || code.includes('SOCKS')) {
    return { en: 'Could not connect through the proxy. Check the proxy settings', ja: 'プロキシ経由の接続に失敗しました。プロキシ設定を確認してください', zh: '通过代理连接失败，请检查代理设置' }
  }

  // DNS
  if (code.includes('NAME_NOT_RESOLVED') || code.includes('NAME_RESOLUTION') || code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code.includes('DNS')) {
    return {
      en: 'This address was not found (the DNS lookup failed). Check the network connection, or whether a proxy is needed',
      ja: 'このアドレスが見つかりません（DNS の名前解決に失敗しました）。ネットワーク接続と、プロキシが必要かどうかを確認してください',
      zh: '找不到此地址（域名解析失败）。请检查网络连接，或确认是否需要使用代理'
    }
  }

  // this computer's network
  if (code.includes('INTERNET_DISCONNECTED') || code === 'ENETUNREACH' || code === 'ENETDOWN') {
    return { en: 'This computer is not connected to a network', ja: 'この PC はネットワークに接続されていません', zh: '本机未连接网络' }
  }
  if (code.includes('NETWORK_CHANGED')) return { en: 'The network changed while connecting. Try again', ja: '接続中にネットワークが切り替わりました。もう一度お試しください', zh: '连接过程中网络发生了切换，请重试' }
  if (code.includes('ADDRESS_UNREACHABLE') || code === 'EHOSTUNREACH') {
    return { en: 'This address cannot be reached from the current network. Check the network or proxy settings', ja: '現在のネットワークからはこのアドレスに到達できません。ネットワークまたはプロキシの設定を確認してください', zh: '当前网络无法访问此地址，请检查网络或代理设置' }
  }
  if (code.includes('NETWORK_ACCESS_DENIED') || code.includes('BLOCKED_BY')) {
    return { en: 'The connection was blocked on this computer. Check the firewall or security software', ja: 'この PC で接続がブロックされました。ファイアウォールまたはセキュリティソフトを確認してください', zh: '连接被本机拦截，请检查防火墙或安全软件' }
  }

  // TLS
  if (code.includes('CERT_DATE')) {
    return {
      en: 'The secure connection failed: the certificate is not valid on this computer’s date. Check the system clock',
      ja: '安全な接続に失敗しました。証明書がこの PC の現在の日付では有効ではありません。システムの時刻を確認してください',
      zh: '安全连接失败：证书在本机当前日期下无效，请检查系统时间'
    }
  }
  if (code.includes('CERT_COMMON_NAME')) {
    // another machine answers: captive portal, proxy rule or hijacked name
    return {
      en: 'The secure connection failed: the certificate belongs to another address. Check the proxy settings, or whether the network needs a sign-in',
      ja: '安全な接続に失敗しました。証明書がこのアドレスのものではありません。プロキシの設定と、ネットワークへのサインインが必要かどうかを確認してください',
      zh: '安全连接失败：证书与此地址不符。请检查代理设置，或确认当前网络是否需要登录'
    }
  }
  if (code.includes('CERT') && !code.includes('CLIENT_AUTH')) {
    // unknown issuer (also an inspecting proxy), revoked, weak key
    return {
      en: 'The secure connection failed: this computer does not trust the certificate. If a proxy or security software inspects HTTPS, trust its certificate in Windows or exclude this address',
      ja: '安全な接続に失敗しました。この PC は証明書を信頼していません。プロキシやセキュリティソフトが HTTPS を検査している場合は、その証明書を Windows で信頼するか、このアドレスを検査の対象外にしてください',
      zh: '安全连接失败：证书不受本机信任。如代理或安全软件在解密 HTTPS，请在 Windows 中信任其证书，或将此地址排除在解密之外'
    }
  }
  if (code.includes('SSL')) {
    return {
      en: 'Could not set up a secure connection (the TLS handshake failed). Check the proxy or firewall',
      ja: '安全な接続を確立できませんでした（TLS ハンドシェイクの失敗）。プロキシまたはファイアウォールを確認してください',
      zh: '无法建立安全连接（TLS 握手失败），请检查代理或防火墙'
    }
  }

  // the server
  if (code.includes('REFUSED')) {
    return { en: 'The connection was refused: no service answers at this address and port', ja: '接続が拒否されました。このアドレスとポートで応答するサービスがありません', zh: '连接被拒绝：此地址和端口上没有服务响应' }
  }
  if (code.includes('RESET') || code.includes('CLOSED') || code.includes('EMPTY_RESPONSE') || code.includes('ABORTED') || code === 'EPIPE' || code === 'UND_ERR_SOCKET') {
    return {
      en: 'The connection was cut off before a response arrived. Try again. If it keeps happening, check the proxy',
      ja: '応答が届く前に接続が切れました。もう一度お試しください。繰り返し発生する場合はプロキシを確認してください',
      zh: '连接在收到回应前被中断，请重试；反复出现时请检查代理'
    }
  }
  return GENERIC
}

/** Without credentials, query and fragment, at most 120 characters (a `data:` address is a whole script). */
export function displayPacUrl(pacUrl: string): string {
  let text = pacUrl.trim()
  try {
    const url = new URL(text)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    text = url.toString()
  } catch {
    // not a URL, shown as typed
  }
  return text.length > 120 ? `${text.slice(0, 119)}…` : text
}

export function isAbortError(thrown: unknown): boolean {
  return thrown instanceof Error && (thrown.name === 'AbortError' || (thrown as { code?: unknown }).code === 'ABORT_ERR')
}

function isTimeoutAbort(thrown: unknown): boolean {
  return thrown instanceof Error && thrown.name === 'TimeoutError'
}

export function networkError(thrown: unknown, url: string | URL, context: NetFailureContext = {}): AppError {
  const code = netErrorCode(thrown)
  const text = describe(code)
  const host = hostOf(url)
  if (isPacFailure(code)) {
    const pac = context.pacUrl ? displayPacUrl(context.pacUrl) : null
    return appError('network', pac === null ? text.en : `The PAC script could not be loaded (${pac}). Check the PAC URL and that the proxy app that serves the script is running`, {
      messageZh: pac === null ? text.zh : `PAC 脚本加载失败（${pac}），请检查 PAC 地址，并确认提供脚本的代理软件已启动`,
      messageJa: pac === null ? text.ja : `PAC スクリプトを読み込めません（${pac}）。PAC の URL と、スクリプトを提供するプロキシソフトが起動しているかを確認してください`,
      details: { host, code: PAC_UNAVAILABLE, netError: code, pacUrl: pac }
    })
  }
  const kind = code !== null && TIMEOUT_CODES.has(code) ? 'timeout' : 'network'
  return appError(kind, `${text.en} (${host})`, {
    messageZh: `${text.zh}（${host}）`,
    messageJa: `${text.ja}（${host}）`,
    details: { host, code }
  })
}

export function isLoopbackUrl(url: string | URL): boolean {
  let hostname: string
  try {
    hostname = new URL(String(url)).hostname.toLowerCase()
  } catch {
    return false
  }
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127(\.\d{1,3}){3}$/.test(hostname)
}

/**
 * Thrown before sending (`details.sent === false`). Chromium's ERR_INTERNET_DISCONNECTED can also come from a read on
 * an established connection.
 */
function offlineError(url: string | URL): AppError {
  const host = hostOf(url)
  return appError('network', `This computer is not connected to a network (${host})`, {
    messageZh: `本机未连接网络（${host}）`,
    messageJa: `この PC はネットワークに接続されていません（${host}）`,
    details: { host, code: 'ERR_INTERNET_DISCONNECTED', sent: false }
  })
}

/** The cause carries Chromium's error name, adapters look for it along the cause chain. */
export function offlineFailure(url: string | URL): AppFailure {
  return new AppFailure(offlineError(url), { cause: new Error('net::ERR_INTERNET_DISCONNECTED') })
}

/** Passes the caller's abort and AppFailures through. `AbortSignal.timeout()` becomes kind `timeout`. */
export function toFetchFailure(thrown: unknown, url: string | URL, signal?: AbortSignal | null, context: NetFailureContext = {}): unknown {
  if (thrown instanceof AppFailure) return thrown
  const reason: unknown = signal?.aborted ? signal.reason : undefined
  if (isTimeoutAbort(thrown) || isTimeoutAbort(reason)) {
    const host = hostOf(url)
    return new AppFailure(
      appError('timeout', `The response timed out (${host}). Check the network or proxy settings`, {
        messageZh: `等待响应超时（${host}），请检查网络或代理设置`,
        messageJa: `応答待ちがタイムアウトしました（${host}）。ネットワークまたはプロキシの設定を確認してください`,
        details: { host }
      }),
      { cause: thrown }
    )
  }
  if (isAbortError(thrown) || signal?.aborted) return thrown
  return new AppFailure(networkError(thrown, url, context), { cause: thrown })
}
