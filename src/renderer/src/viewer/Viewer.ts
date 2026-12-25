// Framework-free three.js model viewer. CSS sets the size of the canvas.
// Frames are drawn on demand: after `invalidate()`, during orbiting, auto-rotation and playback, and only while the
// canvas can be seen. `capture()` and `renderNow()` always draw.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { exactRotation, quaternionTurn } from '@shared/mesh/partRotation'
import type { AssemblyScene } from '@shared/mesh/assemblyHolders'
import type { FaceRegion } from '@shared/domain/parts'
import { runCoverCheck } from './coverCheck'
import type { CoverCheckResult } from './coverCheck'
import { DEFAULT_BACKGROUND, HELPER_LAYER, STUDIO_INTENSITY, VIEW_PADDING } from './constants'
import { ContactShadow } from './contactShadow'
import { collectMaterialTextures, disposeObjectTree, ownsGpuResources } from './dispose'
import { createStudioEnvironment } from './environment'
import { boundsOfPoints, frameView, viewDirection } from './framing'
import { GroundGrid } from './groundGrid'
import { loadModel } from './loaders'
import type { LoadedModel } from './loaders'
import { ModelInstance } from './modelInstance'
import { PaintSession } from './paint/session'
import type { PaintImageInput } from './paint/session'
import { PartEditor } from './partEditor'
import type { GizmoMode, PartBoundsInfo } from './partEditor'
import { PolygonWireOverlay, TriangleWireOverlay, totalWireLength } from './overlays'
import { ModeTextureSet } from './proceduralTextures'
import { SkeletonOverlay } from './skeletonOverlay'
import { smoothModelFaces } from './faceSmoothing'
import { SkirtUpright } from './skirtUpright'
import type { SkirtPolicy } from './skirtUpright'
import { captureRestSkeleton, explicitLoop, isDesignedClip } from './motionClips'
import type { RestSkeleton } from './motionClips'
import { ViewerError } from './types'
import type {
  AnimationInfo,
  AnimationState,
  BackgroundColor,
  LoadOptions,
  ModelSource,
  ModelStats,
  RenderMode,
  ViewPreset,
  ViewerEventMap,
  ViewerOptions
} from './types'

type Listener<K extends keyof ViewerEventMap> = (payload: ViewerEventMap[K]) => void

const WIRE_COLOR_DARK = 0x05060a
const WIRE_COLOR_LIGHT = 0x8fe8ff
const WIRE_OPACITY = 0.5
const POLYGON_WIRE_OPACITY = 0.92
/** Largest fraction of the surface the wires may cover: their opacity drops when the cells are a few px wide. */
const WIRE_MAX_COVER = 0.45
/** Average shortening of an edge projected on the screen. */
const WIRE_FORESHORTENING = 0.75
/** Offscreen rendering swaps its surface during a resize and blanks every canvas for about 50 ms. */
const RESIZE_SETTLE_MS = 400
/** Updates after the last change event, until the damping (factor 0.08) has run out. */
const COAST_FRAMES = 90

function wireColor(mode: RenderMode): number {
  return mode === 'pbr' || mode === 'basecolor' ? WIRE_COLOR_LIGHT : WIRE_COLOR_DARK
}

/** 1 px lines, n line px per surface px: n layers of opacity a cover 1 - (1 - a)^n. Solved for the cover limit. */
function wireOpacity(base: number, linePixels: number, areaPixels: number): number {
  if (!(linePixels > 0) || !(areaPixels > 0)) return base
  const layers = (linePixels * WIRE_FORESHORTENING) / areaPixels
  return Math.min(base, 1 - Math.pow(1 - WIRE_MAX_COVER, 1 / layers))
}

/** Part holder (组装台): uniform scale, yaw · pitch · roll in degrees (shared/mesh/partRotation.ts). */
export interface PartNodeTransform {
  name: string
  position: [number, number, number]
  scale: number
  yawDegrees: number
  pitchDegrees: number
  rollDegrees: number
  sourceVersionId?: string | null
  sourceSha256?: string | null
  /** Rotation (x, y, z, w) when the row was read; valid while it agrees with the angles (exactRotation). */
  quaternion?: [number, number, number, number]
}

export class Viewer {
  readonly canvas: HTMLCanvasElement
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  readonly controls: OrbitControls

