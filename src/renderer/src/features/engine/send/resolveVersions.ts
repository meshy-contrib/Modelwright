import { useEffect, useState } from 'react'
import type { VersionId } from '@shared/common'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { invoke } from '@/ipc/client'

/** Nulls for a deleted version. */
export interface ResolvedVersion {
  versionId: VersionId
  asset: Asset | null
  version: AssetVersion | null
}

const BATCH = 200

/** Does not reject. */
export async function resolveVersions(versionIds: readonly VersionId[]): Promise<ResolvedVersion[]> {
  const found = new Map<VersionId, { asset: Asset; version: AssetVersion }>()
  for (let start = 0; start < versionIds.length; start += BATCH) {
    try {
      const { versions } = await invoke('library:versions', { versionIds: versionIds.slice(start, start + BATCH) })
      for (const entry of versions) found.set(entry.version.id, entry)
    } catch {
      // rows stay without name and picture
    }
  }
  return versionIds.map((versionId) => {
    const entry = found.get(versionId)
    return { versionId, asset: entry?.asset ?? null, version: entry?.version ?? null }
  })
}

export function useResolvedVersions(versionIds: readonly VersionId[]): Record<string, ResolvedVersion> | undefined {
  const [resolved, setResolved] = useState<Record<string, ResolvedVersion> | undefined>(undefined)
  const key = versionIds.join(',')
  useEffect(() => {
    let cancelled = false
    setResolved(undefined)
    void resolveVersions(versionIds).then((list) => {
      if (cancelled) return
      const map: Record<string, ResolvedVersion> = {}
      for (const item of list) map[item.versionId] = item
      setResolved(map)
    })
    return () => {
      cancelled = true
    }
  }, [key])
  return resolved
}
