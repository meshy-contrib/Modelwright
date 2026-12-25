// Voxel tools for the neuron rig: solid voxelisation, exact Euclidean distance transform, components and geodesics.
//
// index = x + nx * (y + ny * z). A margin of empty voxels surrounds the model, the exterior flood fill starts there.

import type { Vec3 } from '../common'

export interface VoxelGrid {
  nx: number
  ny: number
  nz: number
  /** Corner of voxel (0, 0, 0) in model space. */
  origin: Vec3
  /** Voxel edge length in model units. */
  h: number
  /** 1 = a triangle passes through (surface) or enclosed interior. */
  solid: Uint8Array
  solidCount: number
  surfaceCount: number
}

const BIG = 1e20
/** Empty voxels around the model, room for the closing to dilate. */
const MARGIN = 4

export function voxelCentre(grid: VoxelGrid, index: number): Vec3 {
  const x = index % grid.nx
  const y = Math.floor(index / grid.nx) % grid.ny
  const z = Math.floor(index / (grid.nx * grid.ny))
  return [grid.origin[0] + (x + 0.5) * grid.h, grid.origin[1] + (y + 0.5) * grid.h, grid.origin[2] + (z + 0.5) * grid.h]
}

export function voxelAt(grid: VoxelGrid, x: number, y: number, z: number): number {
  const ix = Math.floor((x - grid.origin[0]) / grid.h)
  const iy = Math.floor((y - grid.origin[1]) / grid.h)
  const iz = Math.floor((z - grid.origin[2]) / grid.h)
  if (ix < 0 || iy < 0 || iz < 0 || ix >= grid.nx || iy >= grid.ny || iz >= grid.nz) return -1
  return ix + grid.nx * (iy + grid.ny * iz)
}

// triangle / box overlap

/** Akenine-Möller's separating-axis test. */
function triangleBoxOverlap(cx: number, cy: number, cz: number, half: number, v: Float64Array): boolean {
  const x0 = v[0]! - cx, y0 = v[1]! - cy, z0 = v[2]! - cz
  const x1 = v[3]! - cx, y1 = v[4]! - cy, z1 = v[5]! - cz
  const x2 = v[6]! - cx, y2 = v[7]! - cy, z2 = v[8]! - cz
  // 1. box axes
  if (Math.min(x0, x1, x2) > half || Math.max(x0, x1, x2) < -half) return false
  if (Math.min(y0, y1, y2) > half || Math.max(y0, y1, y2) < -half) return false
  if (Math.min(z0, z1, z2) > half || Math.max(z0, z1, z2) < -half) return false
  // 2. triangle plane
  const ex0 = x1 - x0, ey0 = y1 - y0, ez0 = z1 - z0
  const ex1 = x2 - x1, ey1 = y2 - y1, ez1 = z2 - z1
  const ex2 = x0 - x2, ey2 = y0 - y2, ez2 = z0 - z2
  const nx = ey0 * ez1 - ez0 * ey1, ny = ez0 * ex1 - ex0 * ez1, nz = ex0 * ey1 - ey0 * ex1
  const d = -(nx * x0 + ny * y0 + nz * z0)
  const r = half * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz))
  if (d > r || d < -r) return false
  // 3. nine cross-product axes
  const axis = (ax: number, ay: number, az: number): boolean => {
    const p0 = ax * x0 + ay * y0 + az * z0
    const p1 = ax * x1 + ay * y1 + az * z1
    const p2 = ax * x2 + ay * y2 + az * z2
    const lo = Math.min(p0, p1, p2), hi = Math.max(p0, p1, p2)
    const rad = half * (Math.abs(ax) + Math.abs(ay) + Math.abs(az))
    return lo <= rad && hi >= -rad
  }
  return (
    axis(0, -ez0, ey0) && axis(ez0, 0, -ex0) && axis(-ey0, ex0, 0) &&
    axis(0, -ez1, ey1) && axis(ez1, 0, -ex1) && axis(-ey1, ex1, 0) &&
    axis(0, -ez2, ey2) && axis(ez2, 0, -ex2) && axis(-ey2, ex2, 0)
  )
}

// neighbours

const FACE_OFFSETS: ReadonlyArray<Vec3> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

