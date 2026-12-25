// 接缝权重统一: finds split corners at one bind position with different weights, poses the skeleton (idle / walk / wave,
// then each joint alone by ±30°) and gives corners that part by more than the gap one weight set.

import type { Accessor, Document, Node, Primitive, Skin } from '@gltf-transform/core'
import type { Mat4, Quat, Vec3 } from '@shared/motion/math'
import { m4Compose, m4Decompose, m4Invert, m4Mul, qFromAxisAngle, qMul, qNormalize } from '@shared/motion/math'
import { clipsFromMotions, MOTIONS_SCHEMA } from '@shared/motion/recipe'
import type { MotionRecipe, MotionsFile } from '@shared/motion/recipe'
import { mapSkeleton } from '@shared/motion/rigGraph'
import type { SkeletonInput } from '@shared/motion/rigGraph'
import { defaultStance, normaliseParams } from '@shared/motion/templates'
import type { MotionClip, MotionTemplateId } from '@shared/motion/templates'
import {
  cornerAngle,
  diagonalOf,
  groupPositions,
  influencesOf,
  quantizeWeights,
  SEAM_POSITION_TOLERANCE,
  SEAM_SWEEP_DEGREES,
  SEAM_WEIGHT_EPS,
  sheetSpread,
  surfaceSheets,
  unifyInfluences
} from '@shared/mesh/seams'
import type { Influences, SeamFixOutcome, SeamFixRequest, SurfaceSheets } from '@shared/mesh/seams'
import { skeletonInputFromDocument, trackValueAt } from './motion'
import { listSkinSets } from './skin'
import type { SkinSet } from './skin'

const SEAM_CLIP_FRAMES = 121
/** Template revisions the poses are built with. The resulting weights depend on them. */
const SEAM_REVISIONS = [2, 6]
const BASE_TEMPLATES: readonly MotionTemplateId[] = ['idle', 'walk', 'wave']
const AXES: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1]
]

/** Per skin: joint count x 16, column-major (joint world x inverse bind). */
type Pose = Map<Skin, Float64Array>

interface SeamPrim {
  prim: Primitive
  skin: Skin
  count: number
  positions: Float64Array
  slots: number
  sets: SkinSet[]
  joints: Uint32Array
  weights: Float64Array
  triangles: Uint32Array
  sheets: SurfaceSheets
  influences: Array<Influences | undefined>
  candidates: number[]
  slot: Int32Array
  tracked: number[]
}

// reading

function readPrim(prim: Primitive, skin: Skin): SeamPrim | null {
  const position = prim.getAttribute('POSITION')
  const sets = listSkinSets(prim)
  if (position === null || sets.length === 0 || prim.getMode() !== 4) return null
  const count = position.getCount()
  const positions = new Float64Array(count * 3)
  const el: number[] = []
  for (let i = 0; i < count; i++) {
    position.getElement(i, el)
    positions[i * 3] = el[0] ?? 0
    positions[i * 3 + 1] = el[1] ?? 0
    positions[i * 3 + 2] = el[2] ?? 0
  }
  const slots = sets.length * 4
  const joints = new Uint32Array(count * slots)
  const weights = new Float64Array(count * slots)
  sets.forEach((set, s) => {
    for (let i = 0; i < count; i++) {
      set.joints.getElement(i, el)
      for (let k = 0; k < 4; k++) joints[i * slots + s * 4 + k] = el[k] ?? 0
      set.weights.getElement(i, el)
      for (let k = 0; k < 4; k++) weights[i * slots + s * 4 + k] = el[k] ?? 0
    }
  })
  const indices = prim.getIndices()
  const triangles = indices === null ? Uint32Array.from({ length: count - (count % 3) }, (_, i) => i) : Uint32Array.from(indices.getArray() ?? [])
  const { groupOf, groups } = groupPositions(positions, count, SEAM_POSITION_TOLERANCE * diagonalOf(positions, count))
  const sheets = surfaceSheets(groupOf, groups, triangles)
  const out: SeamPrim = { prim, skin, count, positions, slots, sets, joints, weights, triangles, sheets, influences: new Array(count), candidates: [], slot: new Int32Array(count).fill(-1), tracked: [] }
  const influence = (v: number): Influences => (out.influences[v] ??= influencesOf(joints, weights, slots, v))
  const spread = sheetSpread(sheets, influence)
  spread.forEach((d, id) => {
    if (d > SEAM_WEIGHT_EPS) out.candidates.push(id)
  })
  const track = (v: number): void => {
    if (out.slot[v] !== -1) return
    out.slot[v] = out.tracked.length
    out.tracked.push(v)
  }
  for (const id of out.candidates) for (const v of sheets.sheetCorners[id]!) track(v)
  return out
}

