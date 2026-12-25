// 权重整理: one-time weight fix of a rigged character whose parts are separate meshes, saved as a derived version.
//
//  - anchor: a whole part mesh rides one joint rigidly
//  - skirt: the outer garment below a top height and outside the sleeves. Arm weights go to the hips, then the region
//    is re-skinned onto the four quarter helpers of the skirt stabiliser (`SkirtRoot_FL/FR/BL/BR`)
//
// `skirtHelperRotations` drives the helpers in the viewer, in Unity and in baked clips.
// Positions are in the file's frame, weights 4 per vertex.

import type { Quat, Vec3 } from '../motion/math'
import { clamp, qConj, qFromAxisAngle, qMul, qNormalize, qRotate, vCross, vDot, vLength, vSub, vUnit } from '../motion/math'
import { SEAM_GAP_MM, SEAM_GAP_MM_MAX, SEAM_GAP_MM_MIN } from './seams'
import type { SeamFixOutcome, SeamFixRequest } from './seams'

export const SKIRT_HELPER_NAME = 'SkirtRoot'
export const SKIRT_SECTOR_SUFFIXES = ['_FL', '_FR', '_BL', '_BR'] as const
export const SKIRT_HELPER_NAMES = SKIRT_SECTOR_SUFFIXES.map((suffix) => SKIRT_HELPER_NAME + suffix)
const SECTOR_FRONT = [true, true, false, false] as const
const SECTOR_LEFT = [true, false, true, false] as const

// same values as SkirtStabiliser.cs
export const SKIRT_HINGE = 0.35
const SKIRT_FOLLOW_FRONT = 0.6
const SKIRT_FOLLOW_BACK = 0.3
// 60° blend at the seams
const SECTOR_FEATHER = 0.5

export interface WeightFixRequest {
  version: 1
  anchors: Array<{ node: string; joint: string; part: string | null }>
  skirt: {
    node: string
    part: string | null
    /** Top of the skirt region in the file frame, metres. */
    topY: number
    /** Vertices closer than this (metres) to an arm segment are sleeve. */
    sleeveRadius: number
  } | null
  seams?: SeamFixRequest | null
}

export function weightFixRequestWithSeams(parts: WeightFixRequest | null, seamGapMm: number | null): WeightFixRequest | null {
  if (seamGapMm === null) return parts
  const gapMm = Number.isFinite(seamGapMm) ? Math.min(SEAM_GAP_MM_MAX, Math.max(SEAM_GAP_MM_MIN, seamGapMm)) : SEAM_GAP_MM
  return { ...(parts ?? { version: 1, anchors: [], skirt: null }), seams: { gapMm } }
}

export interface WeightFixOutcome {
  anchors: Array<{ node: string; joint: string }>
  /** `toHelpers` = skirt vertices bound to the quarter helpers. */
  skirt: { toHelpers: number } | null
  seams?: SeamFixOutcome
}

export interface FixSkeleton {
  names: string[]
  parents: number[]
  /** Joint positions at bind, file frame, 3 per joint. */
  bind: Float32Array
}

export interface FixMesh {
  count: number
  positions: Float32Array
  joints: Uint16Array
  weights: Float32Array
}

export const THIGH_NAMES = 'thigh|upleg|upperleg|up_leg|upper_leg|leg_upper'
export const CALF_NAMES = 'calf|shin|lowerleg|lower_leg|leg_lower|knee|leg'
const FOOT_NAMES = 'foot|ankle'
const ARM_NAMES = 'clavicle|shoulder|collar|upperarm|upper_arm|arm|forearm|lowerarm|lower_arm|elbow|hand|wrist|thumb|index|mid|middle|ring|pinky|little|finger'
const HIPS = /^(?:hips?|pelvis)$/i
const side = (names: string, left: boolean): RegExp => {
  const s = left ? '(?:l|left)' : '(?:r|right)'
  return new RegExp(`^(?:${s}[_ .]?(?:${names})|(?:${names})[_ .]?${s})$`, 'i')
}
const ARM_LOOSE = new RegExp(`^(?:(?:l|r|left|right)[_ .]?)?(?:${ARM_NAMES})(?:twist|sharebone)?\\d*(?:[_ .]?(?:l|r|left|right))?$`, 'i')

