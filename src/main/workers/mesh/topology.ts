// Position-welded topology and the auto-fixes on it. Edges are packed keys in a sorted Float64Array, since models can
// have a few million triangles.

import { MeshoptSimplifier } from 'meshoptimizer'
import type { TopologyReport } from '@shared/domain/asset'
import { compactPrim, concatGeometry, vertexCount as vertexCountOf } from './geometry'
import type { WorkPrim } from './geometry'
import { closestOnTriangle, normalizeNormals } from './math'

// A floater is a component below both size limits and out of contact with the rest.
/** Share of the surface area. */
const FLOATER_AREA_SHARE = 0.01
/** Bounding-box diagonal as a share of the model's. */
const FLOATER_DIAGONAL_SHARE = 0.05
/** Distance to other geometry as a share of the model's diagonal. */
const CONTACT_SHARE = 0.005

const MAX_REPORTED_COMPONENTS = 256

export interface ComponentInfo {
  triangles: number
  area: number
  diagonal: number
  closed: boolean
  signedVolume: number
}

export interface Topology {
  report: TopologyReport
  /** Per triangle, index into `components`, -1 for degenerate ones. */
  triangleComponent: Int32Array
  degenerate: Uint8Array
  components: ComponentInfo[]
  largest: number
  totalArea: number
  modelDiagonal: number
  /** 1 = no contact with a non-candidate component, directly or through other candidates. */
  detachedAmong(candidate: Uint8Array): Uint8Array
}

const GRID = 128

/** Keys have to stay exact integers in a double. */
const MAX_FINE_CELLS = 2 ** 50

/** Vertices in one fine cell (edge `contact / √3`) all touch each other and form one union-find set. */
interface Cluster {
  vertices: number[]
  component: number
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
  stamp: number
}

