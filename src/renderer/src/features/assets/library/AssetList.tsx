import { memo, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, CircleAlert, Info, Star } from 'lucide-react'
import type { Asset } from '@shared/domain/asset'
import type { Job } from '@shared/domain/job'
import { AssetThumb, ProviderBadge } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import type { Formatters } from '@/i18n'
import { Checkbox, IconButton, Skeleton, Spinner, cn } from '@/ui'
import { FlagBadges, GradeBadge, SampleBadge, useAssetJobLabel, useGradeQualifier } from '../components'
import { useElementSize } from '../hooks'
import type { ViewSort } from '../model'
import { LIBRARY_LIST_ID, itemDomId, listboxHandlers, scrollSpanIntoView, useRowWindow } from './windowing'
import type { LibraryBodyProps } from './windowing'

const ROW_HEIGHT = 44
const HEADER_HEIGHT = 32
const PADDING_X = 16
/** + 10 px scrollbar gutter = 16 px */
const PADDING_RIGHT = 6
const NAME_MIN = 168

type ColumnId = 'grade' | 'category' | 'triangles' | 'textures' | 'features' | 'versions' | 'source' | 'created' | 'delivered' | 'deleted'

interface Column {
  id: ColumnId
  width: number
  align?: 'right' | 'center'
  sorts?: readonly ViewSort[]
}

const COLUMNS: Record<ColumnId, Column> = {
  grade: { id: 'grade', width: 52, align: 'center', sorts: ['grade_asc', 'grade_desc'] },
  category: { id: 'category', width: 72 },
  triangles: { id: 'triangles', width: 88, align: 'right', sorts: ['triangles_asc', 'triangles_desc'] },
  textures: { id: 'textures', width: 72 },
  features: { id: 'features', width: 132 },
  versions: { id: 'versions', width: 48, align: 'right' },
  source: { id: 'source', width: 116 },
  created: { id: 'created', width: 124, sorts: ['created_desc', 'created_asc'] },
  delivered: { id: 'delivered', width: 128 },
  deleted: { id: 'deleted', width: 124 }
}

// *_ORDER: display order, *_DROP: which columns go first when the list gets narrow
const LIBRARY_ORDER: readonly ColumnId[] = ['grade', 'category', 'triangles', 'textures', 'features', 'versions', 'source', 'created', 'delivered']
const LIBRARY_DROP: readonly ColumnId[] = ['versions', 'textures', 'features', 'delivered', 'source', 'category', 'created', 'triangles', 'grade']
const TRASH_ORDER: readonly ColumnId[] = ['category', 'triangles', 'created', 'deleted']
const TRASH_DROP: readonly ColumnId[] = ['category', 'created', 'triangles', 'deleted']
const SELECT_WIDTH = 36
const ACTIONS_WIDTH = 60

function visibleColumns(width: number, trash: boolean): Column[] {
  const order = trash ? TRASH_ORDER : LIBRARY_ORDER
  const drop = trash ? TRASH_DROP : LIBRARY_DROP
  const shown = new Set<ColumnId>(order)
  const used = (): number => SELECT_WIDTH + NAME_MIN + ACTIONS_WIDTH + [...shown].reduce((sum, id) => sum + COLUMNS[id].width, 0)
  for (const id of drop) {
    if (used() <= width) break
    shown.delete(id)
  }
  return order.filter((id) => shown.has(id)).map((id) => COLUMNS[id])
}

const ALIGN = { right: 'justify-end text-right', center: 'justify-center text-center' } as const

interface RowProps {
  asset: Asset
  columns: readonly Column[]
  template: string
  selected: boolean
  current: boolean
  job: Job | null
  draggable: boolean
  f: Formatters
  onClick: (asset: Asset, event: MouseEvent<HTMLElement>) => void
  onOpen: (asset: Asset) => void
  onToggle: (asset: Asset) => void
  onFavourite?: (asset: Asset) => void
}