/** Drops a namespace ("mixamorig:Hips") or a rig-layer prefix ("DEF-thigh.L"). */
export function cleanBoneName(name: string): string {
  let n = name
  const colon = n.lastIndexOf(':')
  if (colon >= 0) n = n.slice(colon + 1)
  if (n.length > 4 && n[3] === '-') n = n.slice(4)
  return n.trim()
}

const findJoint = (names: readonly string[], pattern: RegExp): number => names.findIndex((n) => pattern.test(cleanBoneName(n)))

export interface Legs {
  hips: number
  thighL: number
  thighR: number
  calfL: number
  calfR: number
  footL: number
  footR: number
}

export function findLegs(names: readonly string[]): Legs | null {
  const hips = findJoint(names, HIPS)
  const thighL = findJoint(names, side(THIGH_NAMES, true))
  const thighR = findJoint(names, side(THIGH_NAMES, false))
  const calfL = findJoint(names, side(CALF_NAMES, true))
  const calfR = findJoint(names, side(CALF_NAMES, false))
  if (hips < 0 || thighL < 0 || thighR < 0 || calfL < 0 || calfR < 0) return null
  if (thighL === thighR || calfL === calfR) return null
  return { hips, thighL, thighR, calfL, calfR, footL: findJoint(names, side(FOOT_NAMES, true)), footR: findJoint(names, side(FOOT_NAMES, false)) }
}

/** Everything under a clavicle / shoulder, or named like an arm bone. */
export function armJoints(skeleton: FixSkeleton): boolean[] {
  const names = skeleton.names
  const isArmName = names.map((n) => ARM_LOOSE.test(cleanBoneName(n)))
  const out = names.map(() => false)
  for (let i = 0; i < names.length; i++) {
    let j = i
    let depth = 0
    while (j >= 0 && depth < 64) {
      if (isArmName[j]) {
        out[i] = true
        break
      }
      j = skeleton.parents[j] ?? -1
      depth++
    }
  }
  return out
}

const at = (skeleton: FixSkeleton, joint: number): Vec3 => [skeleton.bind[joint * 3] ?? 0, skeleton.bind[joint * 3 + 1] ?? 0, skeleton.bind[joint * 3 + 2] ?? 0]

function distanceToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = vSub(b, a)
  const len2 = vDot(ab, ab)
  if (len2 < 1e-12) return vLength(vSub(p, a))
  const u = clamp(vDot(vSub(p, a), ab) / len2, 0, 1)
  return vLength(vSub(p, [a[0] + ab[0] * u, a[1] + ab[1] * u, a[2] + ab[2] * u]))
}

function armSegments(skeleton: FixSkeleton, arm: readonly boolean[]): Array<[Vec3, Vec3]> {
  const segments: Array<[Vec3, Vec3]> = []
  for (let i = 0; i < skeleton.names.length; i++) {
    if (!arm[i]) continue
    const parent = skeleton.parents[i] ?? -1
    if (parent < 0) continue
    segments.push([at(skeleton, parent), at(skeleton, i)])
  }
  return segments
}

// anchor and skirt

