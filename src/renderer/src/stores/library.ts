// `library:changed` refetches the cached entries in use and drops the others; reason `thumbnail` touches just the pages
// that show the asset.

import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { AppError, AssetId, FolderId, ImageId, VersionId } from '@shared/common'
import type { Asset, AssetDetail, AssetPage, AssetPatch, AssetQuery, AssetVersion, Folder, FolderList, FolderPatch, LibraryFacets, TrashEntry } from '@shared/domain/asset'
import type { IpcEvents } from '@shared/ipc/contract'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'

export interface QueryEntry {
  query: AssetQuery
  page: AssetPage | null
  status: LoadStatus
  error: AppError | null
}

export interface DetailEntry {
  detail: AssetDetail | null
  status: LoadStatus
  error: AppError | null
}

interface FacetsEntry {
  facets: LibraryFacets | null
  status: LoadStatus
  error: AppError | null
}

interface FoldersEntry {
  list: FolderList | null
  status: LoadStatus
  error: AppError | null
}

interface LibraryState {
  queries: Record<string, QueryEntry>
  details: Record<string, DetailEntry>
  facets: FacetsEntry
  folders: FoldersEntry
  fetchQuery: (query: AssetQuery) => Promise<void>
  fetchDetail: (assetId: AssetId) => Promise<void>
  fetchFacets: () => Promise<void>
  fetchFolders: () => Promise<void>
  handleChanged: (event: IpcEvents['library:changed']) => void
  updateAsset: (assetId: AssetId, patch: AssetPatch) => Promise<AssetDetail>
  setCurrentVersion: (assetId: AssetId, versionId: VersionId) => Promise<AssetDetail>
  labelVersion: (versionId: VersionId, label: string | null) => Promise<AssetDetail>
  deleteVersion: (versionId: VersionId) => Promise<AssetDetail>
  deleteAssets: (assetIds: AssetId[], permanent: boolean) => Promise<void>
  /** 永久删除 from the recycle bin. Resolves with the ids that were deleted. */
  deleteFromTrash: (entries: TrashEntry[]) => Promise<AssetId[]>
  restoreAssets: (assetIds: AssetId[]) => Promise<void>
  createFolder: (input: { name: string; coverImageId?: ImageId | null }) => Promise<Folder>
  updateFolder: (folderId: FolderId, patch: FolderPatch) => Promise<Folder>
  deleteFolder: (folderId: FolderId) => Promise<void>
  moveToFolder: (assetIds: AssetId[], folderId: FolderId | null) => Promise<{ moved: AssetId[] }>
  reorderFolders: (folderIds: FolderId[]) => Promise<void>
}

const NO_FACETS: FacetsEntry = { facets: null, status: 'idle', error: null }
const NO_FOLDERS: FoldersEntry = { list: null, status: 'idle', error: null }
const initial = {
  queries: {} as Record<string, QueryEntry>,
  details: {} as Record<string, DetailEntry>,
  facets: NO_FACETS,
  folders: NO_FOLDERS
}

// query keys

export const DEFAULT_ASSET_QUERY: AssetQuery = {
  text: null,
  categories: null,
  textured: null,
  rigged: null,
  favourite: null,
  maxTriangles: null,
  provider: null,
  batchId: null,
  trash: 'exclude',
  sort: 'created_desc',
  offset: 0,
  limit: 60
}

export function assetQuery(partial: Partial<AssetQuery> = {}): AssetQuery {
  return { ...DEFAULT_ASSET_QUERY, ...partial }
}

export function assetQueryKey(query: AssetQuery): string {
  const text = query.text === null || query.text.trim() === '' ? null : query.text.trim()
  const categories = query.categories === null || query.categories.length === 0 ? null : [...query.categories].sort()
  return JSON.stringify([
    text,
    categories,
    query.textured,
    query.rigged,
    query.favourite,
    query.maxTriangles,
    query.provider,
    query.batchId,
    query.trash,
    query.sort,
    query.offset,
    query.limit,
    query.pbr ?? null,
    query.animated ?? null,
    query.lods ?? null,
    query.collider ?? null,
    query.postprocessed ?? null,
    query.quad ?? null,
    // 'none' = not graded yet; an empty list matches nothing
    query.grades === null || query.grades === undefined ? null : [...query.grades].sort(),
    query.delivered ?? null,
    query.createdAfter ?? null,
    query.createdBefore ?? null,
    query.origins === null || query.origins === undefined ? null : [...query.origins].sort(),
    query.folderId ?? null
  ])
}

// bookkeeping (not render state)

