// 动作重定向 (retargeting): replays a sampled clip on another rig through the joint roles of rigGraph.ts.
// Per frame and paired joint, F·Δ·F⁻¹·A is written relative to the nearest animated ancestor:
//
//  - Δ = R(t) · R_rest⁻¹, the source joint's world rotation relative to its rest pose
//  - F yaws the source's front onto the target's
//  - A aligns the target bone with the source bone's rest direction, the trunk along itself (`trunkReference`)
//
// The hips' offset is yawed and scaled by the leg height. Fingers, twist helpers, tails, ears and wings stay at rest.

import { qConj, qDot, qMul, qNormalize, qRotate, vCross, vDot, vLength, vScale, vSub, vUnit } from './math'
import type { Quat, Vec3 } from './math'
import type { JointRole, JointSide, RigGraph, RigJoint } from './rigGraph'
import { localRotation, localTranslation } from './templates'
import { newImportedId } from './recipe'
import type { ImportedClip, ImportedTrack } from './recipe'

/** World rotation per source joint (null = not sampled) and hips position, in the source model's root frame. */
export interface SourceFrame {
  rotations: ReadonlyArray<Quat | null>
  hips: Vec3 | null
}

export interface SourceClipSamples {
  name: string
  fps: number
  frames: SourceFrame[]
  loop: boolean
}

const TRANSFER_ROLES: readonly JointRole[] = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder', 'upperArm', 'lowerArm', 'hand', 'upperLeg', 'lowerLeg', 'foot', 'toes']

const SIDES: readonly JointSide[] = ['L', 'R', 'C']

/** Shortest arc from unit vector `a` to `b`, a half turn about any perpendicular when opposite. */
export function qBetween(a: Vec3, b: Vec3): Quat {
  const d = vDot(a, b)
  if (d > 1 - 1e-9) return [0, 0, 0, 1]
  if (d < -1 + 1e-9) {
    const axis = vUnit(vCross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])) ?? [0, 1, 0]
    return [axis[0], axis[1], axis[2], 0]
  }
  const c = vCross(a, b)
  return qNormalize([c[0], c[1], c[2], 1 + d])
}

/** Rotation about `up` from `from` to `to`, both projected onto the ground. */
export function yawBetween(from: Vec3, to: Vec3, up: Vec3): Quat {
  const flat = (v: Vec3): Vec3 | null => vUnit(vSub(v, vScale(up, vDot(v, up))))
  const a = flat(from)
  const b = flat(to)
  if (a === null || b === null) return [0, 0, 0, 1]
  return qBetween(a, b)
}

function bucket(graph: RigGraph, role: JointRole, side: JointSide): RigJoint[] {
  return graph.joints.filter((joint) => joint.role === role && joint.side === side && !joint.helper).sort((a, b) => a.link - b.link)
}

/** Same role and side. Chains of different length are matched by position, unmatched joints are absent. */
export function pairJoints(source: RigGraph, target: RigGraph): Map<number, number> {
  const pairs = new Map<number, number>()
  for (const role of TRANSFER_ROLES) {
    for (const side of SIDES) {
      const targets = bucket(target, role, side)
      const sources = bucket(source, role, side)
      if (targets.length === 0 || sources.length === 0) continue
      targets.forEach((joint, i) => {
        const k = Math.min(sources.length - 1, Math.max(0, Math.floor(((i + 1) * sources.length) / targets.length) - 1))
        pairs.set(joint.index, sources[k]!.index)
      })
    }
  }
  return pairs
}

const TRUNK: ReadonlySet<JointRole> = new Set<JointRole>(['hips', 'spine', 'chest', 'neck', 'head'])

/** Trunk joints after `index`, nearest first. `forked` = two equally near ones at the first step. */
function trunkPath(graph: RigGraph, index: number): { path: number[]; forked: boolean } {
  const path: number[] = []
  const passable = (j: RigJoint): boolean => j.helper || j.role === 'other'
  let current = index
  for (let guard = 0; guard < graph.joints.length; guard++) {
    let frontier = graph.joints[current]!.children
    let found = -1
    while (frontier.length > 0) {
      const trunk = frontier.filter((c) => !graph.joints[c]!.helper && TRUNK.has(graph.joints[c]!.role))
      if (trunk.length > 1) return { path, forked: path.length === 0 }
      if (trunk.length === 1) {
        found = trunk[0]!
        break
      }
      frontier = frontier.filter((c) => passable(graph.joints[c]!)).flatMap((c) => graph.joints[c]!.children)
    }
    if (found < 0) break
    path.push(found)
    current = found
  }
  return { path, forked: false }
}

