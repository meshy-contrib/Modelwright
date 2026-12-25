import type { ReactNode } from 'react'
import { ChevronDown, TriangleAlert } from 'lucide-react'
import { useFormat, useTranslation } from '@/i18n'
import { Badge, cn } from '@/ui'
import type { ModelStats } from '@/viewer'

export interface StatsOverlayProps {
  stats: ModelStats
  lod: number | 'auto'
  open: boolean
  onOpenChange: (open: boolean) => void
  className?: string
}

function Row({ label, value, tag }: { label: string; value: string; tag?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="flex shrink-0 items-center gap-1.5 text-muted">
        {label}
        {tag}
      </dt>
      <dd className="min-w-0 truncate text-right font-semibold text-fg tabular-nums" title={value}>
        {value}
      </dd>
    </div>
  )
}

export function StatsOverlay({ stats, lod, open, onOpenChange, className }: StatsOverlayProps) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const level = lod === 'auto' ? null : (stats.lods.find((entry) => entry.level === lod) ?? null)
  // `stats` counts LOD0
  const lower = level !== null && level.level > 0 ? level : null
  const triangles = lower?.triangles ?? stats.triangles
  const vertices = lower?.vertices ?? stats.vertices
  const lodTag = lower !== null ? (
    <Badge size="sm" tone="cyan">
      {t('viewport.model.lod', { level: lower.level })}
    </Badge>
  ) : null
  const polygons = stats.polygons
  return (
    <section
      aria-label={t('viewport.stats.title')}
      className={cn('w-[212px] rounded-md border border-line-strong/70 bg-panel/75 shadow-toolbar backdrop-blur-md backdrop-saturate-150', className)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={t(open ? 'viewport.stats.collapse' : 'viewport.stats.expand')}
        onClick={() => onOpenChange(!open)}
        className="flex h-7 w-full cursor-default items-center justify-between gap-2 rounded-md pr-2 pl-2.5 text-sm text-muted select-none hover:text-fg"
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span>{t('viewport.stats.title')}</span>
          {!open && (
            <span className="truncate font-semibold text-fg tabular-nums">
              {f.compact(triangles)} {t('common:unit.triangles')}
            </span>
          )}
        </span>
        <ChevronDown aria-hidden className={cn('size-3.5 shrink-0 transition-transform duration-150', open ? '' : 'rotate-180')} />
      </button>
      {open && (
        <dl className="flex flex-col gap-1 border-t border-line/80 px-2.5 pt-2 pb-2.5">
          <Row label={t('viewport.stats.triangles')} value={f.number(triangles)} tag={lodTag} />
          <Row label={t('viewport.stats.vertices')} value={f.number(vertices)} />
          {polygons !== null && (
            <Row
              label={t('viewport.stats.polygons')}
              value={
                t('viewport.stats.polygonDetail', { quads: f.number(polygons.quads), triangles: f.number(polygons.triangles) }) +
                (polygons.ngons > 0 ? t('viewport.stats.polygonNgons', { ngons: f.number(polygons.ngons) }) : '')
              }
            />
          )}
          <Row label={t('viewport.stats.size')} value={f.dimensions(stats.bounds.size)} />
          <Row label={t('viewport.stats.materials')} value={f.number(stats.materials)} />
          <Row
            label={t('viewport.stats.textures')}
            value={stats.textures.count > 0 ? t('viewport.stats.textureDetail', { count: stats.textures.count, size: stats.textures.maxSize }) : t('viewport.stats.none')}
          />
          {stats.lods.length > 1 && (
            <Row label={t('viewport.stats.lodLevels')} value={t('viewport.stats.lodRange', { last: stats.lods.length - 1 })} />
          )}
          {stats.skinned && <Row label={t('viewport.stats.bones')} value={f.number(stats.bones)} />}
          {stats.animations.length > 0 && (
            <Row label={t('viewport.stats.animations')} value={f.number(stats.animations.length)} />
          )}
          <Row label={t('viewport.stats.fileSize')} value={f.bytes(stats.fileBytes)} />
          {stats.failedResources.length > 0 && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-warning">
              <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
              {t('viewport.stats.missingTextures', { count: stats.failedResources.length })}
            </p>
          )}
        </dl>
      )}
    </section>
  )
}
