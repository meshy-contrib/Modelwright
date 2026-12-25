import { useEffect, useMemo, useState } from 'react'
import { FileWarning, LockKeyhole, Pause, Play, Square } from 'lucide-react'
import type { VersionId } from '@shared/common'
import { useTranslation } from '@/i18n'
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger, Select, Slider, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import type { AnimationInfo, AnimationState, Viewer } from '@/viewer'
import { useWorkspace } from '../store'

const SPEEDS = ['0.25', '0.5', '1', '1.5', '2'] as const

/** `1:02.4` */
function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`
}

export interface AnimationBarProps {
  viewer: Viewer
  animations: readonly AnimationInfo[]
  versionId?: VersionId | null
  onOpenMotion?: () => void
  className?: string
}

/** Source badges for clips whose name a saved motion also uses. */
function clipSourceLabels(animations: readonly AnimationInfo[], unplayable: readonly string[]): Map<number, 'designed' | 'file'> {
  const designedNames = new Set(animations.filter((clip) => clip.designed === true).map((clip) => clip.name.toLowerCase()))
  const fileNames = new Set(animations.filter((clip) => clip.designed !== true).map((clip) => clip.name.toLowerCase()))
  const missing = new Set(unplayable)
  const labels = new Map<number, 'designed' | 'file'>()
  for (const clip of animations) {
    if (clip.designed === true) {
      if (fileNames.has(clip.name.toLowerCase())) labels.set(clip.index, 'designed')
    } else if (designedNames.has(clip.name.toLowerCase()) || missing.has(clip.name)) labels.set(clip.index, 'file')
  }
  return labels
}

/** `rest` = bind pose, `preview` = 动作设计台, `ended` = one-shot held on its last frame. */
export type PoseKind = 'rest' | 'preview' | 'playing' | 'paused' | 'ended'

function poseKind(state: AnimationState): PoseKind {
  if (state.index < 0) return state.playing ? 'preview' : 'rest'
  if (state.playing) return 'playing'
  return state.duration > 0 && state.time >= state.duration - 1e-3 ? 'ended' : 'paused'
}

export function AnimationBar({ viewer, animations, versionId = null, onOpenMotion, className }: AnimationBarProps) {
  const { t } = useTranslation('workspace')
  const requestRestPose = useWorkspace((s) => s.requestRestPose)
  const motionPreview = useWorkspace((s) => s.motionPreview)
  const sources = useWorkspace((s) => s.clipSources)
  const unplayable = useMemo(() => (sources !== null && versionId !== null && sources.versionId === versionId ? sources.unplayable : []), [sources, versionId])
  const labels = useMemo(() => clipSourceLabels(animations, unplayable), [animations, unplayable])
  const [state, setState] = useState<AnimationState>(() => viewer.getAnimationState())
  const [paintLocked, setPaintLocked] = useState(() => viewer.painting != null)
  const [clip, setClip] = useState(() => Math.max(0, viewer.getAnimationState().index))

  useEffect(() => {
    setState(viewer.getAnimationState())
    setPaintLocked(viewer.painting != null)
    return viewer.on('animation', (next) => {
      setState(next)
      setPaintLocked(viewer.painting != null)
      if (next.index >= 0) setClip(next.index)
    })
  }, [viewer])

  // the viewer reports state changes only: poll its clock while a clip plays
  useEffect(() => {
    if (!state.playing) return
    const timer = setInterval(() => {
      if (!viewer.isDisposed) setState(viewer.getAnimationState())
    }, 100)
    return () => clearInterval(timer)
  }, [viewer, state.playing])

  const options = useMemo<SelectOption[]>(
    () =>
      animations.map((animation) => {
        const name = animation.name !== '' ? animation.name : t('viewport.animation.unnamed', { index: animation.index + 1 })
        const source = labels.get(animation.index)
        return { value: String(animation.index), label: source === undefined ? name : t(`viewport.animation.source.${source}`, { name }) }
      }),
    [animations, labels, t]
  )
  const speedOptions = useMemo<SelectOption[]>(() => SPEEDS.map((speed) => ({ value: speed, label: t('viewport.animation.speedValue', { speed }) })), [t])

  const active = animations[clip] ?? animations[0]
  if (active === undefined) return null
  const duration = state.index === active.index && state.duration > 0 ? state.duration : active.duration
  const time = state.index === active.index ? Math.min(state.time, duration) : 0
  const speed = SPEEDS.find((value) => Number(value) === state.speed) ?? '1'

  const toggle = (): void => {
    if (state.playing && state.index >= 0) viewer.pause()
    else if (state.index === active.index) viewer.play()
    else viewer.play(active.index)
  }
  const pose = poseKind(state)
  // a previewed motion may be unsaved (index -1), which leaves the picker empty
  const previewing = pose === 'preview'
  const previewName = previewing && motionPreview !== null && (versionId === null || motionPreview.versionId === versionId) ? motionPreview.clip.name : null
  // the file's own clip, under the name of a saved motion that gave none
  const standIn = !previewing && active.designed !== true && unplayable.includes(active.name)
  const stop = (): void => {
    requestRestPose()
    viewer.stop()
  }

  if (paintLocked) {
    return (
      <div role="status" className={cn('flex min-h-10 min-w-0 items-center gap-2 rounded-md border border-line-strong/70 bg-panel/75 px-3 py-2 text-xs text-muted', className)}>
        <LockKeyhole className="size-4 shrink-0" aria-hidden />
        <span>{t('viewport.animation.paintLocked')}</span>
      </div>
    )
  }

  return (
    <div
      role="group"
      aria-label={t('viewport.animation.label')}
      className={cn(
        'flex h-10 min-w-0 items-center gap-2 rounded-md border border-line-strong/70 bg-panel/75 pr-2.5 pl-1.5 shadow-toolbar backdrop-blur-md backdrop-saturate-150',
        className
      )}
    >
      <IconButton label={t(state.playing && state.index >= 0 ? 'viewport.animation.pause' : 'viewport.animation.play')} size="sm" variant="primary" onClick={toggle}>
        {state.playing && state.index >= 0 ? <Pause aria-hidden /> : <Play aria-hidden />}
      </IconButton>
      <IconButton label={t('viewport.animation.stop')} size="sm" variant="ghost" disabled={pose === 'rest'} onClick={stop}>
        <Square aria-hidden />
      </IconButton>
      {previewing && (
        <span className="max-w-[200px] min-w-0 truncate rounded-sm bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent" title={previewName ?? undefined}>
          {previewName !== null ? t('viewport.animation.previewOf', { name: previewName }) : t('viewport.animation.pose.preview')}
        </span>
      )}
      <Select
        size="sm"
        aria-label={t('viewport.animation.clip')}
        className={cn('shrink-0', labels.size > 0 ? 'w-[148px]' : 'w-[104px]')}
        options={options}
        placeholder={t('viewport.animation.pick')}
        value={previewing ? '' : String(active.index)}
        onValueChange={(value) => {
          const index = Number(value)
          setClip(index)
          viewer.play(index)
        }}
      />
      {standIn && (
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost" className="shrink-0 px-1.5 text-warning" leadingIcon={<FileWarning aria-hidden />}>
              {t('viewport.animation.standIn.badge')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex w-80 flex-col gap-2">
            <p className="text-sm font-medium">{t('viewport.animation.standIn.title', { name: active.name })}</p>
            <p className="text-xs text-muted">{t('viewport.animation.standIn.description')}</p>
            {onOpenMotion !== undefined && (
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={onOpenMotion}>
                  {t('viewport.animation.standIn.open')}
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>
      )}
      <Slider
        aria-label={t('viewport.animation.scrub')}
        className="min-w-12 flex-1"
        min={0}
        max={Math.max(duration, 0.01)}
        step={0.01}
        value={time}
        showValue={false}
        onValueChange={(value) => {
          if (state.index !== active.index) {
            viewer.play(active.index)
            viewer.pause()
          }
          viewer.seek(value)
        }}
      />
      <span className="shrink-0 text-xs text-muted tabular-nums max-[1179px]:hidden">
        {pose === 'rest' ? t('viewport.animation.pose.rest') : pose === 'preview' ? '' : `${clock(time)} / ${clock(duration)}`}
      </span>
      {pose === 'paused' || pose === 'ended' ? (
        <span className="sr-only">
          {t(`viewport.animation.pose.${pose}`)}
        </span>
      ) : null}
      <Select
        size="sm"
        aria-label={t('viewport.animation.speed')}
        className="w-[68px] shrink-0"
        align="end"
        options={speedOptions}
        value={speed}
        onValueChange={(value) => viewer.setSpeed(Number(value))}
      />
    </div>
  )
}