/** false = the mesh was already rigid on that joint. */
export function anchorMesh(mesh: FixMesh, joint: number): boolean {
  let changed = false
  for (let v = 0; v < mesh.count; v++) {
    const o = v * 4
    const same = mesh.joints[o] === joint && Math.abs((mesh.weights[o] ?? 0) - 1) < 1e-6 && (mesh.weights[o + 1] ?? 0) === 0 && (mesh.weights[o + 2] ?? 0) === 0 && (mesh.weights[o + 3] ?? 0) === 0
    if (same) continue
    mesh.joints[o] = joint
    mesh.joints[o + 1] = 0
    mesh.joints[o + 2] = 0
    mesh.joints[o + 3] = 0
    mesh.weights[o] = 1
    mesh.weights[o + 1] = 0
    mesh.weights[o + 2] = 0
    mesh.weights[o + 3] = 0
    changed = true
  }
  return changed
}

export interface SkirtRegion {
  /** 0 = above the top, 1 = in the region, 2 = sleeve. */
  cls: Uint8Array
  /** Vertices in the region. */
  region: number
  bottomY: number
}

export function skirtRegion(mesh: FixMesh, skeleton: FixSkeleton, topY: number, sleeveRadius: number): SkirtRegion {
  const arm = armJoints(skeleton)
  const segments = armSegments(skeleton, arm)
  const cls = new Uint8Array(mesh.count)
  let region = 0
  let bottomY = Infinity
  for (let v = 0; v < mesh.count; v++) {
    const p: Vec3 = [mesh.positions[v * 3] ?? 0, mesh.positions[v * 3 + 1] ?? 0, mesh.positions[v * 3 + 2] ?? 0]
    if (p[1] >= topY) continue
    let d = Infinity
    for (const [a, b] of segments) {
      const ds = distanceToSegment(p, a, b)
      if (ds < d) d = ds
    }
    if (d < sleeveRadius) {
      cls[v] = 2
      continue
    }
    cls[v] = 1
    region++
    if (p[1] < bottomY) bottomY = p[1]
  }
  return { cls, region, bottomY: Number.isFinite(bottomY) ? bottomY : topY }
}

/** Moves arm weights in the region to `hips` and renormalises. */
export function moveArmWeightsToHips(mesh: FixMesh, region: SkirtRegion, skeleton: FixSkeleton, hips: number): void {
  const arm = armJoints(skeleton)
  for (let v = 0; v < mesh.count; v++) {
    if (region.cls[v] !== 1) continue
    const o = v * 4
    let moved = 0
    for (let k = 0; k < 4; k++) {
      const j = mesh.joints[o + k] ?? 0
      const w = mesh.weights[o + k] ?? 0
      if (w > 0 && arm[j]) {
        moved += w
        mesh.weights[o + k] = 0
      }
    }
    if (moved <= 0) continue
    let slot = -1
    for (let k = 0; k < 4; k++) if (mesh.joints[o + k] === hips && (mesh.weights[o + k] ?? 0) > 0) slot = k
    if (slot < 0) {
      slot = 0
      for (let k = 1; k < 4; k++) if ((mesh.weights[o + k] ?? 0) < (mesh.weights[o + slot] ?? 0)) slot = k
      moved += mesh.weights[o + slot] ?? 0
      mesh.joints[o + slot] = hips
      mesh.weights[o + slot] = 0
    }
    mesh.weights[o + slot] = (mesh.weights[o + slot] ?? 0) + moved
    let sum = 0
    for (let k = 0; k < 4; k++) sum += mesh.weights[o + k] ?? 0
    if (sum > 1e-9) for (let k = 0; k < 4; k++) mesh.weights[o + k] = (mesh.weights[o + k] ?? 0) / sum
    for (let k = 0; k < 4; k++) if ((mesh.weights[o + k] ?? 0) === 0) mesh.joints[o + k] = 0
  }
}

