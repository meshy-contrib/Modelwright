import type { ReactNode } from 'react'
import { ListFilter } from 'lucide-react'
import type { BatchId } from '@shared/common'
import type { LibraryFacets } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import { useFormat, useTranslation } from '@/i18n'
import { useJobsStore } from '@/stores'
import { Badge, Button, Chip, Popover, PopoverContent, PopoverTrigger, SegmentedControl, Select, Separator } from '@/ui'
import type { SelectOption } from '@/ui'
import { CREATED_FILTERS, FLAG_KEYS, GRADE_FILTERS, NO_FLAGS, SOURCE_FILTERS, TRIANGLE_LIMITS, panelFilterCount, toggleIn } from '../model'
import type { AssetFilters, CreatedFilter, SourceFilter } from '../model'

type Tri = 'any' | 'yes' | 'no'

const toTri = (value: boolean | null): Tri => (value === null ? 'any' : value ? 'yes' : 'no')
const fromTri = (value: Tri): boolean | null => (value === 'any' ? null : value === 'yes')

function Row({ label, wraps = false, children }: { label: string; wraps?: boolean; children: ReactNode }) {
  return (
    <div className={wraps ? 'flex min-h-7 items-start gap-3' : 'flex min-h-7 items-center gap-3'}>
      <span className={wraps ? 'w-[88px] shrink-0 truncate text-sm leading-7 text-muted' : 'w-[88px] shrink-0 truncate text-sm text-muted'}>{label}</span>
      <div className={wraps ? 'flex min-h-7 min-w-0 flex-1 items-center justify-end' : 'flex min-w-0 flex-1 items-center justify-end'}>{children}</div>
    </div>
  )
}

export interface FilterPanelProps {
  filters: AssetFilters
  /** Counts of the whole library, other filters ignored. */
  facets: LibraryFacets | null
  onChange: (next: AssetFilters) => void
}

