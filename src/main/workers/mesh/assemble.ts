// 拆件建模 assembly. Each part starts at its nominal band of the base's height and is fitted with a trimmed ICP over
// uniform scale and translation (Tripo models face +x, +y up). A part that nests others is fitted to the base points
// they leave.
import { Document, Primitive } from '@gltf-transform/core'
import type { GLTF, Mesh, Node, Scene } from '@gltf-transform/core'
import { mergeDocuments } from '@gltf-transform/functions'
import type { Vec3 } from '@shared/common'
import type { AssemblyFit, AssemblyNominal, AssemblyResult } from '@shared/mesh/assembly'
import { isYawOnly, rotatePoint, turnQuaternion } from '@shared/mesh/partRotation'
import { ASSEMBLY_FRAME } from '@shared/mesh/assemblyHolders'
import type { Quaternion } from '@shared/mesh/partRotation'
import type { AssembleRequest } from '@main/core/mesh/types'
import { fail } from './errors'
import { decodeStorage, readModel, writeGlb } from './io'
import { transformPoints } from './math'
import { dropHiddenScenes, extractNodePrims, listMeshNodes, readTriangleIndices } from './scene'

const FORWARD = 0, UP = 1, ACROSS = 2

const ICP = { partSamples: 6000, baseSamples: 200_000, iterations: 40, keepShare: 0.7, gridCells: 64, searchCells: 4, scaleRange: 2, stopDelta: 1e-6 } as const
/** `share` of the base height: closer base points belong to the fitted part. The next fit needs `minTargets`. */
const EXPLAIN = { share: 0.015, minTargets: 2000 } as const
/** Extra horizontal extent of a wrapper, for its own thickness. */
const WRAP_MARGIN = 0.04
const WRAP_BACK = 0.06
const THIN_SHELL = 0.6
/** `band` = shares of the height from the bottom, `gap` = share of the head's size. */
const CAVITY = { band: [0.4, 0.95] as const, lane: 0.2, gap: 0.03 } as const

/** Uniform scale, then translation, in base units. */
interface Placement extends Omit<AssemblyFit, 'id' | 'opened'> {
  translation: Vec3
}

interface Cavity {
  centre: [number, number]
  /** Distances from the centre along −axis / +axis for [forward, across], null = no wall found. */
  inner: [[number, number] | null, [number, number] | null]
  ceiling: number | null
}

function measureCavity(part: Cloud): Cavity {
  const h = part.max[UP] - part.min[UP]
  const y0 = part.min[UP] + CAVITY.band[0] * h, y1 = part.min[UP] + CAVITY.band[1] * h
  const outer = [part.max[FORWARD] - part.min[FORWARD], part.max[ACROSS] - part.min[ACROSS]] as const
  let cx = 0, cz = 0, n = 0
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    const y = part.points[i + UP]!
    if (y < y0 || y > y1) continue
    cx += part.points[i + FORWARD]!
    cz += part.points[i + ACROSS]!
    n++
  }
  if (n === 0) return { centre: [0, 0], inner: [null, null], ceiling: null }
  cx /= n
  cz /= n
  const inner: [[number, number] | null, [number, number] | null] = [null, null]
  const axes = [FORWARD, ACROSS] as const
  const slices = 16
  for (let k = 0; k < 2; k++) {
    const axis = axes[k]!, other = axes[1 - k]!
    const c = k === 0 ? cx : cz, co = k === 0 ? cz : cx
    const lane = CAVITY.lane * outer[1 - k]!
    const minus = new Float64Array(slices).fill(Infinity), plus = new Float64Array(slices).fill(Infinity)
    for (let i = 0; i + 2 < part.points.length; i += 3) {
      const y = part.points[i + UP]!
      if (y < y0 || y > y1) continue
      if (Math.abs(part.points[i + other]! - co) > lane) continue
      const j = Math.min(slices - 1, Math.floor(((y - y0) / (y1 - y0)) * slices))
      const d = part.points[i + axis]! - c
      if (d < 0 && -d < minus[j]!) minus[j] = -d
      if (d > 0 && d < plus[j]!) plus[j] = d
    }
    let best: [number, number] | null = null
    for (let j = 0; j < slices; j++) {
      if (!Number.isFinite(minus[j]!) || !Number.isFinite(plus[j]!)) continue
      if (best === null || minus[j]! + plus[j]! > best[0] + best[1]) best = [minus[j]!, plus[j]!]
    }
    inner[k] = best
  }
  let ceiling = Infinity
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    const y = part.points[i + UP]!
    if (y <= y1) continue
    if (Math.abs(part.points[i + FORWARD]! - cx) > CAVITY.lane * outer[0] || Math.abs(part.points[i + ACROSS]! - cz) > CAVITY.lane * outer[1]) continue
    if (y < ceiling) ceiling = y
  }
  return { centre: [cx, cz], inner, ceiling: Number.isFinite(ceiling) ? ceiling : null }
}
/** `cell` and `bandMargin` are shares of the base height, `scaleRange` is a factor around the nominal scale. */
const REGION = { cell: 0.03, minPoints: 200, bandMargin: 0.1, scaleRange: 1.5 } as const