/** Pelvis centre, lateral (towards the right thigh) and forward. */
export function skirtFrame(skeleton: FixSkeleton, legs: Legs): { centre: Vec3; lateral: Vec3; forward: Vec3 } {
  const pThighL = at(skeleton, legs.thighL)
  const pThighR = at(skeleton, legs.thighR)
  const pCalfL = at(skeleton, legs.calfL)
  const pCalfR = at(skeleton, legs.calfR)
  const pFootL = legs.footL >= 0 ? at(skeleton, legs.footL) : pCalfL
  const pFootR = legs.footR >= 0 ? at(skeleton, legs.footR) : pCalfR
  const centre: Vec3 = [(pThighL[0] + pThighR[0]) / 2, (pThighL[1] + pThighR[1]) / 2, (pThighL[2] + pThighR[2]) / 2]
  const feet: Vec3 = [(pFootL[0] + pFootR[0]) / 2, (pFootL[1] + pFootR[1]) / 2, (pFootL[2] + pFootR[2]) / 2]
  const up = vUnit(vSub(centre, feet)) ?? [0, 1, 0]
  let lateral = vSub(pThighR, pThighL)
  const along = vDot(lateral, up)
  lateral = [lateral[0] - up[0] * along, lateral[1] - up[1] * along, lateral[2] - up[2] * along]
  const lateralUnit = vUnit(lateral) ?? (vUnit(vCross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1])) as Vec3)
  const forward = vUnit(vCross(up, lateralUnit)) ?? [0, 0, 1]
  return { centre, lateral: lateralUnit, forward }
}

/**
 * Gives `blend` of a vertex to the quarter helpers and keeps the four strongest of the eight weights, renormalised.
 * `joints` and `weights` are changed at `o`. `rel`: vertex from the pelvis centre, `lateral` points to the right thigh.
 */
export function blendIntoHelpers(joints: number[] | Uint16Array, weights: number[] | Float32Array, o: number, helpers: readonly number[], blend: number, rel: Vec3, lateral: Vec3, forward: Vec3): void {
  const len = vLength(rel)
  const left = len > 1e-9 ? clamp(0.5 - vDot(rel, lateral) / len / (2 * SECTOR_FEATHER), 0, 1) : 0.5
  const front = len > 1e-9 ? clamp(0.5 + vDot(rel, forward) / len / (2 * SECTOR_FEATHER), 0, 1) : 0.5
  const share = [front * left, front * (1 - left), (1 - front) * left, (1 - front) * (1 - left)]
  const index = [...joints.slice(o, o + 4), ...helpers]
  const weight = [...Array.from(weights.slice(o, o + 4), (w) => w * (1 - blend)), ...share.map((s) => s * blend)]
  for (let k = 0; k < 4; k++) {
    let best = k
    for (let j = k + 1; j < 8; j++) if (weight[j]! > weight[best]!) best = j
    ;[weight[k], weight[best]] = [weight[best]!, weight[k]!]
    ;[index[k], index[best]] = [index[best]!, index[k]!]
  }
  const sum = weight[0]! + weight[1]! + weight[2]! + weight[3]!
  const norm = sum > 1e-6 ? 1 / sum : 1
  for (let k = 0; k < 4; k++) {
    joints[o + k] = weight[k]! > 0 ? index[k]! : 0
    weights[o + k] = weight[k]! * norm
  }
}

/** The top `SKIRT_HINGE` of the region blends from the old weights into the helpers (FL / FR / BL / BR). */
export function reskinRegion(mesh: FixMesh, region: SkirtRegion, helpers: readonly number[], frame: { centre: Vec3; lateral: Vec3; forward: Vec3 }, topY: number): void {
  if (helpers.length !== 4) throw new Error('four quarter helpers are needed')
  const span = (topY - region.bottomY) * SKIRT_HINGE
  for (let v = 0; v < mesh.count; v++) {
    if (region.cls[v] !== 1) continue
    const p: Vec3 = [mesh.positions[v * 3] ?? 0, mesh.positions[v * 3 + 1] ?? 0, mesh.positions[v * 3 + 2] ?? 0]
    const blend = span > 1e-6 ? clamp((topY - p[1]) / span, 0, 1) : 1
    blendIntoHelpers(mesh.joints, mesh.weights, v * 4, helpers, blend, vSub(p, frame.centre), frame.lateral, frame.forward)
  }
}