export function FilterPanel({ filters, facets, onChange }: FilterPanelProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const batches = useJobsStore((state) => state.batches)
  const active = panelFilterCount(filters)

  /** "有 12" */
  const counted = (label: string, count: number | undefined): { label: ReactNode; ariaLabel: string } => ({
    label:
      count === undefined ? (
        label
      ) : (
        <span className="inline-flex items-baseline gap-1">
          {label}
          <span className="text-2xs text-subtle tabular-nums">
            {f.number(count)}
          </span>
        </span>
      ),
    ariaLabel: count === undefined ? label : `${label} ${f.number(count)}`
  })
  const split = (have: number | undefined): { yes: number | undefined; no: number | undefined } =>
    facets === null || have === undefined ? { yes: undefined, no: undefined } : { yes: have, no: Math.max(0, facets.total - have) }

  const sourceOptions: Array<SelectOption<SourceFilter | 'any'>> = [
    { value: 'any', label: t('filter.any') },
    ...SOURCE_FILTERS.map((source) => ({
      value: source,
      label: source === 'import' ? t('filter.sourceImport') : tc(`provider.model3d.${source satisfies Model3dProviderId}`)
    }))
  ]
  const triangleOptions: Array<SelectOption<string>> = [
    { value: 'any', label: t('filter.any') },
    ...TRIANGLE_LIMITS.map((limit) => ({ value: String(limit), label: t('filter.trianglesMax', { value: f.number(limit) }) }))
  ]
  // plus the batch being filtered on, which the queue may have forgotten
  const known = Object.values(batches).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const batchOptions: Array<SelectOption<string>> = [
    { value: 'any', label: t('filter.any') },
    ...known.map((batch) => ({ value: batch.id as string, label: batch.name, meta: f.number(batch.total) })),
    ...(filters.batchId !== null && batches[filters.batchId] === undefined ? [{ value: filters.batchId as string, label: t('filter.batchSame') }] : [])
  ]
  const delivered = split(facets?.delivered)

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" leadingIcon={<ListFilter aria-hidden />} aria-label={t('toolbar.filter')} className="px-2.5">
          <span className="hidden @min-[860px]:inline">{t('toolbar.filter')}</span>
          {active > 0 && (
            <Badge appearance="solid" tone="accent" pill size="sm" className="min-w-4 justify-center tabular-nums">
              {active}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[388px] p-0">
        <div className="flex h-10 items-center justify-between border-b border-line pr-2 pl-3.5">
          <span className="text-base font-semibold text-fg">{t('filter.title')}</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={active === 0}
            onClick={() => onChange({ ...filters, flags: NO_FLAGS, grades: [], source: null, maxTriangles: null, batchId: null, delivered: null, created: null })}
          >
            {t('filter.reset')}
          </Button>
        </div>
        <div className="flex max-h-[min(calc(100vh-140px),560px)] flex-col gap-1 overflow-y-auto px-3.5 py-2.5">
          {FLAG_KEYS.map((flag) => {
            const counts = split(facets?.byFlag?.[flag])
            return (
              <Row key={flag} label={t(`filter.flag.${flag}`)}>
                <SegmentedControl<Tri>
                  size="sm"
                  fullWidth
                  className="w-[204px]"
                  aria-label={t(`filter.flag.${flag}`)}
                  options={[
                    { value: 'any', label: t('filter.any') },
                    { value: 'yes', ...counted(t('filter.has'), counts.yes) },
                    { value: 'no', ...counted(t('filter.hasNot'), counts.no) }
                  ]}
                  value={toTri(filters.flags[flag])}
                  onValueChange={(value) => onChange({ ...filters, flags: { ...filters.flags, [flag]: fromTri(value) } })}
                />
              </Row>
            )
          })}
          <Separator className="my-1.5" />
          <Row label={t('filter.grade')} wraps>
            <div className="flex flex-wrap justify-end gap-1" role="group" aria-label={t('filter.grade')}>
              {GRADE_FILTERS.map((grade) => {
                const count = facets?.byGrade?.[grade]
                return (
                  <Chip
                    key={grade}
                    size="sm"
                    className="px-2"
                    count={count !== undefined ? f.number(count) : undefined}
                    selected={filters.grades.includes(grade)}
                    onSelectedChange={() => onChange({ ...filters, grades: toggleIn(filters.grades, grade, GRADE_FILTERS) })}
                  >
                    {grade === 'none' ? t('filter.gradeNone') : grade}
                  </Chip>
                )
              })}
            </div>
          </Row>
          <Row label={t('filter.source')}>
            <Select
              size="sm"
              className="w-[204px]"
              aria-label={t('filter.source')}
              options={sourceOptions}
              value={filters.source ?? 'any'}
              onValueChange={(value) => onChange({ ...filters, source: value === 'any' ? null : value })}
            />
          </Row>
          <Row label={t('filter.triangles')}>
            <Select
              size="sm"
              className="w-[204px]"
              aria-label={t('filter.triangles')}
              options={triangleOptions}
              value={filters.maxTriangles === null ? 'any' : String(filters.maxTriangles)}
              onValueChange={(value) => onChange({ ...filters, maxTriangles: value === 'any' ? null : Number(value) })}
            />
          </Row>
          {batchOptions.length > 1 && (
            <Row label={t('filter.batch')}>
              <Select
                size="sm"
                className="w-[204px]"
                aria-label={t('filter.batch')}
                options={batchOptions}
                value={filters.batchId ?? 'any'}
                onValueChange={(value) => onChange({ ...filters, batchId: value === 'any' ? null : (value as BatchId) })}
              />
            </Row>
          )}
          <Row label={t('filter.delivered')}>
            <SegmentedControl<Tri>
              size="sm"
              aria-label={t('filter.delivered')}
              options={[
                { value: 'any', label: t('filter.any') },
                { value: 'yes', ...counted(t('filter.deliveredYes'), delivered.yes) },
                { value: 'no', ...counted(t('filter.deliveredNo'), delivered.no) }
              ]}
              value={toTri(filters.delivered)}
              onValueChange={(value) => onChange({ ...filters, delivered: fromTri(value) })}
            />
          </Row>
          <Row label={t('filter.created')}>
            <SegmentedControl<CreatedFilter | 'any'>
              size="sm"
              aria-label={t('filter.created')}
              options={[{ value: 'any', label: t('filter.any') }, ...CREATED_FILTERS.map((value) => ({ value, label: t(`filter.createdValue.${value}`) }))]}
              value={filters.created ?? 'any'}
              onValueChange={(value) => onChange({ ...filters, created: value === 'any' ? null : value })}
            />
          </Row>
        </div>
      </PopoverContent>
    </Popover>
  )
}
