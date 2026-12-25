import { useEffect, useRef, useState } from 'react'
import { Crosshair } from 'lucide-react'
import type { AppError } from '@shared/common'
import type { MotionsFile } from '@shared/motion/recipe'
import { useLocale, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { resolveAssetUrl } from '@/lib/asset-url'
import { previewFaceSmoothing } from '@/lib/face-smoothing'
import { asAppError } from '@/lib/errors'
import { useSetting } from '@/stores/settings'
import { Kbd, Spinner, cn } from '@/ui'
import { describeViewerError } from '@/viewer'
import { pickFor } from '../playground/store'
import type { Shown } from '../workspace/frame/useShown'
import { useWorkspace } from '../workspace/store'
import { RangeGame } from './game'
import type { RangeStats } from './game'
import { weaponSpec } from './logic'
import { useRange } from './store'

const CROSSHAIR_EDGE = { boxShadow: '0 0 0 1px rgba(8, 10, 14, 0.9), 0 0 3px 1px rgba(8, 10, 14, 0.55)' } as const

export interface RangeStageProps {
  shown: Shown
  className?: string
}

/** Crosshair half-size in px for a cone half-angle. */
function crosshairPx(spreadDeg: number, fovDeg: number, heightPx: number): number {
  const spread = (spreadDeg * Math.PI) / 180
  const fov = (fovDeg * Math.PI) / 180
  return Math.min(heightPx / 2, Math.max(6, (Math.tan(spread) / Math.tan(fov / 2)) * (heightPx / 2) + 6))
}

export function RangeStage({ shown, className }: RangeStageProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const locale = useLocale()
  const host = useRef<HTMLDivElement>(null)
  const gameRef = useRef<RangeGame | null>(null)
  const [stats, setStats] = useState<RangeStats | null>(null)
  const [size, setSize] = useState({ width: 1, height: 1 })
  const pick = useRange((s) => pickFor(s.pick, shown.asset?.id))
  const setStoreStats = useRange((s) => s.setStats)
  const resetToken = useRange((s) => s.resetToken)
  const wantedWeapon = useRange((s) => s.wantedWeapon)
  const requestWeapon = useRange((s) => s.requestWeapon)
  const setGame = useRange((s) => s.setGame)
  const setMotionsError = useRange((s) => s.setMotionsError)

  const version = shown.version
  const url = pick?.url ?? (version !== null ? resolveAssetUrl(version.modelPath) : null)
  const format = pick?.format ?? version?.modelFormat ?? undefined
  const name = pick?.name ?? shown.asset?.name ?? null
  const faceSmoothing = pick?.faceSmoothing ?? previewFaceSmoothing(version)
  const versionId = pick?.versionId ?? version?.id ?? null
  const motionsRevision = useWorkspace((s) => s.motionsRevision)
  const bots = useSetting((settings) => settings.ui.range.bots)
  const invincible = useSetting((settings) => settings.ui.range.invincible)
  const training = useRef({ bots, invincible })
  training.current = { bots, invincible }

  useEffect(() => {
    const element = host.current
    if (!element) return
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair'
    canvas.setAttribute('aria-label', t('range.canvasLabel'))
    // first child, the HUD paints over it
    element.prepend(canvas)
    const game = new RangeGame(canvas, {
      faceSmoothing,
      training: training.current,
      onStats: (next) => {
        setStats(next)
        setStoreStats(next)
      }
    })
    gameRef.current = game
    setGame(game)
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    setSize({ width: element.clientWidth, height: element.clientHeight })
    return () => {
      observer.disconnect()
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
  }, [resetToken])

  useEffect(() => {
    gameRef.current?.setTraining({ bots, invincible })
  }, [bots, invincible])

  useEffect(() => {
    if (wantedWeapon === null) return
    gameRef.current?.setWeapon(wantedWeapon)
    gameRef.current?.focus()
    requestWeapon(null)
  }, [wantedWeapon, requestWeapon])

  const idle = stats === null || (!stats.loading && stats.error === null)
  const spec = stats === null ? null : weaponSpec(stats.weapon)
  const weaponName = spec === null ? '' : text(spec.label)
  const half = stats === null ? 10 : crosshairPx(stats.spread, stats.fov, size.height)
  // game clock, it stops while paused
  const hitFresh = stats !== null && stats.lastHitAt > 0 && stats.clockMs - stats.lastHitAt < 260
  const hurtFresh = stats !== null && stats.hurtAt > 0 && stats.clockMs - stats.hurtAt < 420
  const seconds = stats === null ? 0 : Math.floor(stats.score.elapsedMs / 1000)
  const healthShare = stats === null ? 1 : Math.max(0, Math.min(1, stats.hp / stats.maxHp))
  const dead = stats?.dead === true && stats.ready
  const prompt =
    !idle || stats === null || url === null || (stats.started && !stats.paused && stats.locked)
      ? null
      : stats.lockRefused
        ? t('range.hud.lockRefused')
        : stats.lockPending
          ? t('range.hud.lockPending')
          : t(stats.started ? 'range.hud.paused' : 'range.hud.clickToStart')
  return (
    <div
      ref={host}
      className={cn('relative overflow-hidden bg-raised', className)}
    >
      {/* damage flash */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{ opacity: hurtFresh ? 1 : 0, background: 'radial-gradient(ellipse at center, rgba(255,40,60,0) 45%, rgba(255,40,60,0.55) 100%)' }}
      />
      {/* crosshair */}
      {idle && url !== null && stats !== null && !stats.loading && !dead && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {spec?.kind === 'gun' ? (
            <div className="relative" style={{ width: half * 2 + 2, height: half * 2 + 2 }}>
              <span className={cn('absolute top-1/2 left-0 h-0.5 w-2 -translate-y-1/2 rounded', hitFresh ? 'bg-red-400' : 'bg-white')} style={CROSSHAIR_EDGE} />
              <span className={cn('absolute top-1/2 right-0 h-0.5 w-2 -translate-y-1/2 rounded', hitFresh ? 'bg-red-400' : 'bg-white')} style={CROSSHAIR_EDGE} />
              <span className={cn('absolute top-0 left-1/2 h-2 w-0.5 -translate-x-1/2 rounded', hitFresh ? 'bg-red-400' : 'bg-white')} style={CROSSHAIR_EDGE} />
              <span className={cn('absolute bottom-0 left-1/2 h-2 w-0.5 -translate-x-1/2 rounded', hitFresh ? 'bg-red-400' : 'bg-white')} style={CROSSHAIR_EDGE} />
              <span className="absolute top-1/2 left-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={CROSSHAIR_EDGE} />
            </div>
          ) : (
            <span className={cn('size-3 rounded-full border-2', hitFresh ? 'border-red-400' : 'border-white')} style={CROSSHAIR_EDGE} />
          )}
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        {/* key hints until the first shot */}
        {idle && stats !== null && stats.score.shots === 0 && !dead && (
          <div className="flex min-w-0 flex-col gap-1 rounded-md bg-black/55 px-3 py-2 text-xs text-white/90">
            <span className="flex items-center gap-1.5 font-medium">
              <Crosshair className="size-3.5" aria-hidden /> {t('range.hud.title')}
            </span>
            <span>{t('range.keys.look')}</span>
            <span>
              <Kbd keys={['W', 'A', 'S', 'D']} /> {t('playground.keys.move')} · <Kbd keys={['Shift']} /> {t('playground.keys.run')} · <Kbd keys={['Space']} /> {t('playground.keys.jump')}
            </span>
            <span>
              {t('range.keys.fire')} · {t('range.keys.aim')} · <Kbd keys={['R']} /> {t('range.keys.reload')}
            </span>
            <span>
              <Kbd keys={['1', '…', '7']} /> {t('range.keys.weapon')} · <Kbd keys={['K']} /> {t('range.keys.melee')} · <Kbd keys={['T']} /> {t('range.keys.restart')}
            </span>
          </div>
        )}
        {/* score, kills, sentries */}
        <div className="ml-auto flex shrink-0 flex-col items-end gap-0.5 rounded-md bg-black/55 px-3 py-2 text-white tabular-nums">
          <span className="text-lg font-semibold">{t('range.hud.score', { score: stats?.score.score ?? 0 })}</span>
          <span className="text-xs text-white/75">{t('range.hud.hits', { hits: stats?.score.hits ?? 0, shots: stats?.score.shots ?? 0, accuracy: Math.round((stats?.accuracy ?? 0) * 100) })}</span>
          <span className="text-xs text-white/75">
            {t('range.hud.kills', { kills: stats?.score.kills ?? 0 })} · {t('range.hud.targets', { up: stats?.targetsUp ?? 0, total: stats?.targetsTotal ?? 0 })} · {t('range.hud.time', { seconds })}
          </span>
          <span className={cn('text-xs', (stats?.enemies ?? 0) > 0 ? 'text-red-300' : 'text-white/60')}>
            {t('range.hud.enemies', { count: stats?.enemies ?? 0 })}
          </span>
        </div>
      </div>
      {hitFresh && !dead && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[200%] text-base font-semibold text-amber-300 drop-shadow">
          +{stats.lastHitScore}
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
        {/* health, model and clip */}
        <div className="flex w-72 min-w-0 flex-col gap-1 rounded-md bg-black/55 px-2.5 py-1.5 text-xs text-white/90">
          <div className="flex items-center gap-2">
            <span className="text-2xs text-white/70">{t('range.hud.health')}</span>
            <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/15">
              <span className={cn('absolute inset-y-0 left-0 rounded-full transition-[width] duration-200', healthShare > 0.5 ? 'bg-emerald-400' : healthShare > 0.25 ? 'bg-amber-400' : 'bg-red-500')} style={{ width: `${healthShare * 100}%` }} />
            </span>
            <span className="tabular-nums">{stats?.hp ?? 0}</span>
          </div>
          <span className="truncate font-medium">{name ?? t('playground.hud.noModel')}</span>
          {stats?.ready && (
            <span className="truncate text-white/70">
              {stats.clips.length === 0 ? t('playground.hud.static') : t('playground.hud.clip', { clip: stats.clip ?? '—', count: stats.clips.length })}
              {stats.fitScale !== 1 ? ` · ${t('playground.hud.fitted', { height: stats.height.toFixed(2) })}` : ''}
            </span>
          )}
        </div>
        {/* weapon and ammunition */}
        <div className="flex shrink-0 flex-col items-end gap-0.5 rounded-md bg-black/55 px-3 py-2 text-white tabular-nums">
          <span className="text-sm font-medium">{weaponName}</span>
          {spec?.kind === 'gun' ? (
            <span className={cn('text-xl font-semibold', stats?.reloading ? 'text-amber-300' : stats !== null && stats.ammo === 0 ? 'text-red-400' : '')}>
              {stats?.reloading ? t('range.hud.reloading') : `${stats?.ammo ?? 0} / ${stats?.reserve ?? 0}`}
            </span>
          ) : (
            <span className="text-sm text-white/80">{t('range.hud.blade')}</span>
          )}
          <span className="text-2xs text-white/60">
            {stats?.aiming ? t('range.hud.aiming') : stats?.aimMode ? t('range.hud.aimMode') : t('range.hud.hip')} · {stats?.roles.run !== undefined && stats.roles.run === stats.roles.walk ? (stats.runMode ? t('range.hud.runOnFastWalk') : t('range.hud.runOffFastWalk')) : stats?.runMode ? t('range.hud.runOn') : t('range.hud.runOff')}
          </span>
        </div>
      </div>
      {prompt !== null && !dead && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center">
          <span className="rounded-full bg-accent/90 px-3 py-1 text-xs font-medium text-white shadow">{prompt}</span>
        </div>
      )}
      {dead && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-red-950/40 text-white">
          <span className="text-3xl font-semibold tracking-wide drop-shadow">{t('range.hud.dead')}</span>
          <span className="text-sm text-white/85">{prompt ?? t('range.hud.respawn', { seconds: 3 })}</span>
        </div>
      )}
      {stats?.loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <Spinner />
        </div>
      )}
      {stats !== null && stats.error !== null && (
        <div role="alert" className="absolute inset-x-6 top-30 rounded-md bg-danger/90 px-3 py-2 text-sm text-white">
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
