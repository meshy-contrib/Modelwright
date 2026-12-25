import { useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { ArrowLeft, ChevronRight, FileUp, LayoutGrid, List, Search, Star, Trash2, X } from 'lucide-react'
import type { LibraryFacets } from '@shared/domain/asset'
import { useHotkey } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { useJobsStore } from '@/stores'
import { Button, Chip, Input, SegmentedControl, Select, Spinner, Tooltip, cn } from '@/ui'
import { CATEGORY_IDS, VIEW_SORTS, filterTokens, isFiltered, removeToken, tokenKey, toggleIn } from '../model'
import type { AssetFilters, FilterToken, ViewMode, ViewSort } from '../model'
import { useAssetsView } from '../state'
import { FilterPanel } from './FilterPanel'

const SEARCH_DEBOUNCE_MS = 220

function SearchBox({ value, onChange, className }: { value: string; onChange: (text: string) => void; className?: string }) {
  const { t } = useTranslation('assets')
  const [draft, setDraft] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // last text handed up, tells outside changes from our own debounce
  const pushed = useRef(value)
  const composing = useRef(false)
  const report = useRef(onChange)
  report.current = onChange

  const cancel = (): void => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  const push = (text: string): void => {
    cancel()
    pushed.current = text
    report.current(text)
  }
  const type = (text: string): void => {
    setDraft(text)
    cancel()
    // wait for the IME to finish composing
    if (!composing.current) timer.current = setTimeout(() => push(text), SEARCH_DEBOUNCE_MS)
  }

  useEffect(() => cancel, [])

  useEffect(() => {
    if (value === pushed.current) return
    cancel()
    pushed.current = value
    setDraft(value)
  }, [value])

  useHotkey('ctrl+f', () => {
    input.current?.focus()
    input.current?.select()
  })

  return (
    <Input
      ref={input}
      role="searchbox"
      value={draft}
      maxLength={200}
      placeholder={t('search.placeholder')}
      aria-label={t('search.placeholder')}
      data-asset-search
      className={className}
      prefix={<Search aria-hidden />}
      suffix={
        draft !== '' ? (
          <button
            type="button"
            aria-label={t('search.clear')}
            className="-mr-1 flex size-5 cursor-default items-center justify-center rounded-xs text-subtle transition-colors duration-150 hover:bg-hover hover:text-fg"
            onClick={() => {
              setDraft('')
              push('')
              input.current?.focus()
            }}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        ) : null
      }
      onChange={(event) => type(event.target.value)}
      onCompositionStart={() => {
        composing.current = true
        cancel()
      }}
      onCompositionEnd={(event) => {
        composing.current = false
        type(event.currentTarget.value)
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') push(draft)
        else if (event.key === 'Escape') {
          // first Esc empties the box, the second leaves it
          if (draft !== '') {
            setDraft('')
            push('')
          } else input.current?.blur()
          event.stopPropagation()
        }
      }}
    />
  )
}

function useTokenLabel(): (token: FilterToken) => string {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const batches = useJobsStore((state) => state.batches)
  return (token) => {
    switch (token.kind) {
      case 'text':
        return t('filter.textToken', { text: token.text })
      case 'flag':
        return t(`filter.${token.value ? 'flagOn' : 'flagOff'}.${token.flag}`)
      case 'grade':
        return token.grade === 'none' ? t('filter.gradeNone') : t('filter.gradeValue', { grade: token.grade })
      case 'source':
        return token.source === 'import' ? t('filter.sourceImport') : tc(`provider.model3d.${token.source}`)
      case 'triangles':
        return t('filter.trianglesToken', { value: f.number(token.max) })
      case 'batch': {
        // the queue forgets a batch once its jobs are cleared
        const name = batches[token.batchId]?.name
        return name !== undefined ? t('filter.batchToken', { name }) : t('filter.batchSame')
      }
      case 'delivered':
        return t(token.value ? 'filter.deliveredYes' : 'filter.deliveredNo')
      case 'created':
        return t(`filter.createdValue.${token.value}`)
    }
  }
}

export interface LibraryToolbarProps {
  facets: LibraryFacets | null
  /** Over all pages, null when the view failed to load. */
  shown: number | null
  /** `shown` still belongs to the previous view. */
  pending: boolean
  onImport: () => void
  /** The open folder with its number of assets. */
  folder: { title: string; count: number } | null
  ref?: Ref<HTMLElement>
}

export function LibraryToolbar({ facets: library, shown, pending, onImport, folder, ref }: LibraryToolbarProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const filters = useAssetsView((state) => state.filters)
  const sort = useAssetsView((state) => state.sort)
  const mode = useAssetsView((state) => state.mode)
  const trash = useAssetsView((state) => state.trash)
  const { setFilters, clearFilters, setSort, setMode, setTrash } = useAssetsView.getState()
  const tokenLabel = useTokenLabel()

  const setText = (text: string): void => setFilters((current) => (current.text === text ? current : { ...current, text }))
  const update = (next: AssetFilters): void => setFilters(next)
  const tokens = filterTokens(filters)
  const filtered = isFiltered(filters)
  // the facets count the whole library
  const facets = folder === null ? library : null
  const total = folder?.count ?? library?.total ?? 0

  const trashed = library?.trashed ?? shown ?? 0
  const summary = trash
    ? t('summary.trashed', { count: trashed, formatted: f.number(trashed) })
    : library === null
      ? t('summary.counting')
      : filtered && pending
        ? t('summary.filtering')
        : filtered && shown !== null
          ? t('summary.filtered', { shown: f.number(shown), total: f.number(total) })
          : folder !== null
            ? t('summary.total', { count: total, formatted: f.number(total) })
            : `${t('summary.total', { count: total, formatted: f.number(total) })} · ${t('summary.storage', { size: f.bytes(library.bytes) })}`

  const viewSwitch = (
    <SegmentedControl<ViewMode>
      aria-label={t('toolbar.view')}
      value={mode}
      onValueChange={setMode}
      options={[
        { value: 'grid', icon: <LayoutGrid aria-hidden />, ariaLabel: t('toolbar.grid') },
        { value: 'list', icon: <List aria-hidden />, ariaLabel: t('toolbar.list') }
      ]}
    />
  )
  const sortSelect = (
    <Select<ViewSort>
      aria-label={t('toolbar.sort')}
      className="w-[132px] shrink-0 @min-[860px]:w-[148px]"
      value={sort}
      onValueChange={setSort}
      options={VIEW_SORTS.map((value) => ({ value, label: t(`sort.${value}`) }))}
    />
  )
  // Breakpoints of the list column: below 1040 px no summary, 860 px icon buttons, 640 px the search box is an icon
  // until focused or filled (`:focus` / `:placeholder-shown`).
  const search = (
    <SearchBox
      value={filters.text}
      onChange={setText}
      className={cn(
        'min-w-28 flex-1 @min-[860px]:max-w-64',
        '@max-[639px]:w-9 @max-[639px]:min-w-9 @max-[639px]:flex-none @max-[639px]:overflow-hidden',
        '@max-[639px]:has-[input:focus]:w-auto @max-[639px]:has-[input:focus]:flex-1',
        '@max-[639px]:has-[input:not(:placeholder-shown)]:w-auto @max-[639px]:has-[input:not(:placeholder-shown)]:flex-1'
      )}
    />
  )
  const heading = (
    <div
      className={cn(
        'mr-auto flex min-w-0 shrink items-baseline gap-2.5',
        '@max-[639px]:group-has-[[data-asset-search]:focus]/bar:hidden @max-[639px]:group-has-[[data-asset-search]:not(:placeholder-shown)]/bar:hidden'
      )}
    >
      <h1 className="flex min-w-0 items-center gap-1 text-lg leading-8 font-semibold text-fg">
        <span className="min-w-0 truncate">{t(trash ? 'trashTitle' : 'title')}</span>
        {folder !== null && (
          <>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-subtle" />
            <span className="min-w-0 truncate">
              {folder.title}
            </span>
          </>
        )}
      </h1>
      <span className="hidden min-w-0 shrink-[1000] items-center gap-1.5 truncate text-sm text-subtle @min-[1040px]:flex">
        {pending && <Spinner size="xs" />}
        <span className="truncate">{summary}</span>
      </span>
    </div>
  )

  if (trash) {
    return (
      <header ref={ref} className="@container shrink-0 border-b border-line" data-library-toolbar>
        <div className="group/bar flex items-center gap-2 px-4 pt-3 pb-2.5">
          <Tooltip content={t('toolbar.back')}>
            <Button variant="ghost" className="-ml-1.5 px-2" leadingIcon={<ArrowLeft aria-hidden />} aria-label={t('toolbar.back')} onClick={() => setTrash(false)}>
              <span className="hidden @min-[860px]:inline">{t('toolbar.back')}</span>
            </Button>
          </Tooltip>
          {heading}
          {search}
          {sortSelect}
          {viewSwitch}
        </div>
        <p className="px-4 pb-2.5 text-sm text-subtle">{t('trash.notice')}</p>
      </header>
    )
  }

  return (
    <header ref={ref} className="@container shrink-0 border-b border-line" data-library-toolbar>
      <div className="group/bar flex items-center gap-2 px-4 pt-3 pb-2.5">
        {heading}
        {search}
        <FilterPanel filters={filters} facets={facets} onChange={update} />
        {sortSelect}
        {viewSwitch}
        <Tooltip content={t('toolbar.trash')}>
          <Button variant="ghost" className="px-2" leadingIcon={<Trash2 aria-hidden />} aria-label={t('toolbar.trash')} onClick={() => setTrash(true)}>
            <span className="hidden @min-[860px]:inline">{t('toolbar.trash')}</span>
            {library !== null && library.trashed > 0 && (
              <span className="text-xs text-subtle tabular-nums">
                {f.number(library.trashed)}
              </span>
            )}
          </Button>
        </Tooltip>
        <Tooltip content={t('toolbar.importHint')}>
          <Button variant="primary" className="px-2.5 @min-[860px]:px-3" leadingIcon={<FileUp aria-hidden />} aria-label={t('toolbar.import')} onClick={onImport}>
            <span className="hidden @min-[860px]:inline">{t('toolbar.import')}</span>
          </Button>
        </Tooltip>
      </div>

      {(library === null || library.total > 0 || filters.categories.length > 0 || filters.favourite) && (
        // 收藏 draws the divider 8 px to its left, clipped at the start of a wrapped line
        <div
          className="mx-3 flex flex-wrap items-center gap-1.5 overflow-x-clip px-1 pb-2.5 [&>*:nth-last-child(2)]:mr-[9px]"
          role="group"
          aria-label={t('toolbar.categories')}
        >
          <Chip
            size="sm"
            selected={filters.categories.length === 0}
            count={facets !== null ? f.number(facets.total) : undefined}
            onSelectedChange={() => update({ ...filters, categories: [] })}
          >
            {t('toolbar.allCategories')}
          </Chip>
          {CATEGORY_IDS.map((category) => {
            const count = library?.byCategory[category] ?? 0
            const selected = filters.categories.includes(category)
            if (count === 0 && !selected) return null
            return (
              <Chip
                key={category}
                size="sm"
                selected={selected}
                count={facets !== null ? f.number(count) : undefined}
                onSelectedChange={() => update({ ...filters, categories: toggleIn(filters.categories, category, CATEGORY_IDS) })}
              >
                {tc(`category.${category}`)}
              </Chip>
            )
          })}
          <span className="relative flex items-center before:absolute before:top-1/2 before:-left-2 before:h-3.5 before:w-px before:-translate-y-1/2 before:bg-line-strong">
            <Chip
              size="sm"
              selected={filters.favourite}
              count={facets !== null ? f.number(facets.favourites) : undefined}
              icon={<Star aria-hidden className={cn(filters.favourite && 'fill-current')} />}
              onSelectedChange={(selected) => update({ ...filters, favourite: selected })}
            >
              {t('toolbar.favourites')}
            </Chip>
          </span>
        </div>
      )}

      {tokens.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2.5">
          {tokens.map((token) => {
            const label = tokenLabel(token)
            return (
              <span
                key={tokenKey(token)}
                className="inline-flex h-6 max-w-64 items-center gap-1 rounded-full border border-accent/45 bg-accent/12 pr-1 pl-2.5 text-xs text-fg"
              >
                <span className="truncate">{label}</span>
                <button
                  type="button"
                  aria-label={t('filter.remove', { label })}
                  className="flex size-4 shrink-0 cursor-default items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-accent/30 hover:text-fg"
                  onClick={() => update(removeToken(filters, token))}
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            )
          })}
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={clearFilters}>
            {t('filter.clearAll')}
          </Button>
        </div>
      )}
    </header>
  )
}