function regionCandidates(left: Cloud, base: Cloud, nominal: AssemblyNominal): Cloud {
  const height = base.max[UP] - base.min[UP]
  const y0 = base.min[UP] + (nominal.y[0] - REGION.bandMargin) * height
  const y1 = base.min[UP] + (nominal.y[1] + REGION.bandMargin) * height
  const middle = (base.min[FORWARD] + base.max[FORWARD]) / 2
  const kept: number[] = []
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < left.points.length; i += 3) {
    const x = left.points[i]!, y = left.points[i + 1]!, z = left.points[i + 2]!
    if (y < y0 || y > y1) continue
    if (nominal.depth === 'back' && x > middle) continue
    if (nominal.depth === 'front' && x < middle) continue
    kept.push(x, y, z)
    if (x < min[0]) min[0] = x
    if (y < min[1]) min[1] = y
    if (z < min[2]) min[2] = z
    if (x > max[0]) max[0] = x
    if (y > max[1]) max[1] = y
    if (z > max[2]) max[2] = z
  }
  return { points: Float32Array.from(kept), min, max }
}
/** `band` = share of the height at the bottom, `down` = normal y below which a face belongs to the lid. */
const OPENING = { band: 0.04, down: -0.5 } as const

/** Puts an accessory on the largest cluster of unexplained points (26-connected voxels), null = none big enough. */
function placeByRegion(part: Cloud, left: Cloud, baseHeight: number): Placement | null {
  const cell = Math.max(1e-6, REGION.cell * baseHeight)
  const key = (x: number, y: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
  const cells = new Map<string, number[]>()
  for (let i = 0; i + 2 < left.points.length; i += 3) {
    const k = key(left.points[i]!, left.points[i + 1]!, left.points[i + 2]!)
    const list = cells.get(k)
    if (list === undefined) cells.set(k, [i])
    else list.push(i)
  }
  const seen = new Set<string>()
  let best: number[] = []
  for (const start of cells.keys()) {
    if (seen.has(start)) continue
    const members: number[] = []
    const queue = [start]
    seen.add(start)
    while (queue.length > 0) {
      const k = queue.pop()!
      members.push(...(cells.get(k) ?? []))
      const [cx, cy, cz] = k.split(',').map(Number) as [number, number, number]
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue
        const n = `${cx + dx},${cy + dy},${cz + dz}`
        if (cells.has(n) && !seen.has(n)) { seen.add(n); queue.push(n) }
      }
    }
    if (members.length > best.length) best = members
  }
  if (best.length < REGION.minPoints) return null
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const i of best) {
    for (let k = 0; k < 3; k++) {
      const v = left.points[i + k]!
      if (v < min[k]!) min[k] = v
      if (v > max[k]!) max[k] = v
    }
  }
  let scale = 0
  for (const axis of [FORWARD, ACROSS]) {
    const own = part.max[axis]! - part.min[axis]!
    if (own > 0) scale = Math.max(scale, (max[axis]! - min[axis]!) / own)
  }
  if (!(scale > 0)) return null
  const translation: Vec3 = [0, 0, 0]
  translation[FORWARD] = (min[FORWARD]! + max[FORWARD]!) / 2 - (scale * (part.min[FORWARD]! + part.max[FORWARD]!)) / 2
  translation[ACROSS] = (min[ACROSS]! + max[ACROSS]!) / 2 - (scale * (part.min[ACROSS]! + part.max[ACROSS]!)) / 2
  translation[UP] = min[UP]! - scale * part.min[UP]!
  return { scale, translation, rms: -1, method: 'region' }
}

const SOCKET_SLICE = 0.05

