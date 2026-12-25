// Placement commands of the 组装台, pure functions over rows and bounds. Align follows Blender's Align Objects, snap
// follows Unreal's End key in six directions, turn and scale follow Unity's pivot mode.
import type { PartNodeTransform } from '@/viewer'

export type Vec3 = readonly [number, number, number]
/** 0 = 前后 (x), 1 = 上下 (y), 2 = 左右 (z) */
export type Axis = 0 | 1 | 2
export type AlignMode = 'min' | 'center' | 'max'

/** Axis-aligned, in the space of the row positions (the holders' parent). */
export interface PartBounds {
  name: string
  min: Vec3
  max: Vec3
}

const EPSILON = 1e-6

function side(bounds: PartBounds, axis: Axis, mode: AlignMode): number {
  if (mode === 'min') return bounds.min[axis]
  if (mode === 'max') return bounds.max[axis]
  return (bounds.min[axis] + bounds.max[axis]) / 2
}

function moved(row: PartNodeTransform, axis: Axis, delta: number): PartNodeTransform {
  const position: [number, number, number] = [row.position[0], row.position[1], row.position[2]]
  position[axis] = round(position[axis] + delta)
  return { ...row, position }
}

/** To 0.1 mm. */
export function round(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function unionBounds(bounds: readonly PartBounds[], names: readonly string[]): { min: Vec3; max: Vec3 } | null {
  let out: { min: [number, number, number]; max: [number, number, number] } | null = null
  for (const entry of bounds) {
    if (!names.includes(entry.name)) continue
    if (out === null) out = { min: [...entry.min] as [number, number, number], max: [...entry.max] as [number, number, number] }
    else
      for (let k = 0; k < 3; k++) {
        out.min[k] = Math.min(out.min[k]!, entry.min[k]!)
        out.max[k] = Math.max(out.max[k]!, entry.max[k]!)
      }
  }
  return out
}

export function alignParts(
  rows: readonly PartNodeTransform[],
  bounds: readonly PartBounds[],
  names: readonly string[],
  reference: string,
  axis: Axis,
  mode: AlignMode
): PartNodeTransform[] {
  const target = bounds.find((entry) => entry.name === reference)
  if (target === undefined) return [...rows]
  const goal = side(target, axis, mode)
  return rows.map((row) => {
    if (row.name === reference || !names.includes(row.name)) return row
    const own = bounds.find((entry) => entry.name === row.name)
    if (own === undefined) return row
    const delta = goal - side(own, axis, mode)
    return Math.abs(delta) < EPSILON ? row : moved(row, axis, delta)
  })
}

/** Moves `names` until they touch the nearest part whose footprint overlaps theirs, null = nothing in the way. */
export function snapToNeighbour(
  rows: readonly PartNodeTransform[],
  bounds: readonly PartBounds[],
  names: readonly string[],
  axis: Axis,
  direction: 1 | -1
): PartNodeTransform[] | null {
  const group = unionBounds(bounds, names)
  if (group === null) return null
  const [a, b] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1]
  let gap: number | null = null
  for (const other of bounds) {
    if (names.includes(other.name)) continue
    const overlaps = other.min[a]! < group.max[a]! - EPSILON && other.max[a]! > group.min[a]! + EPSILON && other.min[b]! < group.max[b]! - EPSILON && other.max[b]! > group.min[b]! + EPSILON
    if (!overlaps) continue
    const distance = direction === 1 ? other.min[axis]! - group.max[axis]! : group.min[axis]! - other.max[axis]!
    if (distance < -EPSILON) continue // already past it
    if (gap === null || distance < gap) gap = distance
  }
  if (gap === null) return null
  const delta = direction * gap
  return rows.map((row) => (names.includes(row.name) && Math.abs(delta) >= EPSILON ? moved(row, axis, delta) : row))
}

/** The reference turns in place, the others orbit it. */
export function turnParts(rows: readonly PartNodeTransform[], names: readonly string[], reference: string, deltaDeg: number): PartNodeTransform[] {
  const pivot = rows.find((row) => row.name === reference)?.position ?? null
  const angle = (deltaDeg * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return rows.map((row) => {
    if (!names.includes(row.name)) return row
    let position: [number, number, number] = [row.position[0], row.position[1], row.position[2]]
    if (pivot !== null && row.name !== reference) {
      // right-handed, y up: x' = px + dx·cos + dz·sin, z' = pz − dx·sin + dz·cos
      const dx = row.position[0] - pivot[0]
      const dz = row.position[2] - pivot[2]
      position = [round(pivot[0] + dx * cos + dz * sin), row.position[1], round(pivot[2] - dx * sin + dz * cos)]
    }
    return { ...row, position, yawDegrees: normaliseYaw(row.yawDegrees + deltaDeg) }
  })
}

export function scaleParts(rows: readonly PartNodeTransform[], names: readonly string[], reference: string, factor: number): PartNodeTransform[] {
  const pivot = rows.find((row) => row.name === reference)?.position ?? null
  return rows.map((row) => {
    if (!names.includes(row.name)) return row
    let position: [number, number, number] = [row.position[0], row.position[1], row.position[2]]
    if (pivot !== null && row.name !== reference) position = [round(pivot[0] + (row.position[0] - pivot[0]) * factor), round(pivot[1] + (row.position[1] - pivot[1]) * factor), round(pivot[2] + (row.position[2] - pivot[2]) * factor)]
    return { ...row, position, scale: Math.max(0.01, Math.round(row.scale * factor * 10000) / 10000) }
  })
}

export function nudgeParts(rows: readonly PartNodeTransform[], names: readonly string[], axis: Axis, delta: number): PartNodeTransform[] {
  return rows.map((row) => (names.includes(row.name) ? moved(row, axis, delta) : row))
}

/** Yaw in (−180, 180]. */
export function normaliseYaw(degrees: number): number {
  let yaw = Math.round(degrees * 10) / 10
  while (yaw > 180) yaw -= 360
  while (yaw <= -180) yaw += 360
  return yaw
}
