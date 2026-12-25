// Largest distance between a decimated surface and its original, as a share of the model's extent. meshoptimizer's own
// error also counts UVs and normals.

import { totalTriangles } from './geometry'
import type { WorkPrim } from './geometry'
import { closestOnTriangle } from './math'

export interface SurfaceHit {
  d2: number
  prim: number
  triangle: number
  /** Barycentric weights at the closest point. */
  u: number
  v: number
  w: number
}

export interface SurfaceGrid {
  readonly prims: readonly WorkPrim[]
  /** null when nothing lies within `within` */
  nearest(x: number, y: number, z: number, within?: number): SurfaceHit | null
  reaches(x: number, y: number, z: number, radius: number): boolean
  near(x: number, y: number, z: number, radius: number, visit: (hit: SurfaceHit) => void): void
}

function resolutionFor(triangles: number): number {
  return Math.min(96, Math.max(4, Math.round(Math.sqrt(triangles / 2))))
}

function buildSurfaceGrid(prims: readonly WorkPrim[]): SurfaceGrid {
  const total = totalTriangles(prims)
  const corners = new Float64Array(total * 9)
  const owner = new Uint32Array(total)
  const local = new Uint32Array(total)
  let count = 0
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  prims.forEach((prim, p) => {
    const pos = prim.position
    const idx = prim.indices
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const o = count * 9
      let finite = true
      for (let k = 0; k < 3; k++) {
        const s = idx[t + k]! * 3
        for (let a = 0; a < 3; a++) {
          const value = pos[s + a]!
          if (!Number.isFinite(value)) finite = false
          corners[o + k * 3 + a] = value
        }
      }
      if (!finite) continue
      for (let k = 0; k < 3; k++) {
        const x = corners[o + k * 3]!, y = corners[o + k * 3 + 1]!, z = corners[o + k * 3 + 2]!
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
      }
      owner[count] = p
      local[count] = t / 3
      count++
    }
  })

  const longest = count > 0 ? Math.max(maxX - minX, maxY - minY, maxZ - minZ) : 0
  const cell = longest > 0 ? longest / resolutionFor(count) : 1
  const nx = count > 0 ? Math.max(1, Math.ceil((maxX - minX) / cell)) : 1
  const ny = count > 0 ? Math.max(1, Math.ceil((maxY - minY) / cell)) : 1
  const nz = count > 0 ? Math.max(1, Math.ceil((maxZ - minZ) / cell)) : 1
  const cellOf = (value: number, origin: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor((value - origin) / cell)))

  // triangle boxes, for skipping exact tests
  const boxes = new Float64Array(count * 6)
  for (let t = 0; t < count; t++) {
    const o = t * 9
    const b = t * 6
    boxes[b] = Math.min(corners[o]!, corners[o + 3]!, corners[o + 6]!)
    boxes[b + 1] = Math.min(corners[o + 1]!, corners[o + 4]!, corners[o + 7]!)
    boxes[b + 2] = Math.min(corners[o + 2]!, corners[o + 5]!, corners[o + 8]!)
    boxes[b + 3] = Math.max(corners[o]!, corners[o + 3]!, corners[o + 6]!)
    boxes[b + 4] = Math.max(corners[o + 1]!, corners[o + 4]!, corners[o + 7]!)
    boxes[b + 5] = Math.max(corners[o + 2]!, corners[o + 5]!, corners[o + 8]!)
  }
  const boxDistance2 = (t: number, x: number, y: number, z: number): number => {
    const b = t * 6
    const dx = Math.max(boxes[b]! - x, 0, x - boxes[b + 3]!)
    const dy = Math.max(boxes[b + 1]! - y, 0, y - boxes[b + 4]!)
    const dz = Math.max(boxes[b + 2]! - z, 0, z - boxes[b + 5]!)
    return dx * dx + dy * dy + dz * dz
  }
  // rounding margin of the exact test
  const magnitude = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY), Math.abs(minZ), Math.abs(maxZ), longest)
  const tolerance = Number.isFinite(magnitude) ? magnitude * 1e-9 : 0
  const gateOf = (bound2: number): number => (bound2 === Infinity ? Infinity : (Math.sqrt(bound2) + tolerance) ** 2)

  // counting sort of (cell, triangle) pairs. A triangle is listed in every cell its box touches
  const start = new Uint32Array(nx * ny * nz + 1)
  const span = (t: number): [number, number, number, number, number, number] => {
    const o = t * 9
    return [
      cellOf(Math.min(corners[o]!, corners[o + 3]!, corners[o + 6]!), minX, nx),
      cellOf(Math.max(corners[o]!, corners[o + 3]!, corners[o + 6]!), minX, nx),
      cellOf(Math.min(corners[o + 1]!, corners[o + 4]!, corners[o + 7]!), minY, ny),
      cellOf(Math.max(corners[o + 1]!, corners[o + 4]!, corners[o + 7]!), minY, ny),
      cellOf(Math.min(corners[o + 2]!, corners[o + 5]!, corners[o + 8]!), minZ, nz),
      cellOf(Math.max(corners[o + 2]!, corners[o + 5]!, corners[o + 8]!), minZ, nz)
    ]
  }
  for (let t = 0; t < count; t++) {
    const [x0, x1, y0, y1, z0, z1] = span(t)
    for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) start[ix + nx * (iy + ny * iz) + 1] = start[ix + nx * (iy + ny * iz) + 1]! + 1
  }
  for (let i = 1; i < start.length; i++) start[i] = start[i]! + start[i - 1]!
  const items = new Uint32Array(start[start.length - 1]!)
  // box around all triangles a cell lists
  const cellBoxes = new Float64Array((start.length - 1) * 6)
  for (let k = 0; k < cellBoxes.length; k += 6) cellBoxes.fill(Infinity, k, k + 3).fill(-Infinity, k + 3, k + 6)
  const fill = start.slice(0, start.length - 1)
  for (let t = 0; t < count; t++) {
    const [x0, x1, y0, y1, z0, z1] = span(t)
    for (let iz = z0; iz <= z1; iz++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let ix = x0; ix <= x1; ix++) {
          const c = ix + nx * (iy + ny * iz)
          items[fill[c]!] = t
          fill[c] = fill[c]! + 1
          const k = c * 6, b = t * 6
          for (let a = 0; a < 3; a++) {
            if (boxes[b + a]! < cellBoxes[k + a]!) cellBoxes[k + a] = boxes[b + a]!
            if (boxes[b + 3 + a]! > cellBoxes[k + 3 + a]!) cellBoxes[k + 3 + a] = boxes[b + 3 + a]!
          }
        }
      }
    }
  }

  const cellDistance2 = (c: number, x: number, y: number, z: number): number => {
    const k = c * 6
    const dx = Math.max(cellBoxes[k]! - x, 0, x - cellBoxes[k + 3]!)
    const dy = Math.max(cellBoxes[k + 1]! - y, 0, y - cellBoxes[k + 4]!)
    const dz = Math.max(cellBoxes[k + 2]! - z, 0, z - cellBoxes[k + 5]!)
    return dx * dx + dy * dy + dz * dz
  }

  const stamp = new Uint32Array(count)
  let query = 0
  const nextQuery = (): number => {
    if (query === 0xffffffff) {
      stamp.fill(0)
      query = 0
    }
    return ++query
  }
  const measure = (t: number, x: number, y: number, z: number): ReturnType<typeof closestOnTriangle> => {
    const o = t * 9
    return closestOnTriangle(x, y, z, corners[o]!, corners[o + 1]!, corners[o + 2]!, corners[o + 3]!, corners[o + 4]!, corners[o + 5]!, corners[o + 6]!, corners[o + 7]!, corners[o + 8]!)
  }
  const reach = Math.max(nx, ny, nz)

  return {
    prims,
    nearest(x, y, z, within = Infinity) {
      if (count === 0) return null
      const id = nextQuery()
      const cx = cellOf(x, minX, nx), cy = cellOf(y, minY, ny), cz = cellOf(z, minZ, nz)
      let best = Infinity, bestT = -1, bu = 0, bv = 0, bw = 0
      let gate = Infinity
      const limit2 = within * within
      for (let ring = 0; ring <= reach; ring++) {
        // unvisited cells are at least `(ring - 1) · cell` away
        const floor = Math.max(0, ring - 1) * cell
        if (best <= floor * floor || floor > within) break
        const x0 = Math.max(0, cx - ring), x1 = Math.min(nx - 1, cx + ring)
        const y0 = Math.max(0, cy - ring), y1 = Math.min(ny - 1, cy + ring)
        const z0 = Math.max(0, cz - ring), z1 = Math.min(nz - 1, cz + ring)
        for (let iz = z0; iz <= z1; iz++) {
          const edgeZ = iz === cz - ring || iz === cz + ring
          for (let iy = y0; iy <= y1; iy++) {
            const edgeY = iy === cy - ring || iy === cy + ring
            for (let ix = x0; ix <= x1; ix++) {
              if (!edgeZ && !edgeY && ix !== cx - ring && ix !== cx + ring) continue
              const c = ix + nx * (iy + ny * iz)
              if (cellDistance2(c, x, y, z) > gate) continue
              for (let i = start[c]!; i < start[c + 1]!; i++) {
                const t = items[i]!
                if (stamp[t] === id) continue
                stamp[t] = id
                if (boxDistance2(t, x, y, z) > gate) continue
                const at = measure(t, x, y, z)
                if (at.d2 < best) {
                  best = at.d2
                  gate = gateOf(best)
                  bestT = t
                  bu = at.u
                  bv = at.v
                  bw = at.w
                }
              }
            }
          }
        }
      }
      if (bestT === -1 || best > limit2) return null
      return { d2: best, prim: owner[bestT]!, triangle: local[bestT]!, u: bu, v: bv, w: bw }
    },
    reaches(x, y, z, radius) {
      if (count === 0) return false
      const id = nextQuery()
      const r2 = radius * radius
      const gate = gateOf(r2)
      const own = cellOf(x, minX, nx) + nx * (cellOf(y, minY, ny) + ny * cellOf(z, minZ, nz))
      for (let i = start[own]!; i < start[own + 1]!; i++) {
        const t = items[i]!
        stamp[t] = id
        if (boxDistance2(t, x, y, z) > gate) continue
        const at = measure(t, x, y, z)
        if (at.d2 <= r2) return true
      }
      const x0 = cellOf(x - radius, minX, nx), x1 = cellOf(x + radius, minX, nx)
      const y0 = cellOf(y - radius, minY, ny), y1 = cellOf(y + radius, minY, ny)
      const z0 = cellOf(z - radius, minZ, nz), z1 = cellOf(z + radius, minZ, nz)
      for (let iz = z0; iz <= z1; iz++) {
        for (let iy = y0; iy <= y1; iy++) {
          for (let ix = x0; ix <= x1; ix++) {
            const c = ix + nx * (iy + ny * iz)
            if (c === own || cellDistance2(c, x, y, z) > gate) continue
            for (let i = start[c]!; i < start[c + 1]!; i++) {
              const t = items[i]!
              if (stamp[t] === id) continue
              stamp[t] = id
              if (boxDistance2(t, x, y, z) > gate) continue
              const at = measure(t, x, y, z)
              if (at.d2 <= r2) return true
            }
          }
        }
      }
      return false
    },
    near(x, y, z, radius, visit) {
      if (count === 0) return
      const id = nextQuery()
      const r2 = radius * radius
      const gate = gateOf(r2)
      const hit: SurfaceHit = { d2: 0, prim: 0, triangle: 0, u: 0, v: 0, w: 0 }
      const x0 = cellOf(x - radius, minX, nx), x1 = cellOf(x + radius, minX, nx)
      const y0 = cellOf(y - radius, minY, ny), y1 = cellOf(y + radius, minY, ny)
      const z0 = cellOf(z - radius, minZ, nz), z1 = cellOf(z + radius, minZ, nz)
      for (let iz = z0; iz <= z1; iz++) {
        for (let iy = y0; iy <= y1; iy++) {
          for (let ix = x0; ix <= x1; ix++) {
            const c = ix + nx * (iy + ny * iz)
            if (cellDistance2(c, x, y, z) > gate) continue
            for (let i = start[c]!; i < start[c + 1]!; i++) {
              const t = items[i]!
              if (stamp[t] === id) continue
              stamp[t] = id
              if (boxDistance2(t, x, y, z) > gate) continue
              const at = measure(t, x, y, z)
              if (at.d2 > r2) continue
              hit.d2 = at.d2
              hit.prim = owner[t]!
              hit.triangle = local[t]!
              hit.u = at.u
              hit.v = at.v
              hit.w = at.w
              visit(hit)
            }
          }
        }
      }
    }
  }
}

