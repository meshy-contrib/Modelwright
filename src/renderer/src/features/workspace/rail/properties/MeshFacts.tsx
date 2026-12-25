import type { ReactNode } from 'react'
import { CircleCheck, CircleX, Info, TriangleAlert } from 'lucide-react'
import type { AssetVersion, MeshStats, QualityIssue } from '@shared/domain/asset'
import { useFormat, useText, useTranslation } from '@/i18n'
import { Badge, Section, cn } from '@/ui'

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-fg tabular-nums">{value}</dd>
    </div>
  )
}

function StatsList({ stats }: { stats: MeshStats }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const textures = stats.textures
  const largest = textures.reduce((max, texture) => Math.max(max, texture.width, texture.height), 0)
  return (
    <dl className="flex flex-col gap-1.5">
      <Row label={t('rail.properties.stats.triangles')} value={<span className="font-semibold">{f.number(stats.triangles)}</span>} />
      <Row label={t('rail.properties.stats.vertices')} value={f.number(stats.vertices)} />
      {stats.polygons !== null && (
        <Row
          label={t('viewport.stats.polygons')}
          value={
            t('viewport.stats.polygonDetail', { quads: f.number(stats.polygons.quads), triangles: f.number(stats.polygons.triangles) }) +
            (stats.polygons.ngons > 0 ? t('viewport.stats.polygonNgons', { ngons: f.number(stats.polygons.ngons) }) : '')
          }
        />
      )}
      <Row label={t('rail.properties.stats.size')} value={f.dimensions(stats.size)} />
      <Row label={t('rail.properties.stats.meshes')} value={t('rail.properties.stats.meshesValue', { meshes: f.number(stats.meshes), drawCalls: f.number(stats.drawCalls) })} />
      <Row label={t('rail.properties.stats.materials')} value={f.number(stats.materials)} />
      {stats.measuredBy === 'pipeline' && (
        <Row
          label={t('rail.properties.stats.textures')}
          value={textures.length > 0 ? t('viewport.stats.textureDetail', { count: textures.length, size: largest }) : t('viewport.stats.none')}
        />
      )}
      {stats.lodTriangles.length > 1 && (
        <Row label={t('rail.properties.stats.lods')} value={stats.lodTriangles.map((count) => f.number(count)).join(' / ')} />
      )}
      {stats.colliderNodes.length > 0 && <Row label={t('rail.properties.stats.colliders')} value={f.number(stats.colliderNodes.length)} />}
      {stats.hasSkin && <Row label={t('rail.properties.stats.bones')} value={t('rail.properties.stats.bonesValue', { bones: f.number(stats.bones), influences: stats.maxInfluences })} />}
      {stats.animations > 0 && <Row label={t('rail.properties.stats.animations')} value={f.number(stats.animations)} />}
      <Row label={t('rail.properties.stats.fileSize')} value={f.bytes(stats.fileBytes)} />
    </dl>
  )
}

/** Measured by the mesh worker, or by the viewer for FBX and OBJ. */
export function MeshStatsSection({ version }: { version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  return (
    <Section title={t('rail.properties.stats.title')}>
      {version.stats !== null ? <StatsList stats={version.stats} /> : <p className="text-sm text-subtle">{t('rail.properties.stats.pending')}</p>}
    </Section>
  )
}

const ISSUE_ICON: Record<QualityIssue['severity'], ReactNode> = {
  info: <Info aria-hidden className="text-info" />,
  warn: <TriangleAlert aria-hidden className="text-warning" />,
  error: <CircleX aria-hidden className="text-danger" />
}

function IssueRow({ issue }: { issue: QualityIssue }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  return (
    <li className="flex items-start gap-2 text-sm">
      <span className="flex h-[18px] shrink-0 items-center [&_svg]:size-3.5">{issue.fixed ? <CircleCheck aria-hidden className="text-success" /> : ISSUE_ICON[issue.severity]}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn(issue.fixed ? 'text-muted' : 'text-fg')}>{text(issue.message)}</span>
        {(issue.fixed || issue.autoFixable) && (
          <span className="flex">
            {issue.fixed ? (
              <Badge size="sm" tone="success">
                {t('rail.properties.technical.fixed')}
              </Badge>
            ) : (
              <Badge size="sm" tone="cyan">
                {t('rail.properties.technical.fixable')}
              </Badge>
            )}
          </span>
        )}
      </span>
    </li>
  )
}

/** 技术检查: findings of the mesh analysis */
export function TechnicalSection({ version }: { version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const quality = version.quality
  const open = quality?.issues.filter((issue) => !issue.fixed) ?? []
  const fixed = quality?.issues.filter((issue) => issue.fixed) ?? []
  const topology = quality?.topology ?? null
  const summary = quality === null ? undefined : open.length > 0 ? t('rail.properties.technical.findings', { count: open.length }) : t('rail.properties.technical.noFindings')
  return (
    <Section title={t('rail.properties.technical.title')} summary={summary} defaultOpen={open.length > 0}>
      <div className="flex flex-col gap-2.5">
        {quality === null ? (
          <p className="text-sm text-subtle">{t(version.modelFormat === 'glb' ? 'rail.properties.technical.pending' : 'rail.properties.technical.notGltf')}</p>
        ) : (
          <>
            {quality.issues.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <CircleCheck aria-hidden className="size-3.5 text-success" />
                {t('rail.properties.technical.clean')}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {open.map((issue) => (
                  <IssueRow key={issue.code} issue={issue} />
                ))}
                {fixed.map((issue) => (
                  <IssueRow key={issue.code} issue={issue} />
                ))}
              </ul>
            )}
            {topology !== null && (
              <p className="text-xs text-subtle tabular-nums">
                {t('rail.properties.technical.topology', {
                  boundary: f.number(topology.boundaryEdges),
                  nonManifold: f.number(topology.nonManifoldEdges),
                  components: f.number(topology.components.length)
                })}
                {quality.texelDensity !== null && ` · ${t('rail.properties.technical.texelDensity', { value: f.number(Math.round(quality.texelDensity.median)) })}`}
              </p>
            )}
          </>
        )}
      </div>
    </Section>
  )
}
