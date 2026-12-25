import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { useTranslation } from '@/i18n'
import { resolveAssetUrl } from '@/lib/asset-url'
import { previewFaceSmoothing } from '@/lib/face-smoothing'
import { logToMain } from '@/stores'
import { Button, Callout, Progress, cn } from '@/ui'
import { ModelViewer, ViewerError } from '@/viewer'
import type { LoadProgress, ModelStats, Viewer } from '@/viewer'
import { ColliderShapes, primitiveColliders } from './colliderShapes'
import { NeuronShapes } from './neuronShapes'
import type { ViewSettings } from './viewStore'
import { useWorkspace } from '../store'
import { invoke } from '@/ipc/client'
import { synthesiseMotionClips, threeClipFromMotion } from '@/viewer'

export interface StageModel {
  viewer: Viewer
  stats: ModelStats
  versionId: string | null
  polygons: boolean
  colliders: number
}

export interface ModelStageProps {
  version: AssetVersion | null
  view: ViewSettings
  lod: number | 'auto'
  onModel?: (model: StageModel | null) => void
  /** False for the second pane of a comparison. */
  primary?: boolean
  children?: ReactNode
  className?: string
}

interface LoadState {
  status: 'empty' | 'loading' | 'ready' | 'error'
  /** 0..1, or null while the size is unknown. */
  fraction: number | null
  error: ViewerError | Error | null
}

const IDLE: LoadState = { status: 'empty', fraction: null, error: null }
const STAGE_FILL: CSSProperties = { position: 'absolute', inset: 0 }

function stageBackground(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--color-raised').trim()
  return value === '' ? '#121419' : value
}