/** Contact = a vertex within `contact` of another component's triangle, transitive (rivet on hoop on barrel). */
function findDetached(
  position: Float32Array,
  indices: Uint32Array,
  remap: Uint32Array,
  triangleComponent: Int32Array,
  componentCount: number,
  candidate: Uint8Array,
  contact: number
): Uint8Array {
  const detached = new Uint8Array(componentCount)
  const vertexCount = position.length / 3
  const triangleTotal = indices.length / 3
  const seen = new Uint8Array(vertexCount)
  const vertices: number[] = []
  const owner: number[] = []
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let t = 0; t < triangleTotal; t++) {
    const comp = triangleComponent[t]!
    if (comp < 0 || !candidate[comp]) continue
    for (let k = 0; k < 3; k++) {
      const v = remap[indices[t * 3 + k]!]!
      if (seen[v]) continue
      seen[v] = 1
      vertices.push(v)
      owner.push(comp)
      const x = position[v * 3]!, y = position[v * 3 + 1]!, z = position[v * 3 + 2]!
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  if (vertices.length === 0) return detached

  const parent = new Int32Array(componentCount)
  for (let i = 0; i < componentCount; i++) parent[i] = i
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!
      x = parent[x]!
    }
    return x
  }

  // pass 1: vertices in the same fine cell join their components
  const fine = contact / Math.sqrt(3)
  const fx = fine > 0 ? Math.floor((maxX - minX) / fine) + 1 : Infinity
  const fy = fine > 0 ? Math.floor((maxY - minY) / fine) + 1 : Infinity
  const fz = fine > 0 ? Math.floor((maxZ - minZ) / fine) + 1 : Infinity
  const proximity = fx * fy * fz <= MAX_FINE_CELLS
  const clusters: Cluster[] = []
  const clusterOfCell = new Map<number, Cluster>()
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]!
    const x = position[v * 3]!, y = position[v * 3 + 1]!, z = position[v * 3 + 2]!
    let cluster: Cluster | undefined
    let key = -1
    if (proximity) {
      key = Math.floor((x - minX) / fine) + fx * (Math.floor((y - minY) / fine) + fy * Math.floor((z - minZ) / fine))
      cluster = clusterOfCell.get(key)
    }
    if (cluster === undefined) {
      cluster = { vertices: [v], component: owner[i]!, minX: x, minY: y, minZ: z, maxX: x, maxY: y, maxZ: z, stamp: -1 }
      clusters.push(cluster)
      if (proximity) clusterOfCell.set(key, cluster)
      continue
    }
    cluster.vertices.push(v)
    if (x < cluster.minX) cluster.minX = x
    if (x > cluster.maxX) cluster.maxX = x
    if (y < cluster.minY) cluster.minY = y
    if (y > cluster.maxY) cluster.maxY = y
    if (z < cluster.minZ) cluster.minZ = z
    if (z > cluster.maxZ) cluster.maxZ = z
    const ra = find(owner[i]!), rb = find(cluster.component)
    if (ra !== rb) parent[ra] = rb
  }

  minX -= contact
  minY -= contact
  minZ -= contact
  maxX += contact
  maxY += contact
  maxZ += contact
  const cell = Math.max(contact * 2, Math.max(maxX - minX, maxY - minY, maxZ - minZ) / GRID, 1e-12)
  const cellOf = (v: number, origin: number): number => Math.min(GRID - 1, Math.max(0, Math.floor((v - origin) / cell)))
  const grid = new Map<number, Cluster[]>()
  for (const cluster of clusters) {
    const ix1 = cellOf(cluster.maxX, minX), iy1 = cellOf(cluster.maxY, minY), iz1 = cellOf(cluster.maxZ, minZ)
    for (let iz = cellOf(cluster.minZ, minZ); iz <= iz1; iz++) {
      for (let iy = cellOf(cluster.minY, minY); iy <= iy1; iy++) {
        for (let ix = cellOf(cluster.minX, minX); ix <= ix1; ix++) {
          const key = ix + iy * GRID + iz * GRID * GRID
          const list = grid.get(key)
          if (list) list.push(cluster)
          else grid.set(key, [cluster])
        }
      }
    }
  }
  const occupied = [...grid.keys()]
  const contact2 = contact * contact

  // pass 2: a candidate vertex within `contact` of a triangle of another set joins the two
  for (let t = 0; t < triangleTotal; t++) {
    const comp = triangleComponent[t]!
    if (comp < 0) continue
    const a = remap[indices[t * 3]!]! * 3, b = remap[indices[t * 3 + 1]!]! * 3, c = remap[indices[t * 3 + 2]!]! * 3
    const ax = position[a]!, ay = position[a + 1]!, az = position[a + 2]!
    const bx = position[b]!, by = position[b + 1]!, bz = position[b + 2]!
    const cx = position[c]!, cy = position[c + 1]!, cz = position[c + 2]!
    const x0 = Math.min(ax, bx, cx) - contact, x1 = Math.max(ax, bx, cx) + contact
    const y0 = Math.min(ay, by, cy) - contact, y1 = Math.max(ay, by, cy) + contact
    const z0 = Math.min(az, bz, cz) - contact, z1 = Math.max(az, bz, cz) + contact
    if (x1 < minX || x0 > maxX || y1 < minY || y0 > maxY || z1 < minZ || z0 > maxZ) continue
    const ix0 = cellOf(x0, minX), ix1 = cellOf(x1, minX)
    const iy0 = cellOf(y0, minY), iy1 = cellOf(y1, minY)
    const iz0 = cellOf(z0, minZ), iz1 = cellOf(z1, minZ)
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const length = Math.hypot(nx, ny, nz)
    nx /= length
    ny /= length
    nz /= length
    const planeD = nx * ax + ny * ay + nz * az
    const test = (list: Cluster[]): void => {
      for (const cluster of list) {
        if (cluster.stamp === t) continue
        cluster.stamp = t
        const rc = find(cluster.component), rt = find(comp)
        if (rc === rt) continue
        if (cluster.maxX < x0 || cluster.minX > x1 || cluster.maxY < y0 || cluster.minY > y1 || cluster.maxZ < z0 || cluster.minZ > z1) continue
        const mx = (cluster.minX + cluster.maxX) / 2, my = (cluster.minY + cluster.maxY) / 2, mz = (cluster.minZ + cluster.maxZ) / 2
        const reach = (Math.abs(nx) * (cluster.maxX - cluster.minX) + Math.abs(ny) * (cluster.maxY - cluster.minY) + Math.abs(nz) * (cluster.maxZ - cluster.minZ)) / 2
        if (Math.abs(nx * mx + ny * my + nz * mz - planeD) - reach > contact) continue
        for (const vertex of cluster.vertices) {
          const v = vertex * 3
          if (closestOnTriangle(position[v]!, position[v + 1]!, position[v + 2]!, ax, ay, az, bx, by, bz, cx, cy, cz).d2 <= contact2) {
            parent[rc] = rt
            break
          }
        }
      }
    }
    const cells = (ix1 - ix0 + 1) * (iy1 - iy0 + 1) * (iz1 - iz0 + 1)
    if (cells <= occupied.length) {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let iy = iy0; iy <= iy1; iy++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const list = grid.get(ix + iy * GRID + iz * GRID * GRID)
            if (list) test(list)
          }
        }
      }
    } else {
      for (const key of occupied) {
        const ix = key % GRID, iy = Math.floor(key / GRID) % GRID, iz = Math.floor(key / (GRID * GRID))
        if (ix < ix0 || ix > ix1 || iy < iy0 || iy > iy1 || iz < iz0 || iz > iz1) continue
        const list = grid.get(key)
        if (list) test(list)
      }
    }
  }
  const anchored = new Uint8Array(componentCount)
  for (let i = 0; i < componentCount; i++) if (!candidate[i]) anchored[find(i)] = 1
  for (let i = 0; i < componentCount; i++) if (candidate[i] && !anchored[find(i)]) detached[i] = 1
  return detached
}

/** Limit of the squared cross product, (1e-12 · diagonal²)². */
function degenerateCross2(modelDiagonal: number): number {
  const extent = modelDiagonal > 0 ? modelDiagonal : 1
  return (1e-12 * extent * extent) ** 2
}