/**
 * Directions a paired trunk joint is aligned by, in target and source. References below 1 % of the skeleton are
 * skipped (Tripo's Hip and Waist share a position). Null directions with `ends` = the trunk ends (a head).
 */
function trunkReference(
  target: RigGraph,
  t: number,
  source: RigGraph,
  s: number,
  pairs: ReadonlyMap<number, number>
): { target: Vec3; source: Vec3 } | { target: null; source: null; ends: boolean } {
  const tp = trunkPath(target, t)
  const sp = trunkPath(source, s)
  if (tp.forked || sp.forked) return { target: null, source: null, ends: false }
  if (tp.path.length === 0 && sp.path.length === 0) return { target: null, source: null, ends: true }
  const from = target.joints[t]!.position
  const sourceFrom = source.joints[s]!.position
  for (const a of tp.path) {
    const paired = pairs.get(a)
    const b = paired !== undefined && sp.path.includes(paired) ? paired : sp.path.find((x) => source.joints[x]!.role === target.joints[a]!.role)
    if (b === undefined) continue
    const ref = vSub(target.joints[a]!.position, from)
    const sourceRef = vSub(source.joints[b]!.position, sourceFrom)
    if (vLength(ref) < 0.01 * target.height || vLength(sourceRef) < 0.01 * source.height) continue
    return { target: vUnit(ref)!, source: vUnit(sourceRef)! }
  }
  return { target: null, source: null, ends: false }
}

export interface RetargetOptions {
  name?: string
  travel?: boolean
  source?: string
  id?: string
  createdAt?: string
  /** Scale of the hips' travel: hip height over the lowest foot joint, or height of the whole skeleton. */
  hipScale?: 'legs' | 'height'
}

export interface RetargetReport {
  clip: ImportedClip
  paired: number
  missing: string[]
  /** Trunk joints without a matching reference direction, they take the source's delta only. */
  fallbacks: string[]
}

