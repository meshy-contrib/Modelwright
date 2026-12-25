// Metres, glTF space, measured on the final LOD0 geometry.

import type { Vec3 } from '@shared/common'
import { MESH_COLLIDER_NODE_PREFIX, colliderNodeName } from '@shared/domain/postprocess'
import type { ColliderRequest, ColliderSpec } from '@shared/domain/postprocess'
import { convexHull } from './hull'
import type { HullMesh } from './hull'
import { boundsOf, round6, roundVec3 } from './math'
import { simplifyToHardCap } from './simplify'
import type { WorkPrim } from './geometry'
import { concatGeometry } from './geometry'

export interface ColliderMesh {
  node: string
  position: Float32Array
  indices: Uint32Array
}

export interface ColliderFit {
  specs: ColliderSpec[]
  meshes: ColliderMesh[]
}

const IDENTITY_ROTATION: [number, number, number, number] = [0, 0, 0, 1]

export function fitBox(position: Float32Array): ColliderSpec | null {
  const b = boundsOf(position)
  if (b === null) return null
  return {
    type: 'box',
    center: roundVec3([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]),
    size: roundVec3([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]),
    rotation: IDENTITY_ROTATION
  }
}

/** Ritter's two-pass sphere, or the box-centred one when that is smaller. */
export function fitSphere(position: Float32Array): ColliderSpec | null {
  const b = boundsOf(position)
  if (b === null) return null
  const n = position.length / 3
  const far = (x: number, y: number, z: number): number => {
    let best = -1
    let index = 0
    for (let i = 0; i < n; i++) {
      const d = (position[i * 3]! - x) ** 2 + (position[i * 3 + 1]! - y) ** 2 + (position[i * 3 + 2]! - z) ** 2
      if (d > best) {
        best = d
        index = i
      }
    }
    return index
  }
  const p = far(position[0]!, position[1]!, position[2]!)
  const q = far(position[p * 3]!, position[p * 3 + 1]!, position[p * 3 + 2]!)
  let cx = (position[p * 3]! + position[q * 3]!) / 2
  let cy = (position[p * 3 + 1]! + position[q * 3 + 1]!) / 2
  let cz = (position[p * 3 + 2]! + position[q * 3 + 2]!) / 2
  let r = Math.hypot(position[p * 3]! - position[q * 3]!, position[p * 3 + 1]! - position[q * 3 + 1]!, position[p * 3 + 2]! - position[q * 3 + 2]!) / 2
  for (let i = 0; i < n; i++) {
    const dx = position[i * 3]! - cx, dy = position[i * 3 + 1]! - cy, dz = position[i * 3 + 2]! - cz
    const d = Math.hypot(dx, dy, dz)
    if (d > r) {
      const grown = (r + d) / 2
      const k = (grown - r) / d
      cx += dx * k
      cy += dy * k
      cz += dz * k
      r = grown
    }
  }
  const bx = (b.min[0] + b.max[0]) / 2, by = (b.min[1] + b.max[1]) / 2, bz = (b.min[2] + b.max[2]) / 2
  let boxRadius = 0
  for (let i = 0; i < n; i++) {
    boxRadius = Math.max(boxRadius, Math.hypot(position[i * 3]! - bx, position[i * 3 + 1]! - by, position[i * 3 + 2]! - bz))
  }
  if (boxRadius < r) return { type: 'sphere', center: roundVec3([bx, by, bz]), radius: round6(boxRadius) }
  return { type: 'sphere', center: roundVec3([cx, cy, cz]), radius: round6(r) }
}

/** Radius = 95th percentile of the distance to the axis. `trunk` measures it on the lowest quarter (trees). */
export function fitCapsule(position: Float32Array, direction: 0 | 1 | 2, fit: 'bounds' | 'trunk'): ColliderSpec | null {
  const b = boundsOf(position)
  if (b === null) return null
  const n = position.length / 3
  const u = (direction + 1) % 3
  const v = (direction + 2) % 3
  const trunkTop = b.min[1] + (b.max[1] - b.min[1]) * 0.25
  const use = (i: number): boolean => fit === 'bounds' || position[i * 3 + 1]! <= trunkTop
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity
  let used = 0
  for (let i = 0; i < n; i++) {
    if (!use(i)) continue
    used++
    const pu = position[i * 3 + u]!, pv = position[i * 3 + v]!
    if (pu < uMin) uMin = pu
    if (pu > uMax) uMax = pu
    if (pv < vMin) vMin = pv
    if (pv > vMax) vMax = pv
  }
  if (used === 0) return null
  const cu = (uMin + uMax) / 2
  const cv = (vMin + vMax) / 2
  const distances = new Float32Array(used)
  let k = 0
  for (let i = 0; i < n; i++) {
    if (use(i)) distances[k++] = Math.hypot(position[i * 3 + u]! - cu, position[i * 3 + v]! - cv)
  }
  distances.sort()
  const radius = distances[Math.min(used - 1, Math.floor(used * 0.95))]!
  const height = Math.max(b.max[direction] - b.min[direction], radius * 2)
  const center: Vec3 = [0, 0, 0]
  center[direction] = (b.min[direction] + b.max[direction]) / 2
  center[u] = cu
  center[v] = cv
  return { type: 'capsule', center: roundVec3(center), radius: round6(radius), height: round6(height), direction, rotation: IDENTITY_ROTATION }
}