export function buildTopology(position: Float32Array, indices: Uint32Array): Topology {
  const vertexCount = position.length / 3
  const triangleTotal = indices.length / 3
  const remap = vertexCount > 0 ? MeshoptSimplifier.generatePositionRemap(position, 3) : new Uint32Array(0)

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < vertexCount; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const modelDiagonal = vertexCount > 0 ? Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) : 0
  const cx = vertexCount > 0 ? (minX + maxX) / 2 : 0
  const cy = vertexCount > 0 ? (minY + maxY) / 2 : 0
  const cz = vertexCount > 0 ? (minZ + maxZ) / 2 : 0
  const crossEps = degenerateCross2(modelDiagonal)

  const parent = new Int32Array(vertexCount)
  for (let i = 0; i < vertexCount; i++) parent[i] = i
  const find = (x: number): number => {
    let r = x
    while (parent[r] !== r) r = parent[r]!
    while (parent[x] !== r) {
      const next = parent[x]!
      parent[x] = r
      x = next
    }
    return r
  }

  const degenerate = new Uint8Array(triangleTotal)
  const area2 = new Float64Array(triangleTotal)
  const keys = new Float64Array(triangleTotal * 3)
  let keyCount = 0
  let degenerateCount = 0
  for (let t = 0; t < triangleTotal; t++) {
    const a = remap[indices[t * 3]!]!, b = remap[indices[t * 3 + 1]!]!, c = remap[indices[t * 3 + 2]!]!
    const ax = position[a * 3]!, ay = position[a * 3 + 1]!, az = position[a * 3 + 2]!
    const ux = position[b * 3]! - ax, uy = position[b * 3 + 1]! - ay, uz = position[b * 3 + 2]! - az
    const vx = position[c * 3]! - ax, vy = position[c * 3 + 1]! - ay, vz = position[c * 3 + 2]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const cross2 = nx * nx + ny * ny + nz * nz
    if (a === b || b === c || a === c || !(cross2 > crossEps)) {
      degenerate[t] = 1
      degenerateCount++
      continue
    }
    area2[t] = Math.sqrt(cross2)
    // key = (lo · V + hi) · 2 + direction bit, exact in a double while V < ~67 million
    keys[keyCount++] = (a < b ? a * vertexCount + b : b * vertexCount + a) * 2 + (a < b ? 1 : 0)
    keys[keyCount++] = (b < c ? b * vertexCount + c : c * vertexCount + b) * 2 + (b < c ? 1 : 0)
    keys[keyCount++] = (c < a ? c * vertexCount + a : a * vertexCount + c) * 2 + (c < a ? 1 : 0)
    parent[find(a)] = find(b)
    parent[find(b)] = find(c)
  }

  const sorted = keys.subarray(0, keyCount).sort()
  let boundaryEdges = 0
  let nonManifoldEdges = 0
  let inconsistentEdges = 0
  let totalEdges = 0
  const open = new Uint8Array(vertexCount)
  for (let i = 0; i < keyCount; ) {
    const edge = Math.floor(sorted[i]! / 2)
    let uses = 0
    let forward = 0
    while (i < keyCount && Math.floor(sorted[i]! / 2) === edge) {
      uses++
      if (sorted[i]! % 2 === 1) forward++
      i++
    }
    totalEdges++
    if (uses === 1) {
      boundaryEdges++
      open[find(Math.floor(edge / vertexCount))] = 1
    } else if (uses > 2) {
      nonManifoldEdges++
      open[find(Math.floor(edge / vertexCount))] = 1
    } else if (forward !== 1) {
      inconsistentEdges++
    }
  }

  const componentOfRoot = new Int32Array(vertexCount).fill(-1)
  const triangleComponent = new Int32Array(triangleTotal).fill(-1)
  const components: ComponentInfo[] = []
  const boxes: number[] = []
  let totalArea = 0
  for (let t = 0; t < triangleTotal; t++) {
    if (degenerate[t]) continue
    const a = remap[indices[t * 3]!]!, b = remap[indices[t * 3 + 1]!]!, c = remap[indices[t * 3 + 2]!]!
    const root = find(a)
    let id = componentOfRoot[root]!
    if (id === -1) {
      id = components.length
      componentOfRoot[root] = id
      components.push({ triangles: 0, area: 0, diagonal: 0, closed: open[root] === 0, signedVolume: 0 })
      boxes.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity)
    }
    triangleComponent[t] = id
    const comp = components[id]!
    const area = area2[t]! / 2
    comp.triangles++
    comp.area += area
    totalArea += area
    const ax = position[a * 3]! - cx, ay = position[a * 3 + 1]! - cy, az = position[a * 3 + 2]! - cz
    const bx = position[b * 3]! - cx, by = position[b * 3 + 1]! - cy, bz = position[b * 3 + 2]! - cz
    const dx = position[c * 3]! - cx, dy = position[c * 3 + 1]! - cy, dz = position[c * 3 + 2]! - cz
    comp.signedVolume += (ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx)) / 6
    const o = id * 6
    boxes[o] = Math.min(boxes[o]!, ax, bx, dx)
    boxes[o + 1] = Math.min(boxes[o + 1]!, ay, by, dy)
    boxes[o + 2] = Math.min(boxes[o + 2]!, az, bz, dz)
    boxes[o + 3] = Math.max(boxes[o + 3]!, ax, bx, dx)
    boxes[o + 4] = Math.max(boxes[o + 4]!, ay, by, dy)
    boxes[o + 5] = Math.max(boxes[o + 5]!, az, bz, dz)
  }
  let largest = -1
  for (let i = 0; i < components.length; i++) {
    const comp = components[i]!
    const o = i * 6
    comp.diagonal = Math.hypot(boxes[o + 3]! - boxes[o]!, boxes[o + 4]! - boxes[o + 1]!, boxes[o + 5]! - boxes[o + 2]!)
    if (largest === -1 || comp.area > components[largest]!.area) largest = i
  }

  const contact = modelDiagonal * CONTACT_SHARE
  let last: { candidate: Uint8Array; detached: Uint8Array } | null = null
  const detachedAmong = (candidate: Uint8Array): Uint8Array => {
    if (last !== null && last.candidate.length === candidate.length && last.candidate.every((flag, i) => flag === candidate[i])) return last.detached
    const detached = findDetached(position, indices, remap, triangleComponent, components.length, candidate, contact)
    last = { candidate: candidate.slice(), detached }
    return detached
  }
  const small = new Uint8Array(components.length)
  let anySmall = false
  for (let i = 0; i < components.length; i++) {
    if (i !== largest && isSmall(components[i]!, totalArea, modelDiagonal)) {
      small[i] = 1
      anySmall = true
    }
  }
  let floaters = 0
  if (anySmall) {
    const detached = detachedAmong(small)
    for (let i = 0; i < detached.length; i++) floaters += detached[i]!
  }
  let largestClosed = -1
  for (let i = 0; i < components.length; i++) {
    const comp = components[i]!
    if (comp.closed && (largestClosed === -1 || comp.area > components[largestClosed]!.area)) largestClosed = i
  }

  return {
    report: {
      triangles: triangleTotal,
      degenerate: degenerateCount,
      boundaryEdges,
      nonManifoldEdges,
      inconsistentEdges,
      totalEdges,
      components: [...components]
        .sort((a, b) => b.triangles - a.triangles)
        .slice(0, MAX_REPORTED_COMPONENTS)
        .map((c) => ({ triangles: c.triangles, diagonal: c.diagonal, closed: c.closed, signedVolume: c.signedVolume })),
      floaters,
      inverted: largestClosed !== -1 && components[largestClosed]!.signedVolume < 0
    },
    triangleComponent,
    degenerate,
    components,
    largest,
    totalArea,
    modelDiagonal,
    detachedAmong
  }
}

