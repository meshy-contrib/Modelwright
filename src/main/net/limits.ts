import { originKey } from '@shared/domain/endpoint'
import { hostKind, isLoopbackHost } from '@shared/hosts'

export const DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024
export const IMAGE_DOWNLOAD_MAX_BYTES = 256 * 1024 * 1024
export const ERROR_BODY_MAX_BYTES = 16 * 1024

/** Problem with a download address, null = none. `privateOrigins`: non-public origins a result link may point at. */
export function downloadAddressProblem(url: string, plainHttpHosts: readonly string[] = [], privateOrigins: readonly string[] | null = null): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'it is not an address'
  }
  if (parsed.username !== '' || parsed.password !== '') return 'it carries a user name or password'
  if (privateOrigins !== null && (parsed.protocol === 'https:' || parsed.protocol === 'http:') && hostKind(parsed.hostname) !== 'public') {
    const origin = originKey(url)
    if (origin === null || !privateOrigins.includes(origin)) return 'it points at this machine or a private network, at an address that is not the one configured for this service'
  }
  if (parsed.protocol === 'https:') return null
  if (parsed.protocol !== 'http:') return `the scheme ${parsed.protocol} is not downloaded`
  if (isLoopbackHost(parsed.hostname)) return null
  if (plainHttpHosts.some((host) => host.toLowerCase() === parsed.hostname.toLowerCase())) return null
  return 'it is a plain http address'
}