/** Local quaternions per key (xyzw), plus a hips translation when they travel. Unpaired joints get no track. */
export function retargetClip(source: RigGraph, samples: SourceClipSamples, target: RigGraph, options: RetargetOptions = {}): RetargetReport {
  const pairs = pairJoints(source, target)
  const keys = samples.frames.length
  const frame = yawBetween(source.axes.forward, target.axes.forward, target.axes.up)
  const frameInverse = qConj(frame)
  const align = new Map<number, Quat>()
  const fallbacks: string[] = []
  for (const [t, s] of pairs) {
    const targetJoint = target.joints[t]!
    const sourceJoint = source.joints[s]!
    if (TRUNK.has(targetJoint.role)) {
      const ref = trunkReference(target, t, source, s, pairs)
      if (ref.target === null) {
        if (!ref.ends) fallbacks.push(targetJoint.name)
        align.set(t, [0, 0, 0, 1])
        continue
      }
      align.set(t, qBetween(ref.target, qRotate(frame, ref.source)))
      continue
    }
    if (targetJoint.length <= 1e-9 || sourceJoint.length <= 1e-9) {
      align.set(t, [0, 0, 0, 1])
      continue
    }
    const sourceDirection = qRotate(frame, sourceJoint.direction)
    align.set(t, qBetween(targetJoint.direction, sourceDirection))
  }
  // ratio of the hip heights, of the whole skeletons when there are no legs
  const legScale = options.hipScale === 'height' ? null : hipHeightRatio(source, target)
  const scale = legScale ?? (source.height > 1e-9 && target.height > 1e-9 ? target.height / source.height : 1)
  const sourceHips = source.hips >= 0 ? source.joints[source.hips] : undefined
  const targetHips = target.hips >= 0 ? target.joints[target.hips] : undefined
  const restHips = sourceHips?.position ?? null

  const rotations = new Map<number, number[]>()
  for (const t of pairs.keys()) rotations.set(t, [])
  const translations: number[] = []
  const travel = options.travel !== false && sourceHips !== undefined && targetHips !== undefined && pairs.has(targetHips.index)
  const previous = new Map<number, Quat>()
  for (let k = 0; k < keys; k++) {
    const sample = samples.frames[k]!
    const totals: Quat[] = new Array<Quat>(target.joints.length)
    for (const joint of target.joints) {
      const parentTotal: Quat = joint.parent >= 0 ? (totals[joint.parent] ?? [0, 0, 0, 1]) : [0, 0, 0, 1]
      const s = pairs.get(joint.index)
      const sampled = s === undefined ? null : (sample.rotations[s] ?? null)
      if (s === undefined || sampled === null) {
        totals[joint.index] = parentTotal
        if (s !== undefined) rotations.get(joint.index)!.push(...joint.localRotation)
        continue
      }
      const sourceJoint = source.joints[s]!
      const deltaSource = qMul(sampled, qConj(sourceJoint.worldRotation))
      const delta = qMul(qMul(frame, deltaSource), frameInverse)
      const absolute = qNormalize(qMul(delta, align.get(joint.index)!))
      totals[joint.index] = absolute
      const relative = qMul(qConj(parentTotal), absolute)
      let q = localRotation(joint, relative)
      const last = previous.get(joint.index)
      if (last !== undefined && qDot(last, q) < 0) q = [-q[0], -q[1], -q[2], -q[3]]
      previous.set(joint.index, q)
      rotations.get(joint.index)!.push(...q)
    }
    if (travel) {
      const hipsNow = sample.hips
      const offset: Vec3 = hipsNow !== null && restHips !== null ? vScale(qRotate(frame, vSub(hipsNow, restHips)), scale) : [0, 0, 0]
      translations.push(...localTranslation(targetHips!, offset))
    }
  }

  const tracks: ImportedTrack[] = []
  for (const [t, values] of rotations) {
    if (values.length !== keys * 4) continue
    tracks.push({ joint: target.joints[t]!.name, path: 'rotation', values })
  }
  // also kept for a constant offset from the rest (a held crouch)
  if (travel) {
    const rest = localTranslation(targetHips!, [0, 0, 0])
    const moves = translations.some((v, i) => Math.abs(v - translations[i % 3]!) > 1e-6)
    const away = translations.some((v, i) => Math.abs(v - rest[i % 3]!) > 1e-6)
    if (moves || away) tracks.push({ joint: targetHips!.name, path: 'translation', values: translations })
  }

  const missing: string[] = []
  for (const role of TRANSFER_ROLES) {
    for (const side of SIDES) {
      const hasTarget = bucket(target, role, side).length > 0
      const hasSource = bucket(source, role, side).length > 0
      if (hasTarget !== hasSource) missing.push(side === 'C' ? role : `${role}.${side}`)
    }
  }
  const clip: ImportedClip = {
    id: options.id ?? newImportedId(),
    name: options.name ?? samples.name,
    source: options.source ?? samples.name,
    fps: samples.fps,
    keys,
    loop: samples.loop,
    tracks,
    createdAt: options.createdAt ?? new Date().toISOString()
  }
  return { clip, paired: pairs.size, missing, fallbacks }
}

/** Hips above the lowest foot or toes joint, model units. null = no legs */
function hipHeight(graph: RigGraph): number | null {
  const hips = graph.hips >= 0 ? graph.joints[graph.hips] : undefined
  const feet = graph.joints.filter((j) => !j.helper && (j.role === 'foot' || j.role === 'toes'))
  if (hips === undefined || feet.length === 0) return null
  const up = graph.axes.up
  const h = vDot(hips.position, up) - Math.min(...feet.map((j) => vDot(j.position, up)))
  return h > 1e-6 ? h : null
}

function hipHeightRatio(source: RigGraph, target: RigGraph): number | null {
  const s = hipHeight(source)
  const t = hipHeight(target)
  return s === null || t === null ? null : t / s
}
