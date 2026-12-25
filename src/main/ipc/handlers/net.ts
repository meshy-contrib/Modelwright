import type { NetProbeResult } from '@shared/ipc/contract'
import type { DomainHandlers } from '../../services'

const MAX_PARALLEL_PROBES = 4

export const netHandlers: DomainHandlers<'net'> = {
  'net:probe': async (_req, services) => {
    const seen = new Set<string>()
    const isHttp = (url: string | null): url is string => url !== null && /^https?:\/\//i.test(url)
    const statuses = await services.providers.status()
    for (const status of statuses) {
      if (status.configured && isHttp(status.baseUrl)) seen.add(status.baseUrl)
    }
    // nothing configured yet: probe the endpoints of the 3D providers
    if (seen.size === 0) {
      for (const status of statuses) {
        if (status.ref.family === 'model3d' && isHttp(status.baseUrl)) seen.add(status.baseUrl)
      }
      for (const catalog of services.providers.catalogs().model3d) {
        for (const region of catalog.regions) if (isHttp(region.baseUrl)) seen.add(region.baseUrl)
      }
    }
    const urls = [...seen]

    const results: NetProbeResult[] = new Array<NetProbeResult>(urls.length)
    let next = 0
    const worker = async (): Promise<void> => {
      for (let i = next++; i < urls.length; i = next++) {
        const url = urls[i]
        if (url !== undefined) results[i] = await services.net.probe(url)
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_PROBES, urls.length) }, worker))
    return { results }
  }
}