const queryUsers = new Map<string, number>()
const detailUsers = new Map<string, number>()
let facetsUsers = 0
let foldersUsers = 0
const queryRequest = new Map<string, number>()
const detailRequest = new Map<string, number>()
let facetsRequest = 0
let foldersRequest = 0

const pendingQueries = new Set<string>()
const pendingDetails = new Set<AssetId>()
let pendingFacets = false
let pendingFolders = false
let flushTimer: ReturnType<typeof setTimeout> | null = null
/** ms; invalidations within this window become one refetch per entry. */
const COALESCE_MS = 40

const thumbnailAsked = new Map<VersionId, number>()
const THUMBNAIL_ASK_AGAIN_MS = 2 * 60_000
const CACHE_LIMIT = 80

function bump(map: Map<string, number>, key: string, delta: number): number {
  const next = Math.max(0, (map.get(key) ?? 0) + delta)
  if (next === 0) map.delete(key)
  else map.set(key, next)
  return next
}

// counts up across entries, a key can return while an older request for it is in flight
let requestSeq = 0

function nextRequest(map: Map<string, number>, key: string): number {
  const n = ++requestSeq
  map.set(key, n)
  return n
}

export const useLibraryStore = create<LibraryState>()((set, get) => {
  const putQuery = (key: string, entry: QueryEntry): void => {
    const queries = { ...get().queries }
    // a search box leaves one entry per keystroke
    if (queries[key] === undefined && Object.keys(queries).length >= CACHE_LIMIT) {
      for (const other of Object.keys(queries)) if ((queryUsers.get(other) ?? 0) === 0) delete queries[other]
    }
    queries[key] = entry
    set({ queries })
  }
  const putDetail = (assetId: string, entry: DetailEntry): void => set({ details: { ...get().details, [assetId]: entry } })

  const requestMissingThumbnails = (items: Asset[]): void => {
    const now = Date.now()
    const versionIds: VersionId[] = []
    for (const asset of items) {
      if (asset.thumbnailUrl !== null || asset.deletedAt !== null) continue
      const asked = thumbnailAsked.get(asset.currentVersionId)
      if (asked !== undefined && now - asked < THUMBNAIL_ASK_AGAIN_MS) continue
      thumbnailAsked.set(asset.currentVersionId, now)
      versionIds.push(asset.currentVersionId)
    }
    if (versionIds.length === 0) return
    // the placeholder stays until the next refresh
    invoke('library:requestThumbnails', { versionIds }).catch(() => {
      for (const id of versionIds) thumbnailAsked.delete(id)
    })
  }

  const flush = (): void => {
    flushTimer = null
    const queries = [...pendingQueries]
    const details = [...pendingDetails]
    const facets = pendingFacets
    const folders = pendingFolders
    pendingQueries.clear()
    pendingDetails.clear()
    pendingFacets = false
    pendingFolders = false
    for (const key of queries) {
      const entry = get().queries[key]
      if (entry !== undefined) void get().fetchQuery(entry.query)
    }
    for (const assetId of details) void get().fetchDetail(assetId)
    if (facets) void get().fetchFacets()
    if (folders) void get().fetchFolders()
  }

  const schedule = (): void => {
    if (flushTimer === null) flushTimer = setTimeout(flush, COALESCE_MS)
  }

  const storeDetail = (detail: AssetDetail): AssetDetail => {
    putDetail(detail.asset.id, { detail, status: 'ready', error: null })
    return detail
  }

  return {
    ...initial,
    fetchQuery: async (query) => {
      const key = assetQueryKey(query)
      const request = nextRequest(queryRequest, key)
      const current = get().queries[key]
      putQuery(key, { query, page: current?.page ?? null, status: 'loading', error: null })
      try {
        const page = await invoke('library:query', query)
        if (queryRequest.get(key) !== request || get().queries[key] === undefined) return
        putQuery(key, { query, page, status: 'ready', error: null })
        requestMissingThumbnails(page.items)
      } catch (thrown) {
        if (queryRequest.get(key) !== request || get().queries[key] === undefined) return
        putQuery(key, { query, page: get().queries[key]?.page ?? null, status: 'error', error: asAppError(thrown) })
      }
    },
    fetchDetail: async (assetId) => {
      const request = nextRequest(detailRequest, assetId)
      const current = get().details[assetId]
      putDetail(assetId, { detail: current?.detail ?? null, status: 'loading', error: null })
      try {
        const detail = await invoke('library:get', { assetId })
        if (detailRequest.get(assetId) !== request || get().details[assetId] === undefined) return
        putDetail(assetId, { detail, status: 'ready', error: null })
      } catch (thrown) {
        if (detailRequest.get(assetId) !== request || get().details[assetId] === undefined) return
        const error = asAppError(thrown)
        putDetail(assetId, { detail: error.kind === 'not_found' ? null : (get().details[assetId]?.detail ?? null), status: 'error', error })
      }
    },
    fetchFacets: async () => {
      const request = ++facetsRequest
      set({ facets: { ...get().facets, status: 'loading', error: null } })
      try {
        const facets = await invoke('library:facets')
        if (request === facetsRequest) set({ facets: { facets, status: 'ready', error: null } })
      } catch (thrown) {
        if (request === facetsRequest) set({ facets: { ...get().facets, status: 'error', error: asAppError(thrown) } })
      }
    },
    fetchFolders: async () => {
      const request = ++foldersRequest
      set({ folders: { ...get().folders, status: 'loading', error: null } })
      try {
        const list = await invoke('library:folders')
        if (request === foldersRequest) set({ folders: { list, status: 'ready', error: null } })
      } catch (thrown) {
        if (request === foldersRequest) set({ folders: { ...get().folders, status: 'error', error: asAppError(thrown) } })
      }
    },
    handleChanged: (event) => {
      const state = get()
      const touched = new Set<string>(event.assetIds)
      const everything = event.reason === 'relocated'

      const queries = { ...state.queries }
      for (const [key, entry] of Object.entries(state.queries)) {
        if (event.reason === 'thumbnail' && !(entry.page?.items.some((asset) => touched.has(asset.id)) ?? true)) continue
        if ((queryUsers.get(key) ?? 0) > 0) pendingQueries.add(key)
        else {
          delete queries[key]
          queryRequest.delete(key)
        }
      }

      const details = { ...state.details }
      for (const assetId of Object.keys(state.details)) {
        if (!everything && !touched.has(assetId)) continue
        if ((detailUsers.get(assetId) ?? 0) > 0) pendingDetails.add(assetId as AssetId)
        else {
          delete details[assetId]
          detailRequest.delete(assetId)
        }
      }

      let facets = state.facets
      let folders = state.folders
      // thumbnails count in the library size and can be folder covers
      if (facetsUsers > 0) pendingFacets = true
      else {
        facets = NO_FACETS
        facetsRequest++
      }
      if (foldersUsers > 0) pendingFolders = true
      else {
        folders = NO_FOLDERS
        foldersRequest++
      }

      for (const versionId of event.versionIds) thumbnailAsked.delete(versionId)

      set({ queries, details, facets, folders })
      if (pendingQueries.size > 0 || pendingDetails.size > 0 || pendingFacets || pendingFolders) schedule()
    },
    updateAsset: async (assetId, patch) => storeDetail(await invoke('library:update', { assetId, patch })),
    setCurrentVersion: async (assetId, versionId) => storeDetail(await invoke('library:setCurrentVersion', { assetId, versionId })),
    labelVersion: async (versionId, label) => storeDetail(await invoke('library:labelVersion', { versionId, label })),
    deleteVersion: async (versionId) => storeDetail(await invoke('library:deleteVersion', { versionId })),
    deleteAssets: async (assetIds, permanent) => {
      await invoke('library:delete', { assetIds, permanent })
    },
    deleteFromTrash: async (entries) => (await invoke('library:deleteFromTrash', { entries })).deleted,
    restoreAssets: async (assetIds) => {
      await invoke('library:restore', { assetIds })
    },
    createFolder: (input) => invoke('library:createFolder', input),
    updateFolder: (folderId, patch) => invoke('library:updateFolder', { folderId, patch }),
    deleteFolder: async (folderId) => {
      await invoke('library:deleteFolder', { folderId })
    },
    moveToFolder: (assetIds, folderId) => invoke('library:moveToFolder', { assetIds, folderId }),
    reorderFolders: async (folderIds) => {
      await invoke('library:reorderFolders', { folderIds })
    }
  }
})

