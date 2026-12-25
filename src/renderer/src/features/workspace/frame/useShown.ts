// Resolves `?asset=` and `?version=` to what the workspace shows.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { AppError, AssetId, VersionId } from '@shared/common'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import { useWorkspaceLocation } from '@/lib/paths'
import type { WorkspaceModule, WorkspaceTarget } from '@/lib/paths'
import { useAssetDetail } from '@/stores'
import { useWorkspace } from '../store'

export interface Shown {
  assetId: AssetId | null
  /** null = follow the asset's current version */
  urlVersionId: VersionId | null
  asset: Asset | null
  /** Oldest first. */
  versions: AssetVersion[]
  /** Version of the URL, else the current one; null while loading. */
  version: AssetVersion | null
  current: AssetVersion | null
  /** An older version is shown. */
  pinned: boolean
  /** `generate` when the URL names none. */
  module: WorkspaceModule
  /** null = not in the URL */
  urlModule: WorkspaceModule | null
  loading: boolean
  /** `not_found` = deleted asset or stale link */
  error: AppError | null
  /** The asset is in the trash; `asset`, `versions` and `version` are empty then. */
  trashed: Asset | null
  refetch: () => void
  /** Merges into the URL, `null` clears a parameter. For navigation by the page; user choices go through `open`. */
  setWhere: (next: WorkspaceTarget, options?: { replace?: boolean }) => void
  open: (next: WorkspaceTarget) => void
}

function subjectKey(assetId: string | null, versionId: string | null): string {
  return `${assetId ?? ''}|${versionId ?? ''}`
}

/** How long an announced navigation counts as the page's. */
const ANNOUNCED_MS = 2000

export function useShown(): Shown {
  const [where, navigate] = useWorkspaceLocation()
  const { asset, versions, current, loading, error, refetch } = useAssetDetail(where.assetId)
  const wanted: VersionId | null = where.versionId
  const found = wanted === null ? null : (versions.find((version) => version.id === wanted) ?? null)

  // The page announces its own navigations; any other change of asset or version ends following the tracked job.
  const key = subjectKey(where.assetId, where.versionId)
  const hasAsset = where.assetId !== null
  const latest = useRef(where)
  latest.current = where
  const announced = useRef(new Map<string, number>())
  const seen = useRef<string | null>(null)
  useEffect(() => {
    const previous = seen.current
    seen.current = key
    const at = announced.current.get(key)
    announced.current.delete(key)
    if (previous === null || previous === key) return
    if (at !== undefined && performance.now() - at < ANNOUNCED_MS) return
    if (hasAsset) useWorkspace.getState().setFollowTracked(false)
  }, [key, hasAsset])

  const setWhere = useCallback(
    (next: WorkspaceTarget, options?: { replace?: boolean }) => {
      const now = latest.current
      const after = subjectKey(next.assetId === undefined ? now.assetId : next.assetId, next.versionId === undefined ? now.versionId : next.versionId)
      const stamp = performance.now()
      for (const [subject, at] of announced.current) if (stamp - at >= ANNOUNCED_MS) announced.current.delete(subject)
      announced.current.set(after, stamp)
      navigate(next, options)
    },
    [navigate]
  )

  const open = useCallback(
    (next: WorkspaceTarget) => {
      useWorkspace.getState().setFollowTracked(false)
      setWhere(next)
    },
    [setWhere]
  )

  // the URL may name a version that is not in the cached detail yet; reload once, then drop it
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (wanted === null || found !== null || asset === null || loading) return
    if (asked.current !== wanted) {
      asked.current = wanted
      refetch()
      return
    }
    const timer = setTimeout(() => setWhere({ versionId: null }), 1500)
    return () => clearTimeout(timer)
  }, [wanted, found, asset, loading, refetch, setWhere, versions])

  const known = asset !== null && asset.id === where.assetId
  const trashed = known && asset.deletedAt !== null ? asset : null
  const belongs = known && trashed === null
  const resolved = belongs ? (found ?? (wanted === null ? current : null)) : null

  const gone = where.assetId !== null && (trashed !== null || error?.kind === 'not_found')
  useEffect(() => {
    if (where.assetId === null) return
    const state = useWorkspace.getState()
    if (!gone) state.rememberShown({ assetId: where.assetId, versionId: where.versionId })
    else if (state.lastShown?.assetId === where.assetId) state.rememberShown(null)
  }, [where.assetId, where.versionId, gone])
  useEffect(() => {
    if (where.module !== null) useWorkspace.getState().rememberModule(where.module)
  }, [where.module])

  // keep the last version on screen until a new one is loaded
  const lastResolved = useRef<AssetVersion | null>(null)
  if (resolved !== null) lastResolved.current = resolved
  else if (lastResolved.current !== null && lastResolved.current.assetId !== where.assetId) lastResolved.current = null
  const version = resolved ?? (belongs && wanted !== null && error === null ? lastResolved.current : null)

  return useMemo<Shown>(() => {
    return {
      assetId: where.assetId,
      urlVersionId: wanted,
      asset: belongs ? asset : null,
      versions: belongs ? versions : [],
      version,
      current: belongs ? current : null,
      pinned: version !== null && current !== null && version.id !== current.id,
      module: where.module ?? 'generate',
      urlModule: where.module,
      loading: where.assetId !== null && error === null && trashed === null && (loading || !belongs || (wanted !== null && found === null)),
      error: where.assetId !== null ? error : null,
      trashed,
      refetch,
      setWhere,
      open
    }
  }, [asset, versions, current, found, wanted, version, belongs, trashed, where.assetId, where.module, loading, error, refetch, setWhere, open])
}

/** Nearest ancestor made by a cloud provider (itself included); null for imports. */
function lineageSource(version: AssetVersion, versions: readonly AssetVersion[]): AssetVersion | null {
  const byId = new Map(versions.map((v) => [v.id, v]))
  let node: AssetVersion | undefined = version
  for (let depth = 0; node !== undefined && depth < 64; depth++) {
    if (node.provenance !== null) return node
    node = node.parentId === null ? undefined : byId.get(node.parentId)
  }
  return null
}

export function lineageProvider(version: AssetVersion, versions: readonly AssetVersion[], asset: Asset | null): Model3dProviderId | null {
  return lineageSource(version, versions)?.provenance?.provider ?? asset?.provider ?? null
}
