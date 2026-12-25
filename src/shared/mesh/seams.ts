// 接缝权重统一: corners of one surface at one bind position with different bone weights open up when those bones move
// apart. workers/mesh/seams.ts poses the skeleton and measures which ones open.
//
//  - sheet: triangles round a position, joined through edges with exactly two faces of opposite winding
//  - candidate: a sheet whose corners' influences differ by more than SEAM_WEIGHT_EPS (L1)
//  - confirmed: its corners part by more than the requested gap under the motion set
//  - repair: all corners get the average weight set, each weighted by the angle its triangles open at the point
//
// Positions with an open fan (boundary, non-manifold or same-winding edge) are skipped, and so are all positions along
// a split seam that leads to one.

/** Default and bounds of the gap in mm. */
export const SEAM_GAP_MM = 1
export const SEAM_GAP_MM_MIN = 0.05
export const SEAM_GAP_MM_MAX = 50
/** Share of the primitive's bounding-box diagonal, a few float32 steps on a 1–2 m model. */
export const SEAM_POSITION_TOLERANCE = 1e-6
export const SEAM_WEIGHT_EPS = 1e-6
/** Motion set: each joint alone, about each of its axes, both ways. */
export const SEAM_SWEEP_DEGREES = 30

export interface SeamFixRequest {
  /** Corners that part by more than this (mm) are a crack. */
  gapMm: number
}

export interface SeamFixOutcome {
  gapMm: number
  /** Positions whose corners carry different weights, how many of them part by more than the gap, how many were joined. */
  detected: number
  confirmed: number
  repaired: number
  bones: string[]
  before: { maxGapMm: number }
  after: { repairedMaxGapMm: number }
}

/** Joints ascending, weights normalised, zero weights dropped. */
export interface Influences {
  joints: number[]
  weights: number[]
}

export function influencesOf(joints: ArrayLike<number>, weights: ArrayLike<number>, slots: number, v: number): Influences {
  const map = new Map<number, number>()
  let sum = 0
  for (let k = 0; k < slots; k++) {
    const w = weights[v * slots + k] ?? 0
    if (!(w > 0)) continue
    const j = joints[v * slots + k] ?? 0
    map.set(j, (map.get(j) ?? 0) + w)
    sum += w
  }
  const keys = [...map.keys()].sort((a, b) => a - b)
  return { joints: keys, weights: keys.map((j) => (sum > 0 ? map.get(j)! / sum : 0)) }
}

export function influenceL1(a: Influences, b: Influences): number {
  let i = 0
  let k = 0
  let d = 0
  while (i < a.joints.length || k < b.joints.length) {
    const ja = a.joints[i] ?? Infinity
    const jb = b.joints[k] ?? Infinity
    if (ja === jb) {
      d += Math.abs((a.weights[i] ?? 0) - (b.weights[k] ?? 0))
      i++
      k++
    } else if (ja < jb) {
      d += Math.abs(a.weights[i] ?? 0)
      i++
    } else {
      d += Math.abs(b.weights[k] ?? 0)
      k++
    }
  }
  return d
}

/** Average of the influences by `factors`, the strongest `slots` kept (ties: lower joint) and renormalised. */
export function unifyInfluences(lists: readonly Influences[], factors: readonly number[], slots: number): Influences {
  let total = 0
  for (const f of factors) if (f > 0) total += f
  const map = new Map<number, number>()
  lists.forEach((list, i) => {
    const f = total > 0 ? Math.max(0, factors[i] ?? 0) / total : 1 / lists.length
    list.joints.forEach((j, k) => map.set(j, (map.get(j) ?? 0) + f * (list.weights[k] ?? 0)))
  })
  const pairs = [...map.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, Math.max(1, slots))
  let sum = 0
  for (const [, w] of pairs) sum += w
  return { joints: pairs.map(([j]) => j), weights: pairs.map(([, w]) => (sum > 0 ? w / sum : 0)) }
}

/** Integer weights that sum to `max` (largest remainder). */
export function quantizeWeights(weights: readonly number[], max: number): number[] {
  const scaled = weights.map((w) => Math.max(0, w) * max)
  const out = scaled.map((x) => Math.floor(x))
  let missing = max - out.reduce((s, x) => s + x, 0)
  const order = scaled.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (let k = 0; missing > 0 && order.length > 0; k = (k + 1) % order.length, missing--) out[order[k]![1]]! += 1
  return out
}

// same position

