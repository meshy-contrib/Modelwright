// Three-way turns of 组装台 placements, in the assembled model's frame (+x forward, +y up, +z across):
//
//   rotation = Ry(yaw) · Rz(pitch) · Rx(roll)       (three.js Euler order 'YZX')

export interface PartTurn {
  /** Degrees about +y. */
  yaw: number
  /** Degrees about +z, positive = front up. */
  pitch: number
  /** Degrees about +x, positive = top leans towards +z. */
  roll: number
}

export type Quaternion = [number, number, number, number]

/** Angle between two quaternions in degrees. */
export function quaternionGapDegrees(p: readonly [number, number, number, number], q: readonly [number, number, number, number]): number {
  const np = Math.hypot(p[0], p[1], p[2], p[3]) || 1
  const nq = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  const a = [p[0] / np, p[1] / np, p[2] / np, p[3] / np]
  const b = [q[0] / nq, q[1] / nq, q[2] / nq, q[3] / nq]
  const sign = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]! < 0 ? -1 : 1
  const diff = Math.hypot(a[0]! - sign * b[0]!, a[1]! - sign * b[1]!, a[2]! - sign * b[2]!, a[3]! - sign * b[3]!)
  const sum = Math.hypot(a[0]! + sign * b[0]!, a[1]! + sign * b[1]!, a[2]! + sign * b[2]!, a[3]! + sign * b[3]!)
  return (4 * Math.atan2(diff, sum) * 180) / Math.PI
}

export const SAME_TURN_DEGREES = 1e-3

/** The recorded quaternion while the angles still agree with it, else the quaternion of the angles. */
export function exactRotation(row: { yawDegrees: number; pitchDegrees?: number; rollDegrees?: number; quaternion?: readonly [number, number, number, number] | null }): Quaternion {
  const fromAngles = turnQuaternion({ yaw: row.yawDegrees, pitch: row.pitchDegrees ?? 0, roll: row.rollDegrees ?? 0 })
  const q = row.quaternion ?? null
  if (q === null) return fromAngles
  return quaternionGapDegrees(q, fromAngles) <= SAME_TURN_DEGREES ? [q[0], q[1], q[2], q[3]] : fromAngles
}

const RAD = Math.PI / 180

export function turnQuaternion(turn: PartTurn): Quaternion {
  // three.js Euler → Quaternion, order 'YZX' (x = roll, y = yaw, z = pitch)
  const c1 = Math.cos((turn.roll * RAD) / 2), s1 = Math.sin((turn.roll * RAD) / 2)
  const c2 = Math.cos((turn.yaw * RAD) / 2), s2 = Math.sin((turn.yaw * RAD) / 2)
  const c3 = Math.cos((turn.pitch * RAD) / 2), s3 = Math.sin((turn.pitch * RAD) / 2)
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}

/** Angles in (−180, 180], pitch in [−90, 90], rounded to 0.1° unless `precise`. */
export function quaternionTurn(q: readonly [number, number, number, number], precise = false): PartTurn {
  const [x, y, z, w] = q
  const n = Math.hypot(x, y, z, w) || 1
  const qx = x / n, qy = y / n, qz = z / n, qw = w / n
  const m11 = 1 - 2 * (qy * qy + qz * qz)
  const m13 = 2 * (qx * qz + qy * qw)
  const m21 = 2 * (qx * qy + qz * qw)
  const m22 = 1 - 2 * (qx * qx + qz * qz)
  const m23 = 2 * (qy * qz - qx * qw)
  const m31 = 2 * (qx * qz - qy * qw)
  const m33 = 1 - 2 * (qx * qx + qy * qy)
  // three.js Euler.setFromRotationMatrix, order 'YZX'
  const pitch = Math.asin(Math.max(-1, Math.min(1, m21)))
  let roll: number, yaw: number
  if (Math.abs(m21) < 0.9999999) {
    roll = Math.atan2(-m23, m22)
    yaw = Math.atan2(-m31, m11)
  } else {
    roll = 0
    yaw = Math.atan2(m13, m33)
  }
  const out = precise ? wrapDegrees : tidyDegrees
  return { yaw: out(yaw / RAD), pitch: out(pitch / RAD), roll: out(roll / RAD) }
}

/** (−180, 180], without −0. */
function wrapDegrees(degrees: number): number {
  let a = degrees
  while (a > 180) a -= 360
  while (a <= -180) a += 360
  return a + 0
}

/** (−180, 180] to a tenth of a degree, without −0. */
export function tidyDegrees(degrees: number): number {
  let a = Math.round(degrees * 10) / 10
  while (a > 180) a -= 360
  while (a <= -180) a += 360
  return a + 0
}

export function rotatePoint(q: readonly [number, number, number, number], p: readonly [number, number, number]): [number, number, number] {
  const [qx, qy, qz, qw] = q
  const [px, py, pz] = p
  // t = 2 · cross(q.xyz, p), p' = p + w·t + cross(q.xyz, t)
  const tx = 2 * (qy * pz - qz * py), ty = 2 * (qz * px - qx * pz), tz = 2 * (qx * py - qy * px)
  return [px + qw * tx + (qy * tz - qz * ty), py + qw * ty + (qz * tx - qx * tz), pz + qw * tz + (qx * ty - qy * tx)]
}

export function isYawOnly(turn: PartTurn): boolean {
  return turn.pitch === 0 && turn.roll === 0
}
