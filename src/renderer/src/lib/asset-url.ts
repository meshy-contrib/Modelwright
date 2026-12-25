import { assetUrl } from '@shared/domain/asset'

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** Library-relative path -> `m3d-asset://lib/<path>`; a URL with a scheme is unchanged. `version` adds `?v=`. */
export function resolveAssetUrl(pathOrUrl: string | null | undefined, version?: string | number): string | null {
  if (pathOrUrl === null || pathOrUrl === undefined || pathOrUrl === '') return null
  return HAS_SCHEME.test(pathOrUrl) ? pathOrUrl : assetUrl(pathOrUrl, version)
}
