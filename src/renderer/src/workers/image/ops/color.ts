/** Rec. 709 luma of an sRGB triple, 0..255, not linearised. */
export function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const LINEAR = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** sRGB byte → linear 0..1 */
function toLinear(v: number): number {
  return LINEAR[Math.max(0, Math.min(255, Math.round(v)))]!
}

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

/** sRGB 0..255 → CIE L*a*b*, D65 */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883
  const fx = labF(x)
  const fy = labF(y)
  const fz = labF(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** CIE76 */
export function deltaE(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  if (max <= 0) return 0
  return (max - Math.min(r, g, b)) / max
}

export function histogramQuantile(hist: Uint32Array, n: number, q: number): number {
  const target = n * q
  let acc = 0
  for (let v = 0; v < hist.length; v++) {
    acc += hist[v]!
    if (acc >= target) return v
  }
  return hist.length - 1
}
