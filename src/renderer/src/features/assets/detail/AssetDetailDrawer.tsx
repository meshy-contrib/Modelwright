import { useMemo, useState } from 'react'
import { ArchiveRestore, Box, ChevronLeft, ChevronRight, Download, PackageX, Send, Star, Trash2, X } from 'lucide-react'
import type { AssetId, VersionId } from '@shared/common'
import { gradeOf } from '@shared/domain/asset'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { ErrorCallout, thumbnailState } from '@/features/common'
import { openExport, openSendToUnity } from '@/features/dialogs'
import { JobProgress, JobStatusBadge } from '@/features/queue'
import { useTranslation } from '@/i18n'
import { openQueue, useActiveJobForAsset, useAssetDetail } from '@/stores'
import { Button, Callout, EmptyState, IconButton, Skeleton, SkeletonText, Spinner, Tooltip, cn, toast } from '@/ui'
import { setFavourite } from '../actions'
import { FlagBadges, GradeBadge, SampleBadge } from '../components'
import { useLastValue } from '../hooks'
import { DeliveriesSection } from './DeliveriesSection'
import { versionGradeScope } from './grade'
import { InfoSection } from './InfoSection'
import { OriginSection } from './OriginSection'
import { PreviewPane } from './PreviewPane'
import type { PreviewStatus } from './PreviewPane'
import { QualitySection } from './QualitySection'
import { StatsSection } from './StatsSection'
import { VersionsSection } from './VersionsSection'

const DRAWER_WIDTH = 520

export interface AssetDetailDrawerProps {
  assetId: AssetId
  /** null = not in the list (deep link, filtered out) */
  position: { index: number; total: number } | null
  onStep: (delta: -1 | 1) => void
  onClose: () => void
  onOpenWorkspace: (asset: Asset, versionId: VersionId) => void
  onTrash: (asset: Asset) => void
  onRestore: (asset: Asset) => void
  onDeleteForever: (asset: Asset) => void
}

interface LoadedAsset {
  asset: Asset
  versions: AssetVersion[]
  current: AssetVersion
}

interface BodyProps extends LoadedAsset, Pick<AssetDetailDrawerProps, 'onOpenWorkspace' | 'onTrash' | 'onRestore' | 'onDeleteForever'> {
  /** The next asset is loading: this one stays visible but inert. */
  busy: boolean
}

