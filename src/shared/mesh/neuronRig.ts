// 神经元绑定 (neuron rig): a local part rig for shapes without a standard skeleton, on the voxelised solid of the mesh.
//
//  1. analysis: the body is the union of the thick inscribed balls, the parts are what is left
//  2. binding: a chain of 1–3 joints per part, weights blended over a few rings at the part boundaries
//  3. motion: idle / walk / action clips from sine swings per part

import type { Vec3 } from '../common'
import { vAdd, vCross, vDot, vLength, vScale, vSub, vUnit } from '../motion/math'
import { adjacency, weldByPosition } from './faceSmooth'
import type { Adjacency } from './faceSmooth'
import { ballUnion, components, faceNeighbours, geodesic, hasInterior, maskDistance, solidDistance, voxelAt, voxelCentre, voxelize, watershedBlobs } from './voxel'
import type { VoxelGrid } from './voxel'

// types

export type NeuronRole = 'head' | 'arm' | 'leg' | 'tail' | 'ear' | 'other' | 'floating'
export type NeuronSide = 'left' | 'right' | 'center'
export type NeuronMotion = 'swing' | 'flap' | 'wag' | 'none'
export type NeuronVerdict = 'ok' | 'humanoid' | 'rigid' | 'unreadable' | 'already_rigged'
export type NeuronClipName = 'idle' | 'walk' | 'action'

export interface NeuronInfo {
  /** `<role>_<L|R|C><n>`, stable for the same geometry and options. */
  id: string
  role: NeuronRole
  side: NeuronSide
  attach: Vec3
  tip: Vec3
  joints: Vec3[]
  length: number
  segments: number
  /** Default walk amplitude in degrees. */
  amplitude: number
}

export interface NeuronAnalysis {
  verdict: NeuronVerdict
  reason: 'no_triangles' | 'not_closed' | 'no_parts' | 'has_skin' | null
  /** Voxel size in model units. */
  voxel: number
  core: { centre: Vec3; radius: number }
  axes: { up: Vec3; forward: Vec3; lateral: Vec3; forwardKnown: boolean }
  neurons: NeuronInfo[]
  quadrupedLike: boolean
}

export interface NeuronAnalysisOptions {
  resolution: number
  hasSkin: boolean
}

export interface NeuronOverride {
  role?: NeuronRole
  motion?: NeuronMotion
  /** Walk amplitude in degrees, the other clips scale with it. */
  amplitude?: number
}

export interface NeuronRigSettings {
  blendRings: number
  neurons: Record<string, NeuronOverride>
  clips: Record<NeuronClipName, boolean>
}

const NEURON_RIG_DEFAULTS: NeuronRigSettings = { blendRings: 4, neurons: {}, clips: { idle: true, walk: true, action: true } }

export interface JointDef {
  name: string
  parent: number
  position: Vec3
  neuron: number
  segment: number
}

export interface NeuronModel {
  analysis: NeuronAnalysis
  joints: JointDef[]
  grid: VoxelGrid | null
  /** Joint per voxel, -1 outside the solid. */
  voxelJoint: Int32Array | null
}

export interface NeuronSkin {
  joints: Uint16Array
  weights: Float32Array
}

export interface NeuronTrack {
  joint: number
  path: 'rotation' | 'translation' | 'scale'
  times: Float32Array
  /** 4 per key for rotations (xyzw), 3 for translation / scale. */
  values: Float32Array
}

export interface NeuronClip {
  name: NeuronClipName
  tracks: NeuronTrack[]
}

// constants

const RIG = {
  resolution: 64,
  /** Depth of the body's seeds as a share of the thickest inscribed radius. The share with the most parts wins. */
  coreSeedShares: [0.45, 0.6, 0.75],
  /** Share of the solid volume. */
  minPartShare: 0.004,
  /** Length in diameters, shorter = a bump of the body. */
  minPartDiameters: 1.5,
  minPartVoxels: 3,
  /** Reach out of the body, in radii and in voxels. */
  minReachRadii: 2.5,
  minReachVoxels: 4,
  /** Share of its voxels that may touch the body (rejects domes and edge frames). */
  maxAttachShare: 0.35,
  attachExtentSlack: 1.0,
  /** Blobs stay apart when the saddle is below this share of the lower peak (a neck). */
  blobMergeRatio: 0.8,
  /** Largest volume of a head without other parts, in balls of its largest inscribed radius. */
  loneHeadBalls: 4,
  tipShare: 0.9,
  bands: 12,
  bendMinDegrees: 20,
  /** Length over diameter from which a part gets 2, then 3 segments. */
  twoSegments: 2.0,
  threeSegments: 4.5,
  smoothingPasses: 8,
  maxInfluences: 4,
  slots: 8,
  sampleRate: 20,
  breathe: 0.02,
  bob: 0.04
} as const

