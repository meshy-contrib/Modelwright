// Offscreen thumbnails for background jobs, one at a time on a shared WebGLRenderer (Chromium caps the live contexts
// per page).
import * as THREE from 'three'
import { STUDIO_INTENSITY } from './constants'
import { createStudioEnvironment } from './environment'
import { frameView, viewDirection } from './framing'
import { loadModel } from './loaders'
import { ModelInstance } from './modelInstance'
import { ModeTextureSet } from './proceduralTextures'
import { ViewerError } from './types'
import type { ModelFormat, ModelStats } from './types'

interface ThumbnailOptions {
  /** Of the square picture, px */
  size: number
  format: ModelFormat
  signal: AbortSignal
  /** Rejects with code `timeout`. */
  timeoutMs: number
  onStats: (stats: ModelStats) => void
}

interface Stage {
  canvas: OffscreenCanvas
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  environment: THREE.WebGLRenderTarget
  textures: ModeTextureSet
  lost: boolean
  onLost: () => void
}

export class ThumbnailRenderer {
  private stage: Stage | null = null
  private readonly bounds = new THREE.Box3()
  private readonly direction = new THREE.Vector3()

  /** A later `render()` creates a fresh renderer. */
  dispose(): void {
    const stage = this.stage
    if (!stage) return
    this.stage = null
    stage.canvas.removeEventListener('webglcontextlost', stage.onLost)
    stage.scene.environment = null
    stage.environment.dispose()
    stage.textures.dispose()
    stage.renderer.dispose()
    if (!stage.lost) stage.renderer.forceContextLoss()
  }

  private ensureStage(): Stage {
    if (this.stage) return this.stage
    const canvas = new OffscreenCanvas(512, 512)
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.setPixelRatio(1)
    renderer.setClearColor(0x000000, 0)
    const scene = new THREE.Scene()
    const environment = createStudioEnvironment(renderer)
    scene.environment = environment.texture
    scene.environmentIntensity = STUDIO_INTENSITY
    const stage: Stage = {
      canvas,
      renderer,
      scene,
      camera: new THREE.PerspectiveCamera(35, 1, 0.01, 200), // layer 0 only
      environment,
      textures: new ModeTextureSet(Math.min(8, renderer.capabilities.getMaxAnisotropy())),
      lost: false,
      onLost: () => {
        // the context is not restored; the next job builds a new canvas and renderer
        stage.lost = true
        this.dispose()
      }
    }
    canvas.addEventListener('webglcontextlost', stage.onLost)
    this.stage = stage
    return stage
  }

  /** WebP with a transparent background. */
  async render(url: string, { size, format, signal, timeoutMs, onStats }: ThumbnailOptions): Promise<Uint8Array> {
    const stage = this.ensureStage()
    const loaded = await loadModel(url, stage.renderer, { format, signal, timeoutMs })
    const model = new ModelInstance(loaded, stage.textures.forModel(loaded.format === 'fbx' || loaded.format === 'obj'))
    try {
      if (this.stage !== stage) throw new ViewerError('context', { zh: '无法渲染缩略图：3D 渲染环境已丢失', en: 'Could not render the thumbnail: the 3D rendering context was lost', ja: 'サムネイルを描画できませんでした：3D レンダリング環境が失われました' })
      if (!model.computeBounds(this.bounds)) this.bounds.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))
      onStats(model.computeStats(this.bounds))

      stage.renderer.setSize(size, size, false) // an OffscreenCanvas has no style to update
      frameView(stage.camera, this.bounds, viewDirection('threeQuarter', this.direction), { points: model.collectFramingPoints(), recenter: true })
      stage.scene.add(model.root)
      stage.renderer.render(stage.scene, stage.camera)
      // in the task of render(): the WebGL drawing buffer is valid until the task ends
      const copy = new OffscreenCanvas(size, size)
      const ctx = copy.getContext('2d')
      if (!ctx) throw new ViewerError('context', { zh: '无法创建 2D 画布', en: 'Could not create a 2D canvas', ja: '2D キャンバスを作成できませんでした' })
      ctx.drawImage(stage.canvas, 0, 0)
      const blob = await copy.convertToBlob({ type: 'image/webp', quality: 0.9 })
      return new Uint8Array(await blob.arrayBuffer())
    } finally {
      model.dispose(stage.textures.owned())
    }
  }
}