export function cancelLibraryRefetch(): void {
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = null
  pendingQueries.clear()
  pendingDetails.clear()
  pendingFacets = false
  pendingFolders = false
}

registerReset(() => {
  cancelLibraryRefetch()
  queryUsers.clear()
  detailUsers.clear()
  facetsUsers = 0
  foldersUsers = 0
  queryRequest.clear()
  detailRequest.clear()
  facetsRequest++
  foldersRequest++
  thumbnailAsked.clear()
  useLibraryStore.setState(initial)
})

// hooks

export interface AssetQueryResult {
  items: Asset[]
  total: number
  loading: boolean
  refreshing: boolean
  error: AppError | null
  hasMore: boolean
  refetch: () => void
}

const EMPTY_ASSETS: Asset[] = []

function useRetainQueries(queries: AssetQuery[], keys: string[]): void {
  const joined = keys.join('\n')
  useEffect(() => {
    const store = useLibraryStore.getState()
    queries.forEach((query, i) => {
      const key = keys[i]
      if (key === undefined) return
      bump(queryUsers, key, 1)
      const entry = useLibraryStore.getState().queries[key]
      if (entry === undefined || entry.status === 'error' || entry.status === 'idle') void store.fetchQuery(query)
    })
    return () => {
      for (const key of keys) bump(queryUsers, key, -1)
    }
    // `joined` identifies the query set; the arrays are rebuilt every render.
  }, [joined])
}