/** Yaw (radians about +y) that turns the free end to −x ('back') or +x ('front'), 0 without a clear free end. */
function accessoryYaw(part: Cloud, nominal: AssemblyNominal): number {
  if (nominal.depth === 'centre') return 0
  const height = part.max[UP] - part.min[UP]
  if (!(height > 0)) return 0
  const top = part.max[UP] - SOCKET_SLICE * height
  let sx = 0, sz = 0, n = 0
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    if (part.points[i + UP]! < top) continue
    sx += part.points[i + FORWARD]!
    sz += part.points[i + ACROSS]!
    n++
  }
  if (n === 0) return 0
  sx /= n
  sz /= n
  let far = 0, fx = 0, fz = 0
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    const dx = part.points[i + FORWARD]! - sx, dz = part.points[i + ACROSS]! - sz
    const d = dx * dx + dz * dz
    if (d > far) {
      far = d
      fx = dx
      fz = dz
    }
  }
  if (Math.sqrt(far) < 0.05 * height) return 0
  const current = Math.atan2(fz, fx)
  const target = nominal.depth === 'back' ? Math.PI : 0
  return current - target
}

function rotateCloud(part: Cloud, q: Quaternion): Cloud {
  if (q[0] === 0 && q[1] === 0 && q[2] === 0) return part
  const points = new Float32Array(part.points.length)
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    const r = rotatePoint(q, [part.points[i]!, part.points[i + 1]!, part.points[i + 2]!])
    for (let k = 0; k < 3; k++) {
      points[i + k] = r[k]!
      if (r[k]! < min[k]!) min[k] = r[k]!
      if (r[k]! > max[k]!) max[k] = r[k]!
    }
  }
  return { points, min, max }
}

function placeInSlot(part: Cloud, slot: { min: readonly number[]; max: readonly number[] }): Placement {
  const ratios: number[] = []
  for (let k = 0; k < 3; k++) {
    const own = part.max[k]! - part.min[k]!
    const want = slot.max[k]! - slot.min[k]!
    if (own > 1e-9 && want > 1e-9) ratios.push(want / own)
  }
  ratios.sort((a, b) => a - b)
  const scale = ratios.length === 0 ? 1 : ratios[Math.floor(ratios.length / 2)]!
  const translation: Vec3 = [0, 0, 0]
  for (let k = 0; k < 3; k++) translation[k] = (slot.min[k]! + slot.max[k]!) / 2 - (scale * (part.min[k]! + part.max[k]!)) / 2
  return { scale, translation, rms: -1, method: 'slot' }
}

/** x' = x cos + z sin, z' = −x sin + z cos */
function yawCloud(part: Cloud, yaw: number): Cloud {
  if (yaw === 0) return part
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const points = new Float32Array(part.points.length)
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    const x = part.points[i]!, y = part.points[i + 1]!, z = part.points[i + 2]!
    const rx = x * c + z * s, rz = -x * s + z * c
    points[i] = rx
    points[i + 1] = y
    points[i + 2] = rz
    if (rx < min[0]) min[0] = rx
    if (y < min[1]) min[1] = y
    if (rz < min[2]) min[2] = rz
    if (rx > max[0]) max[0] = rx
    if (y > max[1]) max[1] = y
    if (rz > max[2]) max[2] = rz
  }
  return { points, min, max }
}

function regionFit(part: Cloud, left: Cloud, base: Cloud, nominal: AssemblyNominal): Placement | null {
  const placed = placeByRegion(part, regionCandidates(left, base, nominal), base.max[UP] - base.min[UP])
  if (placed === null) return null
  const start = nominalTransform(part, base, nominal).scale
  const scale = Math.min(start * REGION.scaleRange, Math.max(start / REGION.scaleRange, placed.scale))
  if (scale === placed.scale) return placed
  const translation: Vec3 = [...placed.translation]
  for (const axis of [FORWARD, ACROSS]) {
    const centre = (part.min[axis]! + part.max[axis]!) / 2
    translation[axis] = placed.translation[axis]! + (placed.scale - scale) * centre
  }
  translation[UP] = placed.translation[UP] + (placed.scale - scale) * part.min[UP]
  return { ...placed, scale, translation }
}