/** Stays mounted from asset to asset to keep the 3D viewer. */
function DrawerBody({ asset, versions, current, busy, onOpenWorkspace, onTrash, onRestore, onDeleteForever }: BodyProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const [view, setView] = useState<{ assetId: AssetId; versionId: VersionId } | null>(null)
  const viewed = (view !== null && view.assetId === asset.id ? versions.find((version) => version.id === view.versionId) : undefined) ?? current
  const setViewId = (versionId: VersionId | null): void => setView(versionId === null ? null : { assetId: asset.id, versionId })
  const trashed = asset.deletedAt !== null
  const job = useActiveJobForAsset(asset.id)
  const gradeScope = versionGradeScope(viewed)

  // set when the preview or the thumbnail could not load the model
  const [preview, setPreview] = useState<{ versionId: VersionId; status: PreviewStatus } | null>(null)
  const unreadable = thumbnailState(viewed) === 'failed' || (preview !== null && preview.versionId === viewed.id && preview.status === 'error')

  const copySlug = (): void => {
    navigator.clipboard.writeText(asset.slug).then(
      () => toast.success(t('info.slugCopied'), { description: asset.slug }),
      () => undefined
    )
  }

  return (
    <div
      className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]', busy && 'opacity-60 transition-opacity duration-150')}
      aria-busy={busy || undefined}
      inert={busy || undefined}
    >
      <div className="flex flex-col gap-3 px-4 pt-4">
        <PreviewPane
          version={viewed}
          className="h-[264px] w-full shrink-0"
          onStatus={(versionId, status) => setPreview((current) => (current !== null && current.versionId === versionId && current.status === status ? current : { versionId, status }))}
        />

        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="min-w-0 flex-1 truncate text-lg leading-6 font-semibold text-fg" title={asset.name} data-selectable>
              {asset.name}
            </h2>
            {viewed.sample === true && <SampleBadge />}
            <GradeBadge grade={gradeOf(viewed)} withLabel hideUngraded qualifier={gradeScope === 'unmeasured' ? t('quality.notMeasured') : gradeScope === 'unprocessed' ? t('quality.notProcessed') : null} />
          </div>
          <div className="flex min-w-0 items-center gap-2 text-sm text-muted">
            <Tooltip content={t('info.copySlug')}>
              <button
                type="button"
                className="min-w-0 cursor-default truncate rounded-xs font-mono text-xs text-muted transition-colors duration-150 hover:text-fg"
                onClick={copySlug}
              >
                {asset.slug}
              </button>
            </Tooltip>
            <span aria-hidden className="text-subtle">
              ·
            </span>
            <span className="shrink-0">{tc(`category.${asset.category}`)}</span>
            <span aria-hidden className="text-subtle">
              ·
            </span>
            <span className="shrink-0">{tc(`asset.origin.${asset.origin}`)}</span>
            <FlagBadges flags={viewed.flags} align="end" className="ml-auto min-w-10 flex-1" />
          </div>
        </div>

        {trashed && (
          <Callout tone="warning" title={t('drawer.trashedTitle')} compact>
            {t('drawer.trashedBody')}
          </Callout>
        )}

        {viewed.id !== asset.currentVersionId && (
          <Callout
            tone="info"
            compact
            action={
              <Button size="sm" variant="outline" onClick={() => setViewId(null)}>
                {t('drawer.backToCurrent')}
              </Button>
            }
          >
            {t('drawer.viewingOld', { index: viewed.index })}
          </Callout>
        )}

        {job !== undefined && (
          <button
            type="button"
            className="flex cursor-default flex-col gap-1.5 rounded-md border border-line bg-raised px-3 py-2 text-left transition-colors duration-150 hover:border-line-strong"
            onClick={() => openQueue(job.id)}
          >
            <span className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-fg">{job.title}</span>
              <JobStatusBadge job={job} className="shrink-0" />
            </span>
            <JobProgress job={job} size="xs" />
          </button>
        )}
      </div>

      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-panel px-4 py-3">
        {trashed ? (
          <>
            <Button variant="primary" leadingIcon={<ArchiveRestore aria-hidden />} disabled={busy} onClick={() => onRestore(asset)}>
              {t('actions.restore')}
            </Button>
            <span className="flex-1" />
            <Button
              variant="ghost"
              leadingIcon={<Trash2 aria-hidden />}
              className="text-danger live:hover:bg-danger/15 live:hover:text-danger [&_svg]:text-danger"
              disabled={busy}
              onClick={() => onDeleteForever(asset)}
            >
              {t('actions.deleteForever')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" leadingIcon={<Send aria-hidden />} disabled={busy} onClick={() => openSendToUnity([viewed.id])}>
              {t('actions.send')}
            </Button>
            <Button variant="secondary" leadingIcon={<Box aria-hidden />} disabled={busy} onClick={() => onOpenWorkspace(asset, viewed.id)}>
              {t('actions.openWorkspace')}
            </Button>
            <Button variant="secondary" leadingIcon={<Download aria-hidden />} disabled={busy} onClick={() => openExport([viewed.id])}>
              {t('actions.export')}
            </Button>
            <span className="flex-1" />
            <IconButton variant="danger" label={t('actions.trash')} disabled={busy} onClick={() => onTrash(asset)}>
              <Trash2 aria-hidden />
            </IconButton>
          </>
        )}
      </div>

      <InfoSection key={`info-${asset.id}`} asset={asset} readOnly={trashed} />
      <StatsSection version={viewed} unreadable={unreadable} />
      <QualitySection key={`quality-${viewed.id}`} version={viewed} unreadable={unreadable} />
      <VersionsSection key={`versions-${asset.id}`} asset={asset} versions={versions} viewedId={viewed.id} onView={setViewId} readOnly={trashed} />
      <OriginSection asset={asset} version={viewed} />
      <DeliveriesSection key={`deliveries-${asset.id}`} assetId={asset.id} versions={versions} />
    </div>
  )
}

