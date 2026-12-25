import { memo, useState } from 'react'
import type { MouseEvent } from 'react'
import { CircleAlert, Ellipsis, Info, Send, Star } from 'lucide-react'
import type { Asset } from '@shared/domain/asset'
import type { Job } from '@shared/domain/job'
import { JobProgress } from '@/features/queue'
import { useFormat, useTranslation } from '@/i18n'
import { Checkbox, IconButton, Spinner, Tooltip, cn } from '@/ui'
import { FlagBadges } from './FlagBadges'
import { GradeBadge, useGradeQualifier } from './GradeBadge'
import { SampleBadge } from './SampleBadge'
import { TurntableThumb } from './TurntableThumb'
import { useAssetJobLabel } from './jobLabel'
import { itemDomId } from '../library/windowing'

export interface AssetCardProps {
  asset: Asset
  selected: boolean
  current: boolean
  job: Job | null
  /** Tick box always visible. */
  selecting: boolean
  draggable: boolean
  onClick: (asset: Asset, event: MouseEvent<HTMLDivElement>) => void
  onOpen: (asset: Asset) => void
  onToggleSelect: (asset: Asset) => void
  onToggleFavourite?: (asset: Asset) => void
  onMenu?: (asset: Asset, event: MouseEvent<HTMLButtonElement>) => void
}

function JobStrip({ job }: { job: Job }) {
  const { t } = useTranslation('assets')
  const jobLabel = useAssetJobLabel()
  const { label, waiting } = jobLabel(job)
  return (
    <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-surface/85 px-2 pt-1.5 pb-1.5 backdrop-blur-sm" aria-label={`${t('card.working')}: ${label}`}>
      <span className={cn('flex min-w-0 items-center gap-1.5 text-xs', waiting ? 'text-warning' : 'text-muted')}>
        {waiting ? <CircleAlert aria-hidden className="size-3 shrink-0" /> : <Spinner size="xs" className="text-accent-text" />}
        <span className="truncate">{label}</span>
      </span>
      <JobProgress job={job} size="xs" showLabel={false} />
    </div>
  )
}

export const AssetCard = memo(function AssetCard({
  asset,
  selected,
  current,
  job,
  selecting,
  draggable,
  onClick,
  onOpen,
  onToggleSelect,
  onToggleFavourite,
  onMenu
}: AssetCardProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const qualifier = useGradeQualifier()
  const [hovered, setHovered] = useState(false)

  const stop = (event: { stopPropagation: () => void }): void => event.stopPropagation()
  // ticked and starred controls stay visible, the others appear on hover
  const reveal = 'opacity-0 transition-opacity duration-100 group-hover/card:opacity-100 focus-within:opacity-100'
  const chrome = 'rounded-sm bg-surface/80 backdrop-blur-sm'

  return (
    <div
      id={itemDomId(asset.id)}
      role="option"
      aria-selected={selected}
      data-asset-id={asset.id}
      draggable={draggable}
      className={cn(
        'group/card relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-panel text-fg select-none',
        'transition-[border-color,box-shadow,background-color] duration-150 ease-out hover:border-line-strong hover:bg-elevated',
        selected && 'border-accent bg-accent/8 shadow-[0_0_0_1px_var(--color-accent)] hover:border-accent hover:bg-accent/12',
        current && 'group-focus-visible/list:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-accent)]'
      )}
      onClick={(event) => onClick(asset, event)}
      onDoubleClick={() => onOpen(asset)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-[radial-gradient(circle_at_50%_38%,var(--color-elevated),var(--color-raised)_72%)]">
        <TurntableThumb asset={asset} active={hovered} caption={job === null} />

        <span
          className={cn('absolute top-1.5 left-1.5 flex size-6 items-center justify-center', chrome, !selected && !selecting && reveal)}
          onClick={stop}
          onDoubleClick={stop}
        >
          <Checkbox checked={selected} aria-label={t('card.select', { name: asset.name })} tabIndex={-1} onCheckedChange={() => onToggleSelect(asset)} />
        </span>

        <span className="absolute top-1.5 right-1.5 flex items-center gap-1" onClick={stop} onDoubleClick={stop}>
          {(onToggleFavourite !== undefined || asset.favourite) && (
            <span className={cn(chrome, !asset.favourite && reveal)}>
              {onToggleFavourite !== undefined ? (
                <IconButton
                  size="xs"
                  label={tc(asset.favourite ? 'asset.unfavourite' : 'asset.favourite')}
                  active={asset.favourite}
                  tabIndex={-1}
                  onClick={() => onToggleFavourite(asset)}
                >
                  <Star aria-hidden className={cn(asset.favourite && 'fill-current')} />
                </IconButton>
              ) : (
                <span className="flex size-6 items-center justify-center text-accent-text" role="img" aria-label={tc('asset.favourite')}>
                  <Star aria-hidden className="size-3.5 fill-current" />
                </span>
              )}
            </span>
          )}
          {onMenu !== undefined && (
            <span className={cn(chrome, reveal, 'has-[[aria-expanded=true]]:opacity-100')}>
              <IconButton size="xs" label={t('card.menu')} tabIndex={-1} onClick={(event) => onMenu(asset, event)}>
                <Ellipsis aria-hidden />
              </IconButton>
            </span>
          )}
          <span className={cn(chrome, reveal)}>
            <IconButton size="xs" label={t('card.details')} tabIndex={-1} onClick={() => onOpen(asset)}>
              <Info aria-hidden />
            </IconButton>
          </span>
        </span>

        {job !== null ? (
          <JobStrip job={job} />
        ) : (
          <span className="absolute inset-x-1.5 bottom-1.5 flex items-end justify-between gap-1.5">
            <span className="flex shrink-0 items-end gap-1">
              <GradeBadge grade={asset.grade} hideUngraded qualifier={qualifier(asset.gradeScope)} className="shadow-control" />
              {asset.sample === true && <SampleBadge variant="overlay" />}
            </span>
            <FlagBadges flags={asset.flags} variant="overlay" align="end" className="flex-1" />
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-0.5 px-2.5 pt-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-base leading-5 text-fg" title={asset.name}>
            {asset.name}
          </span>
          {asset.deliveryCount > 0 && (
            <Tooltip content={t('card.delivered', { count: asset.deliveryCount })}>
              <span className="flex shrink-0 text-cyan" role="img" aria-label={t('card.delivered', { count: asset.deliveryCount })}>
                <Send aria-hidden className="size-3" />
              </span>
            </Tooltip>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-subtle tabular-nums">
          <span className="truncate">
            {asset.triangles !== null ? t('card.triangles', { value: f.number(asset.triangles) }) : t('card.noStats')}
          </span>
          {asset.versionCount > 1 && (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0">{tc('asset.versions', { count: asset.versionCount })}</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
})