/** Removes downward faces in the lowest `OPENING.band`, judged per drawn instance in world space. */
function openBottom(doc: Document): number {
  const nodes = listMeshNodes(doc)
  let minY = Infinity, maxY = -Infinity
  interface Drawn {
    node: Node
    mesh: Mesh
    at: number
    prim: Primitive
    position: Float32Array
    indices: Uint32Array
    mirrored: boolean
    kept: Uint32Array | null
  }
  const drawn: Drawn[] = []
  for (const info of nodes) {
    info.mesh.listPrimitives().forEach((prim, at) => {
      const accessor = prim.getAttribute('POSITION')
      const indices = readTriangleIndices(prim)
      if (accessor === null || indices === null || indices.length === 0) return
      const position = new Float32Array(accessor.getArray() as ArrayLike<number>)
      transformPoints(position, info.world)
      const m = info.world
      const det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) + m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!)
      for (let i = 1; i < position.length; i += 3) {
        const y = position[i]!
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      drawn.push({ node: info.node, mesh: info.mesh, at, prim, position, indices, mirrored: det < 0, kept: null })
    })
  }
  if (!(maxY > minY)) return 0
  const limit = minY + OPENING.band * (maxY - minY)
  let removed = 0
  for (const w of drawn) {
    const kept: number[] = []
    const p = w.position
    for (let t = 0; t + 2 < w.indices.length; t += 3) {
      const a = w.indices[t]! * 3, b = w.indices[t + 1]! * 3, c = w.indices[t + 2]! * 3
      const cy = (p[a + 1]! + p[b + 1]! + p[c + 1]!) / 3
      let drop = false
      if (cy <= limit) {
        const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!
        const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!
        let ny = uz * vx - ux * vz
        const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx
        const len = Math.hypot(nx, ny, nz)
        if (w.mirrored) ny = -ny
        if (len > 0 && ny / len < OPENING.down) drop = true
      }
      if (drop) removed++
      else kept.push(w.indices[t]!, w.indices[t + 1]!, w.indices[t + 2]!)
    }
    if (kept.length !== w.indices.length) w.kept = Uint32Array.from(kept)
  }
  if (removed === 0) return 0
  const byPrim = new Map<Primitive, Drawn[]>()
  for (const w of drawn) byPrim.set(w.prim, [...(byPrim.get(w.prim) ?? []), w])
  const sameCut = (a: Uint32Array | null, b: Uint32Array | null): boolean => (a === null || b === null ? a === b : a.length === b.length && a.every((value, i) => value === b[i]))
  const apart = new Set<Node>()
  for (const list of byPrim.values()) {
    if (list.every((w) => sameCut(w.kept, list[0]!.kept))) continue
    for (const w of list) if (w.kept !== null) apart.add(w.node)
  }
  const own = new Map<Node, Mesh>()
  for (const node of apart) {
    const mesh = node.getMesh()!
    const copy = doc.createMesh(mesh.getName()).setWeights([...mesh.getWeights()]).setExtras({ ...mesh.getExtras() })
    for (const prim of mesh.listPrimitives()) copy.addPrimitive(prim.clone())
    node.setMesh(copy)
    own.set(node, copy)
    if (mesh.listParents().every((parent) => parent === doc.getRoot())) mesh.dispose()
  }
  const written = new Set<Primitive>()
  for (const w of drawn) {
    if (w.kept === null) continue
    const target = own.get(w.node)?.listPrimitives()[w.at] ?? w.prim
    if (written.has(target)) continue
    written.add(target)
    setTriangleList(doc, target, w.kept, w.position.length / 3)
  }
  return removed
}

function setTriangleList(doc: Document, prim: Primitive, kept: Uint32Array, vertices: number): void {
  const old = prim.getIndices()
  const buffer = old?.getBuffer() ?? prim.getAttribute('POSITION')?.getBuffer() ?? doc.getRoot().listBuffers()[0] ?? null
  const accessor = doc.createAccessor().setType('SCALAR').setArray(vertices <= 65535 ? Uint16Array.from(kept) : Uint32Array.from(kept))
  if (buffer !== null) accessor.setBuffer(buffer)
  prim.setIndices(accessor).setMode(Primitive.Mode.TRIANGLES as GLTF.MeshPrimitiveMode)
  if (old !== null && old.listParents().every((parent) => parent === doc.getRoot())) old.dispose()
}

