// Matrices are column-major 4×4.

import type { Vec3 } from '@shared/common'

export function mat4IsIdentity(m: ArrayLike<number>, eps = 1e-9): boolean {
  for (let i = 0; i < 16; i++) {
    const expected = i % 5 === 0 ? 1 : 0
    if (Math.abs(m[i]! - expected) > eps) return false
  }
  return true
}

/** Of the upper-left 3×3. Negative = mirrored, flip the winding. */
export function mat4Det3(m: ArrayLike<number>): number {
  return (
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) -
    m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) +
    m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!)
  )
}

/** Inverse-transpose of the upper-left 3×3 (column-major). A singular matrix falls back to the plain 3×3. */
function normalMatrix(m: ArrayLike<number>): number[] {
  const a = m[0]!, b = m[1]!, c = m[2]!
  const d = m[4]!, e = m[5]!, f = m[6]!
  const g = m[8]!, h = m[9]!, i = m[10]!
  const det = a * (e * i - h * f) - d * (b * i - h * c) + g * (b * f - e * c)
  if (Math.abs(det) < 1e-30) return [a, b, c, d, e, f, g, h, i]
  const s = 1 / det
  // cofactor matrix = det · inverse-transpose
  return [
    (e * i - f * h) * s, (f * g - d * i) * s, (d * h - e * g) * s,
    (c * h - b * i) * s, (a * i - c * g) * s, (b * g - a * h) * s,
    (b * f - c * e) * s, (c * d - a * f) * s, (a * e - b * d) * s
  ]
}

export function transformPoints(p: Float32Array, m: ArrayLike<number>): void {
  const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!, m4 = m[4]!, m5 = m[5]!, m6 = m[6]!
  const m8 = m[8]!, m9 = m[9]!, m10 = m[10]!, m12 = m[12]!, m13 = m[13]!, m14 = m[14]!
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!
    p[i] = m0 * x + m4 * y + m8 * z + m12
    p[i + 1] = m1 * x + m5 * y + m9 * z + m13
    p[i + 2] = m2 * x + m6 * y + m10 * z + m14
  }
}

export function transformNormals(n: Float32Array, m: ArrayLike<number>): void {
  const k = normalMatrix(m)
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i]!, y = n[i + 1]!, z = n[i + 2]!
    n[i] = k[0]! * x + k[3]! * y + k[6]! * z
    n[i + 1] = k[1]! * x + k[4]! * y + k[7]! * z
    n[i + 2] = k[2]! * x + k[5]! * y + k[8]! * z
  }
  normalizeNormals(n)
}

/** NaN and zero vectors become +Y because the validator rejects non-unit normals. */
export function normalizeNormals(n: Float32Array): void {
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i]!, y = n[i + 1]!, z = n[i + 2]!
    const l = Math.hypot(x, y, z)
    if (l > 1e-12 && Number.isFinite(l)) {
      n[i] = x / l
      n[i + 1] = y / l
      n[i + 2] = z / l
    } else {
      n[i] = 0
      n[i + 1] = 1
      n[i + 2] = 0
    }
  }
}

export function boundsOf(p: Float32Array): { min: Vec3; max: Vec3 } | null {
  if (p.length < 3) return null
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] }
}

export function unionBounds(
  a: { min: Vec3; max: Vec3 } | null,
  b: { min: Vec3; max: Vec3 } | null
): { min: Vec3; max: Vec3 } | null {
  if (a === null) return b
  if (b === null) return a
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])]
  }
}

export function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6
  return Object.is(r, -0) ? 0 : r
}

export function roundVec3(v: Vec3): Vec3 {
  return [round6(v[0]), round6(v[1]), round6(v[2])]
}

const closest = { d2: 0, u: 0, v: 0, w: 0 }

/**
 * Ericson, Real-Time Collision Detection, 5.1.5: squared distance to the closest point and its weights of A, B, C.
 * Every call returns the same object.
 */
export function closestOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): Readonly<typeof closest> {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  let v = 0, w = 0
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz
    const d3 = abx * bpx + aby * bpy + abz * bpz
    const d4 = acx * bpx + acy * bpy + acz * bpz
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz
    const d5 = abx * cpx + aby * cpy + abz * cpz
    const d6 = acx * cpx + acy * cpy + acz * cpz
    const vc = d1 * d4 - d3 * d2
    const vb = d5 * d2 - d1 * d6
    const va = d3 * d6 - d5 * d4
    if (d3 >= 0 && d4 <= d3) {
      v = 1
    } else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      v = d1 / (d1 - d3)
    } else if (d6 >= 0 && d5 <= d6) {
      w = 1
    } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      w = d2 / (d2 - d6)
    } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + (d5 - d6))
      v = 1 - w
    } else {
      const sum = va + vb + vc
      if (sum !== 0 && Number.isFinite(1 / sum)) {
        v = vb / sum
        w = vc / sum
      }
    }
  }
  const qx = ax + abx * v + acx * w, qy = ay + aby * v + acy * w, qz = az + abz * v + acz * w
  closest.d2 = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2
  closest.u = 1 - v - w
  closest.v = v
  closest.w = w
  return closest
}
