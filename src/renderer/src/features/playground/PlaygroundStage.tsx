import { useEffect, useRef, useState } from 'react'
import { Gamepad2 } from 'lucide-react'
import type { AppError } from '@shared/common'
import type { MotionsFile } from '@shared/motion/recipe'
import { useLocale, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { resolveAssetUrl } from '@/lib/asset-url'
import { asAppError } from '@/lib/errors'
import { previewFaceSmoothing } from '@/lib/face-smoothing'
import { Kbd, Spinner, cn } from '@/ui'
import { describeViewerError } from '@/viewer'
import type { Shown } from '../workspace/frame/useShown'
import { useWorkspace } from '../workspace/store'
import { PlaygroundGame } from './engine'
import type { PlaygroundStats } from './engine'
import { pickFor, usePlayground } from './store'

export interface PlaygroundStageProps {
  shown: Shown
  className?: string
}

export function PlaygroundStage({ shown, className }: PlaygroundStageProps) {
  const { t } = useTranslation('workspace')
  const locale = useLocale()
  const host = useRef<HTMLDivElement>(null)
  const gameRef = useRef<PlaygroundGame | null>(null)
  const [stats, setStats] = useState<PlaygroundStats | null>(null)
  const [moved, setMoved] = useState(false)
  const pick = usePlayground((s) => pickFor(s.pick, shown.asset?.id))
  const setStoreStats = usePlayground((s) => s.setStats)
  const setGame = usePlayground((s) => s.setGame)
  const resetToken = usePlayground((s) => s.resetToken)
  const setMotionsError = usePlayground((s) => s.setMotionsError)

  const version = shown.version
  const url = pick?.url ?? (version !== null ? resolveAssetUrl(version.modelPath) : null)
  const format = pick?.format ?? version?.modelFormat ?? undefined
  const name = pick?.name ?? shown.asset?.name ?? null
  const faceSmoothing = pick?.faceSmoothing ?? previewFaceSmoothing(version)
  const versionId = pick?.versionId ?? version?.id ?? null
  const motionsRevision = useWorkspace((s) => s.motionsRevision)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none'
    canvas.setAttribute('aria-label', t('playground.canvasLabel'))
    element.prepend(canvas)
    const game = new PlaygroundGame(canvas, {
      faceSmoothing,
      onStats: (next) => {
        setStats(next)
        setStoreStats(next)
        if (next.distance > 0) setMoved(true)
      }
    })
    gameRef.current = game
    setGame(game)
    return () => {
      gameRef.current = null
      setGame(null)
      game.dispose()
      canvas.remove()
      setStoreStats(null)
    }
    // face smoothing is applied at load, a change rebuilds the game
  }, [faceSmoothing])

  useEffect(() => {
    const game = gameRef.current
    if (game === null) return
    if (url === null) {
      game.clear()
      return
    }
    let cancelled = false
    const start = async (): Promise<void> => {
      let motions: MotionsFile | null = null
      let failure: AppError | null = null
      if (versionId !== null) {
        try {
          motions = await invoke('library:motions', { versionId })
        } catch (error) {
          failure = asAppError(error)
        }
      }
      if (cancelled) return
      setMotionsError(failure)
      await game.load(url, format, motions)
    }
    void start()
    return () => {
      cancelled = true
    }
  }, [url, format, faceSmoothing, versionId, motionsRevision, setMotionsError])

  useEffect(() => {
    if (resetToken === 0) return
    gameRef.current?.reset()
    setMoved(false)
  }, [resetToken])

  const idle = stats === null || (!stats.loading && stats.error === null)
  return (
    <div
      ref={host}
      className={cn('relative overflow-hidden bg-raised', className)}
    >
      {stats?.locked && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80 ring-1 ring-black/40" />
      )}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        {/* key hints until the first move */}
        {idle && !moved && (
          <div className="flex min-w-0 flex-col gap-1 rounded-md bg-black/45 px-3 py-2 text-xs text-white/90">
            <span className="flex items-center gap-1.5 font-medium">
              <Gamepad2 className="size-3.5" aria-hidden /> {t('playground.hud.title')}
            </span>
            <span>
              <Kbd keys={['W', 'A', 'S', 'D']} /> {t('playground.keys.move')} · <Kbd keys={['Shift']} /> {t('playground.keys.run')} · <Kbd keys={['Space']} /> {t('playground.keys.jump')}
            </span>
            <span>
              <Kbd keys={['E']} /> {t('playground.keys.action')} · <Kbd keys={['R']} /> {t('playground.keys.reset')} · {t('playground.keys.camera')}
            </span>
          </div>
        )}
        {/* HUD: coins */}
        <div className="ml-auto shrink-0 rounded-md bg-black/45 px-2.5 py-1.5 text-sm font-medium text-white tabular-nums">
          {t('playground.hud.coins', { count: stats?.coins ?? 0, total: stats?.coinsTotal ?? 12 })}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
        {/* HUD: model and clip */}
        <div className="flex max-w-[60%] min-w-0 flex-col gap-0.5 rounded-md bg-black/45 px-2.5 py-1.5 text-xs text-white/90">
          <span className="truncate font-medium">{name ?? t('playground.hud.noModel')}</span>
          {stats?.ready && (
            <span className="truncate text-white/70">
              {stats.clips.length === 0 ? t('playground.hud.static') : t('playground.hud.clip', { clip: stats.clip ?? '—', count: stats.clips.length })}
              {stats.fitScale !== 1 ? ` · ${t('playground.hud.fitted', { height: stats.height.toFixed(2) })}` : ''}
            </span>
          )}
        </div>
        {/* HUD: walk / run */}
        {stats !== null && stats.clips.length > 0 && (
          <div className="shrink-0 rounded-md bg-black/45 px-2.5 py-1.5 text-xs text-white/90">
            {/* run played from the walk clip */}
            {stats.roles.run !== undefined && stats.roles.run === stats.roles.walk
              ? stats.runMode ? t('playground.hud.runOnFastWalk') : t('playground.hud.runOffFastWalk')
              : stats.runMode ? t('playground.hud.runOn') : t('playground.hud.runOff')}
          </div>
        )}
      </div>
      {idle && stats !== null && url !== null && (!stats.locked || !stats.started || stats.paused) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-16 flex justify-center">
          <span className="rounded-full bg-accent/90 px-3 py-1 text-xs font-medium text-white shadow">
            {stats.lockRefused ? t('playground.hud.lockRefused') : stats.lockPending ? t('playground.hud.lockPending') : stats.paused ? t('playground.hud.paused') : t('playground.hud.clickToPlay')}
          </span>
        </div>
      )}
      {stats?.loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <Spinner />
        </div>
      )}
      {stats !== null && stats.error !== null && (
        <div role="alert" className="absolute inset-x-6 top-14 rounded-md bg-danger/90 px-3 py-2 text-sm text-white">
          {t('playground.loadFailed', { reason: describeViewerError(stats.error, locale) })}
        </div>
      )}
      {url === null && !shown.loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm">
          <span className="rounded-md bg-black/55 px-3 py-2 text-white/90">{t('playground.empty')}</span>
        </div>
      )}
    </div>
  )
}