function isSmall(comp: ComponentInfo, totalArea: number, modelDiagonal: number, areaShare = FLOATER_AREA_SHARE): boolean {
  if (totalArea <= 0 || modelDiagonal <= 0) return false
  return comp.area < totalArea * areaShare && comp.diagonal < modelDiagonal * FLOATER_DIAGONAL_SHARE
}

export interface FixTopologyOptions {
  dropDegenerate: boolean
  /** Percent of the total surface area, 0 = keep all. */
  removeIslandsBelowAreaPct: number
  fixInverted: boolean
  capHoles?: CapHolesOptions | null
}

export function fixTopology(prims: WorkPrim[], options: FixTopologyOptions): void {
  const cap = options.capHoles ?? null
  if (!options.dropDegenerate && options.removeIslandsBelowAreaPct <= 0 && !options.fixInverted && cap === null) return
  const { position, indices } = concatGeometry(prims)
  const topo = buildTopology(position, indices)

  const removeComponent = new Uint8Array(topo.components.length)
  const flipComponent = new Uint8Array(topo.components.length)
  if (options.removeIslandsBelowAreaPct > 0 && topo.totalArea > 0) {
    const candidate = new Uint8Array(topo.components.length)
    let any = false
    for (let i = 0; i < topo.components.length; i++) {
      if (i !== topo.largest && isSmall(topo.components[i]!, topo.totalArea, topo.modelDiagonal, options.removeIslandsBelowAreaPct / 100)) {
        candidate[i] = 1
        any = true
      }
    }
    if (any) {
      removeComponent.set(topo.detachedAmong(candidate))
    }
  }
  if (options.fixInverted) {
    // a closed shell with negative signed volume faces inwards
    for (let i = 0; i < topo.components.length; i++) {
      const comp = topo.components[i]!
      if (!removeComponent[i] && comp.closed && comp.signedVolume < 0) flipComponent[i] = 1
    }
  }

  let triangle = 0
  for (let p = 0; p < prims.length; p++) {
    const prim = prims[p]!
    const idx = prim.indices
    const kept = new Uint32Array(idx.length)
    let k = 0
    let changed = false
    let flipVertices: Uint8Array | null = null
    for (let t = 0; t < idx.length; t += 3, triangle++) {
      const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
      if (topo.degenerate[triangle]) {
        if (options.dropDegenerate) {
          changed = true
          continue
        }
        kept[k++] = a
        kept[k++] = b
        kept[k++] = c
        continue
      }
      const comp = topo.triangleComponent[triangle]!
      if (removeComponent[comp]) {
        changed = true
        continue
      }
      if (flipComponent[comp]) {
        changed = true
        flipVertices ??= new Uint8Array(prim.position.length / 3)
        flipVertices[a] = 1
        flipVertices[b] = 1
        flipVertices[c] = 1
        kept[k++] = a
        kept[k++] = c
        kept[k++] = b
        continue
      }
      kept[k++] = a
      kept[k++] = b
      kept[k++] = c
    }
    if (!changed) continue
    prim.indices = kept.slice(0, k)
    if (flipVertices && prim.normal) {
      const normal = prim.normal
      for (let v = 0; v < flipVertices.length; v++) {
        if (!flipVertices[v]) continue
        normal[v * 3] = -normal[v * 3]!
        normal[v * 3 + 1] = -normal[v * 3 + 1]!
        normal[v * 3 + 2] = -normal[v * 3 + 2]!
      }
    }
    compactPrim(prim)
  }
  for (let p = prims.length - 1; p >= 0; p--) {
    if (prims[p]!.indices.length === 0) prims.splice(p, 1)
  }
  if (cap !== null) {
    // caps are wound to match the final neighbours. Flash first, a flap breaks the loop of its rim
    const trimmed = trimFlaps(prims)
    const capped = capHoles(prims, cap)
    if (options.fixInverted && (trimmed || capped)) {
      // a shell that was open until now could not be tested above
      fixTopology(prims, { dropDegenerate: false, removeIslandsBelowAreaPct: 0, fixInverted: true })
    }
  }
}

const NO_POINTS: ReadonlyArray<{ w: number; t: number }> = []

/** `flatWithin` after decimation, as a share of the extent: one micrometre on a metre. */
export const COLLAPSED_FLAT_SHARE = 1e-6
const COINCIDENT_SHARE = 1e-9
const MAX_CUTS_PER_TRIANGLE = 256

/**
 * Removes triangles flattened to nothing (ground snap, collapsed fins) without opening the mesh:
 *   - two corners share a position: folds away with the neighbour across that edge
 *   - three positions on one line: the neighbour on the long side is split at the middle corner
 * `flatWithin` is the distance that still counts as on the line or as one position, 0 = exact. false = none found.
 */
