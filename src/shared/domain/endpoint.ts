// Where an API key may be sent: https anywhere, plain http to this machine (Ollama, a local relay), and to a private
// network once the user has confirmed the host (`plainHttpHosts` in the settings).

import type { LocalizedText } from '@shared/common'
import { hostKey, hostKind } from '@shared/hosts'
import type { AppSettings } from './settings'

export const PLAIN_HTTP_HOSTS_MAX = 32

export type EndpointProblem =
  | 'invalid'
  | 'scheme'
  /** `http://user:password@host/` */
  | 'credentials'
  | 'plain_public'
  /** Plain http to a link-local, multicast or unspecified address. */
  | 'plain_special'
  | 'plain_lan'
  /** Local or private address that is not the one configured for this service. */
  | 'other_service'
  /** Plain http that a system or script proxy would route. */
  | 'plain_via_proxy'

/** Lower-case `scheme://host:port` with the default port written out; null when not an http(s) address. */
export function originKey(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const port = parsed.port !== '' ? parsed.port : parsed.protocol === 'https:' ? '443' : '80'
  return `${parsed.protocol}//${hostKey(parsed.hostname)}:${port}`
}

export function ownPrivateOrigins(addresses: ReadonlyArray<string | null | undefined>): string[] {
  const out: string[] = []
  for (const address of addresses) {
    if (typeof address !== 'string' || address.trim() === '') continue
    const origin = originKey(address.trim())
    if (origin === null) continue
    if (hostKind(new URL(address.trim()).hostname) !== 'public' && !out.includes(origin)) out.push(origin)
  }
  return out
}

/** null = allowed. With `ownOrigins` a local or private address has to be one of them, over https too. */
export function endpointProblem(url: string, plainHttpHosts: readonly string[], ownOrigins?: readonly string[] | null): EndpointProblem | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'invalid'
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'scheme'
  if (parsed.username !== '' || parsed.password !== '') return 'credentials'
  if (ownOrigins !== undefined && ownOrigins !== null && hostKind(parsed.hostname) !== 'public') {
    const origin = originKey(url)
    if (origin === null || !ownOrigins.includes(origin)) return hostKind(parsed.hostname) === 'special' && parsed.protocol === 'http:' ? 'plain_special' : 'other_service'
  }
  if (parsed.protocol === 'https:') return null
  switch (hostKind(parsed.hostname)) {
    case 'loopback':
      return null
    case 'lan':
      return plainHttpHosts.some((host) => hostKey(host) === hostKey(parsed.hostname)) ? null : 'plain_lan'
    case 'special':
      return 'plain_special'
    case 'public':
      return 'plain_public'
  }
}

export function plainHttpLanHost(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && parsed.username === '' && parsed.password === '' && hostKind(parsed.hostname) === 'lan' ? hostKey(parsed.hostname) : null
  } catch {
    return null
  }
}

export function isConfirmablePlainHttpHost(host: string): boolean {
  // the URL parser has to give back the same string
  try {
    if (host === '' || new URL(`http://${host}/`).hostname !== host) return false
  } catch {
    return false
  }
  return host === hostKey(host) && hostKind(host) === 'lan'
}

function hostForText(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return '?'
  }
}

export function endpointProblemText(problem: EndpointProblem, url: string): LocalizedText {
  const host = hostForText(url)
  switch (problem) {
    case 'invalid':
    case 'scheme':
      return {
        zh: '服务地址须以 https:// 开头（本机服务可使用 http://）',
        en: 'A service address must start with https:// (a service on this computer may use http://)',
        ja: 'サービスのアドレスは https:// で始めてください（この PC 上のサービスは http:// も使えます）'
      }
    case 'credentials':
      return {
        zh: `地址中不能包含用户名和密码（${host}），请将密钥填入密钥栏`,
        en: `The address cannot contain a user name and password (${host}). Enter the key in the key field`,
        ja: `アドレスにユーザー名とパスワードは入れられません（${host}）。キーはキーの欄に入力してください`
      }
    case 'plain_public':
      return {
        zh: `该地址未加密（http://${host}），密钥会以明文发送，已拒绝。请改用 https:// 地址`,
        en: `This address is not encrypted (http://${host}); the key would be sent in plain text, so it was refused. Use an https:// address`,
        ja: `このアドレスは暗号化されていません（http://${host}）。キーが平文で送信されるため拒否しました。https:// のアドレスを使用してください`
      }
    case 'plain_special':
      return {
        zh: `该地址无法用于连接服务（http://${host}）`,
        en: `This address cannot be used for a service (http://${host})`,
        ja: `このアドレスはサービスの接続先にできません（http://${host}）`
      }
    case 'plain_lan':
      return {
        zh: `局域网中的未加密地址（http://${host}）尚未确认，请在设置中重新保存并确认`,
        en: `The unencrypted local network address (http://${host}) has not been confirmed. Save it again in Settings and confirm it`,
        ja: `ローカルネットワーク上の暗号化されていないアドレス（http://${host}）が未確認です。設定で保存し直して確認してください`
      }
    case 'other_service':
      return {
        zh: `该地址位于本机或局域网（${host}），且不是为此服务配置的地址，已拒绝`,
        en: `This address is on this computer or the local network (${host}) and is not the one set for this service, so it was refused`,
        ja: `このアドレスはこの PC またはローカルネットワーク上にあり（${host}）、このサービスに設定されたアドレスではないため拒否しました`
      }
    case 'plain_via_proxy':
      return {
        zh: `该地址未加密（http://${host}）且会经过代理转发，密钥会以明文交给代理，已拒绝。请在代理设置中改为直连，或改用 https:// 地址`,
        en: `This address is not encrypted (http://${host}) and goes through the proxy, which would receive the key in plain text, so it was refused. Connect directly in the proxy settings, or use an https:// address`,
        ja: `このアドレスは暗号化されておらず（http://${host}）、プロキシを経由するとキーが平文で渡るため拒否しました。プロキシ設定で直接接続にするか、https:// のアドレスを使用してください`
      }
  }
}

export interface ConfiguredEndpoint {
  /** Path in `AppSettings`, e.g. `model3d.providers.tripo.baseUrl`. */
  path: string
  url: string
}

export function configuredEndpoints(settings: Pick<AppSettings, 'model3d' | 'image' | 'llm'>): ConfiguredEndpoint[] {
  const out: ConfiguredEndpoint[] = []
  const add = (path: string, url: string | null | undefined): void => {
    if (typeof url === 'string' && url.trim() !== '') out.push({ path, url: url.trim() })
  }
  for (const [id, provider] of Object.entries(settings.model3d.providers)) add(`model3d.providers.${id}.baseUrl`, provider.baseUrl)
  add('image.openaiCompat.baseUrl', settings.image.openaiCompat.baseUrl)
  add('image.gemini.baseUrl', settings.image.gemini.baseUrl)
  add('llm.anthropic.baseUrl', settings.llm.anthropic.baseUrl)
  add('llm.openaiCompat.baseUrl', settings.llm.openaiCompat.baseUrl)
  return out
}

export function plainHttpHostsInUse(settings: Pick<AppSettings, 'model3d' | 'image' | 'llm'>): string[] {
  const hosts = new Set<string>()
  for (const endpoint of configuredEndpoints(settings)) {
    const host = plainHttpLanHost(endpoint.url)
    if (host !== null) hosts.add(host)
  }
  return [...hosts].sort().slice(0, PLAIN_HTTP_HOSTS_MAX)
}
