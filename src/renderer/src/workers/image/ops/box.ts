// O(N) separable box mean, clamped at the borders.

export function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h)
  const dst = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    let sum = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) sum += src[o + x]!
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1)
      if (x + r + 1 < w) sum += src[o + x + r + 1]!
      if (x - r >= 0) sum -= src[o + x - r]!
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = 0; y <= Math.min(r, h - 1); y++) sum += tmp[y * w + x]!
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1)
      if (y + r + 1 < h) sum += tmp[(y + r + 1) * w + x]!
      if (y - r >= 0) sum -= tmp[(y - r) * w + x]!
    }
  }
  return dst
}

export function upsampleBilinear(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const dst = new Float32Array(dw * dh)
  const sx = sw / dw
  const sy = sh / dh
  const x0s = new Int32Array(dw)
  const x1s = new Int32Array(dw)
  const fxs = new Float32Array(dw)
  for (let x = 0; x < dw; x++) {
    const f = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5))
    const i = Math.floor(f)
    x0s[x] = i
    x1s[x] = Math.min(sw - 1, i + 1)
    fxs[x] = f - i
  }
  for (let y = 0; y < dh; y++) {
    const f = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const i = Math.floor(f)
    const fy = f - i
    const r0 = i * sw
    const r1 = Math.min(sh - 1, i + 1) * sw
    const o = y * dw
    for (let x = 0; x < dw; x++) {
      const a = x0s[x]!
      const b = x1s[x]!
      const fx = fxs[x]!
      const top = src[r0 + a]! + (src[r0 + b]! - src[r0 + a]!) * fx
      const bottom = src[r1 + a]! + (src[r1 + b]! - src[r1 + a]!) * fx
      dst[o + x] = top + (bottom - top) * fy
    }
  }
  return dst
}