function readPrims(doc: Document): SeamPrim[] {
  const out: SeamPrim[] = []
  const seen = new Set<Primitive>()
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    const skin = node.getSkin()
    if (mesh === null || skin === null) continue
    for (const prim of mesh.listPrimitives()) {
      if (seen.has(prim)) continue
      seen.add(prim)
      const read = readPrim(prim, skin)
      if (read !== null) out.push(read)
    }
  }
  return out
}

// the motion set

/** Empty when the preset motions do not fit this skeleton: then only the joint sweep is used. */
function baseClips(skeleton: { input: SkeletonInput; nodes: Node[] } | null): MotionClip[] {
  if (skeleton === null) return []
  const stance = defaultStance(mapSkeleton(skeleton.input))
  const recipes: MotionRecipe[] = []
  for (const revision of SEAM_REVISIONS)
    for (const template of BASE_TEMPLATES)
      recipes.push({ id: `mot_seam_${template}_${revision}`, name: `${template} r${revision}`, template, params: normaliseParams(template, undefined), stance, revision, createdAt: '2026-11-08T00:00:00.000Z' })
  const file: MotionsFile = { schema: MOTIONS_SCHEMA, mapping: { joints: {}, forward: null }, recipes }
  return clipsFromMotions({ nodes: skeleton.input.nodes }, file).clips.filter((c) => c.tracks.length > 0)
}

