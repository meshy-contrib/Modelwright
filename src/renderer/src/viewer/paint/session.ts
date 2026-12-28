// 局部修色: one editing session on the model in the viewer, with brushes, strokes and undo / redo.
//   修复   takes the colours around the scrubbed area (heal.ts)
//   上色   paints one colour, picked with 取色
//   还原   brings the original back

import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { DabScratch, dab } from './brush'
import type { DabSink, ViewFrame } from './brush'
import { cutoutOf, uvAttributeOf } from './cutout'
import type { DepthCutout } from './cutout'
import { DepthPass } from './depthPass'
import { ColourShares, fill, regionsOf, toLinear, toSrgb, trust } from './heal'
import { ImageLayers, TILE } from './layers'
import type { StrokeRecord } from './layers'
import { PaintSurface } from './surface'
import type { SurfaceMeshInput } from './surface'

export type PaintTool = 'heal' | 'paint' | 'erase' | 'pick' | 'navigate'

/** Straight RGBA, row 0 first. `index` is the glTF image index. */
export interface PaintImageInput {
  index: number
  width: number
  height: number
  rgba: Uint8Array
}

export type PaintNotice =
  | 'not_paintable'
  | 'shared'
  | 'too_large'
  | 'no_surroundings'
  | 'two_colours'
  | 'unchanged'
  | 'pick_narrow'

export interface PaintState {
  tool: PaintTool
  /** CSS pixels */
  radius: number
  colour: [number, number, number]
  opacity: number
  /** Share of the radius at full strength: 0 = soft, 1 = hard edge. */
  hardness: number
  canUndo: boolean
  canRedo: boolean
  dirty: boolean
  busy: boolean
  comparing: boolean
  strokes: number
  notice: PaintNotice | null
}

export interface PaintSessionDeps {
  camera: THREE.PerspectiveCamera
  canvas: HTMLCanvasElement
  renderer: THREE.WebGLRenderer
  controls: OrbitControls
  meshes: ReadonlyArray<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[]; hidden: boolean }>
  swapMap: (from: THREE.Texture, to: THREE.Texture) => void
  invalidate: () => void
}

const RING = 1.7
const NORMAL_LIMIT_COS = Math.cos((70 * Math.PI) / 180)
const HARDNESS: Record<'heal' | 'paint' | 'erase', number> = { heal: 0.7, paint: 0.7, erase: 0.8 }
const STROKE_TEXEL_CAP = 700_000
const MAX_HISTORY = 80
/** Undo memory. A step stores its tiles before and after, up to 40 MB for a wide stroke. */
const HISTORY_BYTES = 384 * 1024 * 1024
const TILE_RECORD_BYTES = TILE * TILE * 8
export const PAINT_RADIUS = { min: 3, max: 90, initial: 16 }

interface Picture {
  input: PaintImageInput
  layers: ImageLayers
  textures: Array<{ shown: THREE.DataTexture; original: THREE.Texture }>
  /** `slotOf`: slot per texel of the picture, −1 = none. The other arrays are per slot. */
  slotOf: Int32Array
  texel: Uint32Array
  position: Float32Array
  triangle: Int32Array
  count: number
  solved: Map<number, number>
}

type Listener = (state: PaintState) => void

export class PaintSession {
  private readonly surface: PaintSurface
  private readonly pictures: Picture[]
  private readonly depth: DepthPass
  private readonly scratch: DabScratch
  private readonly listeners = new Set<Listener>()
  private readonly cursor: HTMLDivElement
  private readonly savedButtons: OrbitControls['mouseButtons']
  private readonly savedZoomToCursor: boolean
  private state: PaintState = { tool: 'heal', radius: PAINT_RADIUS.initial, colour: [128, 128, 128], opacity: 1, hardness: HARDNESS.paint, canUndo: false, canRedo: false, dirty: false, busy: false, comparing: false, strokes: 0, notice: null }
  private undoList: Array<Map<number, StrokeRecord>> = []
  private redoList: Array<Map<number, StrokeRecord>> = []
  private stroke: { pointer: number; touched: Set<number>; lastX: number; lastY: number; texels: number; tool: 'heal' | 'paint' | 'erase'; first: { image: number; texel: number } | null; overPaint: boolean } | null = null
  private readonly regionCell: number
  private spaceHeld = false
  private solveToken = 0
  private saving = false
  private disposed = false
  private emitQueued = false
  private pointerInside = false
  private dabImage: number[] = []
  private dabTexel: number[] = []
  private dabWeight: number[] = []
  private ringImage: number[] = []
  private ringTexel: number[] = []
  private lastFill: [number, number, number] | null = null