const Row = memo(function Row({ asset, columns, template, selected, current, job, draggable, f, onClick, onOpen, onToggle, onFavourite }: RowProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const jobLabel = useAssetJobLabel()
  const qualifier = useGradeQualifier()
  const stop = (event: { stopPropagation: () => void }): void => event.stopPropagation()

  const cell = (column: Column): ReactNode => {
    switch (column.id) {
      case 'grade':
        return <GradeBadge grade={asset.grade} size="md" qualifier={qualifier(asset.gradeScope)} />
      case 'category':
        return <span className="truncate">{tc(`category.${asset.category}`)}</span>
      case 'triangles':
        return <span className="tabular-nums">{asset.triangles !== null ? f.number(asset.triangles) : '—'}</span>
      case 'textures':
        return <span className="truncate">{t(`list.textureValue.${asset.flags.pbr ? 'pbr' : asset.flags.textured ? 'basic' : 'none'}`)}</span>
      case 'features': {
        // textures have their own column
        const flags = { ...asset.flags, textured: false, pbr: false }
        return <FlagBadges flags={flags} />
      }
      case 'versions':
        return <span className="tabular-nums">{asset.versionCount}</span>
      case 'source':
        return asset.provider !== null ? <ProviderBadge provider={asset.provider} /> : <span className="truncate">{tc(`asset.origin.${asset.origin}`)}</span>
      case 'created':
        return (
          <span className="truncate tabular-nums" title={f.dateTime(asset.createdAt)}>
            {f.dateTime(asset.createdAt)}
          </span>
        )
      case 'delivered': {
        if (asset.deliveryCount === 0) return <span className="text-subtle">—</span>
        const projects = asset.deliveredTo
        const first = projects?.[0]
        const text =
          first === undefined
            ? t('list.deliveredTimes', { count: asset.deliveryCount })
            : projects !== undefined && projects.length > 1
              ? t('list.deliveredMore', { name: first, more: projects.length - 1 })
              : first
        return (
          <span className="truncate text-cyan" title={projects?.join(t('listSeparator'))}>
            {text}
          </span>
        )
      }
      case 'deleted':
        return <span className="truncate tabular-nums">{asset.deletedAt !== null ? f.dateTime(asset.deletedAt) : '—'}</span>
    }
  }

  const working = job === null ? null : jobLabel(job)

  return (
    <div
      id={itemDomId(asset.id)}
      role="option"
      aria-selected={selected}
      data-asset-id={asset.id}
      draggable={draggable}
      className={cn(
        'group/row grid items-center border-b border-line/70 text-sm text-muted transition-colors duration-100',
        selected ? 'bg-accent/12 hover:bg-accent/16' : 'hover:bg-hover/50',
        current && 'group-focus-visible/list:shadow-[inset_0_0_0_2px_var(--color-accent)]'
      )}
      style={{ gridTemplateColumns: template, height: ROW_HEIGHT }}
      onClick={(event) => onClick(asset, event)}
      onDoubleClick={() => onOpen(asset)}
    >
      <span className="flex items-center justify-center" onClick={stop} onDoubleClick={stop}>
        <Checkbox checked={selected} aria-label={t('card.select', { name: asset.name })} tabIndex={-1} onCheckedChange={() => onToggle(asset)} />
      </span>
      <span className="flex min-w-0 items-center gap-2.5 pr-2">
        <AssetThumb asset={asset} size={32} className="bg-raised" />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-base leading-5 text-fg" title={asset.name}>
              {asset.name}
            </span>
            {asset.sample === true && <SampleBadge />}
          </span>
          {working !== null ? (
            <span className={cn('flex min-w-0 items-center gap-1 text-xs leading-4', working.waiting ? 'text-warning' : 'text-accent-text')}>
              {working.waiting ? <CircleAlert aria-hidden className="size-3 shrink-0" /> : <Spinner size="xs" />}
              <span className="truncate">{working.label}</span>
            </span>
          ) : (
            <span className="truncate text-xs leading-4 text-subtle">{asset.slug}</span>
          )}
        </span>
      </span>
      {columns.map((column) => (
        <span key={column.id} className={cn('flex min-w-0 items-center px-2', column.align !== undefined && ALIGN[column.align])}>
          {cell(column)}
        </span>
      ))}
      <span className="flex items-center justify-end gap-0.5 pr-1" onClick={stop} onDoubleClick={stop}>
        {onFavourite !== undefined && (
          <IconButton
            size="xs"
            label={tc(asset.favourite ? 'asset.unfavourite' : 'asset.favourite')}
            active={asset.favourite}
            tabIndex={-1}
            className={cn(!asset.favourite && 'opacity-0 group-hover/row:opacity-100')}
            onClick={() => onFavourite(asset)}
          >
            <Star aria-hidden className={cn(asset.favourite && 'fill-current')} />
          </IconButton>
        )}
        <IconButton size="xs" label={t('card.details')} tabIndex={-1} className="opacity-0 group-hover/row:opacity-100" onClick={() => onOpen(asset)}>
          <Info aria-hidden />
        </IconButton>
      </span>
    </div>
  )
})

