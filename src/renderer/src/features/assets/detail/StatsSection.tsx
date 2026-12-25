import type { ReactNode } from 'react'
import type { AssetVersion } from '@shared/domain/asset'
import { useFormat, useTranslation } from '@/i18n'
import { Section } from '@/ui'

function Fact({ label, value, wide = false }: { label: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2 flex min-w-0 items-baseline justify-between gap-3' : 'flex min-w-0 items-baseline justify-between gap-3'}>
      <dt className="shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm text-fg tabular-nums" data-selectable>
        {value}
      </dd>
    </div>
  )
}

export interface StatsSectionProps {
  version: AssetVersion
  unreadable?: boolean
}

export function StatsSection({ version, unreadable = false }: StatsSectionProps) {
  const { t } = useTranslation('assets')
  const f = useFormat()
  const stats = version.stats

  if (stats === null) {
    // FBX / OBJ are measured with their thumbnail, GLB on entering the library
    const why = unreadable ? 'unreadable' : version.modelFormat !== 'glb' ? 'notMeasured' : 'none'
    return (
      <Section title={t('stats.title')} summary={t('stats.ofVersion', { index: version.index })}>
        <p className="text-sm text-subtle">{t(`stats.${why}`)}</p>
      </Section>
    )
  }

  const largest = stats.textures.reduce<{ width: number; height: number } | null>(
    (best, texture) => (best === null || texture.width * texture.height > best.width * best.height ? { width: texture.width, height: texture.height } : best),
    null
  )
  // the renderer cannot list the textures of an FBX / OBJ
  const textures =
    largest !== null
      ? t('stats.textureSummary', { count: stats.textures.length, size: `${largest.width} × ${largest.height}` })
      : stats.measuredBy === 'renderer' && version.flags.textured
        ? '—'
        : t('stats.textureNone')
  const colliders = Math.max(stats.colliderNodes.length, version.pipeline?.colliders.length ?? 0)
  const file = version.files.find((entry) => entry.role === 'model')

  return (
    <Section title={t('stats.title')} summary={t('stats.ofVersion', { index: version.index })}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5">
        <Fact label={t('stats.triangles')} value={f.number(stats.triangles)} />
        <Fact label={t('stats.vertices')} value={f.number(stats.vertices)} />
        <Fact label={t('stats.meshes')} value={f.number(stats.meshes)} />
        <Fact label={t('stats.materials')} value={f.number(stats.materials)} />
        <Fact label={t('stats.drawCalls')} value={f.number(stats.drawCalls)} />
        <Fact label={t('stats.file')} value={`${version.modelFormat.toUpperCase()} · ${f.bytes(file?.bytes ?? stats.fileBytes)}`} />
        {stats.polygons !== null && stats.polygons.quads > 0 && <Fact label={t('stats.quads')} value={f.number(stats.polygons.quads)} />}
        {stats.hasSkin && <Fact label={t('stats.bones')} value={f.number(stats.bones)} />}
        {stats.animations > 0 && <Fact label={t('stats.animations')} value={f.number(stats.animations)} />}
        <Fact wide label={t('stats.textures')} value={textures} />
        <Fact wide label={t('stats.size')} value={f.dimensions(stats.size)} />
        {stats.lodTriangles.length > 1 && (
          <Fact
            wide
            label={t('stats.lods')}
            value={t('stats.lodLevels', { count: stats.lodTriangles.length - 1, triangles: stats.lodTriangles.map((n) => f.number(n)).join(' / ') })}
          />
        )}
        {colliders > 0 && <Fact wide label={t('stats.colliders')} value={t('stats.colliderCount', { count: colliders })} />}
      </dl>
    </Section>
  )
}