/** The base has no skull under the hair to fit against: a wrapper is placed from what it wraps. */
function placeWrapper(part: Cloud, base: Cloud, wrapped: ReadonlyArray<{ cloud: Cloud; scale: number; translation: Vec3 }>): Placement {
  const box = { min: [Infinity, Infinity, Infinity] as Vec3, max: [-Infinity, -Infinity, -Infinity] as Vec3 }
  for (const w of wrapped) {
    for (let k = 0; k < 3; k++) {
      box.min[k] = Math.min(box.min[k]!, w.translation[k]! + w.scale * w.cloud.min[k]!)
      box.max[k] = Math.max(box.max[k]!, w.translation[k]! + w.scale * w.cloud.max[k]!)
    }
  }
  const cavity = measureCavity(part)
  const axes = [FORWARD, ACROSS] as const
  // thin shell: by its cavity, just around the skull
  // thick cap (usual for Tripo): by its outline, back slightly behind the skull, top at the base's top
  const thin = cavity.inner.every((walls, k) => walls !== null && walls[0] + walls[1] >= THIN_SHELL * (part.max[axes[k]!]! - part.min[axes[k]!]!)) && cavity.ceiling !== null
  let scale = 0
  for (let k = 0; k < 2; k++) {
    const axis = axes[k]!
    const need = (box.max[axis]! - box.min[axis]!) * (1 + CAVITY.gap)
    const walls = cavity.inner[k] ?? null
    const own = thin && walls !== null ? walls[0] + walls[1] : (part.max[axis]! - part.min[axis]!) / (1 + WRAP_MARGIN)
    if (own > 0 && need > 0) scale = Math.max(scale, need / own)
  }
  if (!(scale > 0)) scale = wrapScale(part, wrapped)
  const depth = box.max[FORWARD]! - box.min[FORWARD]!
  const translation: Vec3 = [0, 0, 0]
  if (thin && cavity.inner[0] !== null && cavity.inner[1] !== null && cavity.ceiling !== null) {
    translation[FORWARD] = box.min[FORWARD]! - (CAVITY.gap * depth) / 2 - scale * (cavity.centre[0] - cavity.inner[0][0])
    translation[ACROSS] = (box.min[ACROSS]! + box.max[ACROSS]!) / 2 - scale * cavity.centre[1]
    translation[UP] = box.max[UP]! + (CAVITY.gap * (box.max[UP]! - box.min[UP]!)) / 2 - scale * cavity.ceiling
  } else {
    translation[FORWARD] = box.min[FORWARD]! - WRAP_BACK * depth - scale * part.min[FORWARD]
    translation[ACROSS] = (box.min[ACROSS]! + box.max[ACROSS]!) / 2 - (scale * (part.min[ACROSS] + part.max[ACROSS])) / 2
    translation[UP] = base.max[UP] - scale * part.max[UP]
  }
  return { scale, translation, rms: -1, method: 'wrap' }
}

function wrapScale(part: Cloud, wrapped: ReadonlyArray<{ cloud: Cloud; scale: number }>): number {
  let bound = 0
  for (const w of wrapped) {
    for (const axis of [FORWARD, ACROSS]) {
      const inner = (w.cloud.max[axis]! - w.cloud.min[axis]!) * w.scale
      const own = part.max[axis]! - part.min[axis]!
      if (own > 0 && inner > 0) bound = Math.max(bound, (inner / own) * (1 + WRAP_MARGIN))
    }
  }
  return bound
}

interface Cloud {
  points: Float32Array
  min: Vec3
  max: Vec3
}

function worldPoints(doc: Document, max: number): Cloud {
  const chunks: Float32Array[] = []
  let total = 0
  for (const info of listMeshNodes(doc)) {
    for (const prim of extractNodePrims(info)) {
      chunks.push(prim.position)
      total += prim.position.length / 3
    }
  }
  const stride = Math.max(1, Math.ceil(total / max))
  const points = new Float32Array(Math.ceil(total / stride) * 3)
  const min: Vec3 = [Infinity, Infinity, Infinity], max3: Vec3 = [-Infinity, -Infinity, -Infinity]
  let k = 0, seen = 0
  for (const chunk of chunks) {
    for (let i = 0; i + 2 < chunk.length; i += 3, seen++) {
      const x = chunk[i]!, y = chunk[i + 1]!, z = chunk[i + 2]!
      if (x < min[0]) min[0] = x
      if (y < min[1]) min[1] = y
      if (z < min[2]) min[2] = z
      if (x > max3[0]) max3[0] = x
      if (y > max3[1]) max3[1] = y
      if (z > max3[2]) max3[2] = z
      if (seen % stride !== 0) continue
      points[k++] = x
      points[k++] = y
      points[k++] = z
    }
  }
  return { points: points.subarray(0, k), min, max: max3 }
}

