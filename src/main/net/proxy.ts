// Maps ProxySettings to Chromium's proxy config. Loopback bypasses the proxy unless the bypass list contains
// `<-loopback>`. Proxy URLs cannot carry credentials. The proxy asks for them through the `login` event.

import type { ProxySettings } from '@shared/domain/settings'

export interface ProxyConfigLike {
  mode: 'direct' | 'auto_detect' | 'pac_script' | 'fixed_servers' | 'system'
  pacScript?: string
  proxyRules?: string
  proxyBypassRules?: string
}

/** Plain host names (intranet) go direct. */
export const DEFAULT_PROXY_BYPASS = '<local>'

export function normalizeProxyHost(host: string): string {
  let h = host.trim()
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  h = h.replace(/^[^@/]*@/, '')
  h = h.replace(/[/?#].*$/, '')
  if (h.startsWith('[')) {
    const end = h.indexOf(']')
    return end > 0 ? h.slice(0, end + 1) : h
  }
  const colons = h.split(':').length - 1
  if (colons === 1) h = h.slice(0, h.indexOf(':'))
  else if (colons > 1) h = `[${h}]`
  return h
}

function bypassEntry(host: string): string | null {
  const name = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (name === '' || /[\s;,*<>/\\]/.test(name)) return null
  return name.includes(':') ? `[${name}]` : name
}

/** `directHosts` go around a manual proxy. */
export function toProxyConfig(proxy: ProxySettings, directHosts: readonly string[] = []): ProxyConfigLike {
  switch (proxy.mode) {
    case 'system':
      return { mode: 'system' }
    case 'direct':
      return { mode: 'direct' }
    case 'pac':
      return { mode: 'pac_script', pacScript: proxy.url.trim() }
    case 'manual': {
      const bypass = proxy.bypass?.trim()
      return {
        mode: 'fixed_servers',
        // without a "http=" prefix the rule covers http, https and ws
        proxyRules: `${proxy.scheme}://${normalizeProxyHost(proxy.host)}:${proxy.port}`,
        proxyBypassRules: [bypass && bypass.length > 0 ? bypass : DEFAULT_PROXY_BYPASS, ...directHosts.map(bypassEntry).filter((entry): entry is string => entry !== null)].join(';')
      }
    }
  }
}

export function proxyCredentials(proxy: ProxySettings, password: string | null): { username: string; password: string } | null {
  if (proxy.mode !== 'manual') return null
  const username = proxy.username?.trim()
  if (!username) return null
  return { username, password: password ?? '' }
}