  constructor(
    private readonly deps: PaintSessionDeps,
    images: readonly PaintImageInput[]
  ) {
    const inputs: SurfaceMeshInput[] = []
    const cutouts: DepthCutout[] = []
    let firstTriangle = 0
    const originals: Array<Set<THREE.Texture>> = images.map(() => new Set<THREE.Texture>())
    const vertex = new THREE.Vector3()
    for (const { mesh, material, hidden } of deps.meshes) {
      if (hidden || !mesh.visible) continue
      const geometry = mesh.geometry
      const positionAttribute = geometry.getAttribute('position')
      if (positionAttribute === undefined) continue
      mesh.updateWorldMatrix(true, false)
      const positions = new Float32Array(positionAttribute.count * 3)
      for (let i = 0; i < positionAttribute.count; i++) {
        mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld)
        positions[i * 3] = vertex.x
        positions[i * 3 + 1] = vertex.y
        positions[i * 3 + 2] = vertex.z
      }
      const single = Array.isArray(material) ? null : (material as THREE.Material & { map?: THREE.Texture | null })
      const map = single?.map ?? null
      const tagged = map !== null ? (map.userData as { gltfImage?: number }).gltfImage : undefined
      const slot = tagged === undefined || map === null || map.channel !== 0 ? -1 : images.findIndex((image) => image.index === tagged)
      if (slot >= 0 && map !== null) (originals[slot] as Set<THREE.Texture>).add(map)
      const uv = geometry.getAttribute('uv')
      const index = geometry.getIndex()
      // UVs may be interleaved or normalised integers, read them through the attribute
      let uvs: Float32Array | null = null
      if (uv !== undefined) {
        uvs = new Float32Array(uv.count * 2)
        for (let i = 0; i < uv.count; i++) {
          uvs[i * 2] = uv.getX(i)
          uvs[i * 2 + 1] = uv.getY(i)
        }
      }
      let indices: Uint32Array | null = null
      if (index !== null) {
        indices = new Uint32Array(index.count)
        for (let i = 0; i < index.count; i++) indices[i] = index.getX(i)
      }
      // three flips the winding for a negative determinant, the depth mesh holds world positions
      if (mesh.matrixWorld.determinant() < 0) {
        if (indices === null) indices = Uint32Array.from({ length: positionAttribute.count }, (_, i) => i)
        for (let i = 0; i + 2 < indices.length; i += 3) {
          const second = indices[i + 1] as number
          indices[i + 1] = indices[i + 2] as number
          indices[i + 2] = second
        }
      }
      inputs.push({
        positions,
        uvs,
        index: indices,
        image: slot,
        doubleSided: (Array.isArray(material) ? material : [material]).some((m) => m.side === THREE.DoubleSide)
      })
      const triangleCount = indices !== null ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9)
      const cut = single === null ? null : cutoutOf(single, geometry)
      if (cut !== null && triangleCount > 0) {
        const corner = (i: number, k: number): number => (indices !== null ? (indices[i * 3 + k] as number) : i * 3 + k)
        const perCorner = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, width: 1 | 2): Float32Array | null => {
          if (attribute === undefined) return null
          const out = new Float32Array(triangleCount * 3 * width)
          for (let i = 0; i < triangleCount; i++) {
            for (let k = 0; k < 3; k++) {
              const v = corner(i, k)
              if (width === 2) {
                out[(i * 3 + k) * 2] = attribute.getX(v)
                out[(i * 3 + k) * 2 + 1] = attribute.getY(v)
              } else out[i * 3 + k] = attribute.getW(v)
            }
          }
          return out
        }
        const textured = (texture: THREE.Texture | null): DepthCutout['map'] => {
          if (texture === null) return null
          const uv = perCorner(geometry.getAttribute(uvAttributeOf(texture)), 2)
          return uv === null ? null : { texture, uv }
        }
        cutouts.push({
          first: firstTriangle,
          count: triangleCount,
          threshold: cut.threshold,
          opacity: cut.opacity,
          map: textured(cut.map),
          alphaMap: textured(cut.alphaMap),
          cornerAlpha: cut.vertexAlpha ? perCorner(geometry.getAttribute('color'), 1) : null
        })
      }
      firstTriangle += triangleCount
    }
    this.surface = new PaintSurface(inputs, images.map((image) => ({ width: image.width, height: image.height })))
    this.scratch = new DabScratch(this.surface.triangles)
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    const corners = this.surface.position
    for (let i = 0; i < corners.length; i += 3) {
      const x = corners[i] as number, y = corners[i + 1] as number, z = corners[i + 2] as number
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    this.regionCell = corners.length === 0 ? 1 : Math.max(1e-9, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 250)
    this.depth = new DepthPass(deps.renderer, this.surface, cutouts)

    this.pictures = images.map((input, slot) => {
      const layers = new ImageLayers(input.width, input.height, input.rgba)
      const textures = [...(originals[slot] as Set<THREE.Texture>)].map((original) => {
        const shown = new THREE.DataTexture(layers.work, input.width, input.height, THREE.RGBAFormat, THREE.UnsignedByteType)
        shown.name = original.name
        shown.colorSpace = original.colorSpace
        shown.wrapS = original.wrapS
        shown.wrapT = original.wrapT
        shown.magFilter = original.magFilter
        shown.minFilter = original.minFilter
        shown.anisotropy = original.anisotropy
        shown.generateMipmaps = original.generateMipmaps
        shown.flipY = false
        shown.premultiplyAlpha = false
        shown.channel = original.channel
        shown.offset.copy(original.offset)
        shown.repeat.copy(original.repeat)
        shown.center.copy(original.center)
        shown.rotation = original.rotation
        shown.matrixAutoUpdate = original.matrixAutoUpdate
        shown.matrix.copy(original.matrix)
        shown.userData = { ...(original.userData as Record<string, unknown>) }
        shown.needsUpdate = true
        // upload it whole, partial updates need the texture on the GPU
        deps.renderer.initTexture(shown)
        deps.swapMap(original, shown)
        return { shown, original }
      })
      return { input, layers, textures, slotOf: new Int32Array(input.width * input.height).fill(-1), texel: new Uint32Array(4096), position: new Float32Array(3 * 4096), triangle: new Int32Array(4096), count: 0, solved: new Map<number, number>() }
    })

    this.savedButtons = { ...deps.controls.mouseButtons }
    this.savedZoomToCursor = deps.controls.zoomToCursor
    deps.controls.zoomToCursor = true

    this.cursor = document.createElement('div')
    Object.assign(this.cursor.style, {
      position: 'fixed',
      pointerEvents: 'none',
      borderRadius: '50%',
      border: '1.5px solid rgba(255,255,255,0.95)',
      boxShadow: '0 0 0 1px rgba(0,0,0,0.7), inset 0 0 0 1px rgba(0,0,0,0.35)',
      zIndex: '40',
      display: 'none',
      transform: 'translate(-50%, -50%)'
    } satisfies Partial<CSSStyleDeclaration>)
    document.body.appendChild(this.cursor)
    this.applyButtons()

    const canvas = deps.canvas
    canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true })
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('lostpointercapture', this.onPointerCancel)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    deps.invalidate()
  }

  // state

  on(listener: Listener): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => this.listeners.delete(listener)
  }

  get current(): PaintState {
    return this.state
  }

  private patch(next: Partial<PaintState>): void {
    this.state = { ...this.state, ...next, busy: this.saving || this.stroke !== null || (next.busy ?? this.state.busy), canUndo: !this.saving && this.undoList.length > 0, canRedo: !this.saving && this.redoList.length > 0, dirty: this.pictures.some((p) => p.layers.hasEdits), strokes: this.undoList.length }
    if (this.emitQueued) return
    this.emitQueued = true
    queueMicrotask(() => {
      this.emitQueued = false
      if (!this.disposed) for (const listener of this.listeners) listener(this.state)
    })
  }

  private get brushing(): boolean {
    return !this.saving && !this.spaceHeld && !this.state.comparing && (this.state.tool === 'heal' || this.state.tool === 'paint' || this.state.tool === 'erase' || this.state.tool === 'pick')
  }

  private applyButtons(): void {
    const controls = this.deps.controls
    if (this.brushing) controls.mouseButtons = { LEFT: -1 as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
    else controls.mouseButtons = { ...this.savedButtons }
    this.showCursor()
  }

  setTool(tool: PaintTool): void {
    if (this.saving) return
    if (this.stroke !== null) this.cancelStroke()
    this.patch({ tool, notice: null })
    this.applyButtons()
  }

  setRadius(radius: number): void {
    this.patch({ radius: Math.min(PAINT_RADIUS.max, Math.max(PAINT_RADIUS.min, Math.round(radius))) })
    this.showCursor()
  }

  setColour(colour: [number, number, number]): void {
    if (this.saving) return
    this.patch({ colour })
  }

  setOpacity(opacity: number): void {
    if (this.saving || !Number.isFinite(opacity)) return
    this.patch({ opacity: Math.min(1, Math.max(0.1, opacity)) })
  }

  setHardness(hardness: number): void {
    if (this.saving || !Number.isFinite(hardness)) return
    this.patch({ hardness: Math.min(1, Math.max(0, hardness)) })
  }

  setCompare(on: boolean): void {
    if (on === this.state.comparing) return
    if (this.stroke !== null) this.cancelStroke()
    for (const picture of this.pictures) {
      for (const { shown } of picture.textures) {
        shown.image = { data: on ? picture.layers.base : picture.layers.work, width: picture.input.width, height: picture.input.height } as unknown as typeof shown.image
        shown.clearUpdateRanges()
        shown.needsUpdate = true
      }
    }
    this.patch({ comparing: on })
    this.applyButtons()
    this.deps.invalidate()
  }

  // pointer

  private local(event: PointerEvent): { x: number; y: number; width: number; height: number } {
    const rect = this.deps.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height }
  }

  private frame(width: number, height: number): ViewFrame {
    const camera = this.deps.camera
    this.depth.update(camera, width, height)
    const viewProjection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)
    return {
      view: camera.matrixWorldInverse.elements,
      viewProjection: viewProjection.elements,
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      eye: [eye.x, eye.y, eye.z],
      pixelAtUnitDepth: (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, height),
      depth: this.depth
    }
  }

  private showCursor(event?: PointerEvent): void {
    const style = this.cursor.style
    if (event !== undefined) {
      style.left = `${event.clientX}px`
      style.top = `${event.clientY}px`
    }
    const tool = this.state.tool
    const visible = this.pointerInside && this.brushing && tool !== 'pick'
    style.display = visible ? 'block' : 'none'
    style.width = style.height = `${this.state.radius * 2}px`
    this.deps.canvas.style.cursor = !this.brushing ? '' : tool === 'pick' ? 'crosshair' : 'none'
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.disposed || event.button !== 0 || !this.brushing || this.stroke !== null) return
    const at = this.local(event)
    const frame = this.frame(at.width, at.height)
    if (this.state.tool === 'pick' || event.altKey) {
      this.pick(frame, at.x, at.y)
      return
    }
    const tool = this.state.tool as 'heal' | 'paint' | 'erase'
    // stops a pending fill, the end of this stroke starts a new one
    this.solveToken++
    this.stillCamera()
    this.stroke = { pointer: event.pointerId, touched: new Set(), lastX: at.x, lastY: at.y, texels: 0, tool, first: null, overPaint: false }
    this.lastFill = null
    this.deps.controls.enableZoom = false
    try {
      this.deps.canvas.setPointerCapture(event.pointerId)
    } catch {
      // the pointer is already gone
    }
    this.patch({ busy: true, notice: null })
    this.dabAt(frame, at.x, at.y)
    this.flush()
  }

  /** Ends the camera's glide. OrbitControls keeps it in two private fields. */
  private stillCamera(): void {
    const glide = this.deps.controls as unknown as { _sphericalDelta?: { set: (radius: number, phi: number, theta: number) => unknown }; _panOffset?: { set: (x: number, y: number, z: number) => unknown } }
    glide._sphericalDelta?.set(0, 0, 0)
    glide._panOffset?.set(0, 0, 0)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.disposed) return
    this.pointerInside = true
    this.showCursor(event)
    const stroke = this.stroke
    if (stroke === null || event.pointerId !== stroke.pointer) return
    const at = this.local(event)
    const frame = this.frame(at.width, at.height)
    const spacing = Math.max(1, this.state.radius * 0.25)
    const dx = at.x - stroke.lastX
    const dy = at.y - stroke.lastY
    const distance = Math.hypot(dx, dy)
    if (distance < spacing) return
    const steps = Math.floor(distance / spacing)
    for (let i = 1; i <= steps; i++) this.dabAt(frame, stroke.lastX + (dx * i * spacing) / distance, stroke.lastY + (dy * i * spacing) / distance)
    stroke.lastX += (dx * steps * spacing) / distance
    stroke.lastY += (dy * steps * spacing) / distance
    this.flush()
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const stroke = this.stroke
    if (stroke === null || event.pointerId !== stroke.pointer) return
    this.endStroke()
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.stroke !== null && event.pointerId === this.stroke.pointer) this.cancelStroke()
  }

  private readonly onPointerLeave = (): void => {
    this.pointerInside = false
    this.showCursor()
  }

  private readonly onBlur = (): void => {
    if (this.stroke !== null) this.cancelStroke()
    if (this.spaceHeld) {
      this.spaceHeld = false
      this.applyButtons()
    }
  }

  private readonly onContextRestored = (): void => {
    this.depth.invalidate()
    for (const picture of this.pictures) {
      for (const { shown } of picture.textures) {
        shown.clearUpdateRanges()
        shown.needsUpdate = true
      }
    }
    this.deps.invalidate()
  }

  private typing(event: KeyboardEvent): boolean {
    const target = event.target as HTMLElement | null
    return target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed || this.typing(event)) return
    if (event.key === 'Escape' && this.stroke !== null) {
      event.preventDefault()
      event.stopPropagation()
      this.cancelStroke()
    } else if (event.code === 'Space' && !event.repeat && !this.spaceHeld) {
      if (this.stroke !== null) return
      event.preventDefault()
      this.spaceHeld = true
      this.applyButtons()
    } else if (event.key === '[') this.setRadius(this.state.radius * 0.85 - 1)
    else if (event.key === ']') this.setRadius(this.state.radius * 1.15 + 1)
  }

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space' && this.spaceHeld) {
      this.spaceHeld = false
      this.applyButtons()
    }
  }

  // strokes

  private readonly sink: DabSink = {
    texel: (image, texel, weight, triangle, x, y, z) => {
      const picture = this.pictures[image] as Picture
      if ((picture.slotOf[texel] as number) < 0) {
        if (picture.count === picture.triangle.length) {
          const position = new Float32Array(picture.position.length * 2)
          position.set(picture.position)
          picture.position = position
          const triangles = new Int32Array(picture.triangle.length * 2)
          triangles.set(picture.triangle)
          picture.triangle = triangles
          const texels = new Uint32Array(picture.texel.length * 2)
          texels.set(picture.texel)
          picture.texel = texels
        }
        picture.position[picture.count * 3] = x
        picture.position[picture.count * 3 + 1] = y
        picture.position[picture.count * 3 + 2] = z
        picture.triangle[picture.count] = triangle
        picture.texel[picture.count] = texel
        picture.slotOf[texel] = picture.count++
      }
      if (weight > 0) {
        this.dabImage.push(image)
        this.dabTexel.push(texel)
        this.dabWeight.push(weight)
      } else if (picture.layers.healWeight(texel) < 128) {
        this.ringImage.push(image)
        this.ringTexel.push(texel)
      }
    }
  }

  private dabAt(frame: ViewFrame, x: number, y: number): void {
    const stroke = this.stroke
    if (stroke === null) return
    const seed = this.depth.faceAt(Math.floor(x), Math.floor(y))
    if (seed < 0) return
    if ((this.surface.image[seed] as number) < 0) {
      if (this.state.notice !== 'not_paintable') this.patch({ notice: 'not_paintable' })
      return
    }
    if (stroke.texels > STROKE_TEXEL_CAP) {
      if (this.state.notice !== 'too_large') this.patch({ notice: 'too_large' })
      return
    }
    this.dabImage.length = this.dabTexel.length = this.dabWeight.length = 0
    this.ringImage.length = this.ringTexel.length = 0
    const tool = stroke.tool
    const owners = this.pictures.map((picture, slot) => (picture.layers.owners ??= this.surface.ownership(slot)))
    const stats = dab(this.surface, frame, { x, y, radius: this.state.radius, hardness: tool === 'paint' ? this.state.hardness : HARDNESS[tool], seed, ring: tool === 'heal' ? RING : 1, normalLimitCos: NORMAL_LIMIT_COS }, this.scratch, owners, this.sink)
    if (stats.shared > 0 && stats.painted === 0 && this.state.notice !== 'shared') this.patch({ notice: 'shared' })
    let fillColour = this.lastFill
    if (tool === 'heal' && this.ringTexel.length > 0) {
      const shares = new ColourShares()
      for (let i = 0; i < this.ringTexel.length; i++) {
        const work = (this.pictures[this.ringImage[i] as number] as Picture).layers.work
        const d = (this.ringTexel[i] as number) * 4
        shares.add(work[d] as number, work[d + 1] as number, work[d + 2] as number)
      }
      let sr = 0, sg = 0, sb = 0, sw = 0
      for (let i = 0; i < this.ringTexel.length; i++) {
        const work = (this.pictures[this.ringImage[i] as number] as Picture).layers.work
        const d = (this.ringTexel[i] as number) * 4
        const w = trust(shares, work[d] as number, work[d + 1] as number, work[d + 2] as number)
        sr += toLinear(work[d] as number) * w
        sg += toLinear(work[d + 1] as number) * w
        sb += toLinear(work[d + 2] as number) * w
        sw += w
      }
      if (sw > 0) {
        fillColour = [toSrgb(sr / sw), toSrgb(sg / sw), toSrgb(sb / sw)]
        this.lastFill = fillColour
      }
    }
    const [r, g, b] = this.state.colour
    for (let i = 0; i < this.dabTexel.length; i++) {
      const slot = this.dabImage[i] as number
      const layers = (this.pictures[slot] as Picture).layers
      if (!stroke.touched.has(slot)) {
        layers.beginStroke()
        stroke.touched.add(slot)
      }
      const texel = this.dabTexel[i] as number
      const weight = this.dabWeight[i] as number
      let changed = false
      if (tool === 'heal') {
        const d = texel * 4
        const c = fillColour ?? [layers.base[d] as number, layers.base[d + 1] as number, layers.base[d + 2] as number]
        const painted = layers.paintWeight(texel) !== 0
        changed = layers.healAt(texel, weight, c[0] as number, c[1] as number, c[2] as number)
        if (changed && stroke.first === null) stroke.first = { image: slot, texel }
        if (changed && painted) stroke.overPaint = true
      } else if (tool === 'paint') changed = layers.paintAt(texel, weight * this.state.opacity, r, g, b)
      else changed = layers.eraseAt(texel, weight)
      if (changed) stroke.texels++
    }
  }

  private flush(): void {
    for (const picture of this.pictures) {
      picture.layers.compositePending()
      this.upload(picture)
    }
    this.deps.invalidate()
  }

  private upload(picture: Picture): void {
    const rows = picture.layers.takeDirtyRows()
    if (rows.size === 0 || this.state.comparing) return
    const width = picture.input.width
    for (const { shown } of picture.textures) {
      for (const [y, [x0, x1]] of rows) shown.addUpdateRange((y * width + x0) * 4, (x1 - x0 + 1) * 4)
      shown.needsUpdate = true
    }
  }

  private endStroke(): void {
    const stroke = this.stroke
    if (stroke === null) return
    this.stroke = null
    this.deps.controls.enableZoom = true
    try {
      this.deps.canvas.releasePointerCapture(stroke.pointer)
    } catch {
      // already released
    }
    const records = new Map<number, StrokeRecord>()
    for (const slot of stroke.touched) {
      const record = (this.pictures[slot] as Picture).layers.commitStroke()
      if (record !== null) records.set(slot, record)
    }
    if (records.size > 0) {
      this.undoList.push(records)
      this.redoList = []
      const bytes = (step: Map<number, StrokeRecord>): number => {
        let tiles = 0
        for (const record of step.values()) {
          tiles += record.after.size
          for (const before of record.before.values()) if (before !== null) tiles++
        }
        return tiles * TILE_RECORD_BYTES
      }
      let held = 0
      for (const step of this.undoList) held += bytes(step)
      while (this.undoList.length > 1 && (this.undoList.length > MAX_HISTORY || held > HISTORY_BYTES)) held -= bytes(this.undoList.shift() as Map<number, StrokeRecord>)
    }
    this.flush()
    this.patch({})
    this.solve(stroke.tool === 'heal' ? stroke.first : null, stroke.overPaint)
  }

  private cancelStroke(): void {
    const stroke = this.stroke
    if (stroke === null) return
    this.stroke = null
    this.deps.controls.enableZoom = true
    try {
      this.deps.canvas.releasePointerCapture(stroke.pointer)
    } catch {
      // already released
    }
    for (const slot of stroke.touched) {
      const picture = this.pictures[slot] as Picture
      picture.layers.composite(picture.layers.cancelStroke())
      this.upload(picture)
    }
    this.patch({})
    this.deps.invalidate()
    this.solve()
  }

  undo(): void {
    if (this.saving || this.stroke !== null || this.state.comparing) return
    const records = this.undoList.pop()
    if (records === undefined) return
    this.redoList.push(records)
    for (const [slot, record] of records) {
      const picture = this.pictures[slot] as Picture
      picture.layers.composite(picture.layers.restore(record.before))
      picture.solved.clear()
      this.upload(picture)
    }
    this.patch({ notice: null })
    this.deps.invalidate()
    this.solve()
  }

  redo(): void {
    if (this.saving || this.stroke !== null || this.state.comparing) return
    const records = this.redoList.pop()
    if (records === undefined) return
    this.undoList.push(records)
    for (const [slot, record] of records) {
      const picture = this.pictures[slot] as Picture
      picture.layers.composite(picture.layers.restore(record.after))
      picture.solved.clear()
      this.upload(picture)
    }
    this.patch({ notice: null })
    this.deps.invalidate()
    this.solve()
  }

  // fill

  /** `overPaint`: the stroke took paint away, which shows whatever the fill comes to. */
  private solve(scrubbed: { image: number; texel: number } | null = null, overPaint = false): void {
    const token = ++this.solveToken
    const waiting = this.pictures.filter((picture) => picture.layers.healTiles().length > 0)
    if (waiting.length === 0) {
      for (const picture of this.pictures) picture.solved.clear()
      this.patch({ busy: false })
      return
    }
    this.patch({ busy: true })
    setTimeout(() => void this.solveNow(token, waiting, scrubbed, overPaint), 0)
  }

  /** Yields between regions. A newer solve stops this one. */
  private async solveNow(token: number, waiting: Picture[], scrubbed: { image: number; texel: number } | null, overPaint: boolean): Promise<void> {
    const stale = (): boolean => token !== this.solveToken || this.disposed
    let since = performance.now()
    const breathe = async (): Promise<boolean> => {
      if (performance.now() - since < 12) return !stale()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      since = performance.now()
      return !stale()
    }
    if (stale()) return
    let unfilled = 0
    let rivals = false
    let unchanged = false
    for (const picture of waiting) {
      const layers = picture.layers
      const normal = this.surface.normal
      const region = regionsOf(picture.count, picture.position, this.regionCell)
      if (!(await breathe())) return
      const parts = new Map<number, { targets: number[]; sources: number[] }>()
      for (let slot = 0; slot < picture.count; slot++) {
        const id = region[slot] as number
        let part = parts.get(id)
        if (part === undefined) {
          part = { targets: [], sources: [] }
          parts.set(id, part)
        }
        if (layers.healWeight(picture.texel[slot] as number) !== 0) part.targets.push(slot)
        else part.sources.push(slot)
      }
      const askedSlot = scrubbed !== null && this.pictures[scrubbed.image] === picture ? (picture.slotOf[scrubbed.texel] as number) : -1
      const askedRegion = askedSlot < 0 ? -1 : (region[askedSlot] as number)
      const live = new Map<number, number>()
      for (const [id, part] of parts) {
        const targets = part.targets.length
        if (targets === 0) continue
        const sources = part.sources.length
        const sourceRgb = new Uint8Array(sources * 3)
        // fingerprint of the region, its surroundings and their colours
        let first = 0xffffffff
        let mark = 0x811c9dc5
        for (let i = 0; i < targets; i++) {
          const texel = picture.texel[part.targets[i] as number] as number
          if (texel < first) first = texel
          mark = Math.imul(mark ^ texel, 0x01000193)
        }
        for (let i = 0; i < sources; i++) {
          const texel = picture.texel[part.sources[i] as number] as number
          layers.unhealed(texel, sourceRgb, i * 3)
          mark = Math.imul(mark ^ (texel + ((sourceRgb[i * 3] as number) << 24)), 0x01000193)
          mark = Math.imul(mark ^ (((sourceRgb[i * 3 + 1] as number) << 8) | (sourceRgb[i * 3 + 2] as number)), 0x01000193)
        }
        live.set(first, mark)
        if (picture.solved.get(first) === mark && id !== askedRegion) continue
        const targetPosition = new Float32Array(targets * 3)
        const targetNormal = new Float32Array(targets * 3)
        for (let i = 0; i < targets; i++) {
          const slot = part.targets[i] as number
          const triangle = picture.triangle[slot] as number
          targetPosition.set(picture.position.subarray(slot * 3, slot * 3 + 3), i * 3)
          targetNormal.set(normal.subarray(triangle * 3, triangle * 3 + 3), i * 3)
        }
        const sourcePosition = new Float32Array(sources * 3)
        const sourceNormal = new Float32Array(sources * 3)
        for (let i = 0; i < sources; i++) {
          const slot = part.sources[i] as number
          const triangle = picture.triangle[slot] as number
          sourcePosition.set(picture.position.subarray(slot * 3, slot * 3 + 3), i * 3)
          sourceNormal.set(normal.subarray(triangle * 3, triangle * 3 + 3), i * 3)
        }
        if (!(await breathe())) return
        const result = fill({ count: targets, position: targetPosition, normal: targetNormal }, { count: sources, position: sourcePosition, normal: sourceNormal, rgb: sourceRgb })
        const was = new Uint8Array(3)
        let moved = 0
        for (let i = 0; i < targets; i++) {
          if (result.filled[i] !== 1) {
            unfilled++
            continue
          }
          const texel = picture.texel[part.targets[i] as number] as number
          if (id === askedRegion) {
            // visible change: a channel moved by a tenth of the range
            layers.unhealed(texel, was, 0)
            if (Math.abs((was[0] as number) - (result.rgb[i * 3] as number)) > 25 || Math.abs((was[1] as number) - (result.rgb[i * 3 + 1] as number)) > 25 || Math.abs((was[2] as number) - (result.rgb[i * 3 + 2] as number)) > 25) moved++
          }
          layers.setFill(texel, result.rgb[i * 3] as number, result.rgb[i * 3 + 1] as number, result.rgb[i * 3 + 2] as number)
        }
        if (id === askedRegion) {
          if (result.rivals) rivals = true
          if (targets >= 200 && moved < targets * 0.005 && !overPaint) unchanged = true
        }
        if (!(await breathe())) {
          return
        }
      }
      picture.solved = live
      layers.composite(layers.healTiles())
      this.upload(picture)
      if (!(await breathe())) return
    }
    this.patch({ busy: false, ...(unfilled > 0 ? { notice: 'no_surroundings' as const } : rivals ? { notice: 'two_colours' as const } : unchanged ? { notice: 'unchanged' as const } : {}) })
    this.deps.invalidate()
  }

  // 取色

  private pick(frame: ViewFrame, x: number, y: number): void {
    const triangle = this.depth.faceAt(Math.floor(x), Math.floor(y))
    if (triangle < 0) return
    const slot = this.surface.image[triangle] as number
    if (slot < 0) {
      this.patch({ notice: 'not_paintable' })
      return
    }
    // Ray through the pixel's centre, where the depth picture was read; mouse coordinates are the pixel's corner.
    // A triangle that misses the centre is sampled at its own middle.
    const camera = this.deps.camera
    const cx = Math.floor(x) + 0.5, cy = Math.floor(y) + 0.5
    const ndc = new THREE.Vector3((cx / frame.width) * 2 - 1, 1 - (cy / frame.height) * 2, 0.5).unproject(camera)
    const origin = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)
    const direction = ndc.sub(origin).normalize()
    const hit = this.surface.hit(triangle, [origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z])
    const picture = this.pictures[slot] as Picture
    const centre = hit === null ? this.surface.texelAt(triangle, 1 / 3, 1 / 3) : this.surface.texelAt(triangle, hit.b0, hit.b1)
    if (centre < 0) return
    const patch = this.surface.samplePatch(triangle, centre)
    let r = 0, g = 0, b = 0, n = 0
    for (const texel of patch.texels) {
      const d = texel * 4
      r += toLinear(picture.layers.work[d] as number)
      g += toLinear(picture.layers.work[d + 1] as number)
      b += toLinear(picture.layers.work[d + 2] as number)
      n++
    }
    if (n === 0) return
    this.patch({ colour: [toSrgb(r / n), toSrgb(g / n), toSrgb(b / n)], tool: 'paint', notice: patch.narrow ? 'pick_narrow' : null })
    this.applyButtons()
  }

  // saving

  beginSave(): Array<{ index: number; runs: Uint32Array; rgb: Uint8Array }> | null {
    if (this.disposed || this.saving || this.stroke !== null || this.state.busy) return null
    const changes = this.changes()
    if (changes.length === 0) return null
    this.saving = true
    this.patch({ busy: true })
    this.applyButtons()
    return changes
  }

  finishSave(): void {
    if (this.disposed || !this.saving) return
    this.saving = false
    this.patch({ busy: false })
    this.applyButtons()
  }

  private changes(): Array<{ index: number; runs: Uint32Array; rgb: Uint8Array }> {
    const out: Array<{ index: number; runs: Uint32Array; rgb: Uint8Array }> = []
    for (const picture of this.pictures) {
      if (!picture.layers.hasEdits) continue
      const changed = picture.layers.changes()
      if (changed.runs.length > 0) out.push({ index: picture.input.index, ...changed })
    }
    return out
  }

  get hasEdits(): boolean {
    return this.pictures.some((picture) => picture.layers.hasEdits)
  }

  dispose(): void {
    if (this.disposed) return
    if (this.stroke !== null) this.cancelStroke()
    this.disposed = true
    this.solveToken++
    const canvas = this.deps.canvas
    canvas.removeEventListener('pointerdown', this.onPointerDown, { capture: true })
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerCancel)
    canvas.removeEventListener('pointerleave', this.onPointerLeave)
    canvas.removeEventListener('lostpointercapture', this.onPointerCancel)
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    canvas.style.cursor = ''
    this.cursor.remove()
    this.deps.controls.mouseButtons = { ...this.savedButtons }
    this.deps.controls.zoomToCursor = this.savedZoomToCursor
    this.deps.controls.enableZoom = true
    for (const picture of this.pictures) {
      for (const { shown, original } of picture.textures) {
        this.deps.swapMap(shown, original)
        shown.dispose()
      }
    }
    this.depth.dispose()
    this.listeners.clear()
    this.deps.invalidate()
  }
}