class PointGrid {
  private readonly cells = new Map<number, number[]>()
  private readonly size: number
  private readonly n: number
  constructor(readonly cloud: Cloud, cells: number = ICP.gridCells) {
    const extent = Math.max(cloud.max[0] - cloud.min[0], cloud.max[1] - cloud.min[1], cloud.max[2] - cloud.min[2])
    this.size = extent > 0 ? extent / cells : 1
    this.n = cells + 1
    for (let i = 0; i + 2 < cloud.points.length; i += 3) {
      const key = this.keyOf(cloud.points[i]!, cloud.points[i + 1]!, cloud.points[i + 2]!)
      const list = this.cells.get(key)
      if (list === undefined) this.cells.set(key, [i])
      else list.push(i)
    }
  }
  private cell(v: number, axis: number): number {
    return Math.floor((v - this.cloud.min[axis]!) / this.size)
  }
  private keyOf(x: number, y: number, z: number): number {
    return (this.cell(x, 0) * this.n + this.cell(y, 1)) * this.n + this.cell(z, 2)
  }
  /** Index into `cloud.points` (a multiple of 3), -1 when nothing lies within `searchCells` cells. */
  nearest(x: number, y: number, z: number): number {
    const cx = this.cell(x, 0), cy = this.cell(y, 1), cz = this.cell(z, 2)
    let best = -1
    let bestD2 = Infinity
    const p = this.cloud.points
    for (let r = 0; r <= ICP.searchCells; r++) {
      if (best >= 0 && Math.sqrt(bestD2) <= (r - 1) * this.size) break
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue
            const list = this.cells.get(((cx + dx) * this.n + (cy + dy)) * this.n + (cz + dz))
            if (list === undefined) continue
            for (const i of list) {
              const ddx = p[i]! - x, ddy = p[i + 1]! - y, ddz = p[i + 2]! - z
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz
              if (d2 < bestD2) {
                bestD2 = d2
                best = i
              }
            }
          }
        }
      }
    }
    return best
  }
}

function nominalTransform(part: Cloud, base: Cloud, nominal: AssemblyNominal): { scale: number; translation: Vec3 } {
  const baseHeight = base.max[UP] - base.min[UP]
  const partHeight = part.max[UP] - part.min[UP]
  const scale = partHeight > 0 && baseHeight > 0 ? Math.min(20, Math.max(0.05, ((nominal.y[1] - nominal.y[0]) * baseHeight) / partHeight)) : 1
  const baseCentre = (axis: number): number => (base.min[axis]! + base.max[axis]!) / 2
  const partCentre = (axis: number): number => (part.min[axis]! + part.max[axis]!) / 2
  const translation: Vec3 = [0, 0, 0]
  translation[UP] = base.min[UP] + nominal.y[0] * baseHeight - scale * part.min[UP]
  translation[ACROSS] = baseCentre(ACROSS) - scale * partCentre(ACROSS)
  translation[FORWARD] =
    nominal.depth === 'centre'
      ? baseCentre(FORWARD) - scale * partCentre(FORWARD)
      : nominal.depth === 'back'
        ? baseCentre(FORWARD) - scale * part.max[FORWARD]
        : baseCentre(FORWARD) - scale * part.min[FORWARD]
  return { scale, translation }
}

/** Trimmed ICP, solved in closed form: s = Σ (p − p̄)·(q − q̄) / Σ |p − p̄|², t = q̄ − s p̄. */
function fitPart(part: Cloud, grid: PointGrid, start: { scale: number; translation: Vec3 }, minScale = 0): Placement {
  const total = part.points.length / 3
  const stride = Math.max(1, Math.ceil(total / ICP.partSamples))
  const samples: number[] = []
  for (let i = 0; i < total; i += stride) samples.push(i * 3)
  let scale = Math.max(start.scale, minScale)
  let translation: Vec3 = [...start.translation]
  if (scale !== start.scale) {
    for (let k = 0; k < 3; k++) {
      const centre = (part.min[k]! + part.max[k]!) / 2
      translation[k] = start.translation[k]! + (start.scale - scale) * centre
    }
  }
  let rms = Infinity
  const base = grid.cloud.points
  for (let iter = 0; iter < ICP.iterations; iter++) {
    const pairs: Array<{ p: number; q: number; d2: number }> = []
    for (const i of samples) {
      const x = scale * part.points[i]! + translation[0], y = scale * part.points[i + 1]! + translation[1], z = scale * part.points[i + 2]! + translation[2]
      const q = grid.nearest(x, y, z)
      if (q < 0) continue
      const dx = base[q]! - x, dy = base[q + 1]! - y, dz = base[q + 2]! - z
      pairs.push({ p: i, q, d2: dx * dx + dy * dy + dz * dz })
    }
    if (pairs.length < 8) break
    pairs.sort((a, b) => a.d2 - b.d2)
    const keep = pairs.slice(0, Math.max(8, Math.floor(pairs.length * ICP.keepShare)))
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0
    for (const pair of keep) {
      px += part.points[pair.p]!
      py += part.points[pair.p + 1]!
      pz += part.points[pair.p + 2]!
      qx += base[pair.q]!
      qy += base[pair.q + 1]!
      qz += base[pair.q + 2]!
    }
    const n = keep.length
    px /= n; py /= n; pz /= n; qx /= n; qy /= n; qz /= n
    let num = 0, den = 0, sq = 0
    for (const pair of keep) {
      const ax = part.points[pair.p]! - px, ay = part.points[pair.p + 1]! - py, az = part.points[pair.p + 2]! - pz
      const bx = base[pair.q]! - qx, by = base[pair.q + 1]! - qy, bz = base[pair.q + 2]! - qz
      num += ax * bx + ay * by + az * bz
      den += ax * ax + ay * ay + az * az
      sq += pair.d2
    }
    const nextRms = Math.sqrt(sq / n)
    const nextScale = Math.max(minScale, den > 0 ? Math.min(start.scale * ICP.scaleRange, Math.max(start.scale / ICP.scaleRange, num / den)) : scale)
    scale = nextScale
    translation = [qx - scale * px, qy - scale * py, qz - scale * pz]
    if (Math.abs(rms - nextRms) < ICP.stopDelta) {
      rms = nextRms
      break
    }
    rms = nextRms
  }
  return { scale, translation, rms: Number.isFinite(rms) ? rms : -1, method: 'icp' }
}

