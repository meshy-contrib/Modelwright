import { useEffect, useMemo, useRef, useState } from 'react'
import { Grid3x3, Pause, Play, Rotate3d, RotateCcw, TriangleAlert } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { useLocale, useTranslation } from '@/i18n'
import { resolveAssetUrl } from '@/lib/asset-url'
import { previewFaceSmoothing } from '@/lib/face-smoothing'
import { Button, IconButton, Progress, SegmentedControl, Spinner, cn } from '@/ui'
import { ModelViewer, describeViewerError } from '@/viewer'
import type { LoadProgress, ModelStats, ModelViewerHandle, RenderMode } from '@/viewer'

const MODES = ['pbr', 'clay', 'normal', 'basecolor'] as const satisfies readonly RenderMode[]
type PreviewMode = (typeof MODES)[number]

type LoadState =
  | { status: 'loading'; fraction: number | null }
  | { status: 'ready'; stats: ModelStats }
  | { status: 'error'; error: Error | null }

const LOADING: LoadState = { status: 'loading', fraction: null }
const NO_MODEL: LoadState = { status: 'error', error: null }

/** Arrow-key browsing loads the asset the user stops on. */
const SWITCH_DELAY_MS = 140
/** Longest wait for a running load before the next one starts. */
const SUPERSEDE_AFTER_MS = 4000

interface PreviewModel {
  versionId: string
  url: string | null
  format: AssetVersion['modelFormat']
}

const sameModel = (a: PreviewModel, b: PreviewModel): boolean => a.versionId === b.versionId && a.url === b.url && a.format === b.format

export type PreviewStatus = 'loading' | 'ready' | 'error'

export interface PreviewPaneProps {
  version: AssetVersion
  onStatus?: (versionId: AssetVersion['id'], status: PreviewStatus) => void
  className?: string
}