export function useAssetPages(base: AssetQuery | null, pageCount = 1): AssetQueryResult {
  const baseKey = base === null ? null : assetQueryKey(base)
  const queries = useMemo(() => {
    if (base === null) return []
    return Array.from({ length: Math.max(1, pageCount) }, (_, i) => ({ ...base, offset: base.offset + i * base.limit }))
    // `baseKey` stands for `base`.
  }, [baseKey, pageCount])
  const keys = useMemo(() => queries.map(assetQueryKey), [queries])
  useRetainQueries(queries, keys)
  const entries = useLibraryStore(useShallow((s) => keys.map((key) => s.queries[key])))

  return useMemo(() => {
    const seen = new Set<string>()
    const items: Asset[] = []
    let total = 0
    let error: AppError | null = null
    let loading = queries.length > 0
    let refreshing = false
    for (const entry of entries) {
      if (entry === undefined) continue
      if (entry.page !== null) {
        loading = false
        total = Math.max(total, entry.page.total)
        for (const asset of entry.page.items) {
          if (seen.has(asset.id)) continue
          seen.add(asset.id)
          items.push(asset)
        }
        if (entry.status === 'loading') refreshing = true
      }
      if (entry.error !== null && error === null) error = entry.error
    }
    if (error !== null) loading = false
    const offset = base?.offset ?? 0
    return {
      items: items.length === 0 ? EMPTY_ASSETS : items,
      total,
      loading,
      refreshing,
      error,
      hasMore: offset + items.length < total,
      refetch: () => {
        for (const query of queries) void useLibraryStore.getState().fetchQuery(query)
      }
    }
    // `baseKey` stands for `base`.
  }, [entries, queries, baseKey])
}

export interface AssetDetailResult {
  asset: Asset | null
  /** Oldest first. */
  versions: AssetVersion[]
  current: AssetVersion | null
  loading: boolean
  error: AppError | null
  refetch: () => void
}

const EMPTY_VERSIONS: AssetVersion[] = []

export function useAssetDetail(assetId: AssetId | null | undefined): AssetDetailResult {
  const id = assetId ?? null
  useEffect(() => {
    if (id === null) return
    bump(detailUsers, id, 1)
    const entry = useLibraryStore.getState().details[id]
    if (entry === undefined || entry.status === 'error' || entry.status === 'idle') void useLibraryStore.getState().fetchDetail(id)
    return () => {
      bump(detailUsers, id, -1)
    }
  }, [id])
  const entry = useLibraryStore((s) => (id === null ? undefined : s.details[id]))
  return useMemo(() => {
    const detail = entry?.detail ?? null
    return {
      asset: detail?.asset ?? null,
      versions: detail?.versions ?? EMPTY_VERSIONS,
      current: detail?.versions.find((v) => v.id === detail.asset.currentVersionId) ?? null,
      loading: id !== null && detail === null && (entry === undefined || entry.status === 'loading' || entry.status === 'idle'),
      error: entry?.error ?? null,
      refetch: () => {
        if (id !== null) void useLibraryStore.getState().fetchDetail(id)
      }
    }
  }, [entry, id])
}

export function useLibraryFacets(): { facets: LibraryFacets | null; error: AppError | null } {
  useEffect(() => {
    facetsUsers++
    const entry = useLibraryStore.getState().facets
    if (entry.status === 'idle' || entry.status === 'error') void useLibraryStore.getState().fetchFacets()
    return () => {
      facetsUsers = Math.max(0, facetsUsers - 1)
    }
  }, [])
  const entry = useLibraryStore((s) => s.facets)
  return { facets: entry.facets, error: entry.error }
}

export function useFolders(): { list: FolderList | null } {
  useEffect(() => {
    foldersUsers++
    const entry = useLibraryStore.getState().folders
    if (entry.status === 'idle' || entry.status === 'error') void useLibraryStore.getState().fetchFolders()
    return () => {
      foldersUsers = Math.max(0, foldersUsers - 1)
    }
  }, [])
  const entry = useLibraryStore((s) => s.folders)
  return { list: entry.list }
}