function poseMatrices(skins: Skin[], overrides: Map<Node, Mat4>, restLocal: Map<Node, Mat4>): Pose {
  const memo = new Map<Node, Mat4>()
  const world = (node: Node): Mat4 => {
    const known = memo.get(node)
    if (known !== undefined) return known
    let local = overrides.get(node) ?? restLocal.get(node)
    if (local === undefined) {
      local = Array.from(node.getMatrix())
      restLocal.set(node, local)
    }
    const parent = node.getParentNode()
    const m = parent === null ? local : m4Mul(world(parent), local)
    memo.set(node, m)
    return m
  }
  const out: Pose = new Map()
  for (const skin of skins) {
    const joints = skin.listJoints()
    const ibm = skin.getInverseBindMatrices()
    const matrices = new Float64Array(joints.length * 16)
    const inv: number[] = []
    joints.forEach((joint, j) => {
      if (ibm !== null) ibm.getElement(j, inv)
      const m = m4Mul(world(joint), ibm !== null ? inv : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
      matrices.set(m, j * 16)
    })
    out.set(skin, matrices)
  }
  return out
}

interface Trs {
  t: Vec3
  r: Quat
  s: Vec3
}

/** Joint world = mesh node world x inverse(IBM), as in the viewer (`poseToBind`). null = not a rest pose. */
function bindPose(doc: Document, prims: SeamPrim[]): Map<Node, Mat4> | null {
  const meshNodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh() !== null && n.getSkin() !== null)
    .sort((a, b) => b.getSkin()!.listJoints().length - a.getSkin()!.listJoints().length)
  const targets = new Map<Node, Mat4>()
  const inv: number[] = []
  for (const node of meshNodes) {
    const skin = node.getSkin()!
    const ibm = skin.getInverseBindMatrices()
    if (ibm === null) continue
    const world = Array.from(node.getWorldMatrix())
    skin.listJoints().forEach((joint, j) => {
      if (targets.has(joint)) return
      ibm.getElement(j, inv)
      const bind = m4Invert(inv)
      if (bind !== null) targets.set(joint, m4Mul(world, bind))
    })
  }
  if (targets.size === 0) return null
  const memo = new Map<Node, Mat4>()
  const bindWorld = (node: Node): Mat4 => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const parent = node.getParentNode()
    const m = targets.get(node) ?? (parent === null ? Array.from(node.getMatrix()) : m4Mul(bindWorld(parent), Array.from(node.getMatrix())))
    memo.set(node, m)
    return m
  }
  const locals = new Map<Node, Mat4>()
  for (const joint of targets.keys()) {
    const parent = joint.getParentNode()
    const parentInverse = parent === null ? null : m4Invert(bindWorld(parent))
    locals.set(joint, parent === null ? bindWorld(joint) : parentInverse === null ? Array.from(joint.getMatrix()) : m4Mul(parentInverse, bindWorld(joint)))
  }
  const skins = [...new Set(prims.map((p) => p.skin))]
  const height = (pose: Pose): number => {
    let lo = Infinity
    let hi = -Infinity
    for (const p of prims) {
      const m = pose.get(p.skin)!
      for (let v = 0; v < p.count; v++) {
        let y = 0
        for (let k = 0; k < p.slots; k++) {
          const w = p.weights[v * p.slots + k]!
          if (w === 0) continue
          const o = p.joints[v * p.slots + k]! * 16
          if (o + 15 >= m.length) continue
          y += w * (m[o + 1]! * p.positions[v * 3]! + m[o + 5]! * p.positions[v * 3 + 1]! + m[o + 9]! * p.positions[v * 3 + 2]! + m[o + 13]!)
        }
        if (y < lo) lo = y
        if (y > hi) hi = y
      }
    }
    return hi > lo ? hi - lo : 0
  }
  const shown = height(poseMatrices(skins, new Map(), new Map()))
  const bound = height(poseMatrices(skins, new Map(), new Map(locals)))
  if (shown > 1e-6 && bound > 1e-9 && (bound / shown > 2 || bound / shown < 0.5)) return null
  return locals
}

function bindSkeleton(doc: Document, locals: Map<Node, Mat4>): { input: SkeletonInput; nodes: Node[] } | null {
  const memo = new Map<Node, Mat4>()
  const local = (node: Node): Mat4 => locals.get(node) ?? Array.from(node.getMatrix())
  const world = (node: Node): Mat4 => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const parent = node.getParentNode()
    const m = parent === null ? local(node) : m4Mul(world(parent), local(node))
    memo.set(node, m)
    return m
  }
  return skeletonInputFromDocument(doc, { source: 'bind', world, local })
}

/** The motions are laid on the bind pose, or on the file's own joint transforms when that is no usable pose. */
function motionSet(doc: Document, prims: SeamPrim[]): Pose[] {
  const skins = [...new Set(prims.map((p) => p.skin))]
  const bind = bindPose(doc, prims)
  const restLocal = new Map<Node, Mat4>(bind ?? [])
  const own = (node: Node): Trs => {
    const d = m4Decompose(restLocal.get(node) ?? Array.from(node.getMatrix()))
    return { t: d.t, r: d.q, s: d.s }
  }
  const poses: Pose[] = []
  const skeleton = bind === null ? skeletonInputFromDocument(doc) : bindSkeleton(doc, bind)
  const clips = baseClips(skeleton)
  const joints = skeleton?.nodes ?? []
  for (const clip of clips) {
    for (let f = 0; f < SEAM_CLIP_FRAMES; f++) {
      const time = (clip.duration * f) / (SEAM_CLIP_FRAMES - 1)
      const overrides = new Map<Node, Mat4>()
      const byJoint = new Map<number, { t?: number[]; r?: number[] }>()
      for (const track of clip.tracks) {
        const entry = byJoint.get(track.joint) ?? {}
        if (track.path === 'rotation') entry.r = trackValueAt(track, time)
        else entry.t = trackValueAt(track, time)
        byJoint.set(track.joint, entry)
      }
      for (const [index, entry] of byJoint) {
        const node = joints[index]
        if (node === undefined) continue
        const base = own(node)
        overrides.set(node, m4Compose((entry.t as Vec3 | undefined) ?? base.t, (entry.r as Quat | undefined) ?? base.r, base.s))
      }
      poses.push(poseMatrices(skins, overrides, restLocal))
    }
  }
  const swept = new Set<Node>()
  for (const skin of skins) for (const joint of skin.listJoints()) swept.add(joint)
  const angle = (SEAM_SWEEP_DEGREES * Math.PI) / 180
  for (const joint of swept) {
    const base = own(joint)
    for (const axis of AXES)
      for (const sign of [1, -1]) {
        const local = m4Compose(base.t, qNormalize(qMul(base.r, qFromAxisAngle(axis, sign * angle))), base.s)
        poses.push(poseMatrices(skins, new Map([[joint, local]]), restLocal))
      }
  }
  return poses
}

