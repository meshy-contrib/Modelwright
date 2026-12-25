// Unit of a clip's natural speed. The renderer samples below the model root, where an FBX can keep a 0.01 scale.
// The mesh worker samples in the file's scene.

/** Scene units of the file per second (glTF: metres), stored in the animation extras. */
export const SPEED_SPACE_FILE = 'file-scene/1'
/** Local units of the loaded model root per second, in memory only. */
export const SPEED_SPACE_ROOT = 'model-root/1'
export type SpeedSpace = typeof SPEED_SPACE_FILE | typeof SPEED_SPACE_ROOT

export interface ClipStatement {
  designed: true
  loop: boolean
  speed?: number
  speedSpace?: SpeedSpace
}

/** Null when the data is not the app's own statement or names no known space. */
export function statedSpeed(data: unknown): { speed: number; space: SpeedSpace } | null {
  if (data === null || typeof data !== 'object') return null
  const d = data as { designed?: unknown; loop?: unknown; speed?: unknown; speedSpace?: unknown }
  if (d.designed !== true || typeof d.loop !== 'boolean') return null
  if (typeof d.speed !== 'number' || !Number.isFinite(d.speed) || !(d.speed > 0)) return null
  if (d.speedSpace !== SPEED_SPACE_FILE && d.speedSpace !== SPEED_SPACE_ROOT) return null
  return { speed: d.speed, space: d.speedSpace }
}

export function withoutSpeed<T extends object>(data: T): T {
  if (!('speed' in data) && !('speedSpace' in data)) return data
  const { speed: _speed, speedSpace: _space, ...rest } = data as T & { speed?: unknown; speedSpace?: unknown }
  return rest as T
}

/** Uniform scale of a column-major 4×4 matrix. Null for a mirror, a shear or uneven axes. */
export function uniformScaleOf(m: ArrayLike<number>, tolerance = 1e-4): number | null {
  for (let i = 0; i < 16; i++) if (!Number.isFinite(m[i]!)) return null
  const x = [m[0]!, m[1]!, m[2]!]
  const y = [m[4]!, m[5]!, m[6]!]
  const z = [m[8]!, m[9]!, m[10]!]
  const len = (v: number[]): number => Math.hypot(v[0]!, v[1]!, v[2]!)
  const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!
  const lx = len(x)
  const ly = len(y)
  const lz = len(z)
  if (!(lx > 1e-12) || !(ly > 1e-12) || !(lz > 1e-12)) return null
  const mean = (lx + ly + lz) / 3
  if (Math.abs(lx - mean) > tolerance * mean || Math.abs(ly - mean) > tolerance * mean || Math.abs(lz - mean) > tolerance * mean) return null
  // shear
  if (Math.abs(dot(x, y)) / (lx * ly) > tolerance || Math.abs(dot(y, z)) / (ly * lz) > tolerance || Math.abs(dot(z, x)) / (lz * lx) > tolerance) return null
  // mirror
  const cross = [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!]
  if (!(dot(cross, z) > 0)) return null
  return mean
}