export interface AssetListProps extends LibraryBodyProps {
  sort: ViewSort
  onSort: (sort: ViewSort) => void
  onToggleAll: () => void
}

export function AssetList({
  items,
  total,
  loading,
  selectedIds,
  cursor,
  jobs,
  trash,
  bottomInset,
  ref,
  sort,
  onSort,
  onToggleAll,
  onItemClick,
  onItemOpen,
  onItemToggle,
  onItemFavourite,
  onBackgroundClick,
  onNeed
}: AssetListProps) {
  const { t } = useTranslation('assets')
  const f = useFormat()
  const scroller = useRef<HTMLDivElement>(null)
  const { width, height } = useElementSize(scroller)

  const inner = Math.max(0, width - PADDING_X - PADDING_RIGHT)
  const columns = useMemo(() => visibleColumns(inner, trash), [inner, trash])
  const template = useMemo(
    () => [`${SELECT_WIDTH}px`, `minmax(${NAME_MIN}px, 1fr)`, ...columns.map((column) => `${column.width}px`), `${ACTIONS_WIDTH}px`].join(' '),
    [columns]
  )

  const bodyHeight = Math.max(0, height - HEADER_HEIGHT)
  const count = loading ? Math.max(6, Math.ceil(bodyHeight / ROW_HEIGHT)) : total
  const rows = useRowWindow(scroller, bodyHeight, count, ROW_HEIGHT, HEADER_HEIGHT, 6)

  useEffect(() => {
    if (!loading && rows.last >= items.length && items.length < total) onNeed(rows.last)
  }, [loading, rows.last, items.length, total, onNeed])

  const geometry = useRef({ bodyHeight, bottomInset })
  geometry.current = { bodyHeight, bottomInset }
  const order = useRef(items)
  order.current = items
  useImperativeHandle(
    ref,
    () => {
      const revealIndex = (index: number): void => {
        const element = scroller.current
        if (element === null || index < 0) return
        const top = HEADER_HEIGHT + index * ROW_HEIGHT
        scrollSpanIntoView(element, top, top + ROW_HEIGHT, 0, { top: HEADER_HEIGHT, bottom: geometry.current.bottomInset })
      }
      return {
        reveal: (id) => revealIndex(order.current.findIndex((asset) => asset.id === id)),
        revealIndex,
        columns: () => 1,
        pageRows: () => Math.max(1, Math.floor(geometry.current.bodyHeight / ROW_HEIGHT) - 1),
        focus: () => scroller.current?.focus({ preventScroll: true })
      }
    },
    []
  )

  const header = (id: 'name' | ColumnId, column?: Column): ReactNode => {
    const sorts: readonly ViewSort[] | undefined = id === 'name' ? ['name_asc'] : column?.sorts
    const label = t(`list.${id}`)
    const align = column?.align !== undefined ? ALIGN[column.align] : ''
    if (sorts === undefined || trash) {
      return (
        <span key={id} className={cn('flex min-w-0 items-center truncate', id === 'name' ? 'pr-2' : 'px-2', align)}>
          {label}
        </span>
      )
    }
    const active = sorts.indexOf(sort)
    const next = sorts[(active + 1) % sorts.length] ?? sorts[0]
    const descending = active !== -1 && sort.endsWith('_desc')
    return (
      <button
        key={id}
        type="button"
        aria-label={t('list.sortBy', { column: label })}
        aria-pressed={active !== -1}
        className={cn(
          'flex h-full min-w-0 cursor-default items-center gap-1 rounded-xs -outline-offset-2 transition-colors duration-100 hover:text-fg',
          id === 'name' ? 'pr-2' : 'px-2',
          align,
          active !== -1 && 'text-fg'
        )}
        onClick={() => next !== undefined && onSort(next)}
      >
        <span className="truncate">{label}</span>
        {active !== -1 && (descending ? <ArrowDown aria-hidden className="size-3 shrink-0 text-accent-text" /> : <ArrowUp aria-hidden className="size-3 shrink-0 text-accent-text" />)}
      </button>
    )
  }

  const allSelected = items.length > 0 && selectedIds.size >= total
  const body = useMemo(() => {
    const list: ReactNode[] = []
    for (let index = rows.first; index <= rows.last && index < count; index++) {
      const asset: Asset | undefined = loading ? undefined : items[index]
      if (asset === undefined) {
        list.push(
          <div key={`placeholder-${index}`} aria-hidden className="grid items-center border-b border-line/70" style={{ gridTemplateColumns: template, height: ROW_HEIGHT }}>
            <span />
            <span className="flex items-center gap-2.5 pr-2">
              <Skeleton className="size-8 shrink-0" />
              <Skeleton className="h-3 w-2/5 rounded-xs" />
            </span>
            {columns.map((column) => (
              <span key={column.id} className="px-2">
                <Skeleton className="h-2.5 rounded-xs" />
              </span>
            ))}
            <span />
          </div>
        )
        continue
      }
      list.push(
        <Row
          key={asset.id}
          asset={asset}
          columns={columns}
          template={template}
          selected={selectedIds.has(asset.id)}
          current={cursor === asset.id}
          job={jobs.get(asset.id) ?? null}
          draggable={!trash}
          f={f}
          onClick={onItemClick}
          onOpen={onItemOpen}
          onToggle={onItemToggle}
          onFavourite={onItemFavourite}
        />
      )
    }
    return list
  }, [rows.first, rows.last, count, loading, items, columns, template, selectedIds, cursor, jobs, trash, f, onItemClick, onItemOpen, onItemToggle, onItemFavourite])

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
      <div className="relative" style={{ height: HEADER_HEIGHT + count * ROW_HEIGHT + bottomInset + 8, paddingLeft: PADDING_X, paddingRight: PADDING_RIGHT }}>
        <div
          data-list-header
          className="sticky top-0 z-10 grid items-center border-b border-line bg-surface text-xs text-subtle"
          style={{ gridTemplateColumns: template, height: HEADER_HEIGHT }}
        >
          <span className="flex items-center justify-center">
            <Checkbox
              checked={allSelected ? true : selectedIds.size > 0 ? 'indeterminate' : false}
              aria-label={t('list.selectAll')}
              disabled={items.length === 0}
              onCheckedChange={onToggleAll}
            />
          </span>
          {header('name')}
          {columns.map((column) => header(column.id, column))}
          <span />
        </div>
        <div className="absolute" style={{ top: HEADER_HEIGHT + rows.first * ROW_HEIGHT, left: PADDING_X, right: PADDING_RIGHT }}>
          {body}
        </div>
      </div>
    </div>
  )
}