function capsuleVolume(radius: number, height: number): number {
  return Math.PI * radius * radius * Math.max(0, height - 2 * radius) + (4 / 3) * Math.PI * radius ** 3
}

function meshProxy(prims: readonly WorkPrim[], maxTriangles: number): { position: Float32Array; indices: Uint32Array } {
  const bare: WorkPrim[] = prims.map((p) => ({ material: null, position: p.position, normal: null, uv0: null, uv1: null, color: null, indices: p.indices }))
  const all = concatGeometry(bare)
  const merged: WorkPrim = { material: null, position: all.position, normal: null, uv0: null, uv1: null, color: null, indices: all.indices }
  if (merged.indices.length / 3 <= maxTriangles) return { position: merged.position, indices: merged.indices }
  const { position, indices } = simplifyToHardCap([merged], maxTriangles).prims[0] ?? merged
  return { position, indices }
}

export interface ColliderInput {
  name: string
  request: ColliderRequest
  lod0: readonly WorkPrim[]
  levels: ReadonlyArray<{ nodes: string[]; triangles: number }>
}

export function fitColliders(input: ColliderInput): ColliderFit {
  const { request, name } = input
  if (request.mode === 'none' || input.lod0.length === 0) return { specs: [], meshes: [] }
  const { position } = concatGeometry(input.lod0)
  const box = fitBox(position)
  if (box === null) return { specs: [], meshes: [] }
  const only = (spec: ColliderSpec | null): ColliderFit => ({ specs: [spec ?? box], meshes: [] })

  switch (request.mode) {
    case 'box':
      return only(box)
    case 'sphere':
      return only(fitSphere(position))
    case 'capsule':
      return only(fitCapsule(position, request.capsuleDirection, request.capsuleFit))
    case 'convex': {
      const hull = convexHull(position, request.maxHullVertices)
      return hull === null ? only(box) : convexFit(name, hull)
    }
    case 'mesh': {
      const last = input.levels[input.levels.length - 1]
      const node = last?.nodes[0]
      if (last !== undefined && node !== undefined && last.triangles <= request.maxMeshTriangles) {
        return { specs: [{ type: 'mesh', node }], meshes: [] }
      }
      const proxy = meshProxy(input.lod0, request.maxMeshTriangles)
      const proxyNode = `${MESH_COLLIDER_NODE_PREFIX}${name}`
      return {
        specs: [{ type: 'mesh', node: proxyNode }],
        meshes: [{ node: proxyNode, position: proxy.position, indices: proxy.indices }]
      }
    }
    case 'auto': {
      // box when the hull fills its bounding box, capsule or sphere when it fills that primitive, else the hull
      const hull = convexHull(position, request.maxHullVertices)
      if (hull === null || box.type !== 'box') return only(box)
      const size = box.size
      const boxVolume = size[0] * size[1] * size[2]
      if (boxVolume > 0 && hull.fitVolume / boxVolume >= 0.8) return only(box)
      const order = ([0, 1, 2] as const).slice().sort((a, b) => size[b] - size[a])
      const longest = order[0]!, second = order[1]!, shortest = order[2]!
      if (size[second] > 0 && size[longest] / size[second] >= 2) {
        const capsule = fitCapsule(position, longest, 'bounds')
        if (capsule !== null && capsule.type === 'capsule') {
          const volume = capsuleVolume(capsule.radius, capsule.height)
          const fill = Math.min(hull.fitVolume, volume) / Math.max(hull.fitVolume, volume)
          if (fill >= 0.75) return only(capsule)
        }
      }
      if (size[shortest] > 0 && size[longest] / size[shortest] <= 1.25) {
        const sphere = fitSphere(position)
        if (sphere !== null && sphere.type === 'sphere') {
          const volume = (4 / 3) * Math.PI * sphere.radius ** 3
          if (volume > 0 && hull.fitVolume / volume >= 0.75) return only(sphere)
        }
      }
      return convexFit(name, hull)
    }
  }
}

function convexFit(name: string, hull: HullMesh): ColliderFit {
  const node = colliderNodeName(name, 0)
  return {
    specs: [{ type: 'convex', node, triangles: hull.indices.length / 3 }],
    meshes: [{ node, position: hull.position, indices: hull.indices }]
  }
}

/** Rigged or animated models get one primitive around the rest pose, also when a hull or a mesh was asked for. */
export function fitWrapperCollider(position: Float32Array, request: ColliderRequest, skinned: boolean): ColliderSpec[] {
  if (request.mode === 'none' || position.length === 0) return []
  const box = fitBox(position)
  if (box === null) return []
  if (request.mode === 'capsule' || (request.mode === 'auto' && skinned)) return [fitCapsule(position, request.capsuleDirection, 'bounds') ?? box]
  if (request.mode === 'sphere') return [fitSphere(position) ?? box]
  return [box]
}