  private readonly captureCamera: THREE.PerspectiveCamera
  private readonly grid = new GroundGrid()
  private readonly shadow = new ContactShadow()
  private readonly textures: ModeTextureSet
  private readonly maxPixelRatio: number
  private readonly listeners: { [K in keyof ViewerEventMap]?: Set<Listener<K>> } = {}
  private readonly bounds = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))
  private readonly poseBounds = new THREE.Box3()
  private readonly resizeObserver: ResizeObserver
  private readonly intersectionObserver: IntersectionObserver
  private environment: THREE.WebGLRenderTarget | null = null
  private background: THREE.Color | null

  private model: ModelInstance | null = null
  private source: ModelSource | null = null
  /**
   * Clip to go on with after the same file was loaded again. Designed clips arrive later, with `addAnimations`:
   * `index` counts either those or the clips of the file.
   */
  private resume: (Pick<AnimationState, 'index' | 'time' | 'playing'> & { designed: boolean }) | null = null
  private modelStats: ModelStats | null = null
  private framingPoints: Float32Array | null = null
  private environmentIntensity: number
  private triangleWire: TriangleWireOverlay | null = null
  private polygonWire: PolygonWireOverlay | null = null
  /** Metres of triangle wire in the shown meshes, 0 = not measured. */
  private triangleWireLength = 0
  private skeletonOverlay: SkeletonOverlay | null = null
  private mixer: THREE.AnimationMixer | null = null
  private previewAction: THREE.AnimationAction | null = null
  private rest: RestSkeleton | null = null
  private skirt: SkirtUpright | null = null
  private skirtPolicy: SkirtPolicy = 'auto'
  private partEditor: PartEditor | null = null
  private paintSession: PaintSession | null = null
  private paintPreviousLod: number | 'auto' | null = null
  /** Wanted by the caller, off while painting. */
  private autoRotate = false
  private readonly scratchBox = new THREE.Box3()
  private wantFaceSmoothing = false
  private action: THREE.AnimationAction | null = null
  private clipIndex = -1
  private playing = false
  private speed = 1

  // display state, survives model changes
  private renderMode: RenderMode = 'pbr'
  private wireframe = false
  private polygonWireframe = false
  private flatShading = false
  private collidersVisible = false
  private skeletonVisible = false
  private gridVisible: boolean
  private shadowVisible: boolean

  // loop state
  private frameHandle = 0
  private needsRender = true
  private coastFrames = 0
  private shadowDirty = false
  private lastFrameTime = 0
  private cssWidth = 0
  private cssHeight = 0
  /** With background throttling off (the app's window) Chromium reports a hidden window as visible. */
  private documentVisible = true
  private inViewport = true
  private settleUntil = 0
  private contextLost = false
  private disposed = false
  private autoFramed = true
  private loadController: AbortController | null = null
  private loadToken = 0
  private dprQuery: MediaQueryList | null = null

  // scratch objects (no per-frame allocations)
  private readonly scratchDirection = new THREE.Vector3()
  private readonly scratchCenter = new THREE.Vector3()
  private readonly scratchSize = new THREE.Vector2()
  private readonly scratchView = new THREE.Vector3()
  private readonly scratchExtent = new THREE.Vector3()

  constructor(canvas: HTMLCanvasElement, options: ViewerOptions = {}) {
    this.canvas = canvas
    this.maxPixelRatio = Math.min(Math.max(options.maxPixelRatio ?? 2, 0.5), 2)
    this.gridVisible = options.grid ?? true
    this.shadowVisible = options.shadow ?? true

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: options.antialias ?? true,
      alpha: true,
      powerPreference: 'high-performance'
    })
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.setClearColor(0x000000, 0)
    this.textures = new ModeTextureSet(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()))

    const background = options.background === undefined ? DEFAULT_BACKGROUND : options.background
    this.background = background === null ? null : new THREE.Color(background)
    this.scene.background = this.background
    this.environmentIntensity = Math.max(0, options.environmentIntensity ?? 1)
    this.scene.environmentIntensity = this.environmentIntensity * STUDIO_INTENSITY
    this.scene.environmentRotation.y = options.environmentRotation ?? 0
    this.environment = createStudioEnvironment(this.renderer)
    this.scene.environment = this.environment.texture

    this.camera = new THREE.PerspectiveCamera(options.fov ?? 35, 1, 0.01, 200)
    this.camera.layers.enable(HELPER_LAYER)
    this.captureCamera = new THREE.PerspectiveCamera(this.camera.fov, 1, 0.01, 200)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.autoRotateSpeed = 2.4
    this.controls.addEventListener('change', this.onControlsChange)
    this.controls.addEventListener('start', this.onControlsStart)
    this.controls.addEventListener('end', this.onControlsEnd)

    this.grid.setVisible(this.gridVisible)
    this.shadow.setVisible(this.shadowVisible)
    this.scene.add(this.grid.mesh, this.shadow.group)

    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
    this.resizeObserver = new ResizeObserver(this.onResize)
    this.resizeObserver.observe(canvas)
    this.watchPixelRatio()
    this.documentVisible = canvas.ownerDocument.visibilityState !== 'hidden'
    canvas.ownerDocument.addEventListener('visibilitychange', this.onVisibilityChange)
    this.intersectionObserver = new IntersectionObserver(this.onIntersection)
    this.intersectionObserver.observe(canvas)
    window.addEventListener('resize', this.onWindowResize)

    this.applySize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height)
    this.placeHelpers()
    this.frame('threeQuarter')
    this.invalidate()
  }

  // events

  on<K extends keyof ViewerEventMap>(type: K, listener: Listener<K>): () => void {
    const existing = this.listeners[type] as Set<Listener<K>> | undefined
    const set = existing ?? new Set<Listener<K>>()
    if (!existing) (this.listeners as Record<string, unknown>)[type] = set
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  private emit<K extends keyof ViewerEventMap>(type: K, payload: ViewerEventMap[K]): void {
    const set = this.listeners[type] as Set<Listener<K>> | undefined
    if (!set) return
    for (const listener of [...set]) listener(payload)
  }

  // loading

  /** The previous model stays until the new one is ready. A newer `load()` or `unload()` rejects with `aborted`. */
  async load(source: ModelSource, options: LoadOptions = {}): Promise<ModelStats> {
    if (this.disposed) throw new ViewerError('disposed', { zh: '查看器已关闭', en: 'The viewer was closed', ja: 'ビューアーが閉じられました' })
    if (options.signal?.aborted) throw new ViewerError('aborted', { zh: '模型加载已取消', en: 'Model loading was canceled', ja: 'モデルの読み込みをキャンセルしました' })
    this.loadController?.abort()
    const controller = new AbortController()
    this.loadController = controller
    const token = ++this.loadToken
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
    this.wantFaceSmoothing = options.faceSmoothing === true
    try {
      const loaded = await loadModel(source, this.renderer, {
        ...options,
        signal,
        onProgress: (progress) => {
          if (token !== this.loadToken) return
          options.onProgress?.(progress)
        }
      })
      if (token !== this.loadToken || this.disposed) {
        disposeObjectTree(loaded.root)
        throw new ViewerError('aborted', { zh: '模型加载已取消', en: 'Model loading was canceled', ja: 'モデルの読み込みをキャンセルしました' })
      }
      return this.setModel(loaded, source)
    } finally {
      if (this.loadController === controller) this.loadController = null
    }
  }

  unload(): void {
    this.loadController?.abort()
    this.loadController = null
    this.loadToken++
    if (!this.model) return
    this.clearModel()
    this.shadow.clear()
    this.invalidate()
  }

  get stats(): ModelStats | null {
    return this.modelStats
  }

  get hasModel(): boolean {
    return this.model !== null
  }

  private setModel(loaded: LoadedModel, source: ModelSource): ModelStats {
    const again = this.model !== null && this.source === source
    const clip = this.action?.getClip()
    if (!again) this.resume = null
    else if (clip !== undefined) {
      const designed = isDesignedClip(clip)
      this.resume = { ...this.getAnimationState(), designed, index: this.clipsOf(designed).indexOf(clip) }
    }
    this.clearModel()
    this.source = source
    const model = new ModelInstance(loaded, this.textures.forModel(loaded.format === 'fbx' || loaded.format === 'obj'))
    this.model = model
    this.scene.add(model.root)

    if (model.animations.length > 0) this.mixer = new THREE.AnimationMixer(model.root)
    // before anything poses the bones
    this.rest = captureRestSkeleton(model.root)
    model.colliders.setVisible(this.collidersVisible)
    model.modes.setFlatShading(this.flatShading)
    model.modes.setMode(this.renderMode)
    if (this.skeletonVisible) this.buildSkeletonHelper()

    if (!model.computeBounds(this.bounds)) this.bounds.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))
    this.modelStats = model.computeStats(this.bounds)
    // after the stats, which would count the helper bone
    this.skirt = SkirtUpright.attach(model.root, this.skirtPolicy)
    if (this.wantFaceSmoothing) smoothModelFaces(model.root)
    this.applyWireState()
    this.placeHelpers()
    this.shadowDirty = true
    if (!again) this.frame('threeQuarter')
    this.resumeClip()
    this.invalidate()
    this.emit('load', this.modelStats)
    return this.modelStats
  }

  private clearModel(): void {
    const model = this.model
    if (!model) return
    this.playing = false
    this.action = null
    this.previewAction = null
    this.rest = null
    this.clipIndex = -1
    this.skirt?.dispose()
    this.skirt = null
    if (this.mixer) {
      this.mixer.stopAllAction()
      this.mixer.uncacheRoot(model.root)
      this.mixer = null
    }
    this.removeSkeletonHelper()
    this.endPaint()
    this.partEditor?.detach()
    this.triangleWire?.dispose()
    this.triangleWire = null
    this.polygonWire?.dispose()
    this.polygonWire = null
    this.triangleWireLength = 0
    model.dispose(this.textures.owned())
    this.model = null
    this.modelStats = null
    this.framingPoints = null
  }

  // scene

  setBackground(color: BackgroundColor): void {
    this.background = color === null ? null : new THREE.Color(color)
    this.scene.background = this.background
    this.invalidate()
  }

  /** 1 = studio default, 0 = unlit (PBR surfaces go black), 2 = twice as bright. */
  setEnvironmentIntensity(intensity: number): void {
    this.environmentIntensity = Math.max(0, intensity)
    this.scene.environmentIntensity = this.environmentIntensity * STUDIO_INTENSITY
    this.invalidate()
  }

  /** Radians around the vertical axis. */
  setEnvironmentRotation(radians: number): void {
    this.scene.environmentRotation.y = radians
    this.invalidate()
  }

  setGridVisible(visible: boolean): void {
    this.gridVisible = visible
    this.grid.setVisible(visible)
    this.invalidate()
  }

  setShadowVisible(visible: boolean): void {
    this.shadowVisible = visible
    this.shadow.setVisible(visible)
    if (visible) this.shadowDirty = true
    this.invalidate()
  }

  /** `speed` in OrbitControls units (2 = one turn per 30 s). */
  setAutoRotate(enabled: boolean, speed?: number): void {
    this.autoRotate = enabled
    this.controls.autoRotate = enabled && this.paintSession === null
    if (speed !== undefined) this.controls.autoRotateSpeed = speed
    this.invalidate()
  }

  fitToBounds(): void {
    this.scratchDirection.copy(this.camera.position).sub(this.controls.target)
    if (this.scratchDirection.lengthSq() < 1e-12) viewDirection('threeQuarter', this.scratchDirection)
    this.frameDirection(this.scratchDirection)
  }

  resetView(): void {
    this.frame('threeQuarter')
  }

  setView(preset: ViewPreset): void {
    this.frame(preset)
  }

  private frame(preset: ViewPreset): void {
    this.frameDirection(viewDirection(preset, this.scratchDirection))
  }

  private frameDirection(direction: THREE.Vector3): void {
    this.autoFramed = true
    // vertices give a tighter distance than the box corners; the camera looks at the box centre
    const points = this.getFramingPoints()
    const box = this.framingBounds(points)
    frameView(this.camera, box, direction, { points, padding: VIEW_PADDING })
    box.getCenter(this.controls.target)
    const radius = Math.max(box.min.distanceTo(box.max) / 2, 1e-6)
    this.controls.minDistance = radius * 0.05
    this.controls.maxDistance = radius * 40
    this.controls.update()
    this.invalidate()
  }

  private framingBounds(points: Float32Array | undefined): THREE.Box3 {
    if (this.model?.deforms && points && boundsOfPoints(points, this.poseBounds)) return this.poseBounds
    return this.bounds
  }

  private getFramingPoints(): Float32Array | undefined {
    if (!this.model) return undefined
    return (this.framingPoints ??= this.model.collectFramingPoints())
  }

  private placeHelpers(): void {
    const radius = Math.max(this.bounds.min.distanceTo(this.bounds.max) / 2, 1e-6)
    this.grid.place(this.bounds.getCenter(this.scratchCenter), this.bounds.min.y, radius)
    this.shadow.place(this.bounds)
  }

  // render modes and toggles

  setRenderMode(mode: RenderMode): void {
    this.renderMode = mode
    this.model?.modes.setMode(mode)
    this.triangleWire?.material.color.set(wireColor(mode))
    this.polygonWire?.material.color.set(wireColor(mode))
    this.invalidate()
  }

  setWireframe(enabled: boolean): void {
    this.wireframe = enabled
    this.applyWireState()
    this.invalidate()
  }

  setPolygonWireframe(enabled: boolean): void {
    this.polygonWireframe = enabled
    this.applyWireState()
    this.invalidate()
  }

  get hasPolygonTopology(): boolean {
    const data = this.model?.fbxPolygons
    return !!data && data.meshes.length > 0
  }

  /** Applies to the next load. */
  setSkirtPolicy(policy: SkirtPolicy): void {
    this.skirtPolicy = policy
  }

  setFlatShading(enabled: boolean): void {
    this.flatShading = enabled
    this.model?.modes.setFlatShading(enabled)
    this.invalidate()
  }

  private applyWireState(): void {
    const model = this.model
    if (!model) return
    if (this.wireframe && !this.triangleWire) {
      this.triangleWire = new TriangleWireOverlay(model.modes.meshes, wireColor(this.renderMode), WIRE_OPACITY)
    }
    if (this.wireframe && this.triangleWireLength === 0) this.triangleWireLength = totalWireLength(model.modes.meshes, model.root)
    this.triangleWire?.setVisible(this.wireframe)
    if (this.polygonWireframe && !this.polygonWire && model.fbxPolygons && model.fbxPolygons.meshes.length > 0) {
      this.polygonWire = new PolygonWireOverlay(model.modes.meshes, model.fbxPolygons, wireColor(this.renderMode), POLYGON_WIRE_OPACITY)
    }
    this.polygonWire?.setVisible(this.polygonWireframe)
    this.polygonWire?.setSkinnedVisible(this.action === null)
    model.modes.setFillOffset(this.wireframe || (this.polygonWireframe && this.polygonWire !== null))
  }

  private updateWireOpacity(): void {
    const triangles = this.wireframe ? this.triangleWire : null
    const polygons = this.polygonWireframe ? this.polygonWire : null
    if (!triangles && !polygons) return
    const view = this.scratchView.copy(this.camera.position).sub(this.controls.target)
    const distance = Math.max(view.length(), 1e-9)
    view.divideScalar(distance)
    const pixelsPerMetre = this.canvas.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * distance)
    // bounding box area seen from the camera: parallel projection of its three visible faces
    const size = this.bounds.getSize(this.scratchExtent)
    const area = (size.x * size.y * Math.abs(view.z) + size.y * size.z * Math.abs(view.x) + size.x * size.z * Math.abs(view.y)) * pixelsPerMetre * pixelsPerMetre
    if (triangles) triangles.material.opacity = wireOpacity(WIRE_OPACITY, this.triangleWireLength * pixelsPerMetre, area)
    if (polygons) polygons.material.opacity = wireOpacity(POLYGON_WIRE_OPACITY, polygons.totalEdgeLength * pixelsPerMetre, area)
  }

  // LOD and colliders

  setLod(level: number | 'auto'): void {
    if (!this.model || this.paintSession !== null) return
    this.model.lods.set(level)
    this.framingPoints = null
    this.shadowDirty = true
    if (this.triangleWireLength !== 0) this.triangleWireLength = totalWireLength(this.model.modes.meshes, this.model.root)
    this.invalidate()
  }

  showColliders(visible: boolean): void {
    this.collidersVisible = visible
    this.model?.colliders.setVisible(visible)
    this.invalidate()
  }

  // skeleton and animation

  showSkeleton(visible: boolean): void {
    this.skeletonVisible = visible
    if (visible) this.buildSkeletonHelper()
    else this.removeSkeletonHelper()
    this.invalidate()
  }

  private buildSkeletonHelper(): void {
    if (this.skeletonOverlay || !this.model) return
    const overlay = new SkeletonOverlay(this.model.root, this.renderer.getPixelRatio())
    if (overlay.boneCount === 0) {
      overlay.dispose()
      return
    }
    this.skeletonOverlay = overlay
    this.scene.add(overlay.group) // after the model, whose bones update first
  }

  private removeSkeletonHelper(): void {
    this.skeletonOverlay?.dispose()
    this.skeletonOverlay = null
  }

  listAnimations(): AnimationInfo[] {
    return this.modelStats?.animations.map((a) => ({ ...a })) ?? []
  }

  get restSkeleton(): RestSkeleton | null {
    return this.rest
  }

  /** Replaces the designed clips. They go first: a name shared with a file clip resolves to them. */
  addAnimations(clips: readonly THREE.AnimationClip[]): void {
    const model = this.model
    if (!model) return
    const current = this.action?.getClip() ?? null
    const kept = model.animations.filter((clip) => !isDesignedClip(clip))
    if (this.mixer) for (const clip of model.animations) if (isDesignedClip(clip) && !clips.includes(clip)) this.mixer.uncacheClip(clip)
    model.animations.splice(0, model.animations.length, ...clips, ...kept)
    if (model.animations.length > 0 && !this.mixer) this.mixer = new THREE.AnimationMixer(model.root)
    if (current !== null) {
      const index = model.animations.indexOf(current)
      if (index < 0) this.stop()
      else this.clipIndex = index
    }
    if (this.modelStats) {
      this.modelStats = { ...this.modelStats, animations: model.animations.map((clip, index) => ({ index, name: clip.name || `Animation ${index + 1}`, duration: clip.duration, designed: isDesignedClip(clip) })) }
      this.emit('animations', this.listAnimations())
    }
    this.emit('animation', this.getAnimationState())
    this.resumeClip()
    this.resume = null
    this.invalidate()
  }

  private clipsOf(designed: boolean): THREE.AnimationClip[] {
    return this.model?.animations.filter((clip) => isDesignedClip(clip) === designed) ?? []
  }

  private resumeClip(): void {
    const resume = this.resume
    const clip = resume === null ? undefined : this.clipsOf(resume.designed)[resume.index]
    if (resume === null || clip === undefined) return
    this.selectClip(this.model?.animations.indexOf(clip), false)
    this.seek(resume.time)
    if (resume.playing) this.play()
  }

  previewClip(clip: THREE.AnimationClip | null): void {
    // the paint surface was captured in a fixed pose
    if (this.paintSession !== null) return
    this.resume = null
    const model = this.model
    if (!model) return
    if (!this.mixer) this.mixer = new THREE.AnimationMixer(model.root)
    if (this.previewAction) {
      const old = this.previewAction.getClip()
      this.previewAction.stop()
      this.mixer.uncacheClip(old)
      this.previewAction = null
    }
    this.mixer.stopAllAction()
    this.action = null
    this.clipIndex = -1
    if (clip === null) {
      this.playing = false
      this.skirt?.update()
      this.polygonWire?.setSkinnedVisible(true)
      this.afterPoseChange()
      this.emit('animation', this.getAnimationState())
      return
    }
    const action = this.mixer.clipAction(clip)
    action.setLoop(THREE.LoopRepeat, Infinity)
    action.reset().play()
    this.previewAction = action
    this.playing = true
    this.polygonWire?.setSkinnedVisible(false)
    this.emit('animation', { index: -1, name: clip.name, time: 0, duration: clip.duration, playing: true, speed: this.speed })
    this.invalidate()
  }

  /** Without an argument: resume the current clip or start the first one. With one: start that clip. */
  play(clip?: number | string): void {
    if (this.paintSession !== null) return
    if (!this.selectClip(clip, clip !== undefined)) return
    // a one-shot stays clamped at its end: restart it, or go on from where the scrubber put it
    const action = this.action
    if (action !== null && action.loop === THREE.LoopOnce) {
      if (action.time >= action.getClip().duration - 1e-4) action.reset().play()
      else action.paused = false
    }
    this.playing = true
    this.emit('animation', this.getAnimationState())
    this.invalidate()
  }

  pause(): void {
    if (!this.playing) return
    this.playing = false
    this.emit('animation', this.getAnimationState())
  }

  stop(): void {
    this.resume = null
    if (!this.mixer) return
    this.playing = false
    this.mixer.stopAllAction()
    this.previewAction = null
    this.skirt?.update()
    this.action = null
    this.clipIndex = -1
    this.polygonWire?.setSkinnedVisible(true)
    this.afterPoseChange()
    this.emit('animation', this.getAnimationState())
  }

  seek(seconds: number): void {
    if (this.paintSession !== null) return
    if (!this.selectClip(undefined, false) || !this.action || !this.mixer) return
    const duration = this.action.getClip().duration
    this.action.time = THREE.MathUtils.clamp(seconds, 0, duration)
    this.mixer.update(0)
    this.skirt?.update()
    this.afterPoseChange()
    this.emit('animation', this.getAnimationState())
  }

  /** 1 = real time, negative plays backwards. */
  setSpeed(speed: number): void {
    this.speed = speed
    this.emit('animation', this.getAnimationState())
  }

  getAnimationState(): AnimationState {
    const clip = this.action?.getClip()
    return {
      index: this.clipIndex,
      name: clip ? clip.name || `Animation ${this.clipIndex + 1}` : null,
      time: this.action?.time ?? 0,
      duration: clip?.duration ?? 0,
      playing: this.playing,
      speed: this.speed
    }
  }

  private selectClip(clip: number | string | undefined, restart: boolean): boolean {
    this.resume = null
    const model = this.model
    if (!model || !this.mixer || model.animations.length === 0) return false
    let index = this.clipIndex >= 0 ? this.clipIndex : 0
    if (typeof clip === 'number') index = clip
    else if (typeof clip === 'string') index = model.animations.findIndex((c) => c.name === clip)
    const target = model.animations[index]
    if (!target) return false
    if (index !== this.clipIndex || !this.action) {
      this.mixer.stopAllAction()
      this.previewAction = null
      this.action = this.mixer.clipAction(target)
      // clips marked as one-shot hold their last frame, clips without a mark repeat
      const once = explicitLoop(target) === false
      this.action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity)
      this.action.clampWhenFinished = once
      this.action.play()
      this.clipIndex = index
      this.polygonWire?.setSkinnedVisible(false)
    } else if (restart) {
      this.action.reset().play()
    }
    return true
  }

  private afterPoseChange(): void {
    this.framingPoints = null
    this.shadowDirty = true
    this.invalidate()
  }

  // capture

  /**
   * The current view as PNG with a transparent background. Drawn to the canvas: three applies tone mapping and the
   * sRGB transfer only there.
   */
  async capture(width: number, height: number): Promise<Blob> {
    if (this.disposed) throw new ViewerError('disposed', { zh: '查看器已关闭', en: 'The viewer was closed', ja: 'ビューアーが閉じられました' })
    if (this.contextLost) throw new ViewerError('context', { zh: '3D 渲染环境已丢失，无法截图', en: 'Could not take a screenshot: the 3D rendering context was lost', ja: '3D レンダリング環境が失われたため、スクリーンショットを撮れません' })
    const target = new OffscreenCanvas(width, height)
    const ctx = target.getContext('2d')
    if (!ctx) throw new ViewerError('context', { zh: '无法创建 2D 画布', en: 'Could not create a 2D canvas', ja: '2D キャンバスを作成できませんでした' })

    const renderer = this.renderer
    const previousRatio = renderer.getPixelRatio()
    renderer.getSize(this.scratchSize)
    const previousWidth = this.scratchSize.x
    const previousHeight = this.scratchSize.y
    const previousBackground = this.scene.background
    try {
      if (this.shadowDirty) this.updateShadow()
      renderer.setPixelRatio(1)
      renderer.setSize(width, height, false)
      const camera = this.captureCamera
      camera.fov = this.camera.fov
      camera.aspect = width / height
      camera.position.copy(this.camera.position)
      camera.quaternion.copy(this.camera.quaternion)
      camera.near = this.camera.near
      camera.far = this.camera.far
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      this.scene.background = null
      renderer.render(this.scene, camera)
      ctx.drawImage(renderer.domElement, 0, 0, width, height) // same task as render(): the drawing buffer is valid
    } finally {
      this.scene.background = previousBackground
      renderer.setPixelRatio(previousRatio)
      renderer.setSize(previousWidth, previousHeight, false)
      this.renderNow()
    }
    return target.convertToBlob({ type: 'image/png' })
  }

  // parts

  /** 组装台: part holders by part id. Position in model units, uniform scale, yaw · pitch · roll in degrees. */
  listPartNodes(): PartNodeTransform[] {
    if (this.model === null) return []
    const out: PartNodeTransform[] = []
    for (const child of this.partHolders()) {
      if (child.name === '') continue
      const q = child.quaternion
      const turn = quaternionTurn([q.x, q.y, q.z, q.w], true)
      const extras = (child.userData ?? {}) as { partVersionId?: unknown; partSha256?: unknown }
      out.push({
        name: child.name,
        position: [child.position.x, child.position.y, child.position.z],
        scale: child.scale.x,
        yawDegrees: turn.yaw,
        pitchDegrees: turn.pitch,
        rollDegrees: turn.roll,
        sourceVersionId: typeof extras.partVersionId === 'string' ? extras.partVersionId : null,
        sourceSha256: typeof extras.partSha256 === 'string' ? extras.partSha256 : null,
        quaternion: [q.x, q.y, q.z, q.w]
      })
    }
    return out
  }

  /** Children of the first node that has several; the loader wraps the glTF scene ('assembled') in a group. */
  private partHolders(): THREE.Object3D[] {
    return this.partHolderParent()?.children ?? []
  }

  private partHolderParent(): THREE.Object3D | null {
    if (this.model === null) return null
    let node: THREE.Object3D = this.model.root
    for (let depth = 0; depth < 4 && node.children.length === 1; depth++) node = node.children[0]!
    return node
  }

  assemblyScene(): AssemblyScene | null {
    const parent = this.partHolderParent()
    if (parent === null) return null
    const extras = (parent.userData ?? {}) as { assemblyFrame?: unknown; baseVersionId?: unknown; baseSha256?: unknown }
    return {
      frame: typeof extras.assemblyFrame === 'number' ? extras.assemblyFrame : null,
      baseVersionId: typeof extras.baseVersionId === 'string' ? extras.baseVersionId : null,
      baseSha256: typeof extras.baseSha256 === 'string' ? extras.baseSha256 : null
    }
  }

  /** 头发与头的配合: visible face and showing scalp with the `cover` parts in place. null without a `head` part. */
  checkPartCover(head: string, cover: readonly string[], region: FaceRegion): CoverCheckResult | null {
    if (this.model === null || this.disposed) return null
    const result = runCoverCheck(this.renderer, this.partHolders(), head, cover, region)
    this.invalidate()
    return result
  }

  setPartTransform(name: string, transform: Omit<PartNodeTransform, 'name'>): boolean {
    const node = this.partHolders().find((child) => child.name === name)
    if (node === undefined) return false
    node.position.set(transform.position[0], transform.position[1], transform.position[2])
    node.scale.setScalar(transform.scale)
    const q = exactRotation(transform)
    node.quaternion.set(q[0], q[1], q[2], q[3])
    node.updateMatrixWorld(true)
    this.framingPoints = null
    this.shadowDirty = true
    this.partEditor?.refresh()
    this.invalidate()
    return true
  }

  // 组装台: select a part holder by clicking it, move / turn / scale it with a gizmo (partEditor.ts)

  setPartEditing(enabled: boolean): void {
    if (this.disposed) return
    if (enabled) {
      this.partEditor ??= new PartEditor({
        scene: this.scene,
        camera: this.camera,
        canvas: this.canvas,
        renderer: this.renderer,
        controls: this.controls,
        holders: () => this.partHolders(),
        invalidate: () => this.invalidate(),
        onSelect: (selection) => this.emit('partSelect', selection),
        onEdit: (event) => {
          if (event.final) {
            this.framingPoints = null
            this.shadowDirty = true
          }
          this.emit('partEdit', event)
        }
      })
      this.partEditor.setEnabled(true)
    } else this.partEditor?.setEnabled(false)
  }

  // 局部修色: brushes on the model's base-colour pictures (paint/session.ts)

  /** `index` = glTF image. The model takes its rest pose; a running session ends without saving. */
  startPaint(images: readonly PaintImageInput[]): PaintSession | null {
    if (this.disposed || this.model === null) return null
    this.endPaint()
    this.stop()
    this.controls.autoRotate = false
    const model = this.model
    // PaintSurface captures the most detailed geometry, so show LOD0 during the session
    this.paintPreviousLod = model.lods.level
    this.setLod('auto')
    model.root.updateMatrixWorld(true)
    try {
      this.paintSession = new PaintSession(
        {
          camera: this.camera,
          canvas: this.canvas,
          renderer: this.renderer,
          controls: this.controls,
          meshes: model.modes.meshes.map((mesh, i) => ({ mesh, material: model.modes.originals[i] as THREE.Material | THREE.Material[], hidden: model.lods.isLowerLod(mesh) })),
          swapMap: (from, to) => model.modes.swapMap(from, to),
          invalidate: () => this.invalidate()
        },
        images
      )
    } catch (error) {
      this.endPaint()
      throw error
    }
    this.emit('animation', this.getAnimationState())
    return this.paintSession
  }

  endPaint(): void {
    const hadSession = this.paintSession !== null
    this.paintSession?.dispose()
    this.paintSession = null
    this.controls.autoRotate = this.autoRotate
    if (this.paintPreviousLod !== null) {
      this.setLod(this.paintPreviousLod)
      this.paintPreviousLod = null
    }
    if (hadSession) this.emit('animation', this.getAnimationState())
  }

  get painting(): PaintSession | null {
    return this.paintSession
  }

  setPartVisible(name: string, visible: boolean): boolean {
    const node = this.partHolders().find((child) => child.name === name)
    if (node === undefined) return false
    node.visible = visible
    this.shadowDirty = true
    if (!visible) this.partEditor?.deselect(name)
    this.partEditor?.refresh()
    this.invalidate()
    return true
  }

  selectPart(name: string | null): void {
    this.partEditor?.select(name)
  }

  selectParts(names: readonly string[], active?: string | null): void {
    this.partEditor?.setSelection(names, active)
  }

  togglePart(name: string): void {
    this.partEditor?.toggle(name)
  }

  setPartSnapping(enabled: boolean): void {
    this.partEditor?.setSnapping(enabled)
  }

  listPartBounds(): PartBoundsInfo[] {
    return this.partEditor?.partBounds() ?? []
  }

  setPartGizmoMode(mode: GizmoMode): void {
    this.partEditor?.setMode(mode)
  }

  focusSelectedPart(): boolean {
    const box = this.partEditor?.selectedBounds(this.scratchBox) ?? null
    if (box === null) return false
    this.autoFramed = false
    const direction = this.scratchDirection.copy(this.camera.position).sub(this.controls.target)
    frameView(this.camera, box, direction, { padding: VIEW_PADDING })
    box.getCenter(this.controls.target)
    this.controls.update()
    this.invalidate()
    return true
  }

  /** Cheap. While the canvas is out of sight the frame is drawn once it is back. */
  invalidate(): void {
    this.needsRender = true
    this.requestFrame()
  }

  private get presentable(): boolean {
    return this.cssWidth > 0 && this.cssHeight > 0 && this.documentVisible && this.inViewport
  }

  private requestFrame(): void {
    if (this.frameHandle === 0 && !this.disposed && !this.contextLost && this.presentable) this.frameHandle = requestAnimationFrame(this.tick)
  }

  private wake(): void {
    if (!this.presentable) return
    this.lastFrameTime = 0 // the time out of sight is not played back
    this.invalidate()
  }

  private settle(): void {
    this.settleUntil = performance.now() + RESIZE_SETTLE_MS
    this.requestFrame()
  }

  renderNow(): void {
    if (this.disposed || this.contextLost || this.cssWidth === 0 || this.cssHeight === 0) return
    this.needsRender = false
    if (this.shadowDirty) this.updateShadow()
    this.updateWireOpacity()
    this.renderer.render(this.scene, this.camera)
  }

  private readonly tick = (now: number): void => {
    this.frameHandle = 0
    if (this.disposed || this.contextLost) return
    // out of sight or without a size: no further frames until `wake()`
    if (!this.presentable) {
      this.lastFrameTime = 0
      return
    }
    const delta = this.lastFrameTime === 0 ? 0 : Math.min((now - this.lastFrameTime) / 1000, 0.1)
    this.lastFrameTime = now
    let active = false

    if (this.playing && this.mixer) {
      this.mixer.update(delta * this.speed)
      this.skirt?.update()
      this.framingPoints = null
      this.needsRender = true
      this.shadowDirty = this.shadowVisible
      active = true
      if (this.action !== null && this.action.loop === THREE.LoopOnce && this.action.paused) {
        this.playing = false
        this.emit('animation', this.getAnimationState())
      }
    }
    // `update` returns false below its change threshold, so damping can still be running
    if (this.controls.update(delta)) {
      active = true
      this.coastFrames = COAST_FRAMES
    } else if (this.coastFrames > 0) {
      this.coastFrames--
      active = true
      if (this.coastFrames === 0) this.needsRender = true
    }
    if (this.controls.autoRotate) active = true
    if (performance.now() < this.settleUntil) {
      this.needsRender = true
      active = true
    }

    if (this.needsRender) this.renderNow()
    if (this.frameHandle === 0) {
      if (active || this.needsRender) this.frameHandle = requestAnimationFrame(this.tick)
      else this.lastFrameTime = 0
    }
  }

  private readonly onControlsChange = (): void => {
    this.invalidate()
  }

  private readonly onControlsStart = (): void => {
    this.autoFramed = false
    this.coastFrames = COAST_FRAMES
    this.invalidate()
  }

  private readonly onControlsEnd = (): void => {
    this.coastFrames = COAST_FRAMES
    this.invalidate()
  }

  private updateShadow(): void {
    this.shadowDirty = false
    const model = this.model
    if (!model || !this.shadowVisible) return
    this.shadow.update(this.renderer, model.root, this.swapShadowMaterial)
  }

  private readonly swapShadowMaterial = (material: THREE.Material | null): void => {
    this.model?.modes.override(material)
  }

  // size, pixel ratio, context loss

  private readonly onResize = (entries: ResizeObserverEntry[]): void => {
    const entry = entries[entries.length - 1]
    if (!entry) return
    const { width, height } = entry.contentRect
    // the resize cleared the canvas: draw before the browser paints
    if (this.applySize(width, height)) {
      this.renderNow()
      this.settle()
    }
  }

  private readonly onWindowResize = (): void => {
    this.settle()
  }

  private readonly onVisibilityChange = (): void => {
    const visible = this.canvas.ownerDocument.visibilityState !== 'hidden'
    if (visible === this.documentVisible) return
    this.documentVisible = visible
    if (visible) this.wake()
  }

  private readonly onIntersection = (entries: IntersectionObserverEntry[]): void => {
    const entry = entries[entries.length - 1]
    if (!entry || entry.isIntersecting === this.inViewport) return
    this.inViewport = entry.isIntersecting
    if (this.inViewport) this.wake()
  }

  private applySize(width: number, height: number): boolean {
    const w = Math.max(0, Math.floor(width))
    const h = Math.max(0, Math.floor(height))
    const ratio = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio)
    if (w === this.cssWidth && h === this.cssHeight && ratio === this.renderer.getPixelRatio()) return false
    this.cssWidth = w
    this.cssHeight = h
    if (w === 0 || h === 0) return false
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.autoFramed) this.fitToBounds()
    return true
  }

  private watchPixelRatio(): void {
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange)
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    this.dprQuery.addEventListener('change', this.onPixelRatioChange)
  }

  private readonly onPixelRatioChange = (): void => {
    if (this.disposed) return
    this.watchPixelRatio()
    if (this.applySize(this.cssWidth, this.cssHeight)) {
      this.renderNow()
      this.settle()
    }
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault() // allows the browser to restore the context
    this.contextLost = true
    if (this.frameHandle !== 0) cancelAnimationFrame(this.frameHandle)
    this.frameHandle = 0
    this.forgetGpuObjects()
    this.emit('contextlost', undefined)
  }

  /** Called while the context is lost: after the restore each delete of a stale object logs INVALID_OPERATION. */
  private forgetGpuObjects(): void {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (mesh.geometry) geometries.add(mesh.geometry)
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) for (const m of material) materials.add(m)
      else if (material) materials.add(material)
      const skinned = object as THREE.SkinnedMesh
      if (skinned.isSkinnedMesh) skinned.skeleton.dispose()
      // just the event: `dispose()` drops the CPU-side instance data too
      if (ownsGpuResources(object)) object.dispatchEvent({ type: 'dispose' })
    })
    if (this.model) for (const m of this.model.modes.allMaterials()) materials.add(m)
    for (const m of materials) collectMaterialTextures(m, textures)
    for (const t of this.textures.owned()) textures.add(t)
    for (const g of geometries) g.dispose()
    for (const m of materials) m.dispose()
    for (const t of textures) t.dispose()
    this.shadow.releaseGpu()
    this.environment?.dispose()
    this.environment = null
    this.scene.environment = null
  }

  private readonly onContextRestored = (): void => {
    if (this.disposed) return
    this.contextLost = false
    // three uploads geometries, textures and programs again, but render targets come back empty
    this.environment?.dispose()
    this.environment = createStudioEnvironment(this.renderer)
    this.scene.environment = this.environment.texture
    this.shadowDirty = true
    this.lastFrameTime = 0
    this.emit('contextrestored', undefined)
    this.invalidate()
  }

  get isContextLost(): boolean {
    return this.contextLost
  }

  // disposal

  get isDisposed(): boolean {
    return this.disposed
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.loadController?.abort()
    this.loadController = null
    this.loadToken++
    if (this.frameHandle !== 0) cancelAnimationFrame(this.frameHandle)
    this.frameHandle = 0
    this.partEditor?.dispose()
    this.partEditor = null
    this.resizeObserver.disconnect()
    this.intersectionObserver.disconnect()
    this.canvas.ownerDocument.removeEventListener('visibilitychange', this.onVisibilityChange)
    window.removeEventListener('resize', this.onWindowResize)
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange)
    this.dprQuery = null
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.controls.removeEventListener('change', this.onControlsChange)
    this.controls.removeEventListener('start', this.onControlsStart)
    this.controls.removeEventListener('end', this.onControlsEnd)
    this.controls.dispose()

    this.clearModel()
    this.scene.remove(this.grid.mesh, this.shadow.group)
    this.grid.dispose()
    this.shadow.dispose()
    this.textures.dispose()
    this.scene.environment = null
    this.environment?.dispose()
    this.environment = null
    for (const key of Object.keys(this.listeners)) delete (this.listeners as Record<string, unknown>)[key]

    this.renderer.dispose()
    if (!this.contextLost) this.renderer.forceContextLoss()
    // a canvas without a context is composited as a blank rectangle
    this.canvas.style.visibility = 'hidden'
  }
}
