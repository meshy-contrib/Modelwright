import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppError } from '@shared/common'
import type { Delivery } from '@shared/domain/engine'
import { useIpcEvent } from '@/hooks'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { sameProject } from '@/stores'

const PAGE_SIZE = 20

export interface HistoryState {
  items: Delivery[]
  total: number
  status: 'loading' | 'ready' | 'error'
  error: AppError | null
  loadingMore: boolean
}

const EMPTY: HistoryState = { items: [], total: 0, status: 'loading', error: null, loadingMore: false }

/** Newest first, the later update of a duplicate wins. */
function mergeDeliveries(base: readonly Delivery[], incoming: readonly Delivery[]): Delivery[] {
  const byId = new Map<string, Delivery>()
  for (const delivery of base) byId.set(delivery.id, delivery)
  for (const delivery of incoming) {
    const have = byId.get(delivery.id)
    if (have === undefined || have.updatedAt <= delivery.updatedAt) byId.set(delivery.id, delivery)
  }
  return [...byId.values()].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
}

/** `first` replaces the rows, `more` appends a page, `refresh` reloads the loaded rows. */
type LoadMode = 'first' | 'more' | 'refresh'

export function useDeliveryHistory(projectPath: string | null, projectsSignature: string): HistoryState & { loadMore: () => void; reload: () => void } {
  const [state, setState] = useState<HistoryState>(EMPTY)
  const request = useRef(0)
  /** Offset of the next page, rows from events not counted. */
  const paged = useRef(0)
  /** Ids received by event during a request, kept when its answer replaces the rows. */
  const arrived = useRef(new Set<string>())

  const load = useCallback(
    (mode: LoadMode): void => {
      const mine = ++request.current
      arrived.current = new Set()
      const offset = mode === 'more' ? paged.current : 0
      const limit = mode === 'refresh' ? Math.min(200, Math.max(PAGE_SIZE, paged.current)) : PAGE_SIZE
      setState((current) => (mode === 'more' ? { ...current, loadingMore: true } : mode === 'first' ? { ...current, status: 'loading', error: null } : current))
      invoke('engine:deliveries', { projectPath, assetId: null, offset, limit }).then(
        (page) => {
          if (mine !== request.current) return
          const late = arrived.current
          paged.current = offset + page.deliveries.length
          setState((current) => {
            if (mode === 'more') {
              const items = mergeDeliveries(current.items, page.deliveries)
              return { items, total: Math.max(page.total, items.length), status: 'ready', error: null, loadingMore: false }
            }
            const kept = current.items.filter((item) => late.has(item.id))
            const items = mergeDeliveries(page.deliveries, kept)
            return { items, total: Math.max(page.total + kept.filter((item) => !page.deliveries.some((d) => d.id === item.id)).length, items.length), status: 'ready', error: null, loadingMore: false }
          })
        },
        (thrown: unknown) => {
          if (mine !== request.current) return
          setState((current) => ({ ...current, status: current.status === 'loading' ? 'error' : current.status, error: asAppError(thrown), loadingMore: false }))
        }
      )
    },
    [projectPath]
  )

  useEffect(() => {
    paged.current = 0
    setState(EMPTY)
    load('first')
    return () => {
      request.current++
    }
  }, [load])

  useIpcEvent('engine:delivery', (delivery) => {
    if (projectPath !== null && !sameProject(delivery.home?.path ?? delivery.projectPath, projectPath)) return
    arrived.current.add(delivery.id)
    setState((current) => {
      const known = current.items.some((item) => item.id === delivery.id)
      // unknown id: new ones go on top, one older than the loaded pages is skipped
      const newest = current.items[0]
      if (!known && newest !== undefined && delivery.createdAt < newest.createdAt) return current
      return { ...current, items: mergeDeliveries(current.items, [delivery]), total: known ? current.total : current.total + 1 }
    })
  })

  const seenSignature = useRef(projectsSignature)
  useEffect(() => {
    if (seenSignature.current === projectsSignature) return
    seenSignature.current = projectsSignature
    load('refresh')
  }, [projectsSignature, load])

  const loadMore = useCallback(() => load('more'), [load])
  const reload = useCallback(() => load('first'), [load])
  return { ...state, loadMore, reload }
}
