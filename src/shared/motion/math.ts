// Vectors, quaternions [x, y, z, w] and column-major 4×4 matrices for the motion code, without three.js.

import type { Quat, Vec3 } from '../common'

export { clamp } from '../common'
export type { Quat, Vec3 } from '../common'

/** Column-major, element [row, col] at index col * 4 + row. */
export type Mat4 = number[]

const EPS = 1e-9

export const vAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const vScale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const vCross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const vLength = (a: Vec3): number => Math.hypot(a[0], a[1], a[2])
export const vNeg = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]]

/** null for a (near) zero vector. */
export function vUnit(a: Vec3): Vec3 | null {
  const len = vLength(a)
  return len < EPS ? null : [a[0] / len, a[1] / len, a[2] / len]
}

export function vPerp(a: Vec3, n: Vec3): Vec3 {
  return vSub(a, vScale(n, vDot(a, n)))
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export const qIdentity = (): Quat => [0, 0, 0, 1]

export function qFromAxisAngle(axis: Vec3, radians: number): Quat {
  const half = radians / 2
  const s = Math.sin(half)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)]
}

/** Hamilton product: rotation `b` followed by `a`. */
export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]
}

export const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

export function qNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  return len < EPS ? [0, 0, 0, 1] : [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

export const qDot = (a: Quat, b: Quat): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]

export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q
  // t = 2 * cross(q.xyz, v), v' = v + qw * t + cross(q.xyz, t)
  const tx = 2 * (qy * v[2] - qz * v[1])
  const ty = 2 * (qz * v[0] - qx * v[2])
  const tz = 2 * (qx * v[1] - qy * v[0])
  return [v[0] + qw * tx + (qy * tz - qz * ty), v[1] + qw * ty + (qz * tx - qx * tz), v[2] + qw * tz + (qx * ty - qy * tx)]
}

export function m4Identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

/** Like three's `Matrix4.compose`. */
export function m4Compose(t: Vec3, q: Quat, s: Vec3): Mat4 {
  const [x, y, z, w] = q
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  const [sx, sy, sz] = s
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1
  ]
}

/** Applies `b` first, then `a`. */
export function m4Mul(a: Mat4, b: Mat4): Mat4 {
  const out: Mat4 = new Array<number>(16).fill(0)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[col * 4 + k]!
      out[col * 4 + row] = sum
    }
  }
  return out
}

export function m4Invert(m: Mat4): Mat4 | null {
  const n11 = m[0]!, n21 = m[1]!, n31 = m[2]!, n41 = m[3]!
  const n12 = m[4]!, n22 = m[5]!, n32 = m[6]!, n42 = m[7]!
  const n13 = m[8]!, n23 = m[9]!, n33 = m[10]!, n43 = m[11]!
  const n14 = m[12]!, n24 = m[13]!, n34 = m[14]!, n44 = m[15]!
  const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44
  const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44
  const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44
  const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34
  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14
  if (Math.abs(det) < 1e-30) return null
  const d = 1 / det
  return [
    t11 * d,
    (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * d,
    (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * d,
    (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * d,
    t12 * d,
    (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * d,
    (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * d,
    (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * d,
    t13 * d,
    (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * d,
    (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * d,
    (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * d,
    t14 * d,
    (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * d,
    (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * d,
    (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * d
  ]
}

export function m4Point(m: Mat4, p: Vec3): Vec3 {
  const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!
  const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!
  const z = m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!
  const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!
  return Math.abs(w) > EPS && w !== 1 ? [x / w, y / w, z / w] : [x, y, z]
}

export const m4Translation = (m: Mat4): Vec3 => [m[12]!, m[13]!, m[14]!]

/** Like three's `Matrix4.decompose`, including negative determinants. */
export function m4Decompose(m: Mat4): { t: Vec3; q: Quat; s: Vec3 } {
  let sx = Math.hypot(m[0]!, m[1]!, m[2]!)
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!)
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!)
  const det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!)
  if (det < 0) sx = -sx
  const ix = sx < EPS && sx > -EPS ? 1 : 1 / sx
  const iy = sy < EPS ? 1 : 1 / sy
  const iz = sz < EPS ? 1 : 1 / sz
  const m11 = m[0]! * ix, m21 = m[1]! * ix, m31 = m[2]! * ix
  const m12 = m[4]! * iy, m22 = m[5]! * iy, m32 = m[6]! * iy
  const m13 = m[8]! * iz, m23 = m[9]! * iz, m33 = m[10]! * iz
  const trace = m11 + m22 + m33
  let q: Quat
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33)
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33)
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22)
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]
  }
  return { t: [m[12]!, m[13]!, m[14]!], q: qNormalize(q), s: [sx, sy, sz] }
}

/** Cosine-eased curve through [t, value] keys, t ascending over [0, 1]. */
export function curve(points: ReadonlyArray<readonly [number, number]>): (t: number) => number {
  return (t: number): number => {
    if (points.length === 0) return 0
    const first = points[0]!
    const last = points[points.length - 1]!
    if (t <= first[0]) return first[1]
    if (t >= last[0]) return last[1]
    for (let k = 1; k < points.length; k++) {
      const [t1, v1] = points[k]!
      if (t <= t1) {
        const [t0, v0] = points[k - 1]!
        const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * u)
        return lerp(v0, v1, eased)
      }
    }
    return last[1]
  }
}