export function faceNeighbours(grid: VoxelGrid, index: number, out: Int32Array): number {
  const x = index % grid.nx
  const y = Math.floor(index / grid.nx) % grid.ny
  const z = Math.floor(index / (grid.nx * grid.ny))
  let n = 0
  for (const [dx, dy, dz] of FACE_OFFSETS) {
    const X = x + dx, Y = y + dy, Z = z + dz
    if (X < 0 || Y < 0 || Z < 0 || X >= grid.nx || Y >= grid.ny || Z >= grid.nz) continue
    out[n++] = X + grid.nx * (Y + grid.ny * Z)
  }
  return n
}

/** Steps (6-connected) from the seeds up to `limit`, -1 = farther or unreachable. */
function faceDistance(grid: VoxelGrid, seeds: Uint8Array, walkable: (index: number) => boolean, limit: number): Int32Array {
  const count = grid.nx * grid.ny * grid.nz
  const dist = new Int32Array(count).fill(-1)
  const queue = new Int32Array(count)
  let head = 0, tail = 0
  for (let i = 0; i < count; i++) if (seeds[i]) { dist[i] = 0; queue[tail++] = i }
  const nb = new Int32Array(6)
  while (head < tail) {
    const v = queue[head++]!
    const d = dist[v]!
    if (d >= limit) continue
    const n = faceNeighbours(grid, v, nb)
    for (let k = 0; k < n; k++) {
      const w = nb[k]!
      if (dist[w] !== -1 || !walkable(w)) continue
      dist[w] = d + 1
      queue[tail++] = w
    }
  }
  return dist
}

function exteriorOf(grid: VoxelGrid, blocked: Uint8Array): Uint8Array {
  const count = grid.nx * grid.ny * grid.nz
  const outside = new Uint8Array(count)
  const queue = new Int32Array(count)
  let head = 0, tail = 0
  const push = (i: number): void => {
    if (outside[i] || blocked[i]) return
    outside[i] = 1
    queue[tail++] = i
  }
  for (let z = 0; z < grid.nz; z++)
    for (let y = 0; y < grid.ny; y++)
      for (let x = 0; x < grid.nx; x++)
        if (x === 0 || y === 0 || z === 0 || x === grid.nx - 1 || y === grid.ny - 1 || z === grid.nz - 1) push(x + grid.nx * (y + grid.ny * z))
  const nb = new Int32Array(6)
  while (head < tail) {
    const v = queue[head++]!
    const n = faceNeighbours(grid, v, nb)
    for (let k = 0; k < n; k++) push(nb[k]!)
  }
  return outside
}

/** Voxels, radius of the closing tried on a mesh that is not closed. */
const CLOSING_RADIUS = 2