/** Longest side of the bounding box, what meshoptimizer calls the mesh extent. */
function extentOf(prims: readonly WorkPrim[]): number {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (const prim of prims) {
    const pos = prim.position
    for (let i = 0; i + 2 < pos.length; i += 3) {
      const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ)
  return Number.isFinite(extent) && extent > 0 ? extent : 0
}

function sampleOf(pos: Float32Array, a: number, b: number, c: number, s: number, axis: number): number {
  const pa = pos[a * 3 + axis]!, pb = pos[b * 3 + axis]!, pc = pos[c * 3 + axis]!
  return s === 0 ? (pa + pb + pc) / 3 : s === 1 ? (pa + pb) / 2 : s === 2 ? (pb + pc) / 2 : (pc + pa) / 2
}

/** Distances go both ways. `thorough` also samples the insides of original triangles longer than the bound. */
export interface DeviationReference {
  readonly prims: readonly WorkPrim[]
  readonly extent: number
  surface(): SurfaceGrid
  within(changed: readonly WorkPrim[], bound: number): boolean
  /** Share of `extent`, Infinity when nothing is left. With `bound`, samples the same faces as `within`. */
  deviation(changed: readonly WorkPrim[], bound?: number): number
}

export function createDeviationReference(original: readonly WorkPrim[], thorough = false): DeviationReference {
  const extent = extentOf(original)
  let grid: SurfaceGrid | null = null
  const surface = (): SurfaceGrid => (grid ??= buildSurfaceGrid(original))
  let sides: Float32Array[] | null = null
  const longestSides = (): Float32Array[] =>
    (sides ??= original.map((prim) => {
      const pos = prim.position
      const idx = prim.indices
      const out = new Float32Array(Math.floor(idx.length / 3))
      for (let t = 0; t + 2 < idx.length; t += 3) {
        const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3
        out[t / 3] = Math.max(
          Math.hypot(pos[b]! - pos[a]!, pos[b + 1]! - pos[a + 1]!, pos[b + 2]! - pos[a + 2]!),
          Math.hypot(pos[c]! - pos[b]!, pos[c + 1]! - pos[b + 1]!, pos[c + 2]! - pos[b + 2]!),
          Math.hypot(pos[a]! - pos[c]!, pos[a + 1]! - pos[c + 1]!, pos[a + 2]! - pos[c + 2]!)
        )
      }
      return out
    }))
  const eachFaceSample = (radius: number, visit: (x: number, y: number, z: number) => boolean): boolean => {
    const longest = longestSides()
    for (let p = 0; p < original.length; p++) {
      const prim = original[p]!
      const pos = prim.position
      const idx = prim.indices
      const side = longest[p]!
      for (let t = 0; t + 2 < idx.length; t += 3) {
        if (!(side[t / 3]! > radius)) continue
        const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
        for (let s = 0; s < 4; s++) {
          if (!visit(sampleOf(pos, a, b, c, s, 0), sampleOf(pos, a, b, c, s, 1), sampleOf(pos, a, b, c, s, 2))) return false
        }
      }
    }
    return true
  }
  return {
    prims: original,
    extent,
    surface,
    within(changed, bound) {
      if (totalTriangles(changed) === 0) return false
      if (!(extent > 0)) return true
      const radius = bound * extent
      const to = buildSurfaceGrid(changed)
      for (const prim of original) {
        const pos = prim.position
        for (let i = 0; i + 2 < pos.length; i += 3) {
          if (!to.reaches(pos[i]!, pos[i + 1]!, pos[i + 2]!, radius)) return false
        }
      }
      if (thorough && !eachFaceSample(radius, (x, y, z) => to.reaches(x, y, z, radius))) return false
      const from = surface()
      for (const prim of changed) {
        const pos = prim.position
        const idx = prim.indices
        for (let t = 0; t + 2 < idx.length; t += 3) {
          const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
          for (let s = 0; s < 4; s++) {
            if (!from.reaches(sampleOf(pos, a, b, c, s, 0), sampleOf(pos, a, b, c, s, 1), sampleOf(pos, a, b, c, s, 2), radius)) return false
          }
        }
      }
      return true
    },
    deviation(changed, bound) {
      if (totalTriangles(changed) === 0) return Infinity
      if (!(extent > 0)) return 0
      let worst2 = 0
      const to = buildSurfaceGrid(changed)
      for (const prim of original) {
        const pos = prim.position
        for (let i = 0; i + 2 < pos.length; i += 3) {
          const hit = to.nearest(pos[i]!, pos[i + 1]!, pos[i + 2]!)
          if (hit !== null && hit.d2 > worst2) worst2 = hit.d2
        }
      }
      if (thorough) {
        eachFaceSample(bound === undefined ? 0 : bound * extent, (x, y, z) => {
          const hit = to.nearest(x, y, z)
          if (hit !== null && hit.d2 > worst2) worst2 = hit.d2
          return true
        })
      }
      const from = surface()
      for (const prim of changed) {
        const pos = prim.position
        const idx = prim.indices
        for (let t = 0; t + 2 < idx.length; t += 3) {
          const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
          for (let s = 0; s < 4; s++) {
            const hit = from.nearest(sampleOf(pos, a, b, c, s, 0), sampleOf(pos, a, b, c, s, 1), sampleOf(pos, a, b, c, s, 2))
            if (hit !== null && hit.d2 > worst2) worst2 = hit.d2
          }
        }
      }
      return Math.sqrt(worst2) / extent
    }
  }
}

// texture drift

/** Share of the texture (2 % = 20 px of a 1024 px map). */
const TEXTURE_SHIFT_LIMIT = 0.02
/** Degrees. */
const NORMAL_TILT_LIMIT = 20

export interface TextureDrift {
  /** Share of the textured area whose lookup moved by more than `TEXTURE_SHIFT_LIMIT` (collapse across a seam). */
  shifted: number
  /** Share of the area whose normal turned by more than `NORMAL_TILT_LIMIT` (collapse across a hard edge). */
  tilted: number
}

const DRIFT_SAMPLES: ReadonlyArray<readonly [number, number, number]> = [
  [1 / 3, 1 / 3, 1 / 3],
  [2 / 3, 1 / 6, 1 / 6],
  [1 / 6, 2 / 3, 1 / 6],
  [1 / 6, 1 / 6, 2 / 3]
]

/** Where several triangles are equally near (seams, hard edges), the best fitting one counts. */
export function measureTextureDrift(original: readonly WorkPrim[], level: readonly WorkPrim[], samplesPerTriangle: 1 | 4 = 4): TextureDrift {
  const grid = buildSurfaceGrid(level)
  const slack = extentOf(original) * 1e-3
  let area = 0
  let shiftedArea = 0
  let shadedArea = 0
  let tiltedArea = 0
  const tiltLimit = Math.cos((NORMAL_TILT_LIMIT * Math.PI) / 180)
  for (const prim of original) {
    const uv = prim.uv0
    const normal = prim.normal
    if (uv === null && normal === null) continue
    const pos = prim.position
    const idx = prim.indices
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
      const ux = pos[b * 3]! - pos[a * 3]!, uy = pos[b * 3 + 1]! - pos[a * 3 + 1]!, uz = pos[b * 3 + 2]! - pos[a * 3 + 2]!
      const vx = pos[c * 3]! - pos[a * 3]!, vy = pos[c * 3 + 1]! - pos[a * 3 + 1]!, vz = pos[c * 3 + 2]! - pos[a * 3 + 2]!
      const world = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      if (!(world > 0)) continue
      const weight = world / samplesPerTriangle
      for (let s = 0; s < samplesPerTriangle; s++) {
        const [wa, wb, wc] = DRIFT_SAMPLES[s]!
        const x = pos[a * 3]! * wa + pos[b * 3]! * wb + pos[c * 3]! * wc
        const y = pos[a * 3 + 1]! * wa + pos[b * 3 + 1]! * wb + pos[c * 3 + 1]! * wc
        const z = pos[a * 3 + 2]! * wa + pos[b * 3 + 2]! * wb + pos[c * 3 + 2]! * wc
        const u0 = uv !== null ? uv[a * 2]! * wa + uv[b * 2]! * wb + uv[c * 2]! * wc : 0
        const v0 = uv !== null ? uv[a * 2 + 1]! * wa + uv[b * 2 + 1]! * wb + uv[c * 2 + 1]! * wc : 0
        let nx = 0, ny = 0, nz = 0
        if (normal !== null) {
          nx = normal[a * 3]! * wa + normal[b * 3]! * wb + normal[c * 3]! * wc
          ny = normal[a * 3 + 1]! * wa + normal[b * 3 + 1]! * wb + normal[c * 3 + 1]! * wc
          nz = normal[a * 3 + 2]! * wa + normal[b * 3 + 2]! * wb + normal[c * 3 + 2]! * wc
          const length = Math.hypot(nx, ny, nz)
          if (length > 0) {
            nx /= length
            ny /= length
            nz /= length
          }
        }
        const nearest = grid.nearest(x, y, z)
        let shift = Infinity
        // cosine of the smallest turn, -1 = facing the other way
        let facing = -1
        if (nearest !== null) {
          grid.near(x, y, z, Math.sqrt(nearest.d2) + slack, (hit) => {
            const other = level[hit.prim]!
            if (other.material !== prim.material) return
            const i = other.indices[hit.triangle * 3]!, j = other.indices[hit.triangle * 3 + 1]!, k = other.indices[hit.triangle * 3 + 2]!
            if (uv !== null && other.uv0 !== null) {
              const u1 = other.uv0[i * 2]! * hit.u + other.uv0[j * 2]! * hit.v + other.uv0[k * 2]! * hit.w
              const v1 = other.uv0[i * 2 + 1]! * hit.u + other.uv0[j * 2 + 1]! * hit.v + other.uv0[k * 2 + 1]! * hit.w
              shift = Math.min(shift, Math.hypot(u1 - u0, v1 - v0))
            }
            if (normal !== null && other.normal !== null) {
              const mx = other.normal[i * 3]! * hit.u + other.normal[j * 3]! * hit.v + other.normal[k * 3]! * hit.w
              const my = other.normal[i * 3 + 1]! * hit.u + other.normal[j * 3 + 1]! * hit.v + other.normal[k * 3 + 1]! * hit.w
              const mz = other.normal[i * 3 + 2]! * hit.u + other.normal[j * 3 + 2]! * hit.v + other.normal[k * 3 + 2]! * hit.w
              const length = Math.hypot(mx, my, mz)
              if (length > 0) facing = Math.max(facing, (nx * mx + ny * my + nz * mz) / length)
            }
          })
        }
        if (uv !== null) {
          area += weight
          if (shift > TEXTURE_SHIFT_LIMIT) shiftedArea += weight
        }
        if (normal !== null) {
          shadedArea += weight
          if (facing < tiltLimit) tiltedArea += weight
        }
      }
    }
  }
  return {
    shifted: area > 0 ? shiftedArea / area : 0,
    tilted: shadedArea > 0 ? tiltedArea / shadedArea : 0
  }
}
