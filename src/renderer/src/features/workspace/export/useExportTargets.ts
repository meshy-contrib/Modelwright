// Resolves the version ids of the export dialog. `library:versions` leaves out deleted ones.

import type { VersionId } from '@shared/common'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { VERSION_LOOKUP_MAX } from '@shared/ipc/limits'
import { useAsync } from '@/hooks'
import { invoke } from '@/ipc/client'

export interface ExportTarget {
  versionId: VersionId
  /** null = still loading, lookup failed, or deleted */
  version: AssetVersion | null
  asset: Asset | null
  /** All versions of the asset (oldest first) for a single target, else just this one. */
  versions: AssetVersion[]
}

const BATCH = VERSION_LOOKUP_MAX

async function resolveTargets(versionIds: readonly VersionId[]): Promise<ExportTarget[]> {
  const unique = [...new Set(versionIds)]
  const found = new Map<VersionId, { asset: Asset; version: AssetVersion }>()
  for (let offset = 0; offset < unique.length; offset += BATCH) {
    const { versions } = await invoke('library:versions', { versionIds: unique.slice(offset, offset + BATCH) })
    for (const entry of versions) found.set(entry.version.id, entry)
  }
  const first = unique[0]
  const only = unique.length === 1 && first !== undefined ? found.get(first) : undefined
  const lineage = only === undefined ? null : await invoke('library:get', { assetId: only.asset.id }).then((detail) => detail.versions, () => null)
  return versionIds.map((versionId) => {
    const entry = found.get(versionId)
    if (entry === undefined) return { versionId, version: null, asset: null, versions: [] }
    return { versionId, version: entry.version, asset: entry.asset, versions: lineage ?? [entry.version] }
  })
}

export interface ExportTargets {
  targets: ExportTarget[]
  loading: boolean
  failed: boolean
}

export function useExportTargets(versionIds: readonly VersionId[]): ExportTargets {
  const key = versionIds.join(',')
  const resolved = useAsync(() => resolveTargets(versionIds), [key], { resetOnChange: true })
  const targets = resolved.data ?? versionIds.map((versionId) => ({ versionId, version: null, asset: null, versions: [] }))
  return { targets, loading: resolved.loading, failed: resolved.error !== null && resolved.data === undefined }
}