// measuring

function skinTracked(p: SeamPrim, matrices: Float64Array, out: Float64Array): void {
  for (let n = 0; n < p.tracked.length; n++) {
    const v = p.tracked[n]!
    const x = p.positions[v * 3]!
    const y = p.positions[v * 3 + 1]!
    const z = p.positions[v * 3 + 2]!
    let ox = 0
    let oy = 0
    let oz = 0
    for (let k = 0; k < p.slots; k++) {
      const w = p.weights[v * p.slots + k]!
      if (w === 0) continue
      const o = p.joints[v * p.slots + k]! * 16
      if (o + 15 >= matrices.length) continue
      ox += w * (matrices[o]! * x + matrices[o + 4]! * y + matrices[o + 8]! * z + matrices[o + 12]!)
      oy += w * (matrices[o + 1]! * x + matrices[o + 5]! * y + matrices[o + 9]! * z + matrices[o + 13]!)
      oz += w * (matrices[o + 2]! * x + matrices[o + 6]! * y + matrices[o + 10]! * z + matrices[o + 14]!)
    }
    out[n * 3] = ox
    out[n * 3 + 1] = oy
    out[n * 3 + 2] = oz
  }
}

function spreadOf(p: SeamPrim, at: Float64Array, corners: readonly number[]): number {
  let max = 0
  for (let a = 0; a < corners.length; a++) {
    const i = p.slot[corners[a]!]! * 3
    for (let b = a + 1; b < corners.length; b++) {
      const k = p.slot[corners[b]!]! * 3
      const d = Math.hypot(at[i]! - at[k]!, at[i + 1]! - at[k + 1]!, at[i + 2]! - at[k + 2]!)
      if (d > max) max = d
    }
  }
  return max
}

/** Widest parting of each candidate over the poses, per primitive. */
function measure(prims: SeamPrim[], poses: Pose[]): Float64Array[] {
  const widest = prims.map((p) => new Float64Array(p.candidates.length))
  const buffers = prims.map((p) => new Float64Array(p.tracked.length * 3))
  for (const pose of poses) {
    prims.forEach((p, i) => {
      const at = buffers[i]!
      skinTracked(p, pose.get(p.skin)!, at)
      p.candidates.forEach((id, c) => {
        const d = spreadOf(p, at, p.sheets.sheetCorners[id]!)
        if (d > widest[i]![c]!) widest[i]![c] = d
      })
    })
  }
  return widest
}

const mm = (m: number): number => Number((m * 1000).toPrecision(6))

// writing

/** The accessor of this primitive, copied first when another primitive uses it too. */
function ownAccessor(prim: Primitive, semantic: string): Accessor {
  const accessor = prim.getAttribute(semantic)!
  const users = accessor.listParents().filter((p) => p.propertyType !== 'Root')
  if (users.length <= 1) return accessor
  const copy = accessor.clone()
  prim.setAttribute(semantic, copy)
  return copy
}

const MAX_OF: Record<number, number> = { 5121: 255, 5123: 65535 }

