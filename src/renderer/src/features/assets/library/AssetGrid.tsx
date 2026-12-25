import { useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { AssetId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import { useTranslation } from '@/i18n'
import { Skeleton, cn } from '@/ui'
import { AssetCard } from '../components'
import { useElementSize } from '../hooks'
import { LIBRARY_LIST_ID, itemDomId, listboxHandlers, scrollSpanIntoView, useRowWindow } from './windowing'
import type { LibraryBodyProps } from './windowing'

const MIN_CARD = 168
const GAP = 12
const PADDING = 16
/** + 10 px scrollbar gutter = 16 px */
const PADDING_RIGHT = 6
/** Name, facts and padding below the square thumbnail. */
const CARD_META = 56

function SkeletonCard() {
  return (
    <div aria-hidden className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-panel">
      <Skeleton className="aspect-square h-auto w-full rounded-none" />
      <div className="flex flex-col gap-2 px-2.5 pt-2.5">
        <Skeleton className="h-3 w-3/5 rounded-xs" />
        <Skeleton className="h-2.5 w-2/5 rounded-xs" />
      </div>
    </div>
  )
}

export interface AssetGridProps extends LibraryBodyProps {
  onItemMenu?: (asset: Asset, event: MouseEvent<HTMLButtonElement>) => void
}

/** Windowed listbox, the keyboard cursor is `aria-activedescendant`. */
export function AssetGrid({
  items,
  total,
  loading,
  selectedIds,
  cursor,
  jobs,
  trash,
  bottomInset,
  ref,
  onItemClick,
  onItemOpen,
  onItemToggle,
  onItemFavourite,
  onItemMenu,
  onBackgroundClick,
  onNeed
}: AssetGridProps) {
  const { t } = useTranslation('assets')
  const scroller = useRef<HTMLDivElement>(null)
  const { width, height } = useElementSize(scroller)

  const inner = width - PADDING - PADDING_RIGHT
  const columns = Math.max(1, Math.floor((inner + GAP) / (MIN_CARD + GAP)))
  const cardWidth = width > 0 ? (inner - GAP * (columns - 1)) / columns : MIN_CARD
  const rowHeight = Math.ceil(cardWidth) + CARD_META
  const stride = rowHeight + GAP
  const count = loading ? columns * Math.max(2, Math.ceil(height / stride)) : total
  const rowCount = Math.ceil(count / columns)
  const contentHeight = rowCount === 0 ? 0 : PADDING * 2 + rowCount * stride - GAP + bottomInset
  const rows = useRowWindow(scroller, height, rowCount, stride, PADDING)

  const lastWanted = (rows.last + 1) * columns - 1
  useEffect(() => {
    if (!loading && lastWanted >= items.length && items.length < total) onNeed(lastWanted)
  }, [loading, lastWanted, items.length, total, onNeed])

  const geometry = useRef({ columns, stride, rowHeight, height, bottomInset })
  geometry.current = { columns, stride, rowHeight, height, bottomInset }
  const order = useRef(items)
  order.current = items
  const revealIndex = useCallback((index: number): void => {
    const element = scroller.current
    if (element === null || index < 0) return
    const g = geometry.current
    const top = PADDING + Math.floor(index / g.columns) * g.stride
    scrollSpanIntoView(element, top, top + g.rowHeight, GAP, { top: 0, bottom: g.bottomInset })
  }, [])
  const reveal = useCallback((id: AssetId): void => revealIndex(order.current.findIndex((asset) => asset.id === id)), [revealIndex])
  // keep the cursor's card visible after a reflow
  const cursorRef = useRef(cursor)
  cursorRef.current = cursor
  useEffect(() => {
    if (cursorRef.current !== null) reveal(cursorRef.current)
  }, [columns, reveal])
  useImperativeHandle(
    ref,
    () => ({
      reveal,
      revealIndex,
      columns: () => geometry.current.columns,
      pageRows: () => Math.max(1, Math.floor(geometry.current.height / geometry.current.stride)),
      focus: () => scroller.current?.focus({ preventScroll: true })
    }),
    [reveal, revealIndex]
  )

  const selecting = selectedIds.size > 0
  const cells = useMemo(() => {
    const list: ReactNode[] = []
    const from = rows.first * columns
    const to = Math.min(count, (rows.last + 1) * columns)
    for (let index = from; index < to; index++) {
      const asset: Asset | undefined = loading ? undefined : items[index]
      if (asset === undefined) {
        list.push(<SkeletonCard key={`placeholder-${index}`} />)
        continue
      }
      list.push(
        <AssetCard
          key={asset.id}
          asset={asset}
          selected={selectedIds.has(asset.id)}
          current={cursor === asset.id}
          selecting={selecting}
          job={jobs.get(asset.id) ?? null}
          onClick={onItemClick}
          onOpen={onItemOpen}
          onToggleSelect={onItemToggle}
          onToggleFavourite={onItemFavourite}
          onMenu={onItemMenu}
          draggable={!trash}
        />
      )
    }
    return list
  }, [rows.first, rows.last, columns, count, loading, items, selectedIds, cursor, selecting, jobs, onItemClick, onItemOpen, onItemToggle, onItemFavourite, onItemMenu, trash])

  return (
    <div
      ref={scroller}
      id={LIBRARY_LIST_ID}
      role="listbox"
      aria-multiselectable
      aria-label={t(trash ? 'trashTitle' : 'title')}
      aria-busy={loading || undefined}
      aria-activedescendant={cursor !== null ? itemDomId(cursor) : undefined}
      tabIndex={0}
      className={cn(
        'group/list size-full overflow-x-hidden overflow-y-auto outline-none [scrollbar-gutter:stable]',
        cursor === null && 'focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]'
      )}
      {...listboxHandlers({ items, cursor, onItemOpen, onItemToggle, onBackgroundClick })}
    >
      <div className="relative" style={{ height: contentHeight }}>
        <div
          className="absolute grid"
          style={{
            top: PADDING + rows.first * stride,
            left: PADDING,
            right: PADDING_RIGHT,
            gap: GAP,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridAutoRows: rowHeight
          }}
        >
          {cells}
        </div>
      </div>
    </div>
  )
}