const ROLE_ORDER: readonly NeuronRole[] = ['head', 'arm', 'leg', 'tail', 'ear', 'other', 'floating']
const SIDE_ORDER: readonly NeuronSide[] = ['left', 'right', 'center']

/** Default motion per role, amplitude per clip in degrees. */
const ROLE_MOTION: Record<NeuronRole, { motion: NeuronMotion; idle: number; walk: number; action: number }> = {
  leg: { motion: 'swing', idle: 0, walk: 25, action: 5 },
  arm: { motion: 'swing', idle: 3, walk: 15, action: 60 },
  head: { motion: 'swing', idle: 4, walk: 3, action: 10 },
  tail: { motion: 'wag', idle: 8, walk: 15, action: 25 },
  ear: { motion: 'flap', idle: 5, walk: 6, action: 10 },
  other: { motion: 'swing', idle: 3, walk: 8, action: 20 },
  floating: { motion: 'none', idle: 0, walk: 0, action: 0 }
}

/** Seconds. */
const CLIP_DURATION: Record<NeuronClipName, number> = { idle: 3, walk: 1.2, action: 1.6 }

const normalize = (a: Vec3): Vec3 => vUnit(a) ?? [0, 0, 0]
const UP: Vec3 = [0, 1, 0]

// analysis

interface Part {
  voxels: number[]
  floating: boolean
  attachPoint: Vec3
  tipPoint: Vec3
  length: number
  radius: number
  geo: Map<number, number>
  role: NeuronRole
  side: NeuronSide
  segments: number
  splits: number[]
  jointPositions: Vec3[]
  name: string
}

function centroidOf(grid: VoxelGrid, voxels: readonly number[]): Vec3 {
  const c: Vec3 = [0, 0, 0]
  for (const v of voxels) {
    const p = voxelCentre(grid, v)
    c[0] += p[0]
    c[1] += p[1]
    c[2] += p[2]
  }
  return voxels.length > 0 ? vScale(c, 1 / voxels.length) : c
}

function percentile(values: number[], share: number): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!
}

function emptyAnalysis(verdict: NeuronVerdict, reason: NeuronAnalysis['reason']): NeuronAnalysis {
  return {
    verdict,
    reason,
    voxel: 0,
    core: { centre: [0, 0, 0], radius: 0 },
    axes: { up: UP, forward: [0, 0, 1], lateral: [1, 0, 0], forwardKnown: false },
    neurons: [],
    quadrupedLike: false
  }
}

interface Extraction {
  coreMask: Uint8Array
  parts: Part[]
  score: number
}

