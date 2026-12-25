// Picks the addresses of a settings change that need a confirmation (consent.ts).

import { endpointProblem, originKey } from '@shared/domain/endpoint'
import { MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import type { AppSettings, SettingsPatch } from '@shared/domain/settings'
import { hostKey, isLoopbackHost } from '@shared/hosts'

export interface AddressToConfirm {
  kind: 'service' | 'proxy'
  host: string
}

const CATALOG_DEPTH = 6

export function catalogOrigins(catalogs: unknown): Set<string> {
  const out = new Set<string>()
  const visit = (value: unknown, depth: number): void => {
    if (depth > CATALOG_DEPTH || value === null || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    for (const [key, item] of Object.entries(value)) {
      if (key === 'baseUrl' && typeof item === 'string') {
        const origin = originKey(item)
        if (origin !== null) out.add(origin)
      } else visit(item, depth + 1)
    }
  }
  visit(catalogs, 0)
  return out
}

/** Skips unchanged origins, `known` ones, this machine and invalid addresses. */
export function addressesToConfirm(current: AppSettings, patch: SettingsPatch, known: ReadonlySet<string>): AddressToConfirm[] {
  const out: AddressToConfirm[] = []
  const allowedPlain = patch.network?.plainHttpHosts ?? current.network.plainHttpHosts

  const service = (next: string | null | undefined, before: string | null): void => {
    const url = next?.trim() ?? ''
    if (url === '' || endpointProblem(url, allowedPlain) !== null) return
    const origin = originKey(url)!
    if (origin === originKey(before?.trim() ?? '') || known.has(origin)) return
    const { host, hostname } = new URL(url)
    if (isLoopbackHost(hostname)) return
    if (!out.some((entry) => entry.kind === 'service' && entry.host === host)) out.push({ kind: 'service', host })
  }
  for (const id of MODEL3D_PROVIDER_IDS) service(patch.model3d?.providers?.[id]?.baseUrl, current.model3d.providers[id].baseUrl)
  service(patch.image?.openaiCompat?.baseUrl, current.image.openaiCompat.baseUrl)
  service(patch.image?.gemini?.baseUrl, current.image.gemini.baseUrl)
  service(patch.llm?.anthropic?.baseUrl, current.llm.anthropic.baseUrl)
  service(patch.llm?.openaiCompat?.baseUrl, current.llm.openaiCompat.baseUrl)

  // credentials go only to a manual proxy with a user name
  const proxy = patch.proxy
  if (proxy !== undefined && proxy.mode === 'manual' && (proxy.username ?? '').trim() !== '' && !isLoopbackHost(proxy.host)) {
    const before = current.proxy
    const same =
      before.mode === 'manual' &&
      (before.username ?? '').trim() !== '' &&
      before.scheme === proxy.scheme &&
      before.port === proxy.port &&
      hostKey(before.host) === hostKey(proxy.host)
    if (!same) out.push({ kind: 'proxy', host: `${proxy.host}:${proxy.port}` })
  }
  return out
}