class Union {
  private readonly parent: Int32Array
  constructor(n: number) {
    this.parent = new Int32Array(n)
    for (let i = 0; i < n; i++) this.parent[i] = i
  }
  find(i: number): number {
    let r = i
    while (this.parent[r] !== r) r = this.parent[r]!
    while (this.parent[i] !== r) {
      const next = this.parent[i]!
      this.parent[i] = r
      i = next
    }
    return r
  }
  join(a: number, b: number): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra === rb) return
    if (ra < rb) this.parent[rb] = ra
    else this.parent[ra] = rb
  }
}

export function diagonalOf(positions: ArrayLike<number>, count: number): number {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      const x = positions[i * 3 + a] ?? 0
      if (x < lo[a]!) lo[a] = x
      if (x > hi[a]!) hi[a] = x
    }
  }
  return count > 0 ? Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) : 0
}

/** Groups points within `tolerance` of each other, using a grid of `tolerance` cells. */
export function groupPositions(positions: ArrayLike<number>, count: number, tolerance: number): { groupOf: Int32Array; groups: number } {
  const union = new Union(count)
  if (tolerance > 0) {
    const cells = new Map<number, number[]>()
    const cellOf = (x: number): number => Math.floor(x / tolerance)
    const key = (ix: number, iy: number, iz: number): number => (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0
    const tol2 = tolerance * tolerance
    for (let i = 0; i < count; i++) {
      const x = positions[i * 3] ?? 0
      const y = positions[i * 3 + 1] ?? 0
      const z = positions[i * 3 + 2] ?? 0
      const ix = cellOf(x)
      const iy = cellOf(y)
      const iz = cellOf(z)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const list = cells.get(key(ix + dx, iy + dy, iz + dz))
            if (list === undefined) continue
            for (const j of list) {
              const ex = (positions[j * 3] ?? 0) - x
              const ey = (positions[j * 3 + 1] ?? 0) - y
              const ez = (positions[j * 3 + 2] ?? 0) - z
              if (ex * ex + ey * ey + ez * ez <= tol2) union.join(i, j)
            }
          }
      const own = key(ix, iy, iz)
      const list = cells.get(own)
      if (list === undefined) cells.set(own, [i])
      else list.push(i)
    }
  } else {
    const exact = new Map<string, number>()
    for (let i = 0; i < count; i++) {
      const k = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`
      const first = exact.get(k)
      if (first === undefined) exact.set(k, i)
      else union.join(first, i)
    }
  }
  const groupOf = new Int32Array(count)
  const ids = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    const r = union.find(i)
    let id = ids.get(r)
    if (id === undefined) {
      id = ids.size
      ids.set(r, id)
    }
    groupOf[i] = id
  }
  return { groupOf, groups: ids.size }
}

// surface sheets

export interface SurfaceSheets {
  sheetGroup: number[]
  sheetSlots: number[][]
  sheetCorners: number[][]
  /** 1 = a corner is also used by another sheet (a welded bow-tie). */
  sharedCorner: Uint8Array
  /** 1 = open fan, or on a split seam that leads to one. */
  openFan: Uint8Array
}

function slotAt(triangles: ArrayLike<number>, groupOf: Int32Array, t: number, g: number): number {
  for (let k = 0; k < 3; k++) if (groupOf[triangles[t * 3 + k] ?? 0] === g) return t * 3 + k
  return -1
}

export function surfaceSheets(groupOf: Int32Array, groups: number, triangles: ArrayLike<number>): SurfaceSheets {
  const tris = Math.floor(triangles.length / 3)
  const degenerate = new Uint8Array(tris)
  // edge key (low group x groups + high group) -> flattened [triangle, direction]
  const edges = new Map<number, number[]>()
  for (let t = 0; t < tris; t++) {
    const g = [groupOf[triangles[t * 3] ?? 0]!, groupOf[triangles[t * 3 + 1] ?? 0]!, groupOf[triangles[t * 3 + 2] ?? 0]!]
    if (g[0] === g[1] || g[1] === g[2] || g[0] === g[2]) {
      degenerate[t] = 1
      continue
    }
    for (let k = 0; k < 3; k++) {
      const a = g[k]!
      const b = g[(k + 1) % 3]!
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const key = lo * groups + hi
      const list = edges.get(key)
      const dir = a < b ? 1 : -1
      if (list === undefined) edges.set(key, [t, dir])
      else list.push(t, dir)
    }
  }
  const union = new Union(tris * 3)
  const seamLinks = new Map<number, number[]>()
  const openGroup = new Set<number>()
  const markOpen = (key: number): void => {
    const lo = Math.floor(key / groups)
    openGroup.add(lo)
    openGroup.add(key - lo * groups)
  }
  for (const [key, list] of edges) {
    // boundary, non-manifold, or two faces of one winding
    if (list.length !== 4 || list[1] === list[3]) {
      markOpen(key)
      continue
    }
    const lo = Math.floor(key / groups)
    const hi = key - lo * groups
    const t1 = list[0]!
    const t2 = list[2]!
    const lo1 = slotAt(triangles, groupOf, t1, lo)
    const lo2 = slotAt(triangles, groupOf, t2, lo)
    const hi1 = slotAt(triangles, groupOf, t1, hi)
    const hi2 = slotAt(triangles, groupOf, t2, hi)
    union.join(lo1, lo2)
    union.join(hi1, hi2)
    // split edge: the faces use different vertex copies at one end
    if (triangles[lo1] !== triangles[lo2] || triangles[hi1] !== triangles[hi2]) {
      seamLinks.get(lo)?.push(hi) ?? seamLinks.set(lo, [hi])
      seamLinks.get(hi)?.push(lo) ?? seamLinks.set(hi, [lo])
    }
  }
  const queue = [...openGroup]
  for (let q = 0; q < queue.length; q++) {
    for (const next of seamLinks.get(queue[q]!) ?? []) {
      if (openGroup.has(next)) continue
      openGroup.add(next)
      queue.push(next)
    }
  }
  const sheetOfRoot = new Map<number, number>()
  const sheetGroup: number[] = []
  const sheetSlots: number[][] = []
  for (let s = 0; s < tris * 3; s++) {
    if (degenerate[Math.floor(s / 3)] === 1) continue
    const r = union.find(s)
    let id = sheetOfRoot.get(r)
    if (id === undefined) {
      id = sheetGroup.length
      sheetOfRoot.set(r, id)
      sheetGroup.push(groupOf[triangles[s] ?? 0]!)
      sheetSlots.push([])
    }
    sheetSlots[id]!.push(s)
  }
  const sheetCorners = sheetSlots.map((slots) => [...new Set(slots.map((s) => triangles[s] ?? 0))].sort((a, b) => a - b))
  const sharedCorner = new Uint8Array(sheetGroup.length)
  const owner = new Map<number, number>()
  sheetCorners.forEach((corners, id) => {
    for (const v of corners) {
      const other = owner.get(v)
      if (other === undefined) owner.set(v, id)
      else if (other !== id) {
        sharedCorner[other] = 1
        sharedCorner[id] = 1
      }
    }
  })
  const openFan = Uint8Array.from(sheetGroup, (g) => (openGroup.has(g) ? 1 : 0))
  return { sheetGroup, sheetSlots, sheetCorners, sharedCorner, openFan }
}

/** Angle at the triangle corner in radians, 0 when degenerate. */
export function cornerAngle(positions: ArrayLike<number>, triangles: ArrayLike<number>, slot: number): number {
  const t = Math.floor(slot / 3)
  const k = slot - t * 3
  const p = triangles[slot] ?? 0
  const a = triangles[t * 3 + ((k + 1) % 3)] ?? 0
  const b = triangles[t * 3 + ((k + 2) % 3)] ?? 0
  const ux = (positions[a * 3] ?? 0) - (positions[p * 3] ?? 0)
  const uy = (positions[a * 3 + 1] ?? 0) - (positions[p * 3 + 1] ?? 0)
  const uz = (positions[a * 3 + 2] ?? 0) - (positions[p * 3 + 2] ?? 0)
  const vx = (positions[b * 3] ?? 0) - (positions[p * 3] ?? 0)
  const vy = (positions[b * 3 + 1] ?? 0) - (positions[p * 3 + 1] ?? 0)
  const vz = (positions[b * 3 + 2] ?? 0) - (positions[p * 3 + 2] ?? 0)
  const cross = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
  const dot = ux * vx + uy * vy + uz * vz
  return cross === 0 && dot === 0 ? 0 : Math.atan2(cross, dot)
}

/** Largest L1 between two corners of each sheet. */
export function sheetSpread(sheets: SurfaceSheets, influence: (v: number) => Influences): Float64Array {
  const out = new Float64Array(sheets.sheetGroup.length)
  sheets.sheetCorners.forEach((corners, id) => {
    if (corners.length < 2) return
    const lists = corners.map(influence)
    let max = 0
    for (let a = 0; a < lists.length; a++) for (let b = a + 1; b < lists.length; b++) max = Math.max(max, influenceL1(lists[a]!, lists[b]!))
    out[id] = max
  })
  return out
}
