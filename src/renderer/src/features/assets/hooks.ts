import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { AppError, AssetId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import type { Job } from '@shared/domain/job'
import { isJobSettled } from '@shared/domain/job'
import { assetQueryKey, useAssetPages, useJobsStore } from '@/stores'
import { serverQuery } from './model'
import type { LibraryView } from './model'

// library view

export const PAGE_SIZE = 100

const NO_ASSETS: Asset[] = []

export interface LibraryViewResult {
  key: string
  /** `key` without the sort order. */
  members: string
  items: Asset[]
  /** Whole view, loaded or not. */
  total: number
  /** All rows are loaded. */
  complete: boolean
  loading: boolean
  /** `items` and `total` are empty or from the previous view. */
  pending: boolean
  error: AppError | null
  ensureLoaded: (index: number) => void
  refetch: () => void
}

export function useLibraryView(view: LibraryView): LibraryViewResult {
  // the date filter rounds to whole days, which keeps the query stable
  const base = serverQuery(view, PAGE_SIZE, Date.now())
  const baseKey = assetQueryKey(base)
  const members = assetQueryKey({ ...base, sort: 'created_desc' })

  const [wanted, setWanted] = useState({ key: baseKey, pages: 1 })
  const pages = wanted.key === baseKey ? wanted.pages : 1
  const result = useAssetPages(base, pages)

  const allPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
  const ensureLoaded = useCallback(
    (index: number) => {
      const needed = Math.min(allPages, Math.floor(Math.max(0, index) / PAGE_SIZE) + 1)
      setWanted((current) => {
        const have = current.key === baseKey ? current.pages : 1
        return needed > have ? { key: baseKey, pages: needed } : current.key === baseKey ? current : { key: baseKey, pages: have }
      })
    },
    [allPages, baseKey]
  )

  const items = result.items
  const total = Math.max(result.total, items.length)

  // previous answer, shown until the new one is in
  const answered = useRef<{ trash: boolean; items: Asset[]; total: number } | null>(null)
  const waiting = result.loading && result.error === null
  if (!waiting) answered.current = { trash: view.trash, items, total }
  const stale = waiting && answered.current !== null && answered.current.trash === view.trash ? answered.current : null

  return {
    key: baseKey,
    members,
    items: stale !== null ? stale.items : waiting ? NO_ASSETS : items,
    total: stale !== null ? stale.total : waiting ? 0 : total,
    complete: !waiting && items.length >= total,
    loading: waiting && stale === null,
    pending: waiting,
    error: result.error,
    ensureLoaded,
    refetch: result.refetch
  }
}

// selection
//
// "Select all" includes rows that load later. Selected assets missing from the list are dropped once every row is
// loaded; until then the selection is `waiting`.

export interface ClickModifiers {
  toggle: boolean
  range: boolean
}

export interface Selection {
  ids: ReadonlySet<AssetId>
  count: number
  /** Arrow keys start here, Shift ranges end here. */
  cursor: AssetId | null
  /** The selection reaches past the loaded rows. */
  waiting: boolean
  click: (id: AssetId, modifiers: ClickModifiers) => void
  toggle: (id: AssetId) => void
  only: (id: AssetId) => void
  all: () => void
  clear: () => void
  /** `extend` grows the selection from the anchor. */
  moveTo: (id: AssetId, extend: boolean) => void
  drop: (ids: readonly AssetId[]) => void
}

interface SelectionState {
  ids: ReadonlySet<AssetId>
  anchor: AssetId | null
  cursor: AssetId | null
  all: boolean
}

const EMPTY_IDS: ReadonlySet<AssetId> = new Set<AssetId>()
const NOTHING: SelectionState = { ids: EMPTY_IDS, anchor: null, cursor: null, all: false }

export interface SelectionScope {
  complete: boolean
  /** False while `items` are the previous list's rows. */
  current: boolean
  list: string
  view: string
}

export function useSelection(items: readonly Asset[], scope: SelectionScope): Selection {
  const [state, setState] = useState<SelectionState>(NOTHING)
  const order = useMemo(() => items.map((asset) => asset.id), [items])
  const listed = useMemo(() => new Set(order), [order])
  const orderRef = useRef(order)
  orderRef.current = order
  const completeRef = useRef(scope.complete)
  completeRef.current = scope.complete

  // reset during render, before the first frame of the new list
  const [list, setList] = useState(scope.list)
  if (list !== scope.list) {
    setList(scope.list)
    if (state !== NOTHING) setState(NOTHING)
  }

  useEffect(() => {
    setState((current) => (current.all ? { ...current, all: false } : current))
  }, [scope.view])

  const { complete } = scope
  useEffect(() => {
    setState((current) => {
      let next = current
      if (current.all) {
        if (current.ids.size !== order.length || complete) next = { ...current, ids: current.ids.size !== order.length ? new Set(order) : current.ids, all: !complete }
      }
      if (!complete) return next
      if (next.ids.size === 0 && next.cursor === null && next.anchor === null) return next
      const here = new Set(order)
      const kept = [...next.ids].filter((id) => here.has(id))
      const anchor = next.anchor !== null && here.has(next.anchor) ? next.anchor : null
      const cursor = next.cursor !== null && here.has(next.cursor) ? next.cursor : null
      if (kept.length === next.ids.size && anchor === next.anchor && cursor === next.cursor) return next
      return { ids: kept.length === 0 ? EMPTY_IDS : new Set(kept), anchor, cursor, all: next.all }
    })
  }, [order, complete])

  const range = (from: AssetId, to: AssetId): AssetId[] => {
    const rows = orderRef.current
    const a = rows.indexOf(from)
    const b = rows.indexOf(to)
    if (a === -1 || b === -1) return [to]
    return rows.slice(Math.min(a, b), Math.max(a, b) + 1)
  }

  const click = useCallback((id: AssetId, modifiers: ClickModifiers) => {
    setState((current) => {
      if (modifiers.range && current.anchor !== null) {
        const span = range(current.anchor, id)
        return { ids: new Set(modifiers.toggle ? [...current.ids, ...span] : span), anchor: current.anchor, cursor: id, all: false }
      }
      if (modifiers.toggle) {
        const ids = new Set(current.ids)
        if (ids.has(id)) ids.delete(id)
        else ids.add(id)
        return { ids, anchor: id, cursor: id, all: false }
      }
      if (current.ids.size === 1 && current.ids.has(id) && current.cursor === id && !current.all) return current
      return { ids: new Set([id]), anchor: id, cursor: id, all: false }
    })
  }, [])

  const toggle = useCallback((id: AssetId) => click(id, { toggle: true, range: false }), [click])
  const only = useCallback((id: AssetId) => click(id, { toggle: false, range: false }), [click])
  const all = useCallback(() => {
    setState((current) => {
      const rows = orderRef.current
      if (rows.length === 0) return current
      return { ids: new Set(rows), anchor: current.anchor ?? rows[0] ?? null, cursor: current.cursor ?? rows[0] ?? null, all: !completeRef.current }
    })
  }, [])
  const clear = useCallback(() => setState((current) => (current.ids.size === 0 && current.cursor === null && !current.all ? current : NOTHING)), [])

  const moveTo = useCallback((id: AssetId, extend: boolean) => {
    setState((current) => {
      const anchor = extend ? (current.anchor ?? id) : id
      return { ids: new Set(extend ? range(anchor, id) : [id]), anchor, cursor: id, all: false }
    })
  }, [])

  const drop = useCallback((gone: readonly AssetId[]) => {
    setState((current) => {
      if (current.ids.size === 0 && current.cursor === null && current.anchor === null) return current
      const out = new Set(gone)
      const kept = [...current.ids].filter((id) => !out.has(id))
      const anchor = current.anchor !== null && out.has(current.anchor) ? null : current.anchor
      const cursor = current.cursor !== null && out.has(current.cursor) ? null : current.cursor
      if (kept.length === current.ids.size && anchor === current.anchor && cursor === current.cursor) return current
      return { ids: kept.length === 0 ? EMPTY_IDS : new Set(kept), anchor, cursor, all: current.all }
    })
  }, [])

  const strays = useMemo(() => {
    for (const id of state.ids) if (!listed.has(id)) return true
    return false
  }, [state.ids, listed])
  const waiting = state.all || strays || (state.ids.size > 0 && !scope.current)

  return useMemo(
    () => ({ ids: state.ids, count: state.ids.size, cursor: state.cursor, waiting, click, toggle, only, all, clear, moveTo, drop }),
    [state.ids, state.cursor, waiting, click, toggle, only, all, clear, moveTo, drop]
  )
}

/** Assets outside the loaded rows are returned as last seen. */
export function useSelectedAssets(items: readonly Asset[], ids: ReadonlySet<AssetId>): Asset[] {
  const seen = useRef<ReadonlyMap<AssetId, Asset>>(new Map())
  return useMemo(() => {
    const rows = new Map<AssetId, Asset>()
    if (ids.size > 0) {
      for (const asset of items) if (ids.has(asset.id)) rows.set(asset.id, asset)
      if (rows.size < ids.size) {
        for (const id of ids) {
          const before = rows.has(id) ? undefined : seen.current.get(id)
          if (before !== undefined) rows.set(id, before)
        }
      }
    }
    seen.current = rows
    return [...rows.values()]
  }, [items, ids])
}

// jobs working on assets

const STATUS_RANK: Record<Job['status'], number> = { running: 0, queued: 1, needs_attention: 2, waiting_stopped: 3, succeeded: 9, failed: 9, cancelled: 9 }

export function useActiveJobsByAsset(): ReadonlyMap<AssetId, Job> {
  const jobs = useJobsStore((state) => state.jobs)
  return useMemo(() => {
    const map = new Map<AssetId, Job>()
    for (const job of Object.values(jobs)) {
      if (job.assetId === null || isJobSettled(job.status)) continue
      const known = map.get(job.assetId)
      if (known === undefined || STATUS_RANK[job.status] < STATUS_RANK[known.status]) map.set(job.assetId, job)
    }
    return map
  }, [jobs])
}

// layout

export interface ElementSize {
  width: number
  height: number
}

export function useElementSize(ref: RefObject<HTMLElement | null>): ElementSize {
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const apply = (width: number, height: number): void => {
      setSize((current) => (current.width === width && current.height === height ? current : { width, height }))
    }
    apply(element.clientWidth, element.clientHeight)
    const observer = new ResizeObserver(() => apply(element.clientWidth, element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

/** Last non-null value, for dialogs that animate out. */
export function useLastValue<T>(value: T | null): T | null {
  const last = useRef<T | null>(value)
  if (value !== null) last.current = value
  return last.current
}