/** Nested parts first, ties keep the request order, a cycle takes the first. */
function orderParts<T extends { id: string; nests?: string[] }>(parts: readonly T[]): T[] {
  const ids = new Set(parts.map((p) => p.id))
  const placed = new Set<string>()
  const out: T[] = []
  const pending = [...parts]
  while (pending.length > 0) {
    const index = pending.findIndex((p) => (p.nests ?? []).every((n) => !ids.has(n) || placed.has(n)))
    const next = pending.splice(index < 0 ? 0 : index, 1)[0]!
    placed.add(next.id)
    out.push(next)
  }
  return out
}

function markExplained(base: Cloud, part: Cloud, fit: { scale: number; translation: Vec3 }, tau: number, mask: Uint8Array): void {
  const points = new Float32Array(part.points.length)
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < part.points.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = fit.scale * part.points[i + k]! + fit.translation[k]!
      points[i + k] = v
      if (v < min[k]!) min[k] = v
      if (v > max[k]!) max[k] = v
    }
  }
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2])
  const grid = new PointGrid({ points, min, max }, Math.max(4, Math.min(ICP.gridCells, Math.round(extent / Math.max(tau, 1e-6)))))
  const tau2 = tau * tau
  for (let i = 0, j = 0; i + 2 < base.points.length; i += 3, j++) {
    if (mask[j]) continue
    const x = base.points[i]!, y = base.points[i + 1]!, z = base.points[i + 2]!
    if (x < min[0] - tau || x > max[0] + tau || y < min[1] - tau || y > max[1] + tau || z < min[2] - tau || z > max[2] + tau) continue
    const q = grid.nearest(x, y, z)
    if (q < 0) continue
    const dx = points[q]! - x, dy = points[q + 1]! - y, dz = points[q + 2]! - z
    if (dx * dx + dy * dy + dz * dz <= tau2) mask[j] = 1
  }
}

function unexplained(base: Cloud, mask: Uint8Array): Cloud | null {
  let count = 0
  for (let j = 0; j < mask.length; j++) if (!mask[j]) count++
  if (count < EXPLAIN.minTargets) return null
  const points = new Float32Array(count * 3)
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  let k = 0
  for (let j = 0; j < mask.length; j++) {
    if (mask[j]) continue
    for (let a = 0; a < 3; a++) {
      const v = base.points[j * 3 + a]!
      points[k++] = v
      if (v < min[a]!) min[a] = v
      if (v > max[a]!) max[a] = v
    }
  }
  return { points, min, max }
}

