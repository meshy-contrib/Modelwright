// Row windowing for grid and list. Rows have a fixed height, rows that are not loaded yet are skeletons.

import { useEffect, useState } from 'react'
import type { KeyboardEvent, MouseEvent, Ref, RefObject } from 'react'
import type { AssetId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import type { Job } from '@shared/domain/job'

export interface LibraryHandle {
  reveal: (id: AssetId) => void
  /** Also for rows that are not loaded yet. */
  revealIndex: (index: number) => void
  /** Items per row, 1 for the list. */
  columns: () => number
  pageRows: () => number
  focus: () => void
}

export interface LibraryBodyProps {
  items: readonly Asset[]
  /** Rows in the whole result (≥ items.length). */
  total: number
  loading: boolean
  selectedIds: ReadonlySet<AssetId>
  cursor: AssetId | null
  jobs: ReadonlyMap<AssetId, Job>
  /** Hides favourites and engine columns, and nothing can be dragged. */
  trash: boolean
  /** Room for the selection bar, px. */
  bottomInset: number
  ref?: Ref<LibraryHandle>
  onItemClick: (asset: Asset, event: MouseEvent<HTMLElement>) => void
  onItemOpen: (asset: Asset) => void
  onItemToggle: (asset: Asset) => void
  /** Undefined = no star. */
  onItemFavourite?: (asset: Asset) => void
  onBackgroundClick: () => void
  onNeed: (index: number) => void
}

export const LIBRARY_LIST_ID = 'asset-library'

export function itemDomId(id: AssetId): string {
  return `asset-item-${id}`
}

/** Handlers of the scrolling listbox. */
export function listboxHandlers({ items, cursor, onItemOpen, onItemToggle, onBackgroundClick }: Pick<LibraryBodyProps, 'items' | 'cursor' | 'onItemOpen' | 'onItemToggle' | 'onBackgroundClick'>) {
  return {
    onClick: (event: MouseEvent<HTMLDivElement>): void => {
      if (event.target instanceof Element && event.target.closest('[data-asset-id], [data-list-header]') === null) onBackgroundClick()
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.target !== event.currentTarget || cursor === null) return
      const asset = items.find((item) => item.id === cursor)
      if (asset === undefined) return
      if (event.key === 'Enter') {
        event.preventDefault()
        onItemOpen(asset)
      } else if (event.key === ' ') {
        event.preventDefault()
        onItemToggle(asset)
      }
    }
  }
}

export interface RowWindow {
  /** Inclusive; `last < first` = nothing. */
  first: number
  last: number
}

/** `stride` = row height + gap, `offsetTop` = start of row 0 in the scroll content. */
export function useRowWindow(
  scroller: RefObject<HTMLElement | null>,
  viewportHeight: number,
  rowCount: number,
  stride: number,
  offsetTop: number,
  overscan = 3
): RowWindow {
  const [top, setTop] = useState(0)
  useEffect(() => {
    const element = scroller.current
    if (element === null || stride <= 0) return
    const read = (): void => {
      const row = Math.max(0, Math.floor((element.scrollTop - offsetTop) / stride))
      setTop((current) => (current === row ? current : row))
    }
    read()
    element.addEventListener('scroll', read, { passive: true })
    return () => element.removeEventListener('scroll', read)
  }, [scroller, stride, offsetTop, rowCount])
  if (stride <= 0 || rowCount <= 0) return { first: 0, last: -1 }
  const visible = Math.ceil(viewportHeight / stride) + 1
  // the list shrank under a scrolled viewport, the browser fixes scrollTop right after
  const start = Math.min(top, Math.max(0, rowCount - 1))
  return { first: Math.max(0, start - overscan), last: Math.min(rowCount - 1, start + visible + overscan) }
}

/** Shortest scroll that shows `[top, bottom)`. */
export function scrollSpanIntoView(scroller: HTMLElement, top: number, bottom: number, margin: number, inset: { top: number; bottom: number }): void {
  const viewTop = scroller.scrollTop + inset.top
  const viewBottom = scroller.scrollTop + scroller.clientHeight - inset.bottom
  if (top - margin < viewTop) scroller.scrollTop = Math.max(0, top - margin - inset.top)
  else if (bottom + margin > viewBottom) scroller.scrollTop = bottom + margin + inset.bottom - scroller.clientHeight
}