/** false = the corner already had these weights. */
function writeCorner(p: SeamPrim, v: number, unified: Influences): boolean {
  const joints = new Array<number>(p.slots).fill(0)
  const weights = new Array<number>(p.slots).fill(0)
  unified.joints.forEach((j, k) => {
    joints[k] = j
    weights[k] = unified.weights[k] ?? 0
  })
  let changed = false
  p.sets.forEach((set, s) => {
    const jw = joints.slice(s * 4, s * 4 + 4)
    let ww = weights.slice(s * 4, s * 4 + 4)
    const max = set.weights.getNormalized() ? (MAX_OF[set.weights.getComponentType()] ?? 0) : 0
    if (max > 0) {
      ww = p.sets.length === 1 ? quantizeWeights(ww, max) : ww.map((w) => Math.round(w * max))
    }
    const ja = set.joints.getArray()!
    const wa = set.weights.getArray()!
    let same = true
    for (let k = 0; k < 4; k++) if (ja[v * 4 + k] !== jw[k] || wa[v * 4 + k] !== (max > 0 ? ww[k] : Math.fround(ww[k]!))) same = false
    if (same) return
    const jOwn = ownAccessor(p.prim, `JOINTS_${s}`)
    const wOwn = ownAccessor(p.prim, `WEIGHTS_${s}`)
    set.joints = jOwn
    set.weights = wOwn
    const jArr = jOwn.getArray()!
    const wArr = wOwn.getArray()!
    for (let k = 0; k < 4; k++) {
      jArr[v * 4 + k] = jw[k]!
      wArr[v * 4 + k] = ww[k]!
      p.joints[v * p.slots + s * 4 + k] = jw[k]!
      p.weights[v * p.slots + s * 4 + k] = max > 0 ? ww[k]! / max : Math.fround(ww[k]!)
    }
    changed = true
  })
  p.influences[v] = undefined
  return changed
}

// the run

function boneNames(p: SeamPrim, lists: readonly Influences[]): Set<string> {
  const joints = p.skin.listJoints()
  return new Set(lists.flatMap((list) => list.joints.map((j) => joints[j]?.getName() ?? `#${j}`)))
}

export function runSeams(doc: Document, request: SeamFixRequest): SeamFixOutcome {
  const gapM = request.gapMm / 1000
  const prims = readPrims(doc)
  const poses = motionSet(doc, prims)
  const before = measure(prims, poses)
  const boneCount = new Map<string, number>()
  const joined: Array<[prim: number, candidate: number]> = []
  let detected = 0
  let confirmed = 0
  let repaired = 0
  let beforeMax = 0
  prims.forEach((p, i) => {
    detected += p.candidates.length
    p.candidates.forEach((id, c) => {
      const gap = before[i]![c]!
      beforeMax = Math.max(beforeMax, gap)
      if (!(gap > gapM)) return
      confirmed++
      // an open fan may be two panels that only touch along an edge
      if (p.sheets.sharedCorner[id] === 1 || p.sheets.openFan[id] === 1) return
      const corners = p.sheets.sheetCorners[id]!
      const lists = corners.map((v) => (p.influences[v] ??= influencesOf(p.joints, p.weights, p.slots, v)))
      const factor = corners.map(() => 0)
      for (const s of p.sheets.sheetSlots[id]!) factor[corners.indexOf(p.triangles[s]!)]! += cornerAngle(p.positions, p.triangles, s)
      const unified = unifyInfluences(lists, factor, p.slots)
      for (const name of boneNames(p, lists)) boneCount.set(name, (boneCount.get(name) ?? 0) + 1)
      let changed = false
      for (const v of corners) if (writeCorner(p, v, unified)) changed = true
      if (changed) repaired++
      joined.push([i, c])
    })
  })

  const after = repaired > 0 ? measure(prims, poses) : before
  return {
    gapMm: request.gapMm,
    detected,
    confirmed,
    repaired,
    bones: [...boneCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name),
    before: { maxGapMm: mm(beforeMax) },
    after: { repairedMaxGapMm: mm(joined.reduce((max, [i, c]) => Math.max(max, after[i]![c]!), 0)) }
  }
}
