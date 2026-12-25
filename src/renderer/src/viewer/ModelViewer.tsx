import { useEffect, useImperativeHandle, useRef } from 'react'
import type { CSSProperties, JSX, Ref } from 'react'
import { Viewer } from './Viewer'
import type { SkirtPolicy } from './skirtUpright'
import { ViewerError } from './types'
import type { BackgroundColor, LoadProgress, ModelFormat, ModelStats, RenderMode, ViewerOptions } from './types'

export interface ModelViewerHandle {
  readonly viewer: Viewer | null
}

export interface ModelViewerProps {
  url?: string | null
  format?: ModelFormat
  faceSmoothing?: boolean
  skirt?: SkirtPolicy
  renderMode?: RenderMode
  wireframe?: boolean
  polygonWireframe?: boolean
  flatShading?: boolean
  grid?: boolean
  shadow?: boolean
  autoRotate?: boolean
  background?: BackgroundColor
  environmentIntensity?: number
  /** Radians around the vertical axis. */
  environmentRotation?: number
  skeleton?: boolean
  colliders?: boolean
  lod?: number | 'auto'
  /** Read when the Viewer is created; a defined prop wins over the option of the same name. */
  options?: ViewerOptions
  className?: string
  style?: CSSProperties
  ref?: Ref<ModelViewerHandle>
  onLoad?: (stats: ModelStats) => void
  onError: (error: Error) => void
  onProgress?: (progress: LoadProgress) => void
  onReady?: (viewer: Viewer) => void
}

const CANVAS_STYLE = 'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none'

export function ModelViewer(props: ModelViewerProps): JSX.Element {
  const {
    url,
    format,
    faceSmoothing = false,
    skirt = 'auto',
    renderMode = 'pbr',
    wireframe = false,
    polygonWireframe = false,
    flatShading = false,
    grid,
    shadow,
    autoRotate = false,
    background,
    environmentIntensity,
    environmentRotation,
    skeleton = false,
    colliders = false,
    lod = 'auto',
    className,
    style,
    ref
  } = props

  const hostRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  // current props for the effects below, effects run in order of declaration
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  useImperativeHandle(
    ref,
    () => ({
      get viewer() {
        return viewerRef.current
      }
    }),
    []
  )

  // dispose() gives the WebGL context back, after which the canvas cannot be reused (StrictMode mounts twice)
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const canvas = document.createElement('canvas')
    canvas.style.cssText = CANVAS_STYLE
    host.appendChild(canvas)
    const initial = latest.current
    const viewer = new Viewer(canvas, {
      ...initial.options,
      ...(initial.background !== undefined ? { background: initial.background } : {}),
      ...(initial.grid !== undefined ? { grid: initial.grid } : {}),
      ...(initial.shadow !== undefined ? { shadow: initial.shadow } : {}),
      ...(initial.environmentIntensity !== undefined ? { environmentIntensity: initial.environmentIntensity } : {}),
      ...(initial.environmentRotation !== undefined ? { environmentRotation: initial.environmentRotation } : {})
    })
    viewerRef.current = viewer
    initial.onReady?.(viewer)
    return () => {
      viewerRef.current = null
      viewer.dispose()
      canvas.remove()
    }
  }, [])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    if (url === undefined || url === null) {
      viewer.unload()
      return
    }
    const controller = new AbortController()
    viewer.setSkirtPolicy(skirt)
    viewer
      .load(url, {
        ...(format ? { format } : {}),
        faceSmoothing,
        signal: controller.signal,
        onProgress: (progress) => latest.current.onProgress?.(progress)
      })
      .then(
        (stats) => {
          if (latest.current.lod !== undefined) viewer.setLod(latest.current.lod)
          latest.current.onLoad?.(stats)
        },
        (error: unknown) => {
          if (error instanceof ViewerError && error.code === 'aborted') return
          latest.current.onError(error instanceof Error ? error : new Error(String(error)))
        }
      )
    return () => controller.abort()
  }, [url, format, faceSmoothing, skirt])

  useEffect(() => viewerRef.current?.setRenderMode(renderMode), [renderMode])
  useEffect(() => viewerRef.current?.setWireframe(wireframe), [wireframe])
  useEffect(() => viewerRef.current?.setPolygonWireframe(polygonWireframe), [polygonWireframe])
  useEffect(() => viewerRef.current?.setFlatShading(flatShading), [flatShading])
  useEffect(() => viewerRef.current?.setGridVisible(grid ?? latest.current.options?.grid ?? true), [grid])
  useEffect(() => viewerRef.current?.setShadowVisible(shadow ?? latest.current.options?.shadow ?? true), [shadow])
  useEffect(() => viewerRef.current?.setAutoRotate(autoRotate), [autoRotate])
  useEffect(() => viewerRef.current?.setEnvironmentIntensity(environmentIntensity ?? latest.current.options?.environmentIntensity ?? 1), [environmentIntensity])
  useEffect(() => viewerRef.current?.setEnvironmentRotation(environmentRotation ?? latest.current.options?.environmentRotation ?? 0), [environmentRotation])
  useEffect(() => viewerRef.current?.showSkeleton(skeleton), [skeleton])
  useEffect(() => viewerRef.current?.showColliders(colliders), [colliders])
  useEffect(() => viewerRef.current?.setLod(lod), [lod])
  useEffect(() => {
    if (background !== undefined) viewerRef.current?.setBackground(background)
  }, [background])

  return <div ref={hostRef} className={className} style={{ position: 'relative', overflow: 'hidden', ...style }} />
}