/** Body = the blob most other pieces attach to, parts = the connected rest without small bumps. */
function extractParts(grid: VoxelGrid, d: Float32Array, maxD: number, tau: number): Extraction {
  const count = grid.nx * grid.ny * grid.nz
  const nb = new Int32Array(6)
  const seeds = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (grid.solid[i] && d[i]! >= tau * maxD) seeds[i] = 1
  const covered = ballUnion(grid, seeds, d)
  for (let i = 0; i < count; i++) if (!grid.solid[i]) covered[i] = 0
  const blobs = watershedBlobs(grid, covered, d, RIG.blobMergeRatio)
  // body = the blob with the most attachments (a chibi's head is bigger than its body)
  const rest = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (grid.solid[i] && !covered[i]) rest[i] = 1
  const restComps = components(grid, rest)
  const touching = new Map<number, Set<number>>()
  for (let i = 0; i < count; i++) {
    if (!rest[i] || restComps.sizes[restComps.label[i]!]! < RIG.minPartShare * grid.solidCount) continue
    const n = faceNeighbours(grid, i, nb)
    for (let k = 0; k < n; k++) {
      const blob = blobs.label[nb[k]!]!
      if (blob === 0) continue
      let set = touching.get(blob)
      if (set === undefined) { set = new Set(); touching.set(blob, set) }
      set.add(restComps.label[i]!)
    }
  }
  for (let i = 0; i < count; i++) {
    const blob = blobs.label[i]!
    if (blob === 0) continue
    const n = faceNeighbours(grid, i, nb)
    for (let k = 0; k < n; k++) {
      const other = blobs.label[nb[k]!]!
      if (other === 0 || other === blob) continue
      let set = touching.get(blob)
      if (set === undefined) { set = new Set(); touching.set(blob, set) }
      set.add(-other)
    }
  }
  let coreId = 0, coreScore = -1, coreSize = 0
  for (let id = 1; id < blobs.sizes.length; id++) {
    const attachments = touching.get(id)?.size ?? 0
    const size = blobs.sizes[id]!
    if (attachments > coreScore || (attachments === coreScore && size > coreSize)) { coreId = id; coreScore = attachments; coreSize = size }
  }
  const coreMask = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (blobs.label[i] === coreId) coreMask[i] = 1
  const partSet = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (grid.solid[i] && !coreMask[i]) partSet[i] = 1
  const comps = components(grid, partSet)
  const coreDist = maskDistance(grid, coreMask)
  const buckets: number[][] = Array.from({ length: comps.sizes.length }, () => [])
  for (let i = 0; i < count; i++) if (comps.label[i] !== 0) buckets[comps.label[i]!]!.push(i)
  const parts: Part[] = []
  for (let id = 1; id < buckets.length; id++) {
    const voxels = buckets[id]!
    if (voxels.length === 0) continue
    const attach: number[] = []
    let blob = false
    for (const v of voxels) {
      if (covered[v]) blob = true
      const n = faceNeighbours(grid, v, nb)
      for (let k = 0; k < n; k++) if (coreMask[nb[k]!]) { attach.push(v); break }
    }
    const share = voxels.length / grid.solidCount
    const floating = attach.length === 0
    const centroid = centroidOf(grid, voxels)
    const geo = new Map<number, number>()
    let attachPoint: Vec3
    if (floating) {
      let nearest = voxels[0]!, nearestDist = Infinity
      for (const v of voxels) {
        const dist = vLength(vSub(voxelCentre(grid, v), centroid))
        if (dist < nearestDist) { nearestDist = dist; nearest = v }
      }
      attachPoint = centroid
      const g = geodesic(grid, (i) => comps.label[i] === id, [nearest])
      for (const v of voxels) geo.set(v, (Number.isFinite(g[v]!) ? g[v]! : 0) * grid.h)
    } else {
      attachPoint = centroidOf(grid, attach)
      const g = geodesic(grid, (i) => comps.label[i] === id, attach)
      for (const v of voxels) geo.set(v, (Number.isFinite(g[v]!) ? g[v]! : 0) * grid.h)
    }
    let maxGeo = 0, reach = 0
    for (const v of voxels) {
      if (geo.get(v)! > maxGeo) maxGeo = geo.get(v)!
      if (coreDist[v]! > reach) reach = coreDist[v]!
    }
    reach *= grid.h
    // thickness: thickest point per cross-section band, then the median
    const bandMax: number[] = new Array<number>(RIG.bands).fill(0)
    for (const v of voxels) {
      const k = Math.min(RIG.bands - 1, Math.floor((geo.get(v)! / Math.max(maxGeo, 1e-9)) * RIG.bands))
      if (d[v]! > bandMax[k]!) bandMax[k] = d[v]!
    }
    const radius = percentile(bandMax.filter((m) => m > 0), 0.5) * grid.h
    const tipVoxels = voxels.filter((v) => geo.get(v)! >= RIG.tipShare * maxGeo)
    const tipPoint = centroidOf(grid, tipVoxels.length > 0 ? tipVoxels : voxels)
    const tooSmall = share < RIG.minPartShare || maxGeo < RIG.minPartVoxels * grid.h || (!blob && maxGeo < RIG.minPartDiameters * 2 * radius)
    const noReach = !blob && !floating && (reach < RIG.minReachRadii * radius || reach < RIG.minReachVoxels * grid.h)
    const hugging = !floating && attach.length / voxels.length > RIG.maxAttachShare
    let wrapping = false
    if (!floating) {
      const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity]
      for (const v of attach) {
        const c = voxelCentre(grid, v)
        for (let k = 0; k < 3; k++) { if (c[k]! < lo[k]!) lo[k] = c[k]!; if (c[k]! > hi[k]!) hi[k] = c[k]! }
      }
      wrapping = vLength(vSub(hi, lo)) > RIG.attachExtentSlack * maxGeo + 2 * radius
    }
    if (tooSmall || noReach || hugging || wrapping || (floating && share < RIG.minPartShare * 4)) {
      for (const v of voxels) coreMask[v] = 1
      continue
    }
    parts.push({ voxels, floating, attachPoint, tipPoint, length: maxGeo, radius, geo, role: 'other', side: 'center', segments: 1, splits: [], jointPositions: [], name: '' })
  }
  // a part bigger than the body belongs to the body (a chair's seat, the waist of a torus knot)
  let coreCount = 0
  for (let i = 0; i < count; i++) if (coreMask[i]) coreCount++
  for (let k = parts.length - 1; k >= 0; k--) {
    if (parts[k]!.voxels.length <= coreCount) continue
    for (const v of parts[k]!.voxels) coreMask[v] = 1
    coreCount += parts[k]!.voxels.length
    parts.splice(k, 1)
  }
  return { coreMask, parts, score: parts.filter((p) => !p.floating).length }
}

