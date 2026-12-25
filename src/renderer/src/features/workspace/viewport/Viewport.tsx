import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ArchiveRestore, Columns2, FolderInput, History, SearchX, Trash2, X } from 'lucide-react'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { isModelFile } from '@/features/assets/model'
import { ErrorCallout } from '@/features/common'
import { useAsyncCallback, useHotkey } from '@/hooks'
import { errorMessage, useFormat, useTranslation } from '@/i18n'
import { asAppError } from '@/lib/errors'
import { isPictureFile } from '@/lib/pictures'
import { presentError } from '@/lib/present-error'
import { isJobActive, useAdvanced, useLibraryStore } from '@/stores'
import { Button, EmptyState, Spinner, cn, toast } from '@/ui'
import { RENDER_MODES } from '@/viewer'
import type { LodLevelInfo, ViewPreset, Viewer } from '@/viewer'
import { importModelFiles } from '../frame/importModels'
import { useElementWidth } from '../frame/useElementWidth'
import type { TrackedJob } from '../frame/useTrackedJob'
import type { Shown } from '../frame/useShown'
import { useDraft } from '../generate/store'
import { useTextureMode } from '../panels/textureMode'
import { useWorkspace } from '../store'
import { AnimationBar } from './AnimationBar'
import { comparedVersion, mainPaneVersion } from './compare'
import { EmptyStage } from './EmptyStage'
import { JobOverlay } from './JobOverlay'
import { linkViewers } from './linkViewers'
import { ModelStage } from './ModelStage'
import type { StageModel } from './ModelStage'
import { StatsOverlay } from './StatsOverlay'
import { CameraToolbar, DisplayModeToolbar, ModelToolbar, OverlayToolbar } from './Toolbars'
import { useActiveViewer } from '@/stores/viewer'
import { useViewSettings, useViewStore } from './viewStore'

/** px, longest side */
const SCREENSHOT_MAX = 2048
const NO_LODS: readonly LodLevelInfo[] = []
/** Stage width (px) below which the camera toolbar moves to the right edge. */
const COMPACT_WIDTH = 720
const STATS_FOLD_WIDTH = 520

export interface ViewportProps {
  shown: Shown
  tracked: TrackedJob | null
  className?: string
}

