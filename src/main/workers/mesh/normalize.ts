// Order: yaw, uniform scale, grid snap, then the pivot rule on the resulting AABB.

import type { Vec3 } from '@shared/common'
import type { PostProcessOptions } from '@shared/domain/postprocess'
import type { PivotRule } from '@shared/domain/preset'
import type { WorkPrim } from './geometry'
import { boundsOf, normalizeNormals, round6, unionBounds } from './math'

type NormalizeOptions = PostProcessOptions['normalize']

export interface NormalizePlan {
  scale: number
  yawDegrees: 0 | 90 | 180 | 270
  snap: Vec3
  /** In scaled and rotated space, subtracted last. */
  pivot: Vec3
}

export function boundsOfPrims(prims: readonly WorkPrim[]): { min: Vec3; max: Vec3 } | null {
  let b: { min: Vec3; max: Vec3 } | null = null
  for (const p of prims) b = unionBounds(b, boundsOf(p.position))
  return b
}

function yawPoint(p: Vec3, yaw: 0 | 90 | 180 | 270): Vec3 {
  switch (yaw) {
    case 0:
      return [p[0], p[1], p[2]]
    case 90:
      return [p[2], p[1], -p[0]]
    case 180:
      return [-p[0], p[1], -p[2]]
    case 270:
      return [-p[2], p[1], p[0]]
  }
}

export function yawToFaceZ(forward: Vec3): 0 | 90 | 180 | 270 {
  let best: 0 | 90 | 180 | 270 = 0
  let bestZ = -Infinity
  for (const yaw of [0, 90, 180, 270] as const) {
    const z = yawPoint(forward, yaw)[2]
    if (z > bestZ + 1e-9) {
      bestZ = z
      best = yaw
    }
  }
  return best
}

function pivotOf(rule: PivotRule, min: Vec3, max: Vec3): Vec3 {
  const cx = (min[0] + max[0]) / 2
  const cy = (min[1] + max[1]) / 2
  const cz = (min[2] + max[2]) / 2
  switch (rule) {
    case 'bottom-center':
      return [cx, min[1], cz]
    case 'center':
    case 'grip':
      return [cx, cy, cz]
    case 'grid-corner':
      return [max[0], min[1], min[2]]
    case 'keep-origin':
      return [0, 0, 0]
  }
}

/** `allowSnap` is false for rigged models: a skeleton root cannot take a non-uniform scale. */
export function planNormalize(bounds: { min: Vec3; max: Vec3 }, options: NormalizeOptions, allowSnap: boolean): NormalizePlan {
  const yaw = options.yawDegrees
  const a = yawPoint(bounds.min, yaw)
  const b = yawPoint(bounds.max, yaw)
  const min: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])]
  const max: Vec3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])]
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]

  let scale = 1
  if (options.scale !== null && options.scale.meters > 0) {
    const longest = Math.max(size[0], size[1], size[2])
    // a model without height is scaled by its longest side
    const measured = options.scale.axis === 'height' && size[1] > 0 ? size[1] : longest
    if (measured > 0) scale = options.scale.meters / measured
  }

  const snap: Vec3 = [1, 1, 1]
  if (allowSnap && options.snapToGrid !== null && options.snapToGrid > 0) {
    for (let axis = 0; axis < 3; axis++) {
      const dim = size[axis]! * scale
      if (!(dim > 0)) continue
      const snapped = Math.max(options.snapToGrid, Math.round(dim / options.snapToGrid) * options.snapToGrid)
      snap[axis] = snapped / dim
    }
  }

  const scaledMin: Vec3 = [min[0] * scale * snap[0], min[1] * scale * snap[1], min[2] * scale * snap[2]]
  const scaledMax: Vec3 = [max[0] * scale * snap[0], max[1] * scale * snap[1], max[2] * scale * snap[2]]
  let pivot: Vec3
  if (options.pivotPoint !== null) {
    const p = yawPoint(options.pivotPoint, yaw)
    pivot = [p[0] * scale * snap[0], p[1] * scale * snap[1], p[2] * scale * snap[2]]
  } else {
    pivot = pivotOf(options.pivot, scaledMin, scaledMax)
  }
  return { scale, yawDegrees: yaw, snap, pivot }
}

export function applyPlanToPoint(plan: NormalizePlan, p: Vec3): Vec3 {
  const r = yawPoint(p, plan.yawDegrees)
  return [
    r[0] * plan.scale * plan.snap[0] - plan.pivot[0],
    r[1] * plan.scale * plan.snap[1] - plan.pivot[1],
    r[2] * plan.scale * plan.snap[2] - plan.pivot[2]
  ]
}

export function bakeNormalize(prims: readonly WorkPrim[], plan: NormalizePlan): void {
  const yaw = plan.yawDegrees
  const sx = plan.scale * plan.snap[0], sy = plan.scale * plan.snap[1], sz = plan.scale * plan.snap[2]
  const [px, py, pz] = plan.pivot
  const uniform = plan.snap[0] === 1 && plan.snap[1] === 1 && plan.snap[2] === 1
  for (const prim of prims) {
    const pos = prim.position
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!
      let rx = x, rz = z
      if (yaw === 90) {
        rx = z
        rz = -x
      } else if (yaw === 180) {
        rx = -x
        rz = -z
      } else if (yaw === 270) {
        rx = -z
        rz = x
      }
      pos[i] = rx * sx - px
      pos[i + 1] = y * sy - py
      pos[i + 2] = rz * sz - pz
    }
    const normal = prim.normal
    if (normal && (yaw !== 0 || !uniform)) {
      for (let i = 0; i < normal.length; i += 3) {
        const x = normal[i]!, y = normal[i + 1]!, z = normal[i + 2]!
        let rx = x, rz = z
        if (yaw === 90) {
          rx = z
          rz = -x
        } else if (yaw === 180) {
          rx = -x
          rz = -z
        } else if (yaw === 270) {
          rx = -z
          rz = x
        }
        // normals take the inverse scale (the uniform factor cancels out)
        normal[i] = rx / plan.snap[0]
        normal[i + 1] = y / plan.snap[1]
        normal[i + 2] = rz / plan.snap[2]
      }
      if (!uniform) normalizeNormals(normal)
    }
  }
}

/** Moves every vertex within 1.5 % of the height above the bottom to the bottom. false = nothing to move. */
export function flattenBottom(prims: readonly WorkPrim[]): boolean {
  const bounds = boundsOfPrims(prims)
  if (bounds === null) return false
  const height = bounds.max[1] - bounds.min[1]
  if (!(height > 0)) return false
  const floor = bounds.min[1]
  const band = floor + height * 0.015
  let moved = false
  for (const prim of prims) {
    const pos = prim.position
    for (let i = 1; i < pos.length; i += 3) {
      const y = pos[i]!
      if (y !== floor && y <= band) {
        pos[i] = floor
        moved = true
      }
    }
  }
  return moved
}

export function planToRootTransform(plan: NormalizePlan): { translation: Vec3; rotation: [number, number, number, number]; scale: Vec3 } {
  const half = (plan.yawDegrees * Math.PI) / 360
  return {
    translation: [round6(-plan.pivot[0]), round6(-plan.pivot[1]), round6(-plan.pivot[2])],
    rotation: plan.yawDegrees === 0 ? [0, 0, 0, 1] : [0, Math.sin(half), 0, Math.cos(half)],
    scale: [plan.scale, plan.scale, plan.scale]
  }
}