export function analyzeNeurons(position: Float32Array, indices: Uint32Array, options: Partial<NeuronAnalysisOptions> = {}): NeuronModel {
  const resolution = Math.max(24, Math.min(96, Math.round(options.resolution ?? RIG.resolution)))
  const empty = (verdict: NeuronVerdict, reason: NeuronAnalysis['reason']): NeuronModel => ({
    analysis: emptyAnalysis(verdict, reason),
    joints: [],
    grid: null,
    voxelJoint: null
  })
  if (options.hasSkin) return empty('already_rigged', 'has_skin')
  const grid = voxelize(position, indices, resolution)
  if (grid === null) return empty('unreadable', 'no_triangles')
  if (!hasInterior(grid)) return empty('unreadable', 'not_closed')
  const count = grid.nx * grid.ny * grid.nz
  const d = solidDistance(grid)
  let maxD = 0
  for (let i = 0; i < count; i++) if (d[i]! > maxD) maxD = d[i]!
  let best: Extraction | null = null
  for (const tau of RIG.coreSeedShares) {
    const candidate = extractParts(grid, d, maxD, tau)
    if (best === null || candidate.score > best.score) best = candidate
  }
  const { coreMask, parts } = best!

  const coreVoxels: number[] = []
  for (let i = 0; i < count; i++) if (coreMask[i]) coreVoxels.push(i)
  const coreCentre = centroidOf(grid, coreVoxels)
  const coreRadius = maxD * grid.h
  let coreBottom = Infinity, coreTop = -Infinity
  for (const v of coreVoxels) {
    const y = voxelCentre(grid, v)[1]
    if (y < coreBottom) coreBottom = y
    if (y > coreTop) coreTop = y
  }
  const attached = parts.filter((p) => !p.floating)

  // lateral axis = mirrors the most parts, forward axis = where the feet point
  const rel = (p: Part): Vec3 => vSub(p.attachPoint, coreCentre)
  const mirrorPairs = (axis: Vec3): number => {
    let pairs = 0
    const tolerance = Math.max(0.35 * coreRadius, 2 * grid.h)
    for (let i = 0; i < attached.length; i++) {
      const pi = rel(attached[i]!)
      const mirrored = vSub(pi, vScale(axis, 2 * vDot(pi, axis)))
      for (let j = 0; j < attached.length; j++) {
        if (i === j) continue
        if (vLength(vSub(rel(attached[j]!), mirrored)) <= tolerance && Math.abs(vDot(pi, axis)) > tolerance) { pairs++; break }
      }
    }
    return pairs
  }
  const X: Vec3 = [1, 0, 0], Z: Vec3 = [0, 0, 1]
  const lateral: Vec3 = mirrorPairs(Z) > mirrorPairs(X) ? Z : X
  const f0: Vec3 = lateral === X ? Z : X
  const axisOf = (p: Part): Vec3 => normalize(vSub(p.tipPoint, p.attachPoint))
  // legs hang from the bottom of the body, arms start high up
  const coreHeight = Math.max(coreTop - coreBottom, grid.h)
  const isLegLike = (p: Part): boolean => {
    const a = axisOf(p)
    const relHeight = (p.attachPoint[1] - coreBottom) / coreHeight
    return a[1] < -0.5 && relHeight <= 0.35
  }
  let forward: Vec3 = f0
  let forwardKnown = false
  const legs = attached.filter(isLegLike)
  if (legs.length > 0) {
    let shift = 0, meanLength = 0
    for (const leg of legs) {
      shift += vDot(vSub(leg.tipPoint, leg.attachPoint), f0)
      meanLength += leg.length
    }
    shift /= legs.length
    meanLength /= legs.length
    if (Math.abs(shift) >= 0.08 * meanLength) { forward = shift > 0 ? f0 : vScale(f0, -1); forwardKnown = true }
  }
  if (!forwardKnown) {
    const thickHorizontal = attached.filter((p) => Math.abs(axisOf(p)[1]) < 0.5 && p.radius >= 0.45 * coreRadius && Math.abs(vDot(rel(p), f0)) > 0.3 * coreRadius)
    if (thickHorizontal.length > 0) {
      const thickest = thickHorizontal.reduce((best, p) => (p.radius * p.length > best.radius * best.length ? p : best))
      forward = vDot(rel(thickest), f0) > 0 ? f0 : vScale(f0, -1)
      forwardKnown = true
    }
  }

  const headCandidates: Part[] = []
  for (const p of attached) {
    const r = rel(p), a = axisOf(p)
    const onTop = r[1] > 0.4 * coreRadius && Math.abs(vDot(r, lateral)) < 0.5 * coreRadius && p.radius >= 0.3 * coreRadius
    const thickFront = Math.abs(a[1]) < 0.5 && vDot(r, forward) > 0.3 * coreRadius && p.radius >= 0.45 * coreRadius
    if (onTop || thickFront) headCandidates.push(p)
  }
  const head = headCandidates.length > 0 ? headCandidates.reduce((best, p) => (p.radius * p.length > best.radius * best.length ? p : best)) : null
  // the only part, and far from round: body (the back of a chair, the loop of a knot)
  if (head !== null && attached.length === 1) {
    const depth = head.voxels.reduce((max, v) => Math.max(max, d[v]!), 0)
    if (head.voxels.length > RIG.loneHeadBalls * (4 / 3) * Math.PI * depth ** 3) {
      for (const v of head.voxels) coreMask[v] = 1
      parts.splice(parts.indexOf(head), 1)
    }
  }
  for (const p of parts) {
    if (p.floating) { p.role = 'floating'; p.side = 'center'; continue }
    const r = rel(p), a = axisOf(p)
    const lat = vDot(r, lateral)
    p.side = lat > 0.25 * coreRadius ? 'left' : lat < -0.25 * coreRadius ? 'right' : 'center'
    if (p === head) p.role = 'head'
    else if (isLegLike(p)) p.role = 'leg'
    else if (Math.abs(a[1]) < 0.6 && vDot(r, forward) < -0.3 * coreRadius && Math.abs(lat) < 0.5 * coreRadius && p.radius < 0.45 * coreRadius) p.role = 'tail'
    else if (r[1] > 0.4 * coreRadius && a[1] > 0.3 && p.radius < 0.45 * coreRadius) p.role = 'ear' // ear, antenna, hair strand
    else if (Math.abs(lat) > 0.4 * coreRadius) p.role = 'arm'
    else p.role = 'other'
  }

  const roleRank = (p: Part): number => ROLE_ORDER.indexOf(p.role)
  const sideRank = (p: Part): number => SIDE_ORDER.indexOf(p.side)
  parts.sort((a, b) => roleRank(a) - roleRank(b) || sideRank(a) - sideRank(b) || b.attachPoint[1] - a.attachPoint[1] || b.attachPoint[0] - a.attachPoint[0] || b.attachPoint[2] - a.attachPoint[2])
  const counters = new Map<string, number>()
  for (const p of parts) {
    const key = `${p.role}_${p.side === 'left' ? 'L' : p.side === 'right' ? 'R' : 'C'}`
    const n = (counters.get(key) ?? 0) + 1
    counters.set(key, n)
    p.name = `${key}${n}`
  }

  // segments by slenderness, split where the centreline bends
  for (const p of parts) {
    const slender = p.length / Math.max(2 * p.radius, grid.h)
    p.segments = p.floating ? 1 : slender >= RIG.threeSegments ? 3 : slender >= RIG.twoSegments ? 2 : 1
    const bands: Vec3[] = []
    const bandCounts: number[] = []
    for (let k = 0; k < RIG.bands; k++) { bands.push([0, 0, 0]); bandCounts.push(0) }
    for (const v of p.voxels) {
      const g = p.geo.get(v)!
      const k = Math.min(RIG.bands - 1, Math.floor((g / Math.max(p.length, 1e-9)) * RIG.bands))
      const c = voxelCentre(grid, v)
      bands[k] = vAdd(bands[k]!, c)
      bandCounts[k] = bandCounts[k]! + 1
    }
    const centreline: Array<{ g: number; point: Vec3 }> = [{ g: 0, point: p.attachPoint }]
    for (let k = 0; k < RIG.bands; k++) if (bandCounts[k]! > 0) centreline.push({ g: ((k + 0.5) / RIG.bands) * p.length, point: vScale(bands[k]!, 1 / bandCounts[k]!) })
    centreline.push({ g: p.length, point: p.tipPoint })
    const pointAt = (g: number): Vec3 => {
      for (let i = 1; i < centreline.length; i++) {
        const a = centreline[i - 1]!, b = centreline[i]!
        if (g <= b.g) {
          const t = b.g > a.g ? (g - a.g) / (b.g - a.g) : 0
          return vAdd(a.point, vScale(vSub(b.point, a.point), t))
        }
      }
      return p.tipPoint
    }
    p.splits = []
    if (p.segments === 2) {
      // elbow / knee: sharpest bend in the middle, else halfway
      let bestBend = 0, bestG = p.length / 2
      for (let i = 2; i < centreline.length - 2; i++) {
        const g = centreline[i]!.g
        if (g < 0.3 * p.length || g > 0.7 * p.length) continue
        const before = normalize(vSub(centreline[i]!.point, centreline[i - 2]!.point))
        const after = normalize(vSub(centreline[i + 2]!.point, centreline[i]!.point))
        const bend = (Math.acos(Math.max(-1, Math.min(1, vDot(before, after)))) * 180) / Math.PI
        if (bend > bestBend) { bestBend = bend; bestG = g }
      }
      p.splits = [bestBend >= RIG.bendMinDegrees ? bestG : p.length / 2]
    } else if (p.segments === 3) {
      p.splits = [p.length / 3, (2 * p.length) / 3]
    }
    p.jointPositions = [p.attachPoint, ...p.splits.map(pointAt)]
  }

  const joints: JointDef[] = [{ name: 'Core', parent: -1, position: coreCentre, neuron: -1, segment: 0 }]
  const neurons: NeuronInfo[] = []
  const firstJoint: number[] = []
  parts.forEach((p, index) => {
    firstJoint.push(joints.length)
    for (let s = 0; s < p.segments; s++) {
      joints.push({ name: s === 0 ? p.name : `${p.name}_${s + 1}`, parent: s === 0 ? 0 : joints.length - 1, position: p.jointPositions[s]!, neuron: index, segment: s })
    }
    neurons.push({
      id: p.name,
      role: p.role,
      side: p.side,
      attach: p.attachPoint,
      tip: p.tipPoint,
      joints: p.jointPositions,
      length: p.length,
      segments: p.segments,
      amplitude: ROLE_MOTION[p.role].walk
    })
  })
  const voxelJoint = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++) if (coreMask[i]) voxelJoint[i] = 0
  parts.forEach((p, index) => {
    const base = firstJoint[index]!
    for (const v of p.voxels) {
      const g = p.geo.get(v)!
      let segment = 0
      for (const split of p.splits) if (g >= split) segment++
      voxelJoint[v] = base + segment
    }
  })

  const countRole = (role: NeuronRole): number => parts.filter((p) => p.role === role).length
  const humanoidLike = countRole('leg') === 2 && countRole('arm') === 2 && countRole('head') === 1 && countRole('tail') === 0
  const quadrupedLike = countRole('leg') === 4
  const movable = parts.filter((p) => !p.floating)
  const verdict: NeuronVerdict = movable.length === 0 ? 'rigid' : humanoidLike ? 'humanoid' : 'ok'
  const analysis: NeuronAnalysis = {
    verdict,
    reason: verdict === 'rigid' ? 'no_parts' : null,
    voxel: grid.h,
    core: { centre: coreCentre, radius: coreRadius },
    axes: { up: UP, forward, lateral, forwardKnown },
    neurons,
    quadrupedLike
  }
  return { analysis, joints, grid, voxelJoint }
}