export function removeCollapsedTriangles(prims: WorkPrim[], flatWithin = 0): boolean {
  const { position, indices, offsets } = concatGeometry(prims)
  const vertexTotal = position.length / 3
  const triangleTotal = indices.length / 3
  if (vertexTotal === 0 || triangleTotal === 0) return false
  let remap = MeshoptSimplifier.generatePositionRemap(position, 3)
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < vertexTotal; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
  const crossEps = degenerateCross2(diagonal)
  // rounding can write one point twice (centre line of a mirrored model at x = ±1e-18)
  const gap = Math.max(flatWithin, (Number.isFinite(diagonal) ? diagonal : 0) * COINCIDENT_SHARE)
  const gap2 = gap * gap
  if (gap2 > 0) {
    const same = new Int32Array(vertexTotal)
    for (let i = 0; i < vertexTotal; i++) same[i] = i
    const root = (x: number): number => {
      let r = x
      while (same[r] !== r) r = same[r]!
      while (same[x] !== r) {
        const next = same[x]!
        same[x] = r
        x = next
      }
      return r
    }
    let merged = false
    for (let t = 0; t < triangleTotal; t++) {
      for (let k = 0; k < 3; k++) {
        const u = remap[indices[t * 3 + k]!]!, v = remap[indices[t * 3 + ((k + 1) % 3)]!]!
        if (u === v) continue
        const d2 = (position[v * 3]! - position[u * 3]!) ** 2 + (position[v * 3 + 1]! - position[u * 3 + 1]!) ** 2 + (position[v * 3 + 2]! - position[u * 3 + 2]!) ** 2
        if (!(d2 <= gap2)) continue
        const ru = root(u), rv = root(v)
        if (ru < rv) same[rv] = ru
        else if (rv < ru) same[ru] = rv
        merged = true
      }
    }
    if (merged) {
      for (let p = 0; p < prims.length; p++) {
        const own = prims[p]!.position
        const base = offsets[p]!
        for (let i = 0; i * 3 < own.length; i++) {
          const at = remap[base + i]!
          const to = root(at)
          if (to === at) continue
          for (let k = 0; k < 3; k++) {
            own[i * 3 + k] = position[to * 3 + k]!
            position[(base + i) * 3 + k] = position[to * 3 + k]!
          }
        }
      }
      remap = MeshoptSimplifier.generatePositionRemap(position, 3)
    }
  }
  const cross2 = (a: number, b: number, c: number): number => {
    const ax = position[a * 3]!, ay = position[a * 3 + 1]!, az = position[a * 3 + 2]!
    const ux = position[b * 3]! - ax, uy = position[b * 3 + 1]! - ay, uz = position[b * 3 + 2]! - az
    const vx = position[c * 3]! - ax, vy = position[c * 3 + 1]! - ay, vz = position[c * 3 + 2]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    return nx * nx + ny * ny + nz * nz
  }
  const flat2 = flatWithin > 0 ? flatWithin * flatWithin : 0
  const span2 = (a: number, b: number): number => (position[b * 3]! - position[a * 3]!) ** 2 + (position[b * 3 + 1]! - position[a * 3 + 1]!) ** 2 + (position[b * 3 + 2]! - position[a * 3 + 2]!) ** 2
  const onOneLine = (a: number, b: number, c: number): boolean => {
    const area2 = cross2(a, b, c)
    if (!(area2 > crossEps)) return true
    return flat2 > 0 && area2 <= flat2 * Math.max(span2(a, b), span2(b, c), span2(a, c))
  }

  // 0 = kept, 1 = folded, 2 = a line through three positions
  const kind = new Uint8Array(triangleTotal)
  const run = new Int32Array(vertexTotal).fill(-1)
  const find = (x: number): number => {
    let r = x
    while (run[r] !== r) r = run[r]!
    while (run[x] !== r) {
      const next = run[x]!
      run[x] = r
      x = next
    }
    return r
  }
  let found = false
  let lines = false
  for (let t = 0; t < triangleTotal; t++) {
    const a = remap[indices[t * 3]!]!, b = remap[indices[t * 3 + 1]!]!, c = remap[indices[t * 3 + 2]!]!
    if (a === b || b === c || a === c) {
      kind[t] = 1
    } else if (onOneLine(a, b, c)) {
      kind[t] = 2
      lines = true
      for (const v of [a, b, c]) if (run[v] === -1) run[v] = v
      run[find(a)] = find(b)
      run[find(b)] = find(c)
    } else {
      continue
    }
    found = true
  }
  if (!found) return false

  const members = new Map<number, number[]>()
  if (lines) {
    for (let v = 0; v < vertexTotal; v++) {
      if (run[v] === -1) continue
      const root = find(v)
      const list = members.get(root)
      if (list) list.push(v)
      else members.set(root, [v])
    }
  }
  const between = (u: number, v: number): ReadonlyArray<{ w: number; t: number }> => {
    if (run[u] === -1 || run[v] === -1) return NO_POINTS
    const root = find(u)
    if (root !== find(v)) return NO_POINTS
    const ux = position[u * 3]!, uy = position[u * 3 + 1]!, uz = position[u * 3 + 2]!
    const dx = position[v * 3]! - ux, dy = position[v * 3 + 1]! - uy, dz = position[v * 3 + 2]! - uz
    const length2 = dx * dx + dy * dy + dz * dz
    if (!(length2 > 0)) return NO_POINTS
    const out: Array<{ w: number; t: number }> = []
    for (const w of members.get(root) ?? []) {
      if (w === u || w === v) continue
      const t = ((position[w * 3]! - ux) * dx + (position[w * 3 + 1]! - uy) * dy + (position[w * 3 + 2]! - uz) * dz) / length2
      // |cross|² = (|uv| · distance from uv)²
      const off2 = cross2(u, v, w)
      if (t > 0 && t < 1 && t * t * length2 > gap2 && (1 - t) * (1 - t) * length2 > gap2 && (!(off2 > crossEps) || off2 <= flat2 * length2)) out.push({ w, t })
    }
    return out.sort((x, y) => x.t - y.t)
  }

  let triangle = 0
  for (let p = 0; p < prims.length; p++) {
    const prim = prims[p]!
    const base = offsets[p]!
    const idx = prim.indices
    const n = vertexCountOf(prim)
    const kept: number[] = []
    const added: Array<{ a: number; b: number; t: number; w: number }> = []
    const weldedOf = (local: number): number => (local < n ? remap[base + local]! : added[local - n]!.w)
    let cuts = 0
    const emit = (a: number, b: number, c: number): void => {
      const corners = [a, b, c]
      for (let k = 0; k < 3 && cuts > 0; k++) {
        const from = corners[k]!, to = corners[(k + 1) % 3]!, opposite = corners[(k + 2) % 3]!
        const points = between(weldedOf(from), weldedOf(to))
        if (points.length === 0) continue
        let previous = from
        for (const point of points) {
          const local = n + added.length
          added.push({ a: from, b: to, t: point.t, w: point.w })
          cuts--
          emit(previous, local, opposite)
          previous = local
        }
        emit(previous, to, opposite)
        return
      }
      kept.push(a, b, c)
    }
    let removed = 0
    for (let t = 0; t < idx.length; t += 3, triangle++) {
      if (kind[triangle] !== 0) {
        removed++
        continue
      }
      cuts = MAX_CUTS_PER_TRIANGLE
      emit(idx[t]!, idx[t + 1]!, idx[t + 2]!)
    }
    if (removed === 0 && added.length === 0) continue

    if (added.length > 0) {
      const total = n + added.length
      const grow = (data: Float32Array | null, size: number): Float32Array | null => {
        if (data === null) return null
        const out = new Float32Array(total * size)
        out.set(data)
        added.forEach((vertex, i) => {
          const at = (n + i) * size
          for (let k = 0; k < size; k++) out[at + k] = out[vertex.a * size + k]! * (1 - vertex.t) + out[vertex.b * size + k]! * vertex.t
        })
        return out
      }
      const grown = grow(prim.position, 3) ?? prim.position
      added.forEach((vertex, i) => {
        for (let k = 0; k < 3; k++) grown[(n + i) * 3 + k] = position[vertex.w * 3 + k]!
      })
      prim.position = grown
      prim.normal = grow(prim.normal, 3)
      if (prim.normal) normalizeNormals(prim.normal)
      prim.uv0 = grow(prim.uv0, 2)
      prim.uv1 = grow(prim.uv1, 2)
      prim.color = grow(prim.color, 4)
    }
    prim.indices = Uint32Array.from(kept)
    compactPrim(prim)
  }
  for (let p = prims.length - 1; p >= 0; p--) {
    if (prims[p]!.indices.length === 0) prims.splice(p, 1)
  }
  return true
}