function PaneLabel({ version, tone, caption, model }: { version: AssetVersion; tone: 'older' | 'current'; caption: string; model: StageModel | null }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const triangles = model?.stats.triangles ?? version.stats?.triangles ?? null
  const size = model?.stats.bounds.size ?? version.stats?.size ?? null
  const bytes = model?.stats.fileBytes ?? version.stats?.fileBytes ?? null
  const facts: string[] = []
  if (triangles !== null) facts.push(t('viewport.compare.triangles', { value: f.number(triangles) }))
  if (size !== null) facts.push(f.dimensions(size))
  if (bytes !== null) facts.push(f.bytes(bytes))
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
      <div className="flex max-w-full flex-col items-center gap-0.5 rounded-md border border-line-strong/70 bg-panel/80 px-3 py-1.5 shadow-toolbar backdrop-blur-md">
        <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2 text-sm">
          <span className="flex shrink-0 items-center gap-2">
            <span className={cn('size-1.5 shrink-0 rounded-full', tone === 'current' ? 'bg-accent' : 'bg-subtle')} />
            <span className="text-muted">{caption}</span>
          </span>
          <span className="font-semibold whitespace-nowrap text-fg">
            {t('actionBar.version', { index: version.index })} · {t(`op.${version.op}`)}
          </span>
        </div>
        {facts.length > 0 && (
          <div className="flex max-w-full flex-wrap justify-center gap-x-1.5 text-xs text-muted tabular-nums">
            {facts.map((fact, index) => (
              <span key={fact} className="whitespace-nowrap">
                {fact}
                {index < facts.length - 1 && ' ·'}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function TrashedNotice({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const { t } = useTranslation('workspace')
  const restore = useAsyncCallback(() => useLibraryStore.getState().restoreAssets([asset.id]), {
    onSuccess: () => toast.success(t('trashed.restored', { name: asset.name }), { id: 'workspace-restore' }),
    onError: (error) => presentError(error, { title: t('trashed.restoreFailed'), id: 'workspace-restore' })
  })
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-raised">
      <EmptyState
        icon={<Trash2 aria-hidden />}
        title={t('trashed.title', { name: asset.name })}
        description={t('trashed.description')}
        actions={
          <>
            <Button variant="primary" leadingIcon={<ArchiveRestore aria-hidden />} loading={restore.loading} onClick={() => void restore.run()}>
              {t('trashed.restore')}
            </Button>
            <Button variant="secondary" onClick={onClose}>
              {t('missing.back')}
            </Button>
          </>
        }
      />
    </div>
  )
}

export function Viewport({ shown, tracked, className }: ViewportProps) {
  const { t } = useTranslation('workspace')
  const view = useViewSettings()
  const patch = useViewStore((s) => s.patch)
  const compareVersionId = useWorkspace((s) => s.compareVersionId)
  const setCompareVersion = useWorkspace((s) => s.setCompareVersion)
  const showRailTab = useWorkspace((s) => s.showRailTab)
  const resuming = useWorkspace((s) => s.resuming)

  const [model, setModel] = useState<StageModel | null>(null)
  useEffect(() => {
    useActiveViewer.getState().set(model?.viewer ?? null, model?.versionId ?? null)
    return () => useActiveViewer.getState().set(null, null)
  }, [model])
  const [otherModel, setOtherModel] = useState<StageModel | null>(null)
  const [lod, setLod] = useState<number | 'auto'>('auto')
  const [paintLocked, setPaintLocked] = useState(false)
  useEffect(() => {
    const viewer = model?.viewer
    const update = () => setPaintLocked(viewer?.painting != null)
    update()
    return viewer?.on('animation', update)
  }, [model])
  const [capturing, setCapturing] = useState(false)
  const [dropping, setDropping] = useState(false)
  const dragDepth = useRef(0)
  const root = useRef<HTMLDivElement>(null)
  // 0 = not measured yet, laid out like a wide stage
  const width = useElementWidth(root)
  const compact = width > 0 && width < COMPACT_WIDTH
  const advanced = useAdvanced()
  const statsOpen = view.statsOpen ?? (advanced && (width === 0 || width >= STATS_FOLD_WIDTH))

  const { version, current, versions } = shown
  const fixingColours = useTextureMode((state) => state.mode === 'repair' && state.engaged) && shown.module === 'texture'
  const compared = useMemo(
    // a colour repair keeps its pinned version, even with a comparison open
    () => comparedVersion({ compareVersionId, current, versions, paused: fixingColours }),
    [fixingColours, compareVersionId, current, versions]
  )
  const primary = mainPaneVersion(version, current, compared)
  const primaryId = primary?.id ?? null

  useEffect(() => {
    if (compareVersionId !== null && compared === null && !fixingColours && !shown.loading) setCompareVersion(null)
  }, [compareVersionId, compared, fixingColours, shown.loading, setCompareVersion])

  const comparedId = compared?.id ?? null
  useEffect(() => setLod('auto'), [primaryId, comparedId])

  // the pane width changed: frame the model again
  const comparing = compared !== null
  const framedFor = useRef(comparing)
  useEffect(() => {
    if (framedFor.current === comparing) return
    framedFor.current = comparing
    const viewer = model?.viewer
    if (viewer !== undefined && !viewer.isDisposed && viewer.hasModel) viewer.fitToBounds()
  }, [comparing, model])

  const viewerA = model?.viewer ?? null
  const viewerB = otherModel?.viewer ?? null
  useEffect(() => {
    if (compared === null || viewerA === null || viewerB === null) return
    return linkViewers(viewerA, viewerB)
  }, [compared, viewerA, viewerB])

  const withViewer = useCallback(
    (action: (viewer: Viewer) => void) => {
      const viewer = model?.viewer
      if (viewer !== undefined && !viewer.isDisposed) action(viewer)
    },
    [model]
  )

  const takeScreenshot = useCallback(async () => {
    const viewer = model?.viewer
    if (viewer === undefined || viewer.isDisposed) return
    setCapturing(true)
    try {
      const canvas = viewer.canvas
      const longest = Math.max(canvas.clientWidth, canvas.clientHeight, 1)
      const scale = Math.min(2, SCREENSHOT_MAX / longest)
      const width = Math.max(64, Math.round(canvas.clientWidth * scale))
      const height = Math.max(64, Math.round(canvas.clientHeight * scale))
      const blob = await viewer.capture(width, height)
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      } catch {
        toast.error(t('viewport.screenshot.failed'), { id: 'viewport-screenshot', description: t('viewport.screenshot.denied') })
        return
      }
      toast.success(t('viewport.screenshot.copied'), { id: 'viewport-screenshot', description: t('viewport.screenshot.detail', { width, height }) })
    } catch (thrown) {
      toast.error(t('viewport.screenshot.failed'), { id: 'viewport-screenshot', description: errorMessage(asAppError(thrown)) })
    } finally {
      setCapturing(false)
    }
  }, [model, t])

  const hasModel = model !== null
  useHotkey(
    RENDER_MODES.map((_, index) => String(index + 1)),
    (event) => {
      const mode = RENDER_MODES[Number(event.key) - 1]
      if (mode !== undefined) patch({ renderMode: mode })
    },
    { enabled: hasModel }
  )
  useHotkey('w', () => patch({ wireframe: !useViewStore.getState().wireframe }), { enabled: hasModel })
  useHotkey('g', () => patch({ grid: !useViewStore.getState().grid }))
  useHotkey('f', () => withViewer((viewer) => viewer.fitToBounds()), { enabled: hasModel })

  const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer.types).includes('Files')
  const onDragEnter = (event: DragEvent): void => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    dragDepth.current += 1
    setDropping(true)
  }
  const onDragLeave = (event: DragEvent): void => {
    if (!carriesFiles(event)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDropping(false)
  }
  const onDragOver = (event: DragEvent): void => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (event: DragEvent): void => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    dragDepth.current = 0
    setDropping(false)
    const files = Array.from(event.dataTransfer.files)
    const pictures = files.filter(isPictureFile)
    if (pictures.length > 0 && !files.some((file) => isModelFile(file.name))) {
      useWorkspace.getState().seedGenerate({ kind: 'files', files: pictures })
      shown.setWhere({ module: 'generate' })
    } else if (files.length > 0) void importModelFiles(files, t('viewport.empty.dropFormats'))
  }

  const missing = shown.error?.kind === 'not_found'
  const empty = shown.assetId === null
  const leave = (): void => {
    useWorkspace.getState().rememberShown(null)
    useWorkspace.getState().setFollowTracked(false)
    shown.setWhere({ assetId: null, versionId: null })
  }
  const otherView = useMemo(() => ({ ...view, autoRotate: false }), [view])
  const jobOver = tracked !== null && tracked.job.status !== 'succeeded' && tracked.job.status !== 'cancelled'
  const jobMoving = jobOver && isJobActive(tracked.job)
  const jobFull = jobOver && tracked.placement === 'full' && (jobMoving || primary === null)
  // the generate panel reports the failure of its own job
  const lastJobId = useDraft((s) => s.lastJobId)
  const failedInPanel = jobOver && tracked.job.status === 'failed' && shown.module === 'generate' && tracked.job.id === lastJobId
  const docked = jobOver && !failedInPanel && (tracked.placement === 'docked' || (tracked.placement === 'full' && !jobFull)) ? tracked : null
  const stageJobId = tracked !== null && tracked.placement !== 'elsewhere' ? tracked.job.id : null
  useEffect(() => {
    useWorkspace.setState({ stageJobId })
    return () => useWorkspace.setState({ stageJobId: null })
  }, [stageJobId])

  const lods = model !== null && compared === null ? model.stats.lods : NO_LODS
  const hasColliders = model !== null && (model.colliders > 0 || (compared !== null && (otherModel?.colliders ?? 0) > 0))
  const hasSkeleton = model !== null && (model.stats.skinned || (compared !== null && (otherModel?.stats.skinned ?? false)))
  const camera = (
    <div className="pointer-events-auto flex">
      <CameraToolbar
        orientation={compact ? 'vertical' : 'horizontal'}
        disabled={model === null}
        capturing={capturing}
        onView={(preset: ViewPreset) => withViewer((viewer) => viewer.setView(preset))}
        onFit={() => withViewer((viewer) => viewer.fitToBounds())}
        onReset={() => withViewer((viewer) => viewer.resetView())}
        onScreenshot={() => void takeScreenshot()}
      />
    </div>
  )

  return (
    <div
      ref={root}
      className={cn('relative overflow-hidden bg-raised', className)}
      role="region"
      aria-label={t('viewport.label')}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="absolute inset-0 flex">
        {compared !== null && (
          <ModelStage version={compared} view={otherView} lod={lod} onModel={setOtherModel} primary={false} className="min-w-0 flex-1 border-r border-line-strong">
            <PaneLabel version={compared} tone="older" caption={t('viewport.compare.older')} model={otherModel} />
          </ModelStage>
        )}
        <ModelStage version={primary} view={view} lod={lod} onModel={setModel} className="min-w-0 flex-1">
          {compared !== null && primary !== null && <PaneLabel version={primary} tone="current" caption={t('viewport.compare.current')} model={model} />}
        </ModelStage>
      </div>

      {empty && !jobFull && !resuming && <EmptyStage onGenerate={() => shown.setWhere({ module: 'generate' })} onOpenLibrary={() => showRailTab('assets')} />}

      {!empty && shown.loading && primary === null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner size="lg" className="text-subtle" label={t('panel.loading')} />
        </div>
      )}

      {missing && (
        <div className="absolute inset-0 flex items-center justify-center bg-raised">
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t('missing.title')}
            description={t('missing.description')}
            actions={
              <Button variant="secondary" onClick={leave}>
                {t('missing.back')}
              </Button>
            }
          />
        </div>
      )}
      {shown.trashed !== null && <TrashedNotice asset={shown.trashed} onClose={leave} />}
      {shown.error !== null && !missing && (
        <div className="absolute inset-0 flex items-center justify-center bg-raised p-6">
          <ErrorCallout error={shown.error} title={t('loadFailed')} onRetry={shown.refetch} className="max-w-md bg-panel" />
        </div>
      )}

      <div className="pointer-events-none absolute inset-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-start gap-2">
          <div className="pointer-events-auto flex">
            <DisplayModeToolbar />
          </div>
          {(lods.length > 1 || hasColliders || hasSkeleton) && (
            <div className="pointer-events-auto flex">
              <ModelToolbar lods={lods} lod={paintLocked ? 'auto' : lod} onLod={setLod} hasColliders={hasColliders} hasSkeleton={hasSkeleton} paintLocked={paintLocked} />
            </div>
          )}
          {!compact && (
            <>
              <div className="min-w-0 flex-1" />
              {camera}
            </>
          )}
        </div>

        <div className="flex min-h-0 flex-1 items-start gap-2">
          <div className="pointer-events-auto flex">
            <OverlayToolbar polygons={model?.polygons ?? false} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
            {docked !== null && (
              <div className={cn('flex w-full', compact ? 'justify-center' : 'max-w-[320px] self-end')}>
                <JobOverlay job={docked.job} mode="docked" compact={compact} onDismiss={docked.dismiss} />
              </div>
            )}
            {tracked !== null && tracked.placement === 'elsewhere' && <JobOverlay job={tracked.job} mode="elsewhere" onShow={tracked.show} onDismiss={tracked.dismiss} />}
            {compared !== null && (
              <div className="pointer-events-auto flex h-8 items-center gap-2 rounded-full border border-line-strong/70 bg-panel/85 pr-1 pl-3 text-sm shadow-toolbar backdrop-blur-md">
                <Columns2 aria-hidden className="size-3.5 text-accent-text" />
                <span className="text-fg">
                  {t('actionBar.version', { index: compared.index })} ↔ {t('actionBar.version', { index: current?.index ?? 0 })}
                </span>
                <Button size="sm" variant="ghost" className="h-6 px-2" leadingIcon={<X aria-hidden />} onClick={() => setCompareVersion(null)}>
                  {t('viewport.compare.exit')}
                </Button>
              </div>
            )}
            {compared === null && shown.pinned && version !== null && (
              <div className="pointer-events-auto flex h-8 items-center gap-2 rounded-full border border-line-strong/70 bg-panel/85 pr-1 pl-3 text-sm shadow-toolbar backdrop-blur-md">
                <History aria-hidden className="size-3.5 text-warning" />
                <span className="whitespace-nowrap text-fg">{t('viewport.pinned.note', { index: version.index })}</span>
                <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => shown.open({ versionId: null })}>
                  {t('viewport.pinned.back')}
                </Button>
              </div>
            )}
          </div>
          {compact ? camera : docked === null && <div aria-hidden className="w-9 shrink-0" />}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          {model !== null && compared === null && (
            <StatsOverlay className="pointer-events-auto shrink-0" stats={model.stats} lod={lod} open={statsOpen} onOpenChange={(open) => patch({ statsOpen: open })} />
          )}
          {model !== null && compared === null && model.stats.animations.length > 0 && (
            <AnimationBar key={primaryId} className="pointer-events-auto min-w-0 flex-1 basis-[420px]" viewer={model.viewer} animations={model.stats.animations} versionId={primaryId} onOpenMotion={() => shown.setWhere({ module: 'motion' })} />
          )}
        </div>
      </div>

      {jobFull && <JobOverlay job={tracked.job} mode="full" onDismiss={tracked.dismiss} />}

      {dropping && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent/10 backdrop-blur-[1px]">
          <span className="flex items-center gap-2 rounded-md bg-panel/90 px-3 py-2 text-md text-fg shadow-toolbar">
            <FolderInput aria-hidden className="size-4 text-accent-text" />
            {t('viewport.empty.drop')}
          </span>
        </div>
      )}
    </div>
  )
}
