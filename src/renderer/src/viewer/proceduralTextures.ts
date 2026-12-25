import * as THREE from 'three'

function createCanvas(size: number): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } {
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas is not available')
  return { canvas, ctx }
}

/** The whole square is painted, grazing normals sample outside the disc. */
function createMatcapTexture(size = 512): THREE.Texture {
  const { canvas, ctx } = createCanvas(size)
  const s = size
  ctx.fillStyle = '#3a3d47'
  ctx.fillRect(0, 0, s, s)

  // body
  const body = ctx.createRadialGradient(s * 0.4, s * 0.34, s * 0.02, s * 0.5, s * 0.5, s * 0.72)
  body.addColorStop(0, '#f4f5f8')
  body.addColorStop(0.3, '#c8cbd3')
  body.addColorStop(0.62, '#8d919c')
  body.addColorStop(0.86, '#565a66')
  body.addColorStop(1, '#3a3d47')
  ctx.fillStyle = body
  ctx.fillRect(0, 0, s, s)

  // cool rim, lower right
  ctx.globalCompositeOperation = 'lighter'
  const rim = ctx.createRadialGradient(s * 0.86, s * 0.86, 0, s * 0.86, s * 0.86, s * 0.42)
  rim.addColorStop(0, 'rgba(120, 150, 215, 0.55)')
  rim.addColorStop(0.5, 'rgba(100, 125, 190, 0.2)')
  rim.addColorStop(1, 'rgba(100, 125, 190, 0)')
  ctx.fillStyle = rim
  ctx.fillRect(0, 0, s, s)

  // warm fill from the left
  const fill = ctx.createRadialGradient(s * 0.06, s * 0.62, 0, s * 0.06, s * 0.62, s * 0.34)
  fill.addColorStop(0, 'rgba(210, 160, 120, 0.28)')
  fill.addColorStop(1, 'rgba(210, 160, 120, 0)')
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, s, s)

  // specular highlight
  const spec = ctx.createRadialGradient(s * 0.36, s * 0.28, 0, s * 0.36, s * 0.28, s * 0.16)
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.85)')
  spec.addColorStop(0.35, 'rgba(255, 255, 255, 0.3)')
  spec.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = spec
  ctx.fillRect(0, 0, s, s)
  ctx.globalCompositeOperation = 'source-over'

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.name = 'm3d-matcap'
  return texture
}

/** `flipY`: false for glTF (V down), true for OBJ / FBX (V up). */
function createUvCheckerTexture(flipY: boolean, size = 1024, anisotropy = 4): THREE.Texture {
  const { canvas, ctx } = createCanvas(size)
  const cells = 8
  const cell = size / cells
  const letters = 'ABCDEFGH'
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const dark = (row + col) % 2 === 1
      const hue = 205 + (col / (cells - 1)) * 130
      const light = dark ? 26 + (row / (cells - 1)) * 10 : 68 + (row / (cells - 1)) * 14
      ctx.fillStyle = `hsl(${hue} ${dark ? 30 : 38}% ${light}%)`
      ctx.fillRect(col * cell, row * cell, cell, cell)
    }
  }
  ctx.lineWidth = Math.max(1, size / 1024)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
  ctx.beginPath()
  for (let k = 0; k <= cells * 4; k++) {
    if (k % 4 === 0) continue
    const p = (k * cell) / 4
    ctx.moveTo(p, 0)
    ctx.lineTo(p, size)
    ctx.moveTo(0, p)
    ctx.lineTo(size, p)
  }
  ctx.stroke()
  ctx.lineWidth = Math.max(2, size / 512)
  ctx.strokeStyle = 'rgba(10, 12, 18, 0.55)'
  ctx.beginPath()
  for (let k = 0; k <= cells; k++) {
    const p = k * cell
    ctx.moveTo(p, 0)
    ctx.lineTo(p, size)
    ctx.moveTo(0, p)
    ctx.lineTo(size, p)
  }
  ctx.stroke()
  ctx.font = `600 ${Math.round(cell * 0.34)}px system-ui, "Segoe UI", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const dark = (row + col) % 2 === 1
      ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.82)' : 'rgba(12, 14, 20, 0.8)'
      ctx.fillText(`${letters[col] ?? '?'}${row + 1}`, (col + 0.5) * cell, (row + 0.54) * cell)
    }
  }
  ctx.fillStyle = '#22d3ee'
  ctx.beginPath()
  ctx.arc(cell * 0.16, cell * 0.16, cell * 0.08, 0, Math.PI * 2)
  ctx.fill()

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.flipY = flipY
  texture.anisotropy = anisotropy
  texture.name = flipY ? 'm3d-uv-checker-vup' : 'm3d-uv-checker-vdown'
  return texture
}

export class ModeTextureSet {
  private matcapTexture: THREE.Texture | null = null
  private checkerVDown: THREE.Texture | null = null
  private checkerVUp: THREE.Texture | null = null

  constructor(private readonly anisotropy = 4) {}

  get matcap(): THREE.Texture {
    return (this.matcapTexture ??= createMatcapTexture())
  }

  checker(vUp: boolean): THREE.Texture {
    if (vUp) return (this.checkerVUp ??= createUvCheckerTexture(true, 1024, this.anisotropy))
    return (this.checkerVDown ??= createUvCheckerTexture(false, 1024, this.anisotropy))
  }

  forModel(vUp: boolean): { readonly matcap: THREE.Texture; readonly checker: THREE.Texture } {
    const set = this
    return {
      get matcap() {
        return set.matcap
      },
      get checker() {
        return set.checker(vUp)
      }
    }
  }

  owned(): Set<THREE.Texture> {
    const out = new Set<THREE.Texture>()
    for (const t of [this.matcapTexture, this.checkerVDown, this.checkerVUp]) if (t) out.add(t)
    return out
  }

  dispose(): void {
    for (const t of this.owned()) t.dispose()
    this.matcapTexture = null
    this.checkerVDown = null
    this.checkerVUp = null
  }
}