// open boundary and small holes

/** Open edge as its triangle walks it (`from -> to`, welded ids). */
export interface BoundaryEdge {
  from: number
  to: number
  /** Unwelded indices into the concatenated vertex arrays. */
  u: number
  v: number
}

export interface BoundaryLoop {
  edges: BoundaryEdge[]
  extent: number
}

export interface BoundaryLoops {
  loops: BoundaryLoop[]
  /** Open edges in no simple loop: holes touching at a point, non-manifold rims, two-edge slivers. */
  ambiguousEdges: number
  modelDiagonal: number
}

export function boundaryLoops(position: Float32Array, indices: Uint32Array): BoundaryLoops {
  const vertexCount = position.length / 3
  const triangleTotal = indices.length / 3
  if (vertexCount === 0 || triangleTotal === 0) return { loops: [], ambiguousEdges: 0, modelDiagonal: 0 }
  const remap = MeshoptSimplifier.generatePositionRemap(position, 3)
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < vertexCount; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const modelDiagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
  const crossEps = degenerateCross2(modelDiagonal)
  const keyOf = (a: number, b: number): number => (a < b ? a * vertexCount + b : b * vertexCount + a)

  // pass 1: an undirected edge used once is open
  const degenerate = new Uint8Array(triangleTotal)
  const keys = new Float64Array(triangleTotal * 3)
  let keyCount = 0
  for (let t = 0; t < triangleTotal; t++) {
    const a = remap[indices[t * 3]!]!, b = remap[indices[t * 3 + 1]!]!, c = remap[indices[t * 3 + 2]!]!
    const ax = position[a * 3]!, ay = position[a * 3 + 1]!, az = position[a * 3 + 2]!
    const ux = position[b * 3]! - ax, uy = position[b * 3 + 1]! - ay, uz = position[b * 3 + 2]! - az
    const vx = position[c * 3]! - ax, vy = position[c * 3 + 1]! - ay, vz = position[c * 3 + 2]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    if (a === b || b === c || a === c || !(nx * nx + ny * ny + nz * nz > crossEps)) {
      degenerate[t] = 1
      continue
    }
    keys[keyCount++] = keyOf(a, b)
    keys[keyCount++] = keyOf(b, c)
    keys[keyCount++] = keyOf(c, a)
  }
  const sorted = keys.subarray(0, keyCount).sort()
  const open: number[] = []
  for (let i = 0; i < keyCount; ) {
    const key = sorted[i]!
    let uses = 0
    while (i < keyCount && sorted[i] === key) {
      uses++
      i++
    }
    if (uses === 1) open.push(key)
  }
  if (open.length === 0) return { loops: [], ambiguousEdges: 0, modelDiagonal }
  const isOpen = (key: number): boolean => {
    let lo = 0, hi = open.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const k = open[mid]!
      if (k === key) return true
      if (k < key) lo = mid + 1
      else hi = mid - 1
    }
    return false
  }

  // pass 2: the open edges as their triangles walk them
  const edges: BoundaryEdge[] = []
  for (let t = 0; t < triangleTotal; t++) {
    if (degenerate[t]) continue
    const i0 = indices[t * 3]!, i1 = indices[t * 3 + 1]!, i2 = indices[t * 3 + 2]!
    for (const [u, v] of [[i0, i1], [i1, i2], [i2, i0]] as const) {
      const from = remap[u]!, to = remap[v]!
      if (isOpen(keyOf(from, to))) edges.push({ from, to, u, v })
    }
  }
  const outgoing = new Map<number, number[]>()
  edges.forEach((edge, i) => {
    const list = outgoing.get(edge.from)
    if (list === undefined) outgoing.set(edge.from, [i])
    else list.push(i)
  })

  // chain: follow the single open edge leaving each end until the start comes round
  const used = new Uint8Array(edges.length)
  const loops: BoundaryLoop[] = []
  let ambiguousEdges = 0
  for (let start = 0; start < edges.length; start++) {
    if (used[start]) continue
    const chain: number[] = []
    let simple = (outgoing.get(edges[start]!.from)?.length ?? 0) === 1
    let current = start
    for (;;) {
      used[current] = 1
      chain.push(current)
      const next = outgoing.get(edges[current]!.to)
      if (next === undefined || next.length !== 1) {
        simple = false
        break
      }
      const n = next[0]!
      if (n === start) break
      if (used[n]) {
        simple = false
        break
      }
      current = n
    }
    if (!simple || chain.length < 3) {
      ambiguousEdges += chain.length
      continue
    }
    let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity
    for (const i of chain) {
      const v = edges[i]!.from
      const x = position[v * 3]!, y = position[v * 3 + 1]!, z = position[v * 3 + 2]!
      if (x < lx) lx = x
      if (x > hx) hx = x
      if (y < ly) ly = y
      if (y > hy) hy = y
      if (z < lz) lz = z
      if (z > hz) hz = z
    }
    loops.push({ edges: chain.map((i) => edges[i]!), extent: Math.hypot(hx - lx, hy - ly, hz - lz) })
  }
  loops.sort((a, b) => b.edges.length - a.edges.length)
  return { loops, ambiguousEdges, modelDiagonal }
}

