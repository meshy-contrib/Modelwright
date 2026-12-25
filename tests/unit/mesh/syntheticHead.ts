// Unit sphere as a head: an eye carved into it with a raised iris, skin in front, hair on top and back.
export const RINGS = 120
export const SEGMENTS = 240
export const DENT_DEPTH = 0.05
export const DENT_RADIUS = 0.35 // radians from the eye's centre
export const EYE = [0, 0.15, 1] as const

export function angleToEye(x: number, y: number, z: number): number {
  const len = Math.hypot(...EYE)
  return Math.acos(Math.max(-1, Math.min(1, (x * EYE[0] + y * EYE[1] + z * EYE[2]) / len)))
}

export interface Head {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  indices: Uint32Array
  sample: (u: number, v: number, out: Float32Array) => void
}

/** `relief` pushes a direction in or out, as a share of the radius. */
export function sphere(relief: (angle: number, y: number) => number, paint: (angle: number, y: number, z: number, out: Float32Array) => void): Head {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], indices: number[] = []
  for (let r = 0; r <= RINGS; r++) {
    const phi = (r / RINGS) * Math.PI
    for (let s = 0; s <= SEGMENTS; s++) {
      const theta = ((s % SEGMENTS) / SEGMENTS) * Math.PI * 2
      const ring = r === 0 || r === RINGS ? 0 : Math.sin(phi)
      const x = ring * Math.cos(theta), y = r === 0 ? 1 : r === RINGS ? -1 : Math.cos(phi), z = ring * Math.sin(theta)
      const k = 1 + relief(angleToEye(x, y, z), y)
      position.push(x * k, y * k, z * k)
      normal.push(x, y, z)
      uv.push(s / SEGMENTS, r / RINGS)
    }
  }
  const row = SEGMENTS + 1
  for (let r = 0; r < RINGS; r++) {
    for (let s = 0; s < SEGMENTS; s++) {
      const a = r * row + s, b = a + 1, c = a + row, d = c + 1
      if (r > 0) indices.push(a, b, c)
      if (r < RINGS - 1) indices.push(b, d, c)
    }
  }
  const sample = (u: number, v: number, out: Float32Array): void => {
    const phi = v * Math.PI, theta = u * Math.PI * 2
    const x = Math.sin(phi) * Math.cos(theta), y = Math.cos(phi), z = Math.sin(phi) * Math.sin(theta)
    paint(angleToEye(x, y, z), y, z, out)
  }
  return { position: Float32Array.from(position), normal: Float32Array.from(normal), uv: Float32Array.from(uv), indices: Uint32Array.from(indices), sample }
}

export function allHead(head: Head): Float32Array {
  return new Float32Array(head.position.length / 3).fill(1)
}

export const SKIN: [number, number, number] = [245, 215, 200]
export const HAIR: [number, number, number] = [60, 80, 190]
export const EYE_WHITE: [number, number, number] = [250, 250, 250]
export const IRIS: [number, number, number] = [40, 60, 160]

export function paintHead(angle: number, y: number, z: number, out: Float32Array, eye = true): void {
  const colour = eye && angle < DENT_RADIUS * 0.4 ? IRIS : eye && angle < DENT_RADIUS * 0.9 ? EYE_WHITE : y > 0.55 || z < -0.2 ? HAIR : SKIN
  out[0] = colour[0]
  out[1] = colour[1]
  out[2] = colour[2]
}

export const carvedEye = (angle: number): number => {
  let k = 0
  if (angle < DENT_RADIUS) k -= DENT_DEPTH * (1 - (angle / DENT_RADIUS) ** 2)
  if (angle < DENT_RADIUS * 0.4) k += 0.02 * (1 - (angle / (DENT_RADIUS * 0.4)) ** 2)
  return k
}

export function radialError(head: Head, before: Float32Array, where: (angle: number) => boolean): { mean: number; max: number; moved: number } {
  let sum = 0, n = 0, max = 0, moved = 0
  for (let i = 0; i < before.length / 3; i++) {
    const x = before[i * 3]!, y = before[i * 3 + 1]!, z = before[i * 3 + 2]!
    const len = Math.hypot(x, y, z)
    if (!where(angleToEye(x / len, y / len, z / len))) continue
    const err = Math.abs(Math.hypot(head.position[i * 3]!, head.position[i * 3 + 1]!, head.position[i * 3 + 2]!) - 1)
    sum += err
    n++
    if (err > max) max = err
    if (Math.hypot(head.position[i * 3]! - x, head.position[i * 3 + 1]! - y, head.position[i * 3 + 2]! - z) > 1e-6) moved++
  }
  return { mean: n > 0 ? sum / n : 0, max, moved }
}