// binding

function jointAt(model: NeuronModel, x: number, y: number, z: number): number {
  const grid = model.grid!
  const labels = model.voxelJoint!
  const direct = voxelAt(grid, x, y, z)
  if (direct >= 0 && labels[direct]! >= 0) return labels[direct]!
  const ix = Math.floor((x - grid.origin[0]) / grid.h)
  const iy = Math.floor((y - grid.origin[1]) / grid.h)
  const iz = Math.floor((z - grid.origin[2]) / grid.h)
  for (let radius = 1; radius <= 3; radius++) {
    let best = -1, bestDist = Infinity
    for (let dz = -radius; dz <= radius; dz++)
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          const X = ix + dx, Y = iy + dy, Z = iz + dz
          if (X < 0 || Y < 0 || Z < 0 || X >= grid.nx || Y >= grid.ny || Z >= grid.nz) continue
          const index = X + grid.nx * (Y + grid.ny * Z)
          const joint = labels[index]!
          if (joint < 0) continue
          const c = voxelCentre(grid, index)
          const dist = (c[0] - x) ** 2 + (c[1] - y) ** 2 + (c[2] - z) ** 2
          if (dist < bestDist) { bestDist = dist; best = joint }
        }
    if (best >= 0) return best
  }
  return 0
}

export function bindNeurons(model: NeuronModel, position: Float32Array, indices: Uint32Array, settings: Pick<NeuronRigSettings, 'blendRings'> = NEURON_RIG_DEFAULTS): NeuronSkin {
  const n = position.length / 3
  const out: NeuronSkin = { joints: new Uint16Array(n * 4), weights: new Float32Array(n * 4) }
  if (model.grid === null || model.voxelJoint === null || n === 0) {
    for (let i = 0; i < n; i++) out.weights[i * 4] = 1
    return out
  }
  const { remap, canon } = weldByPosition(position)
  const count = canon.length
  const label = new Int32Array(count)
  for (let i = 0; i < count; i++) {
    const o = canon[i]! * 3
    label[i] = jointAt(model, position[o]!, position[o + 1]!, position[o + 2]!)
  }
  const adj: Adjacency = adjacency(indices, remap, count)
  const K = RIG.slots
  const slotJoint = new Int16Array(count * K).fill(-1)
  const slotWeight = new Float32Array(count * K)
  for (let i = 0; i < count; i++) { slotJoint[i * K] = label[i]!; slotWeight[i * K] = 1 }

  const blendRings = Math.max(0, Math.min(12, Math.round(settings.blendRings)))
  if (blendRings > 0) {
    const ring = new Int32Array(count).fill(-1)
    const queue = new Int32Array(count)
    let head = 0, tail = 0
    for (let i = 0; i < count; i++) {
      for (let k = adj.start[i]!; k < adj.start[i + 1]!; k++) {
        if (label[adj.list[k]!] !== label[i]) { ring[i] = 0; queue[tail++] = i; break }
      }
    }
    while (head < tail) {
      const v = queue[head++]!
      const r = ring[v]!
      if (r >= blendRings) continue
      for (let k = adj.start[v]!; k < adj.start[v + 1]!; k++) {
        const w = adj.list[k]!
        if (ring[w] !== -1) continue
        ring[w] = r + 1
        queue[tail++] = w
      }
    }
    const inRegion: number[] = []
    for (let i = 0; i < count; i++) if (ring[i] !== -1) inRegion.push(i)
    const J = model.joints.length
    const acc = new Float64Array(J)
    const touched: number[] = []
    const next = new Float32Array(slotWeight.length)
    const nextJoint = new Int16Array(slotJoint.length)
    for (let pass = 0; pass < RIG.smoothingPasses; pass++) {
      next.set(slotWeight)
      nextJoint.set(slotJoint)
      for (const i of inRegion) {
        touched.length = 0
        let neighbours = 0
        for (let k = adj.start[i]!; k < adj.start[i + 1]!; k++) {
          const w = adj.list[k]!
          neighbours++
          for (let s = 0; s < K; s++) {
            const j = slotJoint[w * K + s]!
            if (j < 0) break
            if (acc[j] === 0) touched.push(j)
            acc[j] = acc[j]! + slotWeight[w * K + s]!
          }
        }
        if (neighbours === 0) continue
        for (const j of touched) acc[j] = (0.5 * acc[j]!) / neighbours
        for (let s = 0; s < K; s++) {
          const j = slotJoint[i * K + s]!
          if (j < 0) break
          if (acc[j] === 0) touched.push(j)
          acc[j] = acc[j]! + 0.5 * slotWeight[i * K + s]!
        }
        let total = 0
        for (const j of touched) total += acc[j]!
        touched.sort((a, b) => acc[b]! - acc[a]!)
        for (let s = 0; s < K; s++) {
          const j = touched[s]
          nextJoint[i * K + s] = j === undefined ? -1 : j
          next[i * K + s] = j === undefined || total <= 0 ? 0 : acc[j]! / total
        }
        for (const j of touched) acc[j] = 0
      }
      slotWeight.set(next)
      slotJoint.set(nextJoint)
    }
  }

  const keptJoint = new Int16Array(count * 4).fill(-1)
  const keptWeight = new Float32Array(count * 4)
  const order: number[] = []
  for (let i = 0; i < count; i++) {
    order.length = 0
    for (let s = 0; s < K; s++) if (slotJoint[i * K + s]! >= 0 && slotWeight[i * K + s]! > 0) order.push(s)
    order.sort((a, b) => slotWeight[i * K + b]! - slotWeight[i * K + a]!)
    const kept = order.slice(0, RIG.maxInfluences)
    let total = 0
    for (const s of kept) total += slotWeight[i * K + s]!
    kept.forEach((s, c) => {
      keptJoint[i * 4 + c] = slotJoint[i * K + s]!
      keptWeight[i * 4 + c] = total > 0 ? slotWeight[i * K + s]! / total : 0
    })
    if (kept.length === 0 || total <= 0) { keptJoint[i * 4] = label[i]!; keptWeight[i * 4] = 1 }
  }
  for (let v = 0; v < n; v++) {
    const i = remap[v]!
    for (let c = 0; c < 4; c++) {
      const j = keptJoint[i * 4 + c]!
      out.joints[v * 4 + c] = j < 0 ? 0 : j
      out.weights[v * 4 + c] = j < 0 ? 0 : keptWeight[i * 4 + c]!
    }
  }
  return out
}

