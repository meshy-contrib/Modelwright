import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Box } from 'lucide-react'
import { ModelViewer } from '@/viewer'
import type { Viewer, ViewerOptions } from '@/viewer'
import { Spinner, cn } from '@/ui'

const OPTIONS: ViewerOptions = { background: null, grid: false, shadow: true, fov: 28 }
const SPIN_SPEED = 1.6
/** Share of the viewer's default camera distance. */
const CLOSE_UP = 0.84

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = (): void => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

function closeUp(viewer: Viewer): void {
  if (viewer.isDisposed || !viewer.hasModel) return
  viewer.fitToBounds()
  const { camera, controls } = viewer
  camera.position.sub(controls.target).multiplyScalar(CLOSE_UP).add(controls.target)
  controls.update()
  viewer.invalidate()
}

export interface ModelVisualProps {
  url: string | null | undefined
  wireframe?: boolean
  /** 1 = the viewer's default. */
  light?: number
  fallback?: ReactNode
  className?: string
}

/** Decorative turntable without input. The viewer pauses while its canvas is off screen. */
export function ModelVisual({ url, wireframe = false, light = 1, fallback, className }: ModelVisualProps) {
  const host = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  const reducedMotion = useReducedMotion()
  const [state, setState] = useState<{ url: string; status: 'ready' | 'failed' } | null>(null)

  const status = url === null ? 'failed' : url !== undefined && state !== null && state.url === url ? state.status : 'loading'
  const spinning = status === 'ready' && !reducedMotion

  // the viewer re-frames the model on resize
  useEffect(() => {
    const element = host.current
    if (element === null || status !== 'ready') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (viewerRef.current !== null) closeUp(viewerRef.current)
      })
    })
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [status])

  const onReady = (viewer: Viewer): void => {
    viewerRef.current = viewer
    viewer.controls.autoRotateSpeed = SPIN_SPEED
  }

  return (
    <div ref={host} aria-hidden className={cn('pointer-events-none relative overflow-hidden', className)}>
      {url !== null && url !== undefined && status !== 'failed' && (
        <ModelViewer
          url={url}
          options={OPTIONS}
          wireframe={wireframe}
          environmentIntensity={light}
          autoRotate={spinning}
          onReady={onReady}
          onLoad={() => {
            if (viewerRef.current !== null) closeUp(viewerRef.current)
            setState({ url, status: 'ready' })
          }}
          onError={() => setState({ url, status: 'failed' })}
          style={{ position: 'absolute', inset: 0 }}
          className={cn('transition-opacity duration-500 ease-out', status === 'ready' ? 'opacity-100' : 'opacity-0')}
        />
      )}
      {status === 'loading' && (
        <span className="absolute inset-0 flex items-center justify-center text-subtle">
          <Spinner size="lg" />
        </span>
      )}
      {status === 'failed' && <span className="absolute inset-0 flex items-center justify-center text-subtle [&_svg]:size-10">{fallback ?? <Box aria-hidden strokeWidth={1.25} />}</span>}
    </div>
  )
}
