import { useEffect, useRef, useState } from 'react'
import { AssetThumb } from '@/features/common'
import type { ThumbnailFacts } from '@/features/common'
import { TURNTABLE_SHEET, turntableFramePosition } from '@/features/thumbnailer'
import { resolveAssetUrl } from '@/lib/asset-url'
import { cn } from '@/ui'

/** 36 frames, one turn in 2.4 s. */
const SPIN_FPS = 15
const SPIN_DELAY_MS = 140

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function Spin({ url, onReady }: { url: string; onReady: (ready: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const report = useRef(onReady)
  report.current = onReady

  useEffect(() => {
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (!cancelled) setReady(true)
    }
    image.src = url
    return () => {
      cancelled = true
      image.onload = null
    }
  }, [url])

  useEffect(() => {
    if (!ready) return
    report.current(true)
    const element = ref.current
    let frameRequest = 0
    const started = performance.now()
    const tick = (now: number): void => {
      if (element !== null) {
        const frame = Math.floor(((now - started) / 1000) * SPIN_FPS) % TURNTABLE_SHEET.frames
        const { x, y } = turntableFramePosition(frame)
        element.style.backgroundPosition = `${x}% ${y}%`
      }
      frameRequest = requestAnimationFrame(tick)
    }
    frameRequest = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frameRequest)
      report.current(false)
    }
  }, [ready])

  return (
    <div
      ref={ref}
      aria-hidden
      className={cn('absolute inset-0 bg-no-repeat', !ready && 'opacity-0')}
      style={{
        backgroundImage: `url("${url.replace(/"/g, '%22')}")`,
        backgroundSize: `${TURNTABLE_SHEET.columns * 100}% ${TURNTABLE_SHEET.rows * 100}%`,
        backgroundPosition: '0% 0%'
      }}
    />
  )
}

export interface TurntableThumbProps {
  asset: ThumbnailFacts & { turntableUrl: string | null }
  active: boolean
  /** Shows rendering / failed as text under the icon. */
  caption: boolean
}

export function TurntableThumb({ asset, active, caption }: TurntableThumbProps) {
  const sheetUrl = resolveAssetUrl(asset.turntableUrl)
  const wanted = active && sheetUrl !== null
  const [spinning, setSpinning] = useState(false)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!wanted) {
      setSpinning(false)
      setPlaying(false)
      return
    }
    if (prefersReducedMotion()) return
    const timer = setTimeout(() => setSpinning(true), SPIN_DELAY_MS)
    return () => clearTimeout(timer)
  }, [wanted])

  return (
    <div className="relative size-full">
      <AssetThumb
        asset={asset}
        caption={caption}
        className={cn('rounded-none border-0 bg-transparent transition-opacity duration-150', playing && 'opacity-0')}
        style={{ width: '100%', height: '100%' }}
      />
      {spinning && sheetUrl !== null && <Spin url={sheetUrl} onReady={setPlaying} />}
    </div>
  )
}