export function ModelStage({ version, view, lod, onModel, primary = true, children, className }: ModelStageProps) {
  const { t } = useTranslation('workspace')
  const versionId = version?.id ?? null
  const [retry, setRetry] = useState<{ versionId: string | null; attempt: number }>({ versionId: null, attempt: 0 })
  const [load, setLoad] = useState<LoadState>(IDLE)
  const [model, setModel] = useState<StageModel | null>(null)
  /** Counts loads: another skirt setting loads the same file again. */
  const [loads, setLoads] = useState(0)
  const [viewer, setViewer] = useState<Viewer | null>(null)
  const [contextLost, setContextLost] = useState(false)
  const [stale, setStale] = useState(false)
  const viewerRef = useRef<Viewer | null>(null)
  const shapes = useRef<ColliderShapes | null>(null)
  const background = useMemo(stageBackground, [])

  // a new cache key makes the viewer load the file again
  const attempt = retry.versionId === versionId ? retry.attempt : 0
  const url = version === null ? null : resolveAssetUrl(version.modelPath, attempt > 0 ? attempt : undefined)
  const specs = useMemo(() => primitiveColliders(version?.pipeline?.colliders), [version?.pipeline])

  const latestOnModel = useRef(onModel)
  latestOnModel.current = onModel
  const loadedVersion = useRef(versionId)
  loadedVersion.current = versionId

  useEffect(() => {
    setLoad(url === null ? IDLE : { status: 'loading', fraction: null, error: null })
    setModel(null)
    setStale(url !== null && (viewerRef.current?.hasModel ?? false))
    shapes.current?.dispose()
    shapes.current = null
  }, [url])

  useEffect(() => {
    if (viewer === null) return
    setContextLost(viewer.isContextLost)
    const offLost = viewer.on('contextlost', () => setContextLost(true))
    const offRestored = viewer.on('contextrestored', () => setContextLost(false))
    return () => {
      offLost()
      offRestored()
    }
  }, [viewer])

  const neuronPreview = useWorkspace((state) => state.neuronPreview)
  useEffect(() => {
    if (viewer === null || model === null || neuronPreview === null || neuronPreview.versionId !== versionId) return
    const shapes = new NeuronShapes(neuronPreview.analysis)
    shapes.attach(viewer)
    return () => shapes.dispose()
  }, [viewer, model, neuronPreview, versionId])

  // published by the working stage, cleared only by the stage that published it
  const hasModel = model !== null
  const setRestSkeleton = useWorkspace((state) => state.setRestSkeleton)
  useEffect(() => {
    if (!primary || viewer === null || !hasModel || versionId === null) return
    const rest = viewer.restSkeleton
    const entry = rest === null ? null : { versionId, rest }
    setRestSkeleton(entry)
    return () => {
      const now = useWorkspace.getState().restSkeleton
      if (now === null || (entry !== null && now.versionId === entry.versionId && now.rest === entry.rest)) setRestSkeleton(null)
    }
  }, [primary, viewer, hasModel, loads, versionId, setRestSkeleton])

  // saved motions are synthesised on the rest skeleton after each load and save
  const motionsRevision = useWorkspace((state) => state.motionsRevision)
  const setClipSources = useWorkspace((state) => state.setClipSources)
  useEffect(() => {
    if (viewer === null || !hasModel || versionId === null) return
    const rest = viewer.restSkeleton
    if (rest === null) return
    let cancelled = false
    void invoke('library:motions', { versionId })
      .then((file) => {
        if (cancelled || viewer.isDisposed || viewer.restSkeleton !== rest) return
        const designed = file !== null && (file.recipes.length > 0 || (file.imported?.length ?? 0) > 0) ? synthesiseMotionClips(rest, file) : null
        viewer.addAnimations(designed?.clips ?? [])
        if (primary) setClipSources({ versionId, fileClips: viewer.listAnimations().filter((clip) => clip.designed !== true).map((clip) => clip.name), unplayable: designed?.unplayable ?? [] })
      })
      .catch((error: unknown) => logToMain('warn', 'workspace', `designed motions could not be loaded: ${String(error)}`))
    return () => {
      cancelled = true
    }
  }, [viewer, hasModel, loads, versionId, motionsRevision, primary, setClipSources])
  useEffect(() => {
    if (!primary || versionId === null) return
    return () => {
      const now = useWorkspace.getState().clipSources
      if (now !== null && now.versionId === versionId) useWorkspace.getState().setClipSources(null)
    }
  }, [primary, versionId])

  useEffect(() => {
    if (viewer === null) return
    return viewer.on('animations', (animations) => setModel((current) => (current !== null && current.viewer === viewer ? { ...current, stats: { ...current.stats, animations } } : current)))
  }, [viewer])

  const motionPreview = useWorkspace((state) => state.motionPreview)
  useEffect(() => {
    if (viewer === null || !hasModel || motionPreview === null || motionPreview.versionId !== versionId) return
    const rest = viewer.restSkeleton
    if (rest === null) return
    viewer.previewClip(threeClipFromMotion(motionPreview.clip, rest.bones))
    return () => {
      if (!viewer.isDisposed) viewer.previewClip(null)
    }
  }, [viewer, hasModel, loads, motionPreview, versionId])

  useEffect(() => latestOnModel.current?.(model), [model])
  useEffect(() => shapes.current?.setVisible(view.colliders), [view.colliders, model])
  useEffect(
    () => () => {
      shapes.current?.dispose()
      shapes.current = null
    },
    []
  )

  const handleReady = useCallback((created: Viewer) => {
    viewerRef.current = created
    setViewer(created)
  }, [])

  const handleLoad = useCallback(
    (stats: ModelStats) => {
      const viewer = viewerRef.current
      if (viewer === null) return
      shapes.current?.dispose()
      shapes.current = null
      if (specs.length > 0) {
        shapes.current = new ColliderShapes(specs)
        shapes.current.attach(viewer)
      }
      setLoad({ status: 'ready', fraction: 1, error: null })
      setStale(false)
      setLoads((count) => count + 1)
      setModel({ viewer, stats, versionId: loadedVersion.current, polygons: viewer.hasPolygonTopology, colliders: stats.colliders + specs.length })
      if (stats.failedResources.length > 0) logToMain('warn', 'workspace', `model loaded without ${stats.failedResources.length} texture(s): ${stats.failedResources.join(', ')}`)
    },
    [specs]
  )

  const handleError = useCallback((error: Error) => {
    // the viewer keeps the previous model when a load fails
    viewerRef.current?.unload()
    setModel(null)
    setStale(false)
    setLoad({ status: 'error', fraction: null, error })
    logToMain('warn', 'workspace', `model failed to load: ${error.message}${error.cause instanceof Error ? ` (${error.cause.message})` : ''}`)
  }, [])

  const handleProgress = useCallback((progress: LoadProgress) => {
    setLoad((current) => (current.status === 'loading' ? { ...current, fraction: progress.fraction } : current))
  }, [])

  const code = load.error instanceof ViewerError ? load.error.code : 'parse'
  const polygonWire = view.wireframe && model !== null && model.polygons && !view.triangulated

  return (
    <div className={cn('relative overflow-hidden', className)}>
      <ModelViewer
        // the wrapper sets `position: relative` inline
        style={STAGE_FILL}
        url={url}
        format={version?.modelFormat}
        faceSmoothing={previewFaceSmoothing(version)}
        skirt={view.skirt}
        background={background}
        renderMode={view.renderMode}
        wireframe={view.wireframe && !polygonWire}
        polygonWireframe={polygonWire}
        flatShading={view.flatShading}
        grid={view.grid}
        shadow={view.shadow}
        autoRotate={view.autoRotate}
        environmentIntensity={view.envIntensity}
        environmentRotation={(view.envRotation * Math.PI) / 180}
        skeleton={view.skeleton}
        colliders={view.colliders}
        lod={lod}
        onReady={handleReady}
        onLoad={handleLoad}
        onError={handleError}
        onProgress={handleProgress}
      />
      {load.status === 'loading' && stale && (
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-raised/60 [animation:fade-in_200ms_ease-out_250ms_both]" />
      )}
      {load.status === 'loading' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-16">
          <div className="w-56 rounded-md border border-line-strong/70 bg-panel/85 px-3 py-2.5 shadow-toolbar backdrop-blur-md">
            <Progress
              size="sm"
              variant={load.fraction === null ? 'indeterminate' : 'determinate'}
              value={load.fraction === null ? null : load.fraction * 100}
              label={t('viewport.loading')}
            />
          </div>
        </div>
      )}
      {load.status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-raised/80 p-6">
          <Callout
            tone="danger"
            title={t('viewport.loadError.title')}
            className="max-w-sm bg-panel"
            action={
              <Button size="sm" variant="outline" leadingIcon={<RotateCw aria-hidden />} onClick={() => setRetry({ versionId, attempt: attempt + 1 })}>
                {t('common:action.retry')}
              </Button>
            }
          >
            {t(`viewport.loadError.${code}`)}
          </Callout>
        </div>
      )}
      {contextLost && (
        <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center px-6">
          <Callout compact tone="warning" className="max-w-sm bg-panel">
            {t('viewport.contextLost')}
          </Callout>
        </div>
      )}
      {children}
    </div>
  )
}