/** Flash (飞边): triangles with an open edge whose other edges are shared by two or more other triangles. */
export function flapTriangles(position: Float32Array, indices: Uint32Array): { flags: Uint8Array; count: number } {
  const vertexCount = position.length / 3
  const triangleTotal = indices.length / 3
  const flags = new Uint8Array(triangleTotal)
  if (vertexCount === 0 || triangleTotal === 0) return { flags, count: 0 }
  const remap = MeshoptSimplifier.generatePositionRemap(position, 3)
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < vertexCount; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const crossEps = degenerateCross2(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ))
  const keyOf = (a: number, b: number): number => (a < b ? a * vertexCount + b : b * vertexCount + a)
  const welded = new Uint32Array(triangleTotal * 3)
  const live = new Uint8Array(triangleTotal)
  for (let t = 0; t < triangleTotal; t++) {
    const a = remap[indices[t * 3]!]!, b = remap[indices[t * 3 + 1]!]!, c = remap[indices[t * 3 + 2]!]!
    const ax = position[a * 3]!, ay = position[a * 3 + 1]!, az = position[a * 3 + 2]!
    const ux = position[b * 3]! - ax, uy = position[b * 3 + 1]! - ay, uz = position[b * 3 + 2]! - az
    const vx = position[c * 3]! - ax, vy = position[c * 3 + 1]! - ay, vz = position[c * 3 + 2]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    if (a === b || b === c || a === c || !(nx * nx + ny * ny + nz * nz > crossEps)) continue
    welded[t * 3] = a
    welded[t * 3 + 1] = b
    welded[t * 3 + 2] = c
    live[t] = 1
  }
  let count = 0
  for (let pass = 0; pass < 16; pass++) {
    const keys = new Float64Array(triangleTotal * 3)
    let n = 0
    for (let t = 0; t < triangleTotal; t++) {
      if (!live[t]) continue
      const a = welded[t * 3]!, b = welded[t * 3 + 1]!, c = welded[t * 3 + 2]!
      keys[n++] = keyOf(a, b)
      keys[n++] = keyOf(b, c)
      keys[n++] = keyOf(c, a)
    }
    const sorted = keys.subarray(0, n).sort()
    const unique = new Float64Array(n)
    const uses = new Uint32Array(n)
    let m = 0
    let anyOpen = false
    for (let i = 0; i < n; ) {
      const key = sorted[i]!
      let k = 0
      while (i < n && sorted[i] === key) {
        k++
        i++
      }
      unique[m] = key
      uses[m] = k
      if (k === 1) anyOpen = true
      m++
    }
    if (!anyOpen) break
    const slotOf = (key: number): number => {
      let lo = 0, hi = m - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const k = unique[mid]!
        if (k === key) return mid
        if (k < key) lo = mid + 1
        else hi = mid - 1
      }
      return -1
    }
    let marked = 0
    for (let t = 0; t < triangleTotal; t++) {
      if (!live[t]) continue
      const a = welded[t * 3]!, b = welded[t * 3 + 1]!, c = welded[t * 3 + 2]!
      const s0 = slotOf(keyOf(a, b)), s1 = slotOf(keyOf(b, c)), s2 = slotOf(keyOf(c, a))
      const u0 = uses[s0]!, u1 = uses[s1]!, u2 = uses[s2]!
      if (u0 !== 1 && u1 !== 1 && u2 !== 1) continue
      if (u0 === 2 || u1 === 2 || u2 === 2) continue
      flags[t] = 1
      live[t] = 0
      uses[s0] = u0 - 1
      uses[s1] = u1 - 1
      uses[s2] = u2 - 1
      marked++
    }
    count += marked
    if (marked === 0) break
  }
  return { flags, count }
}