/** One viewer for all versions. While the next model loads, the previous one stays on the canvas under a veil. */
export function PreviewPane({ version, onStatus, className }: PreviewPaneProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const locale = useLocale()
  const handle = useRef<ModelViewerHandle>(null)
  const wantedUrl = resolveAssetUrl(version.modelPath)
  const wanted = useMemo<PreviewModel>(() => ({ versionId: version.id, url: wantedUrl, format: version.modelFormat }), [version.id, wantedUrl, version.modelFormat])
  const [given, setGiven] = useState(wanted)
  const [mode, setMode] = useState<PreviewMode>('pbr')
  const [wireframe, setWireframe] = useState(false)
  const [autoRotate, setAutoRotate] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const switching = !sameModel(given, wanted)
  const url = given.url

  // identifies a load, reports of earlier ones are ignored
  const loadKey = `${attempt}|${url ?? ''}`
  const [reported, setReported] = useState<{ key: string; state: LoadState }>({ key: loadKey, state: LOADING })
  const [playing, setPlaying] = useState(false)
  const load: LoadState = url === null ? NO_MODEL : reported.key === loadKey ? reported.state : LOADING
  const report = (state: LoadState): void => setReported({ key: loadKey, state })

  const loadStarted = useRef(performance.now())
  useEffect(() => {
    loadStarted.current = performance.now()
  }, [loadKey])

  const loading = load.status === 'loading'
  useEffect(() => {
    if (!switching) return
    const patience = loading ? SUPERSEDE_AFTER_MS - (performance.now() - loadStarted.current) : 0
    const timer = setTimeout(() => setGiven(wanted), Math.max(SWITCH_DELAY_MS, patience))
    return () => clearTimeout(timer)
  }, [switching, wanted, loading])

  const status: PreviewStatus = switching ? 'loading' : load.status
  const reportStatus = useRef(onStatus)
  reportStatus.current = onStatus
  useEffect(() => {
    reportStatus.current?.(version.id, status)
  }, [version.id, status])
  const stats = load.status === 'ready' && !switching ? load.stats : null
  const hasClips = stats !== null && stats.animations.length > 0

  const togglePlay = (): void => {
    const viewer = handle.current?.viewer
    if (viewer === null || viewer === undefined) return
    if (playing) viewer.pause()
    else viewer.play()
    setPlaying(!playing)
  }

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-lg border border-line bg-[radial-gradient(circle_at_50%_40%,var(--color-elevated),var(--color-raised)_75%)]',
        className
      )}
      role="group"
      aria-label={t('preview.label')}
    >
      {url !== null && (
        <ModelViewer
          key={attempt}
          ref={handle}
          url={url}
          format={given.format}
          faceSmoothing={previewFaceSmoothing(version)}
          renderMode={mode}
          wireframe={wireframe}
          autoRotate={autoRotate}
          background={null}
          className="size-full"
          onProgress={(progress: LoadProgress) => {
            // a late progress tick may arrive after ready / error
            if (load.status === 'loading') report({ status: 'loading', fraction: progress.fraction })
          }}
          onLoad={(loaded) => {
            setPlaying(handle.current?.viewer?.getAnimationState().playing ?? false)
            report({ status: 'ready', stats: loaded })
          }}
          onError={(error) => report({ status: 'error', error })}
        />
      )}

      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-raised/80 text-sm text-muted" role="status">
          <Spinner size="lg" className="text-accent-text" />
          <span>{t('preview.loading')}</span>
          {load.status === 'loading' && load.fraction !== null && <Progress value={load.fraction * 100} size="xs" className="w-32" aria-label={t('preview.loading')} />}
        </div>
      )}

      {status === 'error' && load.status === 'error' && (
        // opaque, the previous model can still be on the canvas
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-raised px-6 text-center" role="alert">
          <TriangleAlert aria-hidden className="size-6 text-warning" />
          <p className="text-base font-semibold text-fg">{t('preview.failed')}</p>
          <p data-selectable className="max-w-full text-sm break-words text-muted">
            {load.error !== null ? describeViewerError(load.error, locale) : t('preview.failedBody')}
          </p>
          {url !== null && (
            <Button size="sm" variant="outline" className="mt-1" onClick={() => setAttempt((n) => n + 1)}>
              {tc('action.retry')}
            </Button>
          )}
        </div>
      )}

      {status === 'ready' && load.status === 'ready' && load.stats.failedResources.length > 0 && (
        <p className="absolute top-2 left-2 flex items-center gap-1.5 rounded-sm bg-surface/80 px-2 py-1 text-xs text-warning backdrop-blur-sm" role="status">
          <TriangleAlert aria-hidden className="size-3.5" />
          {t('preview.missingTextures', { count: load.stats.failedResources.length })}
        </p>
      )}

      <div className={cn('absolute inset-x-2 bottom-2 flex items-center justify-between gap-2', status === 'error' && 'hidden')}>
        <SegmentedControl<PreviewMode>
          size="sm"
          aria-label={t('preview.mode')}
          className="border-line-strong/70 bg-panel/80 shadow-toolbar backdrop-blur-md"
          value={mode}
          onValueChange={setMode}
          options={MODES.map((value) => ({ value, label: t(`preview.modes.${value}`) }))}
        />
        <div className="flex items-center gap-0.5 rounded-sm border border-line-strong/70 bg-panel/80 p-0.5 shadow-toolbar backdrop-blur-md">
          {hasClips && (
            <IconButton size="xs" label={t(playing ? 'preview.pause' : 'preview.play')} active={playing} onClick={togglePlay}>
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </IconButton>
          )}
          <IconButton size="xs" label={t('preview.wireframe')} active={wireframe} onClick={() => setWireframe(!wireframe)}>
            <Grid3x3 aria-hidden />
          </IconButton>
          <IconButton size="xs" label={t('preview.autoRotate')} active={autoRotate} onClick={() => setAutoRotate(!autoRotate)}>
            <Rotate3d aria-hidden />
          </IconButton>
          <IconButton size="xs" label={t('preview.reset')} onClick={() => handle.current?.viewer?.resetView()}>
            <RotateCcw aria-hidden />
          </IconButton>
        </div>
      </div>
    </div>
  )
}