// driving the helpers

export interface SkirtRestPose {
  hipsRest: Quat
  /** Per thigh (left, right): direction to the knee in the thigh's local space. */
  thighDown: Vec3[]
  /** Per thigh: forward lift at rest, radians. */
  thighRestLift: number[]
}

const UP: Vec3 = [0, 1, 0]
const RIGHT: Vec3 = [1, 0, 0]
const FORWARD: Vec3 = [0, 0, 1]

export function skirtRestPose(refRotation: Quat, hipsWorld: Quat, thighWorld: readonly Quat[], thighPos: readonly Vec3[], calfPos: readonly Vec3[]): SkirtRestPose {
  const refInverse = qConj(refRotation)
  const hipsRest = qNormalize(qMul(refInverse, hipsWorld))
  const thighDown: Vec3[] = []
  const thighRestLift: number[] = []
  for (let i = 0; i < Math.min(2, thighWorld.length); i++) {
    const down = vUnit(vSub(calfPos[i] ?? [0, 0, 0], thighPos[i] ?? [0, 0, 0])) ?? [0, -1, 0]
    thighDown.push(qRotate(qConj(thighWorld[i]!), down))
    const inRef = qRotate(refInverse, down)
    thighRestLift.push(Math.asin(clamp(inRef[2], -1, 1)))
  }
  return { hipsRest, thighDown, thighRestLift }
}

/**
 * The hips' yaw since rest, plus a tilt of the front (back) quarters with a forward (backward) thigh swing.
 * Same formula as ClothUpright.cs.
 */
export function skirtHelperRotations(rest: SkirtRestPose, refRotation: Quat, hipsWorld: Quat, thighWorld: readonly Quat[]): Quat[] {
  const refInverse = qConj(refRotation)
  // hips rotation since rest in reference space, reduced to its yaw
  const delta = qMul(qMul(refInverse, hipsWorld), qConj(rest.hipsRest))
  const fwd = qRotate(delta, FORWARD)
  const right = qRotate(delta, RIGHT)
  const fwdFlat = fwd[0] * fwd[0] + fwd[2] * fwd[2]
  const rightFlat = right[0] * right[0] + right[2] * right[2]
  let yaw: number
  if (fwdFlat >= rightFlat) yaw = fwdFlat > 1e-6 ? Math.atan2(fwd[0], fwd[2]) : 0
  else yaw = Math.atan2(right[0], right[2]) - Math.PI / 2
  const keep = qFromAxisAngle(UP, yaw)
  const forward: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)]
  const lift = [0, 0]
  for (let i = 0; i < Math.min(2, thighWorld.length, rest.thighDown.length); i++) {
    const down = qRotate(refInverse, qRotate(thighWorld[i]!, rest.thighDown[i]!))
    lift[i] = Math.asin(clamp(vDot(down, forward), -1, 1)) - (rest.thighRestLift[i] ?? 0)
  }
  const hipsInverse = qConj(hipsWorld)
  const out: Quat[] = []
  for (let s = 0; s < 4; s++) {
    const own = SECTOR_LEFT[s] ? (lift[0] ?? 0) : (lift[1] ?? 0)
    const tilt = SECTOR_FRONT[s] ? SKIRT_FOLLOW_FRONT * Math.max(0, own) : -SKIRT_FOLLOW_BACK * Math.max(0, -own)
    const world = qMul(refRotation, qMul(qMul(keep, qFromAxisAngle(RIGHT, -tilt)), rest.hipsRest))
    out.push(qNormalize(qMul(hipsInverse, world)))
  }
  return out
}

/** Helper indices in FL / FR / BL / BR order, null unless all four exist. */
export function findSkirtHelpers(names: readonly string[]): number[] | null {
  const out = SKIRT_HELPER_NAMES.map((name) => names.indexOf(name))
  return out.every((i) => i >= 0) ? out : null
}