export function AssetDetailDrawer({ assetId, position, onStep, onClose, ...actions }: AssetDetailDrawerProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const { asset, versions, current, loading, error, refetch } = useAssetDetail(assetId)
  const canStep = position !== null && position.total > 1
  // keep the previous asset until the next one is loaded
  const fresh = useMemo<LoadedAsset | null>(() => (asset !== null && current !== null ? { asset, versions, current } : null), [asset, versions, current])
  const previous = useLastValue(fresh)
  const shown = fresh ?? (loading ? previous : null)

  return (
    <aside
      aria-label={t('drawer.label')}
      data-asset-drawer={assetId}
      className="flex h-full shrink-0 animate-drawer-in flex-col border-l border-line bg-panel"
      style={{ width: DRAWER_WIDTH }}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-2.5">
        <IconButton size="sm" label={t('drawer.previous')} shortcut="←" disabled={!canStep || position.index <= 0} onClick={() => onStep(-1)}>
          <ChevronLeft aria-hidden />
        </IconButton>
        <IconButton size="sm" label={t('drawer.next')} shortcut="→" disabled={!canStep || position.index >= position.total - 1} onClick={() => onStep(1)}>
          <ChevronRight aria-hidden />
        </IconButton>
        {position !== null && (
          <span className="pl-1 text-sm text-subtle tabular-nums">
            {t('drawer.position', { index: position.index + 1, total: position.total })}
          </span>
        )}
        {shown !== null && fresh === null && <Spinner size="sm" className="ml-1.5 text-subtle" label={t('drawer.loading')} />}
        <span className="flex-1" />
        {asset !== null && asset.deletedAt === null && (
          <IconButton
            size="sm"
            label={t(asset.favourite ? 'drawer.unfavourite' : 'drawer.favourite')}
            active={asset.favourite}
            onClick={() => void setFavourite([asset], !asset.favourite)}
          >
            <Star aria-hidden className={cn(asset.favourite && 'fill-current')} />
          </IconButton>
        )}
        <Tooltip content={t('drawer.close')} shortcut="Esc">
          <button
            type="button"
            aria-label={t('drawer.close')}
            className="flex size-7 cursor-default items-center justify-center rounded-sm text-muted transition-colors duration-150 hover:bg-hover hover:text-fg"
            onClick={onClose}
          >
            <X aria-hidden className="size-4" />
          </button>
        </Tooltip>
      </header>

      {shown !== null ? (
        <DrawerBody {...shown} busy={fresh === null} {...actions} />
      ) : loading ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 p-4" aria-busy role="status" aria-label={t('drawer.loading')}>
          <Skeleton className="h-[264px] rounded-lg" />
          <Skeleton className="h-5 w-2/5" />
          <SkeletonText lines={4} />
          <SkeletonText lines={3} />
        </div>
      ) : error !== null && error.kind !== 'not_found' ? (
        <div className="p-4">
          <ErrorCallout error={error} onRetry={refetch} />
        </div>
      ) : (
        <EmptyState
          className="min-h-0 flex-1"
          icon={<PackageX aria-hidden />}
          title={t('drawer.notFoundTitle')}
          description={t('drawer.notFoundBody')}
          actions={
            <Button variant="secondary" onClick={onClose}>
              {tc('action.close')}
            </Button>
          }
        />
      )}
    </aside>
  )
}
