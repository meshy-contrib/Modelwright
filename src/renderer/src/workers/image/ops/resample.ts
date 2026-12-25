// Separable Catmull-Rom on float rows. The kernel widens when downscaling.

export interface Window {
  /** Source pixels, may be fractional or outside the image. */
  x: number
  y: number
  w: number
  h: number
}

export type EdgeMode = 'clamp' | 'zero'

interface Taps {
  n: number
  index: Int32Array
  weight: Float32Array
  min: number
  max: number
}

function catmullRom(t: number): number {
  const a = Math.abs(t)
  if (a >= 2) return 0
  if (a <= 1) return 1.5 * a * a * a - 2.5 * a * a + 1
  return -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2
}

function makeTaps(origin: number, span: number, dst: number, bound: number, edge: EdgeMode): Taps {
  const step = span / dst
  const scale = Math.max(1, step)
  const n = Math.ceil(4 * scale) + 1
  const index = new Int32Array(dst * n)
  const weight = new Float32Array(dst * n)
  let min = bound - 1
  let max = 0
  for (let j = 0; j < dst; j++) {
    const centre = origin + (j + 0.5) * step - 0.5
    const lo = Math.ceil(centre - 2 * scale)
    let sum = 0
    for (let k = 0; k < n; k++) sum += catmullRom((lo + k - centre) / scale)
    const norm = sum !== 0 ? 1 / sum : 0
    for (let k = 0; k < n; k++) {
      const t = lo + k
      const w = catmullRom((t - centre) / scale) * norm
      if (w === 0) continue
      const inside = t >= 0 && t < bound
      if (!inside && edge === 'zero') continue
      const i = inside ? t : t < 0 ? 0 : bound - 1
      index[j * n + k] = i
      weight[j * n + k] = w
      if (i < min) min = i
      if (i > max) max = i
    }
  }
  if (min > max) {
    min = 0
    max = 0
  }
  return { n, index, weight, min, max }
}

/** `fill(y, x0, count, row)` writes `count` source pixels, called once per source row from top to bottom. */
export function resample(
  fill: (y: number, x0: number, count: number, row: Float32Array) => void,
  srcW: number,
  srcH: number,
  ch: number,
  win: Window,
  dw: number,
  dh: number,
  edge: EdgeMode
): Float32Array {
  const tx = makeTaps(win.x, win.w, dw, srcW, edge)
  const ty = makeTaps(win.y, win.h, dh, srcH, edge)
  const x0 = tx.min
  const count = tx.max - tx.min + 1
  const rows = ty.max - ty.min + 1
  const row = new Float32Array(count * ch)
  const tmp = new Float32Array(rows * dw * ch)

  for (let r = 0; r < rows; r++) {
    fill(ty.min + r, x0, count, row)
    const o = r * dw * ch
    for (let j = 0; j < dw; j++) {
      const t = j * tx.n
      const d = o + j * ch
      for (let k = 0; k < tx.n; k++) {
        const w = tx.weight[t + k]!
        if (w === 0) continue
        const s = (tx.index[t + k]! - x0) * ch
        for (let c = 0; c < ch; c++) tmp[d + c] = tmp[d + c]! + row[s + c]! * w
      }
    }
  }

  const out = new Float32Array(dw * dh * ch)
  const stride = dw * ch
  for (let j = 0; j < dh; j++) {
    const t = j * ty.n
    const d = j * stride
    for (let k = 0; k < ty.n; k++) {
      const w = ty.weight[t + k]!
      if (w === 0) continue
      const s = (ty.index[t + k]! - ty.min) * stride
      for (let i = 0; i < stride; i++) out[d + i] = out[d + i]! + tmp[s + i]! * w
    }
  }
  return out
}

export function fitWithin(w: number, h: number, maxSide: number): { w: number; h: number } {
  const scale = Math.min(1, maxSide / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}