// motion

function motionAxis(motion: NeuronMotion, partAxis: Vec3, axes: NeuronAnalysis['axes']): Vec3 | null {
  const candidates: Array<[NeuronMotion, Vec3]> = [
    ['swing', axes.forward],
    ['flap', axes.up],
    ['wag', axes.lateral]
  ]
  const order = motion === 'none' ? [] : [...candidates.filter(([m]) => m === motion), ...candidates.filter(([m]) => m !== motion)]
  for (const [, reference] of order) {
    const axis = vCross(reference, partAxis)
    if (vLength(axis) >= 0.2) return normalize(axis)
  }
  return null
}

function quaternionKeys(axis: Vec3, angles: Float32Array): Float32Array {
  const values = new Float32Array(angles.length * 4)
  for (let k = 0; k < angles.length; k++) {
    const half = (angles[k]! * Math.PI) / 360
    const s = Math.sin(half)
    values[k * 4] = axis[0] * s
    values[k * 4 + 1] = axis[1] * s
    values[k * 4 + 2] = axis[2] * s
    values[k * 4 + 3] = Math.cos(half)
  }
  return values
}

function effectiveRole(info: NeuronInfo, override: NeuronOverride | undefined): NeuronRole {
  return override?.role ?? info.role
}

export function neuronClips(model: NeuronModel, settings: NeuronRigSettings = NEURON_RIG_DEFAULTS): NeuronClip[] {
  const { analysis, joints } = model
  const clips: NeuronClip[] = []
  if (joints.length === 0) return clips
  const rate = RIG.sampleRate
  // legs alternate by side (diagonal pairs on a quadruped), arms oppose the leg of their side
  const legs = analysis.neurons.map((n, i) => ({ n, i })).filter(({ n }) => effectiveRole(n, settings.neurons[n.id]) === 'leg')
  const phaseOf = new Map<number, number>()
  const frontness = (n: NeuronInfo): number => vDot(vSub(n.attach, analysis.core.centre), analysis.axes.forward)
  const sideSign = (n: NeuronInfo): number => (n.side === 'left' ? 1 : n.side === 'right' ? -1 : 0)
  if (legs.length === 4 || analysis.quadrupedLike) {
    const median = legs.map(({ n }) => frontness(n)).sort((a, b) => a - b)[Math.floor(legs.length / 2)] ?? 0
    for (const { n, i } of legs) phaseOf.set(i, (frontness(n) >= median ? 1 : -1) * sideSign(n) >= 0 ? 0 : Math.PI)
  } else {
    legs.forEach(({ n, i }, k) => phaseOf.set(i, sideSign(n) > 0 ? 0 : sideSign(n) < 0 ? Math.PI : (k % 2) * Math.PI))
  }
  analysis.neurons.forEach((n, i) => {
    if (phaseOf.has(i)) return
    const role = effectiveRole(n, settings.neurons[n.id])
    if (role === 'arm') phaseOf.set(i, sideSign(n) > 0 ? Math.PI : 0)
    else phaseOf.set(i, (i % 2) * Math.PI * 0.5)
  })

  for (const name of ['idle', 'walk', 'action'] as const) {
    if (!settings.clips[name]) continue
    const duration = CLIP_DURATION[name]
    const keys = Math.round(duration * rate) + 1
    const times = new Float32Array(keys)
    for (let k = 0; k < keys; k++) times[k] = Math.min(duration, k / rate)
    const tracks: NeuronTrack[] = []
    analysis.neurons.forEach((n, index) => {
      const override = settings.neurons[n.id]
      const role = effectiveRole(n, override)
      const defaults = ROLE_MOTION[role]
      const motion = override?.motion ?? defaults.motion
      if (motion === 'none') return
      const asked = override?.amplitude
      const amplitude = asked === undefined ? defaults[name] : defaults.walk > 0 ? defaults[name] * (asked / defaults.walk) : asked
      if (amplitude <= 0) return
      const partAxis = normalize(vSub(n.tip, n.attach))
      const axis = motionAxis(motion, partAxis, analysis.axes)
      if (axis === null) return
      const phase = phaseOf.get(index) ?? 0
      const cycles = name === 'idle' ? (role === 'tail' ? 2 : 1) : name === 'walk' ? (role === 'head' ? 2 : 1) : 1
      const chain = joints.map((j, k) => ({ j, k })).filter(({ j }) => j.neuron === index)
      for (const { j, k } of chain) {
        const s = j.segment
        const share = Math.pow(0.5, s)
        const angles = new Float32Array(keys)
        // action: each segment starts a little after the one before it, and all are back at rest on the last key
        const delay = Math.min(0.5, 0.08 * s)
        for (let key = 0; key < keys; key++) {
          const t = times[key]! / duration
          angles[key] = name === 'action'
            ? amplitude * share * Math.sin(Math.PI * Math.max(0, Math.min(1, (t - delay) / (1 - delay))))
            : amplitude * share * Math.sin(2 * Math.PI * cycles * t + phase - (s * Math.PI) / 4)
        }
        tracks.push({ joint: k, path: 'rotation', times, values: quaternionKeys(axis, angles) })
      }
    })
    const core = joints[0]!
    if (name === 'idle') {
      const values = new Float32Array(keys * 3)
      for (let key = 0; key < keys; key++) {
        const t = times[key]! / duration
        values[key * 3] = 1
        values[key * 3 + 1] = 1 + RIG.breathe * Math.sin(2 * Math.PI * t)
        values[key * 3 + 2] = 1
      }
      tracks.push({ joint: 0, path: 'scale', times, values })
    } else {
      const bob = RIG.bob * analysis.core.radius
      const values = new Float32Array(keys * 3)
      for (let key = 0; key < keys; key++) {
        const t = times[key]! / duration
        const lift = name === 'walk' ? bob * (0.5 - 0.5 * Math.cos(4 * Math.PI * t)) : bob * 1.5 * Math.sin(Math.PI * t)
        values[key * 3] = core.position[0]
        values[key * 3 + 1] = core.position[1] + lift
        values[key * 3 + 2] = core.position[2]
      }
      tracks.push({ joint: 0, path: 'translation', times, values })
    }
    clips.push({ name, tracks })
  }
  return clips
}