export function withoutTriangles(indices: Uint32Array, flags: Uint8Array): Uint32Array {
  let kept = 0
  for (let t = 0; t < flags.length; t++) if (!flags[t]) kept++
  const out = new Uint32Array(kept * 3)
  let k = 0
  for (let t = 0; t < flags.length; t++) {
    if (flags[t]) continue
    out[k++] = indices[t * 3]!
    out[k++] = indices[t * 3 + 1]!
    out[k++] = indices[t * 3 + 2]!
  }
  return out
}

/** false = there were none. */
export function trimFlaps(prims: WorkPrim[]): boolean {
  const { position, indices } = concatGeometry(prims)
  const { flags, count } = flapTriangles(position, indices)
  if (count === 0) return false
  let triangle = 0
  for (const prim of prims) {
    const slice = flags.subarray(triangle, triangle + prim.indices.length / 3)
    triangle += prim.indices.length / 3
    if (!slice.some((flag) => flag === 1)) continue
    prim.indices = withoutTriangles(prim.indices, slice)
    compactPrim(prim)
  }
  for (let p = prims.length - 1; p >= 0; p--) {
    if (prims[p]!.indices.length === 0) prims.splice(p, 1)
  }
  return true
}

export interface CapHolesOptions {
  maxEdges: number
  maxExtentShare: number
}

/**
 * A three-edge rim gets one triangle, a longer one a fan to a new vertex at its centre. Rims beyond the limits stay
 * open. false = nothing was capped.
 */
export function capHoles(prims: WorkPrim[], options: CapHolesOptions): boolean {
  const { position, indices, offsets } = concatGeometry(prims)
  const found = boundaryLoops(position, indices)
  const limit = options.maxExtentShare * found.modelDiagonal
  const small = found.loops.filter((loop) => loop.edges.length <= options.maxEdges && loop.extent <= limit)
  if (small.length === 0) return false
  const primOf = (vertex: number): number => {
    let p = 0
    while (p + 1 < offsets.length && offsets[p + 1]! <= vertex) p++
    return p
  }
  // rims per prim (concatenated vertex ids), triangles to add (local indices, -1 - k = the prim's k-th new centre)
  const additions: Array<{ rims: number[][]; triangles: number[] }> = prims.map(() => ({ rims: [], triangles: [] }))
  for (const { edges } of small) {
    const owner = primOf(edges[0]!.u)
    if (edges.length === 3 && edges.every((edge) => primOf(edge.u) === owner)) {
      const o = offsets[owner]!
      additions[owner]!.triangles.push(edges[0]!.u - o, edges[2]!.u - o, edges[1]!.u - o)
      continue
    }
    const rim = edges.map((edge) => edge.u)
    const byPrim = new Map<number, BoundaryEdge[]>()
    for (const edge of edges) {
      const p = primOf(edge.u)
      const list = byPrim.get(p)
      if (list === undefined) byPrim.set(p, [edge])
      else list.push(edge)
    }
    for (const [p, own] of byPrim) {
      const add = additions[p]!
      const o = offsets[p]!
      const slot = add.rims.length
      add.rims.push(rim)
      for (const edge of own) add.triangles.push(edge.v - o, edge.u - o, -1 - slot)
    }
  }

  for (let p = 0; p < prims.length; p++) {
    const add = additions[p]!
    if (add.triangles.length === 0) continue
    const prim = prims[p]!
    const base = prim.position.length / 3
    const centres = add.rims.length
    const o = offsets[p]!
    const grow = (data: Float32Array, size: number, fill: (rim: number[], out: Float32Array, at: number) => void): Float32Array => {
      const out = new Float32Array((base + centres) * size)
      out.set(data)
      add.rims.forEach((rim, i) => fill(rim, out, (base + i) * size))
      return out
    }
    const ownRim = (rim: number[]): number[] => rim.filter((v) => primOf(v) === p).map((v) => v - o)
    const average =
      (data: Float32Array, size: number) =>
      (rim: number[], out: Float32Array, at: number): void => {
        const own = ownRim(rim)
        for (let k = 0; k < size; k++) {
          let sum = 0
          for (const v of own) sum += data[v * size + k]!
          out[at + k] = own.length > 0 ? sum / own.length : 0
        }
      }
    prim.position = grow(prim.position, 3, (rim, out, at) => {
      let x = 0, y = 0, z = 0
      for (const v of rim) {
        x += position[v * 3]!
        y += position[v * 3 + 1]!
        z += position[v * 3 + 2]!
      }
      out[at] = x / rim.length
      out[at + 1] = y / rim.length
      out[at + 2] = z / rim.length
    })
    if (prim.normal) {
      const normal = prim.normal
      prim.normal = grow(normal, 3, (rim, out, at) => {
        average(normal, 3)(rim, out, at)
        const len = Math.hypot(out[at]!, out[at + 1]!, out[at + 2]!)
        if (len > 0) {
          out[at] = out[at]! / len
          out[at + 1] = out[at + 1]! / len
          out[at + 2] = out[at + 2]! / len
        } else out[at + 1] = 1
      })
    }
    if (prim.uv0) prim.uv0 = grow(prim.uv0, 2, average(prim.uv0, 2))
    if (prim.uv1) prim.uv1 = grow(prim.uv1, 2, average(prim.uv1, 2))
    if (prim.color) prim.color = grow(prim.color, 4, average(prim.color, 4))
    const grown = new Uint32Array(prim.indices.length + add.triangles.length)
    grown.set(prim.indices)
    for (let i = 0; i < add.triangles.length; i++) {
      const v = add.triangles[i]!
      grown[prim.indices.length + i] = v < 0 ? base + (-1 - v) : v
    }
    prim.indices = grown
  }
  return true
}