/** Unit to 1e-12 stays as given (bit-exact replays), else normalised. */
function unitQuaternion(q: readonly [number, number, number, number]): Quaternion {
  const n = Math.hypot(q[0], q[1], q[2], q[3])
  if (!(n > 0)) return [0, 0, 0, 1]
  return Math.abs(n - 1) <= 1e-12 ? [q[0], q[1], q[2], q[3]] : [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

export async function assembleParts(request: AssembleRequest): Promise<AssemblyResult> {
  const base = await readModel(request.basePath)
  const baseCloud = worldPoints(base.doc, ICP.baseSamples)
  if (baseCloud.points.length < 9) throw fail('invalid_input', 'The whole-body base has no geometry', '整身底座没有几何体', '全身ベースにジオメトリがありません')
  const grid = new PointGrid(baseCloud)
  const tau = EXPLAIN.share * (baseCloud.max[UP] - baseCloud.min[UP])
  const mask = new Uint8Array(baseCloud.points.length / 3)
  const out = new Document()
  const scene = out.createScene('assembled')
  scene.setExtras({ assemblyFrame: ASSEMBLY_FRAME, ...(request.baseVersionId != null ? { baseVersionId: request.baseVersionId } : {}), ...(request.baseSha256 != null ? { baseSha256: request.baseSha256 } : {}) })
  out.getRoot().setDefaultScene(scene)
  const fits: AssemblyFit[] = []
  const fitted = new Map<string, { cloud: Cloud; scale: number; translation: Vec3 }>()
  for (const part of orderParts(request.parts)) {
    const loaded = await readModel(part.path)
    await decodeStorage(loaded.doc)
    await dropHiddenScenes(loaded.doc)
    const cloud = worldPoints(loaded.doc, 100_000)
    if (cloud.points.length < 9) throw fail('invalid_input', `Part ${part.id} has no geometry`, `部件 ${part.id} 没有几何体`, `パーツ ${part.id} にジオメトリがありません`)
    const opened = part.opening === 'bottom' ? openBottom(loaded.doc) : 0
    const left = (part.nests ?? []).length > 0 ? unexplained(baseCloud, mask) : null
    const wrapped = (part.wraps ?? []).map((id) => fitted.get(id)).filter((w): w is { cloud: Cloud; scale: number; translation: Vec3 } => w !== undefined)
    const method = part.method ?? 'fit'
    const manual = part.manual ?? null
    const slot = manual === null ? (part.slot ?? null) : null
    // the turn comes from the user or a replay (manual), the replaced part (slot) or the accessory's free end
    const exact = manual !== null && manual.rotation != null ? unitQuaternion(manual.rotation) : null
    const turn = manual !== null ? { yaw: manual.yaw, pitch: manual.pitch ?? 0, roll: manual.roll ?? 0 } : slot !== null ? { yaw: slot.yaw, pitch: slot.pitch, roll: slot.roll } : null
    const yaw = turn !== null ? (turn.yaw * Math.PI) / 180 : method === 'region' ? accessoryYaw(cloud, part.nominal) : 0
    const rotation: Quaternion = exact ?? (turn !== null ? turnQuaternion(turn) : [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)])
    const turned = exact !== null || (turn !== null && !isYawOnly(turn)) ? rotateCloud(cloud, rotation) : yawCloud(cloud, yaw)
    const icp = (): Placement => fitPart(turned, left ? new PointGrid(left) : grid, nominalTransform(turned, baseCloud, part.nominal))
    const fit: Placement =
      manual !== null
        ? { scale: manual.scale, translation: [manual.translation[0], manual.translation[1], manual.translation[2]], rms: -1, method: 'manual' }
        : slot !== null
          ? placeInSlot(turned, slot)
          : method === 'wrap' && wrapped.length > 0
          ? placeWrapper(turned, baseCloud, wrapped)
          : method === 'region' && left !== null
            ? (regionFit(turned, left, baseCloud, part.nominal) ?? icp())
            : icp()
    markExplained(baseCloud, turned, fit, tau, mask)
    fitted.set(part.id, { cloud: turned, scale: fit.scale, translation: fit.translation })
    // its scene roots move under one node that carries the fit (T · R · S)
    const mapped = mergeDocuments(out, loaded.doc)
    const holder = out.createNode(part.id).setScale([fit.scale, fit.scale, fit.scale]).setTranslation(fit.translation)
    if (rotation[0] !== 0 || rotation[1] !== 0 || rotation[2] !== 0) holder.setRotation(rotation)
    if (part.versionId !== undefined && part.versionId !== null) holder.setExtras({ partVersionId: part.versionId, ...(part.sha256 != null ? { partSha256: part.sha256 } : {}) })
    for (const sourceScene of loaded.doc.getRoot().listScenes()) {
      const merged = mapped.get(sourceScene) as Scene | undefined
      if (merged === undefined) continue
      for (const child of [...merged.listChildren()] as Node[]) {
        merged.removeChild(child)
        holder.addChild(child)
      }
      merged.dispose()
    }
    scene.addChild(holder)
    fits.push({ id: part.id, scale: fit.scale, rms: fit.rms, method: fit.method, ...(opened > 0 ? { opened } : {}) })
  }
  await writeGlb(out, request.outputPath)
  return { fits }
}