/** Rasterises the triangles, then fills everything the outside cannot reach. null = no extent */
export function voxelize(position: Float32Array, indices: Uint32Array, resolution: number): VoxelGrid | null {
  const n = position.length / 3
  if (n === 0 || indices.length < 3) return null
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < n; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  const longest = Math.max(maxX - minX, maxY - minY, maxZ - minZ)
  if (!(longest > 0)) return null
  const h = longest / resolution
  const nx = Math.ceil((maxX - minX) / h) + 2 * MARGIN + 1
  const ny = Math.ceil((maxY - minY) / h) + 2 * MARGIN + 1
  const nz = Math.ceil((maxZ - minZ) / h) + 2 * MARGIN + 1
  const origin: Vec3 = [minX - MARGIN * h - h / 2, minY - MARGIN * h - h / 2, minZ - MARGIN * h - h / 2]
  const count = nx * ny * nz
  /** 1 = a triangle passes through. */
  const surface = new Uint8Array(count)
  const grid: VoxelGrid = { nx, ny, nz, origin, h, solid: new Uint8Array(count), solidCount: 0, surfaceCount: 0 }

  const tri = new Float64Array(9)
  const half = h / 2
  for (let t = 0; t + 2 < indices.length; t += 3) {
    let bad = false
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k]! * 3
      for (let c = 0; c < 3; c++) {
        const value = position[v + c]!
        if (!Number.isFinite(value)) bad = true
        tri[k * 3 + c] = value
      }
    }
    if (bad) continue
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (let k = 0; k < 3; k++)
      for (let c = 0; c < 3; c++) {
        const value = tri[k * 3 + c]!
        if (value < lo[c]!) lo[c] = value
        if (value > hi[c]!) hi[c] = value
      }
    const x0 = Math.max(0, Math.floor((lo[0] - origin[0]) / h)), x1 = Math.min(nx - 1, Math.floor((hi[0] - origin[0]) / h))
    const y0 = Math.max(0, Math.floor((lo[1] - origin[1]) / h)), y1 = Math.min(ny - 1, Math.floor((hi[1] - origin[1]) / h))
    const z0 = Math.max(0, Math.floor((lo[2] - origin[2]) / h)), z1 = Math.min(nz - 1, Math.floor((hi[2] - origin[2]) / h))
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const index = x + nx * (y + ny * z)
          if (surface[index]) continue
          // slightly enlarged box, closes diagonal gaps
          if (triangleBoxOverlap(origin[0] + (x + 0.5) * h, origin[1] + (y + 0.5) * h, origin[2] + (z + 0.5) * h, half * 1.05, tri)) surface[index] = 1
        }
  }
  let surfaceCount = 0
  for (let i = 0; i < count; i++) surfaceCount += surface[i]!
  grid.surfaceCount = surfaceCount
  if (surfaceCount === 0) return null

  const fill = (blocked: Uint8Array): { solid: Uint8Array; interior: number } => {
    const outside = exteriorOf(grid, blocked)
    const solid = new Uint8Array(count)
    let interior = 0
    for (let i = 0; i < count; i++) {
      if (outside[i]) continue
      solid[i] = 1
      if (!surface[i]) interior++
    }
    return { solid, interior }
  }
  const filled = fill(surface)
  grid.solid = filled.solid
  if (filled.interior < surfaceCount / 4) {
    // not closed: dilate, fill, erode, keep the original surface
    const dilated = faceDistance(grid, surface, () => true, CLOSING_RADIUS)
    const thick = new Uint8Array(count)
    for (let i = 0; i < count; i++) if (dilated[i] !== -1) thick[i] = 1
    const closed = fill(thick).solid
    const notClosed = new Uint8Array(count)
    for (let i = 0; i < count; i++) notClosed[i] = closed[i] ? 0 : 1
    const erosion = faceDistance(grid, notClosed, () => true, CLOSING_RADIUS)
    const sealed = new Uint8Array(count)
    let sealedInterior = 0
    for (let i = 0; i < count; i++) {
      if (surface[i] || (closed[i] && erosion[i] === -1)) {
        sealed[i] = 1
        if (!surface[i]) sealedInterior++
      }
    }
    if (sealedInterior >= surfaceCount / 4) grid.solid = sealed
  }
  let solidCount = 0
  for (let i = 0; i < count; i++) solidCount += grid.solid[i]!
  grid.solidCount = solidCount
  return grid
}

export function hasInterior(grid: VoxelGrid): boolean {
  return grid.solidCount - grid.surfaceCount >= grid.surfaceCount / 4
}

// distance transforms

