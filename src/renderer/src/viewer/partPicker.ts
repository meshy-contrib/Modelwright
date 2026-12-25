// 组装台 picking on the GPU: each mesh is drawn in a flat colour that encodes its holder's index.
import * as THREE from 'three'
import { PICK_LAYER } from './constants'

const MARKER = 0xa5
const RECT_PX = 160

interface Swapped {
  mesh: THREE.Mesh
  material: THREE.Material | THREE.Material[]
}

/** `holders` is not empty and its members share one parent. */
export class PartPicker {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false
  })
  private readonly rectTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false
  })
  private readonly pickCamera = new THREE.PerspectiveCamera()
  private readonly materials = new Map<string, THREE.MeshBasicMaterial>()
  private readonly pixel = new Uint8Array(4)
  private readonly previousClear = new THREE.Color()
  private readonly swapped: Swapped[] = []
  private readonly hidden: THREE.Object3D[] = []
  private warmRoot: THREE.Object3D | null = null
  private disposed = false

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly camera: THREE.PerspectiveCamera
  ) {
    this.pickCamera.matrixWorldAutoUpdate = false
  }

  /** CSS px of the canvas. null = background, hidden holder or lost context */
  async pick(holders: readonly THREE.Object3D[], x: number, y: number, width: number, height: number): Promise<THREE.Object3D | null> {
    if (holders.length > 254 || x < 0 || y < 0 || x >= width || y >= height) return null
    this.renderPass(holders[0]!.parent!, holders, Math.floor(x), Math.floor(y), width, height)
    try {
      await this.renderer.readRenderTargetPixelsAsync(this.target, 0, 0, 1, 1, this.pixel)
    } catch {
      return null
    }
    if (this.disposed || this.pixel[1] !== MARKER) return null
    const index = this.pixel[0]! - 1
    return holders[index] ?? null
  }

  async pickRect(holders: readonly THREE.Object3D[], x: number, y: number, w: number, h: number, width: number, height: number): Promise<Set<THREE.Object3D>> {
    const seen = new Set<THREE.Object3D>()
    if (holders.length > 254) return seen
    const tw = Math.min(RECT_PX, Math.round(w))
    const th = Math.min(RECT_PX, Math.round(h))
    this.rectTarget.setSize(tw, th)
    this.renderPassTo(this.rectTarget, holders[0]!.parent!, holders, x, y, w, h, width, height)
    const buffer = new Uint8Array(tw * th * 4)
    try {
      await this.renderer.readRenderTargetPixelsAsync(this.rectTarget, 0, 0, tw, th, buffer)
    } catch {
      return seen
    }
    if (this.disposed) return seen
    for (let i = 0; i < buffer.length; i += 4) {
      if (buffer[i + 1] !== MARKER) continue
      const holder = holders[buffer[i]! - 1]
      if (holder !== undefined) seen.add(holder)
    }
    return seen
  }

  warmUp(holders: readonly THREE.Object3D[], width: number, height: number): void {
    if (holders.length > 254 || width === 0 || height === 0) return
    const root = holders[0]!.parent!
    if (root === this.warmRoot) return
    this.warmRoot = root
    this.renderPass(root, holders, 0, 0, width, height)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.target.dispose()
    this.rectTarget.dispose()
    for (const material of this.materials.values()) material.dispose()
    this.materials.clear()
  }

  private renderPass(root: THREE.Object3D, holders: readonly THREE.Object3D[], x: number, y: number, width: number, height: number): void {
    this.renderPassTo(this.target, root, holders, x, y, 1, 1, width, height)
  }

  private renderPassTo(target: THREE.WebGLRenderTarget, root: THREE.Object3D, holders: readonly THREE.Object3D[], x: number, y: number, w: number, h: number, width: number, height: number): void {
    const { renderer, camera, pickCamera } = this
    camera.updateMatrixWorld()
    pickCamera.copy(camera, false)
    pickCamera.matrixWorldAutoUpdate = false
    pickCamera.layers.set(PICK_LAYER)
    pickCamera.setViewOffset(width, height, x, y, w, h)
    pickCamera.updateProjectionMatrix()

    holders.forEach((holder, index) => {
      holder.traverse((object) => {
        if ((object as THREE.Mesh).isMesh === true) {
          const mesh = object as THREE.Mesh
          this.swapped.push({ mesh, material: mesh.material })
          mesh.material = this.materialFor(index, mesh.material)
          mesh.layers.enable(PICK_LAYER)
        } else if (object.visible && ((object as THREE.Line).isLine === true || (object as THREE.Points).isPoints === true || (object as THREE.Sprite).isSprite === true)) {
          this.hidden.push(object)
          object.visible = false
        }
      })
    })

    const previousTarget = renderer.getRenderTarget()
    const previousAlpha = renderer.getClearAlpha()
    const previousAutoClear = renderer.autoClear
    renderer.getClearColor(this.previousClear)
    try {
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000, 0)
      renderer.autoClear = false
      renderer.clear(true, true, false)
      renderer.render(root, pickCamera)
    } finally {
      renderer.setRenderTarget(previousTarget)
      renderer.setClearColor(this.previousClear, previousAlpha)
      renderer.autoClear = previousAutoClear
      for (const entry of this.swapped) {
        entry.mesh.material = entry.material
        entry.mesh.layers.disable(PICK_LAYER)
      }
      this.swapped.length = 0
      for (const object of this.hidden) object.visible = true
      this.hidden.length = 0
      pickCamera.clearViewOffset()
    }
  }

  /** Red = index + 1, green = marker. */
  private materialFor(index: number, original: THREE.Material | THREE.Material[]): THREE.MeshBasicMaterial {
    const first = Array.isArray(original) ? original[0] : original
    const side = first?.side ?? THREE.FrontSide
    const key = `${index}:${side}`
    let material = this.materials.get(key)
    if (material === undefined) {
      material = new THREE.MeshBasicMaterial({ side, toneMapped: false, fog: false })
      // raw bytes, no colour-space conversion
      material.color.setRGB((index + 1) / 255, MARKER / 255, 0, THREE.NoColorSpace)
      this.materials.set(key, material)
    }
    return material
  }
}
