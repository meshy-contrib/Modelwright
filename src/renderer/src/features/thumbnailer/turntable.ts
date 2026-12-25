// Turntable sprite sheet (`VERSION_FILES.turntable`): 36 views, one every 10°, WebP with transparency. The lights turn
// with the camera, as if the model spun in a fixed studio.

import { Viewer } from '@/viewer'
import type { ModelFormat } from '@/viewer'

/** Frame `i` is at column `i % columns`, row `floor(i / columns)`. Cells in px. */
export const TURNTABLE_SHEET = { frames: 36, columns: 6, rows: 6, cell: 256, stepDegrees: 10 } as const

/** `background-position` in percent, for `background-size: 600% 600%`. */
export function turntableFramePosition(index: number): { x: number; y: number } {
  const { frames, columns, rows } = TURNTABLE_SHEET
  const i = ((Math.round(index) % frames) + frames) % frames
  return { x: ((i % columns) / (columns - 1)) * 100, y: (Math.floor(i / columns) / (rows - 1)) * 100 }
}

export interface TurntableOptions {
  format: ModelFormat
  signal: AbortSignal
  timeoutMs: number
}

export class TurntableRenderer {
  private viewer: Viewer | null = null

  private ensureViewer(): Viewer {
    if (this.viewer !== null && !this.viewer.isDisposed && !this.viewer.isContextLost) return this.viewer
    this.viewer?.dispose()
    const canvas = document.createElement('canvas')
    canvas.width = TURNTABLE_SHEET.cell
    canvas.height = TURNTABLE_SHEET.cell
    this.viewer = new Viewer(canvas, { background: null, grid: false, shadow: false, maxPixelRatio: 1 })
    return this.viewer
  }

  async render(url: string, options: TurntableOptions): Promise<Uint8Array> {
    const viewer = this.ensureViewer()
    const { frames, columns, rows, cell } = TURNTABLE_SHEET
    try {
      const stats = await viewer.load(url, options)
      const sheet = new OffscreenCanvas(columns * cell, rows * cell)
      const context = sheet.getContext('2d')
      if (context === null) throw new Error('No 2D canvas for the turntable sheet')

      // fit the bounding sphere to keep the size constant over the turn
      const [cx, cy, cz] = stats.bounds.center
      const radius = Math.max(Math.hypot(...stats.bounds.size) / 2, 1e-6)
      const camera = viewer.camera
      const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.04
      // start at the viewer's three-quarter view: frame 0 matches the still
      const dx = camera.position.x - viewer.controls.target.x
      const dy = camera.position.y - viewer.controls.target.y
      const dz = camera.position.z - viewer.controls.target.z
      const length = Math.hypot(dx, dy, dz) || 1
      const elevation = Math.asin(dy / length)
      const start = Math.atan2(dx, dz)

      for (let i = 0; i < frames; i++) {
        if (options.signal.aborted) throw new DOMException('Turntable rendering was canceled', 'AbortError')
        const turn = (i / frames) * Math.PI * 2
        const azimuth = start + turn
        camera.position.set(
          cx + Math.sin(azimuth) * Math.cos(elevation) * distance,
          cy + Math.sin(elevation) * distance,
          cz + Math.cos(azimuth) * Math.cos(elevation) * distance
        )
        camera.near = Math.max(distance - radius * 1.1, radius / 100)
        camera.far = distance + radius * 1.1
        camera.lookAt(cx, cy, cz)
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld()
        viewer.setEnvironmentRotation(turn)
        const frame = await viewer.capture(cell, cell)
        const bitmap = await createImageBitmap(frame)
        context.drawImage(bitmap, (i % columns) * cell, Math.floor(i / columns) * cell, cell, cell)
        bitmap.close()
      }
      const blob = await sheet.convertToBlob({ type: 'image/webp', quality: 0.82 })
      return new Uint8Array(await blob.arrayBuffer())
    } finally {
      if (!viewer.isDisposed) {
        viewer.setEnvironmentRotation(0)
        viewer.unload()
      }
    }
  }

  dispose(): void {
    this.viewer?.dispose()
    this.viewer = null
  }
}