/** 1D squared distance transform (Felzenszwalb & Huttenlocher) along a strided line, in place via `out`. */
function dt1d(f: Float64Array, start: number, stride: number, n: number, out: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0
  v[0] = 0
  z[0] = -Infinity
  z[1] = Infinity
  const at = (q: number): number => f[start + q * stride]!
  for (let q = 1; q < n; q++) {
    let s = (at(q) + q * q - (at(v[k]!) + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    while (s <= z[k]!) {
      k--
      s = (at(q) + q * q - (at(v[k]!) + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = Infinity
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++
    out[q] = (q - v[k]!) * (q - v[k]!) + at(v[k]!)
  }
}

/**
 * D(p) = min over q of |p - q|² + f(q), in voxel units. f = 0 on the sites and BIG elsewhere gives the squared
 * distance transform. With f = -r(q)², D(p) ≤ 0 means p lies in the union of the balls of radius r(q).
 */
function squaredDistanceTransform(grid: VoxelGrid, f: Float64Array): Float64Array {
  const { nx, ny, nz } = grid
  const longest = Math.max(nx, ny, nz)
  const out = new Float64Array(longest)
  const v = new Int32Array(longest)
  const z = new Float64Array(longest + 1)
  const d = Float64Array.from(f)
  for (let zz = 0; zz < nz; zz++)
    for (let y = 0; y < ny; y++) {
      const start = nx * (y + ny * zz)
      dt1d(d, start, 1, nx, out, v, z)
      for (let x = 0; x < nx; x++) d[start + x] = out[x]!
    }
  for (let zz = 0; zz < nz; zz++)
    for (let x = 0; x < nx; x++) {
      const start = x + nx * ny * zz
      dt1d(d, start, nx, ny, out, v, z)
      for (let y = 0; y < ny; y++) d[start + y * nx] = out[y]!
    }
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const start = x + nx * y
      dt1d(d, start, nx * ny, nz, out, v, z)
      for (let zz = 0; zz < nz; zz++) d[start + zz * nx * ny] = out[zz]!
    }
  return d
}

/** Voxel units to the nearest non-solid voxel, 0 outside. */
export function solidDistance(grid: VoxelGrid): Float32Array {
  const count = grid.nx * grid.ny * grid.nz
  const f = new Float64Array(count)
  for (let i = 0; i < count; i++) f[i] = grid.solid[i] ? BIG : 0
  const sq = squaredDistanceTransform(grid, f)
  const d = new Float32Array(count)
  for (let i = 0; i < count; i++) d[i] = grid.solid[i] ? Math.sqrt(Math.max(0, sq[i]!)) : 0
  return d
}

/** Voxel units to the nearest voxel of the mask. */
export function maskDistance(grid: VoxelGrid, mask: Uint8Array): Float32Array {
  const count = grid.nx * grid.ny * grid.nz
  const f = new Float64Array(count)
  for (let i = 0; i < count; i++) f[i] = mask[i] ? 0 : BIG
  const sq = squaredDistanceTransform(grid, f)
  const d = new Float32Array(count)
  for (let i = 0; i < count; i++) d[i] = Math.sqrt(Math.max(0, sq[i]!))
  return d
}

export function ballUnion(grid: VoxelGrid, seeds: Uint8Array, radius: Float32Array): Uint8Array {
  const count = grid.nx * grid.ny * grid.nz
  const f = new Float64Array(count)
  for (let i = 0; i < count; i++) f[i] = seeds[i] ? -(radius[i]! * radius[i]!) : BIG
  const power = squaredDistanceTransform(grid, f)
  const covered = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (power[i]! <= 0.25) covered[i] = 1
  return covered
}

// components and geodesics

export interface Components {
  /** 1-based component id per voxel, 0 = not in the set. */
  label: Int32Array
  sizes: number[]
}

export function components(grid: VoxelGrid, inSet: Uint8Array): Components {
  const count = grid.nx * grid.ny * grid.nz
  const label = new Int32Array(count)
  const sizes: number[] = [0]
  const queue = new Int32Array(count)
  const nb = new Int32Array(6)
  for (let seed = 0; seed < count; seed++) {
    if (!inSet[seed] || label[seed] !== 0) continue
    const id = sizes.length
    sizes.push(0)
    let head = 0, tail = 0
    label[seed] = id
    queue[tail++] = seed
    while (head < tail) {
      const v = queue[head++]!
      sizes[id]!++
      const n = faceNeighbours(grid, v, nb)
      for (let k = 0; k < n; k++) {
        const w = nb[k]!
        if (!inSet[w] || label[w] !== 0) continue
        label[w] = id
        queue[tail++] = w
      }
    }
  }
  return { label, sizes }
}

/**
 * Splits a set into blobs around the peaks of `depth` by a priority flood in descending depth (26-connected).
 * Blobs merge when the saddle between them is at least `mergeRatio` of the lower peak.
 */
export function watershedBlobs(grid: VoxelGrid, inSet: Uint8Array, depth: Float32Array, mergeRatio: number): Components {
  const count = grid.nx * grid.ny * grid.nz
  const order: number[] = []
  for (let i = 0; i < count; i++) if (inSet[i]) order.push(i)
  order.sort((a, b) => depth[b]! - depth[a]!)
  const label = new Int32Array(count)
  const peaks: number[] = [0]
  const saddles = new Map<number, number>()
  const { nx, ny, nz } = grid
  const seen: number[] = []
  for (const vx of order) {
    const x = vx % nx
    const y = Math.floor(vx / nx) % ny
    const z = Math.floor(vx / (nx * ny))
    let best = 0, bestDepth = -1
    seen.length = 0
    for (let dz = -1; dz <= 1; dz++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue
          const X = x + dx, Y = y + dy, Z = z + dz
          if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue
          const w = X + nx * (Y + ny * Z)
          const l = label[w]!
          if (l === 0) continue
          if (!seen.includes(l)) seen.push(l)
          if (depth[w]! > bestDepth) { bestDepth = depth[w]!; best = l }
        }
    if (best === 0) {
      label[vx] = peaks.length
      peaks.push(depth[vx]!)
      continue
    }
    label[vx] = best
    for (const other of seen) {
      if (other === best) continue
      const key = Math.min(best, other) * count + Math.max(best, other)
      const current = saddles.get(key)
      if (current === undefined || depth[vx]! > current) saddles.set(key, depth[vx]!)
    }
  }
  // union-find over the blobs, highest saddles first
  const parent = peaks.map((_, i) => i)
  const peak = peaks.slice()
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]! }
    return i
  }
  const pairs = [...saddles.entries()].sort((a, b) => b[1] - a[1])
  for (const [key, saddle] of pairs) {
    const a = find(Math.floor(key / count)), b = find(key % count)
    if (a === b) continue
    if (saddle >= mergeRatio * Math.min(peak[a]!, peak[b]!)) {
      parent[b] = a
      peak[a] = Math.max(peak[a]!, peak[b]!)
    }
  }
  const compact = new Int32Array(peaks.length)
  const sizes: number[] = [0]
  for (let i = 0; i < count; i++) {
    if (label[i] === 0) continue
    const root = find(label[i]!)
    if (compact[root] === 0) { compact[root] = sizes.length; sizes.push(0) }
    label[i] = compact[root]!
    sizes[label[i]!]!++
  }
  return { label, sizes }
}

class Heap {
  private items: number[] = []
  constructor(private readonly key: Float64Array) {}
  get size(): number {
    return this.items.length
  }
  push(index: number): void {
    const items = this.items
    items.push(index)
    let i = items.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.key[items[parent]!]! <= this.key[items[i]!]!) break
      const tmp = items[parent]!
      items[parent] = items[i]!
      items[i] = tmp
      i = parent
    }
  }
  pop(): number {
    const items = this.items
    const top = items[0]!
    const last = items.pop()!
    if (items.length > 0) {
      items[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < items.length && this.key[items[l]!]! < this.key[items[m]!]!) m = l
        if (r < items.length && this.key[items[r]!]! < this.key[items[m]!]!) m = r
        if (m === i) break
        const tmp = items[m]!
        items[m] = items[i]!
        items[i] = tmp
        i = m
      }
    }
    return top
  }
}

/** Voxel units, 26-connected with Euclidean steps, Infinity = unreachable. */
export function geodesic(grid: VoxelGrid, inSet: (index: number) => boolean, seeds: Iterable<number>): Float64Array {
  const count = grid.nx * grid.ny * grid.nz
  const dist = new Float64Array(count).fill(Infinity)
  const done = new Uint8Array(count)
  const heap = new Heap(dist)
  for (const s of seeds) {
    if (!(dist[s]! > 0)) continue
    dist[s] = 0
    heap.push(s)
  }
  const { nx, ny, nz } = grid
  while (heap.size > 0) {
    const v = heap.pop()
    if (done[v]) continue
    done[v] = 1
    const x = v % nx
    const y = Math.floor(v / nx) % ny
    const z = Math.floor(v / (nx * ny))
    const dv = dist[v]!
    for (let dz = -1; dz <= 1; dz++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue
          const X = x + dx, Y = y + dy, Z = z + dz
          if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue
          const w = X + nx * (Y + ny * Z)
          if (done[w] || !inSet(w)) continue
          const step = Math.sqrt(dx * dx + dy * dy + dz * dz)
          if (dv + step < dist[w]!) {
            dist[w] = dv + step
            heap.push(w)
          }
        }
  }
  return dist
}
