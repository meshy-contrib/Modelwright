// Motion templates (动作模板): poses as functions of the cycle phase, written against the roles of a rig graph.
// A rotation is a swing: the joint's tip moves toward a body direction by so many degrees.

import type { Quat, Vec3 } from './math'
import { clamp, curve, m4Point, qConj, qDot, qFromAxisAngle, qMul, qNormalize, qRotate, vAdd, vCross, vDot, vLength, vNeg, vScale, vSub, vUnit } from './math'
import type { JointRole, JointSide, RigGraph, RigJoint } from './rigGraph'
import { jointsOf, sideVector } from './rigGraph'
import { accumulated, legChains, placeLeg, setWorldRotation, worldPosition } from './legs'
import type { LegChain, LegOptions } from './legs'

export type MotionTemplateId = 'idle' | 'walk' | 'run' | 'jump' | 'wave' | 'bow' | 'part'
export const MOTION_TEMPLATE_IDS: readonly MotionTemplateId[] = ['idle', 'walk', 'run', 'jump', 'wave', 'bow', 'part']

/** `rest`: laid on the bind pose. `natural`: a humanoid's arms hang at the sides first. */
export type MotionStance = 'rest' | 'natural'
export const MOTION_STANCES: readonly MotionStance[] = ['rest', 'natural']
export function defaultStance(graph: Pick<RigGraph, 'humanoid'>): MotionStance {
  return graph.humanoid ? 'natural' : 'rest'
}

/**
 * Template revisions. A recipe without the field is revision 1.
 *  2: idle and wave keep both feet in place, walk plants its feet, the wave starts from the hanging arm
 *  3: knees bend toward the body's front, the swinging foot stays within reach
 *  4: the pelvis comes down when the leading leg would be too short
 *  5: a walk the rig cannot do throws MotionInfeasibleError
 *  6: the soles of the mesh stay on or above the floor, the run is planted
 *  7: the wave turns the palm to the front
 */
const MOTION_REVISIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7]
export const MOTION_REVISION = 7
const PALM_FORWARD_REVISION = 7
const PALM_TWIST_MIN_DEG = 15
export const FEASIBLE_WALK_REVISION = 5
export const LEGACY_MOTION_REVISION = 1
export function isKnownRevision(revision: number): boolean {
  return MOTION_REVISIONS.includes(revision)
}
const REVISED_TEMPLATES: readonly MotionTemplateId[] = ['idle', 'walk', 'wave']
/** From here on the run uses the walk's planner with RUN_GAIT. */
export const PLANTED_RUN_REVISION = 6
function revisedIn(id: MotionTemplateId, revision: number): boolean {
  return revision >= 2 && (REVISED_TEMPLATES.includes(id) || (id === 'run' && revision >= PLANTED_RUN_REVISION))
}
export function newerFormulaFor(id: MotionTemplateId, revision: number): boolean {
  if (!isKnownRevision(revision) || revision >= MOTION_REVISION || !revisedIn(id, MOTION_REVISION)) return false
  return !(revision >= PALM_FORWARD_REVISION - 1 && id !== 'wave')
}

interface LegRules {
  soleContact: boolean
  bodyKneePlane: boolean
  swingReach: boolean
  landingReach: boolean
  palmForward: boolean
}
function legRules(revision: number): LegRules {
  return { bodyKneePlane: revision >= 3, swingReach: revision >= 3, landingReach: revision >= 4, soleContact: revision >= 6, palmForward: revision >= PALM_FORWARD_REVISION }
}
const chainOptions = (rules: LegRules): LegOptions => ({ bodyKneePlane: rules.bodyKneePlane })

export type PartTarget = 'arm' | 'leg' | 'head' | 'tail'
export const PART_TARGETS: readonly PartTarget[] = ['arm', 'leg', 'head', 'tail']

export interface MotionParams {
  /** A cycle lasts `duration / speed` seconds (0.5–2). */
  speed: number
  /** Scales leg and spine angles (0.2–2). */
  stride: number
  /** Scales the vertical travel (0–2). */
  bounce: number
  /** Scales arm swing, hip and shoulder twist and tail (0–2). */
  sway: number
  /** Constant forward lean of the torso, degrees (-20–40). */
  lean: number
  /** Waving hand, or the limb of the `part` template. */
  side: 'L' | 'R'
  part: PartTarget
}

export type MotionParamKey = 'speed' | 'stride' | 'bounce' | 'sway' | 'lean'
export const PARAM_RANGES: Record<MotionParamKey, { min: number; max: number; step: number }> = {
  speed: { min: 0.5, max: 2, step: 0.05 },
  stride: { min: 0.2, max: 2, step: 0.05 },
  bounce: { min: 0, max: 2, step: 0.05 },
  sway: { min: 0, max: 2, step: 0.05 },
  lean: { min: -20, max: 40, step: 1 }
}

export interface MotionTemplate {
  duration: number
  loop: boolean
  defaults: MotionParams
  uses: readonly (MotionParamKey | 'side' | 'part')[]
}

const BASE: MotionParams = { speed: 1, stride: 1, bounce: 1, sway: 1, lean: 0, side: 'R', part: 'arm' }

export const MOTION_TEMPLATES: Record<MotionTemplateId, MotionTemplate> = {
  idle: { duration: 3, loop: true, defaults: { ...BASE }, uses: ['speed', 'stride', 'sway', 'lean'] },
  walk: { duration: 1.1, loop: true, defaults: { ...BASE }, uses: ['speed', 'stride', 'bounce', 'sway', 'lean'] },
  run: { duration: 0.66, loop: true, defaults: { ...BASE, lean: 8 }, uses: ['speed', 'stride', 'bounce', 'sway', 'lean'] },
  jump: { duration: 1.2, loop: false, defaults: { ...BASE }, uses: ['speed', 'stride', 'bounce', 'sway'] },
  wave: { duration: 1.6, loop: true, defaults: { ...BASE }, uses: ['speed', 'stride', 'sway', 'side'] },
  bow: { duration: 2, loop: false, defaults: { ...BASE }, uses: ['speed', 'stride'] },
  part: { duration: 1.6, loop: true, defaults: { ...BASE }, uses: ['speed', 'sway', 'side', 'part'] }
}

export function normaliseParams(id: MotionTemplateId, partial: Partial<MotionParams> | undefined): MotionParams {
  const defaults = MOTION_TEMPLATES[id].defaults
  const pick = (key: MotionParamKey): number => {
    const value = partial?.[key]
    const range = PARAM_RANGES[key]
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, range.min, range.max) : defaults[key]
  }
  const part = PART_TARGETS.find((target) => target === partial?.part) ?? defaults.part
  return { speed: pick('speed'), stride: pick('stride'), bounce: pick('bounce'), sway: pick('sway'), lean: pick('lean'), side: partial?.side === 'L' ? 'L' : partial?.side === 'R' ? 'R' : defaults.side, part }
}

function clipDuration(id: MotionTemplateId, params: MotionParams): number {
  return MOTION_TEMPLATES[id].duration / Math.max(0.1, params.speed)
}

// pose

/** Rotation deltas in the rest world frame (null = unmoved) and the hips' world offset. */
export interface Pose {
  rotation: Array<Quat | null>
  offset: Vec3
}

const DEG = Math.PI / 180
const TAU = Math.PI * 2

class PoseBuilder {
  readonly rotation: Array<Quat | null>
  offset: Vec3 = [0, 0, 0]

  constructor(private readonly graph: RigGraph) {
    this.rotation = graph.joints.map(() => null)
  }

  private axisFor(joint: RigJoint, toward: Vec3): Vec3 | null {
    const own = vCross(joint.direction, toward)
    if (vLength(own) >= 0.25) return vUnit(own)
    const hanging = vCross(vNeg(this.graph.axes.up), toward)
    if (vLength(hanging) >= 0.25) return vUnit(hanging)
    const vertical = vCross(this.graph.axes.forward, toward)
    if (vLength(vertical) >= 0.25) return vUnit(vertical)
    return null
  }

  swing(joint: RigJoint, toward: Vec3, degrees: number): void {
    if (Math.abs(degrees) < 1e-6) return
    const axis = this.axisFor(joint, toward)
    if (axis === null) return
    this.add(joint.index, qFromAxisAngle(axis, degrees * DEG))
  }

  spin(joint: RigJoint, axis: Vec3, degrees: number): void {
    if (Math.abs(degrees) < 1e-6) return
    this.add(joint.index, qFromAxisAngle(axis, degrees * DEG))
  }

  move(offset: Vec3): void {
    this.offset = vAdd(this.offset, offset)
  }

  private add(index: number, q: Quat): void {
    const current = this.rotation[index]
    this.rotation[index] = current === null || current === undefined ? q : qNormalize(qMul(q, current))
  }
}

interface Body {
  g: RigGraph
  up: Vec3
  down: Vec3
  forward: Vec3
  back: Vec3
  height: number
  hips: RigJoint | null
  spine: RigJoint[]
  chest: RigJoint[]
  torso: RigJoint[]
  head: RigJoint[]
  upperLegs: RigJoint[]
  upperArms: RigJoint[]
  tails: RigJoint[]
  ears: RigJoint[]
  wings: RigJoint[]
  others: RigJoint[]
}

function body(g: RigGraph): Body {
  const spine = jointsOf(g, 'spine')
  const chest = jointsOf(g, 'chest')
  return {
    g,
    up: g.axes.up,
    down: vNeg(g.axes.up),
    forward: g.axes.forward,
    back: vNeg(g.axes.forward),
    height: g.height,
    hips: g.hips >= 0 ? (g.joints[g.hips] ?? null) : null,
    spine,
    chest,
    torso: [...spine, ...chest],
    head: jointsOf(g, 'head'),
    upperLegs: jointsOf(g, 'upperLeg'),
    upperArms: jointsOf(g, 'upperArm'),
    tails: jointsOf(g, 'tail'),
    ears: jointsOf(g, 'ear'),
    wings: jointsOf(g, 'wing'),
    others: jointsOf(g, 'other')
  }
}

function limb(g: RigGraph, from: RigJoint, role: JointRole): RigJoint | null {
  return jointsOf(g, role, from.side).find((j) => j.link === from.link) ?? null
}

/** Left 0, right π. The back pair of a quadruped is shifted by π (trot). */
function legPhase(g: RigGraph, leg: RigJoint): number {
  const side = leg.side === 'R' ? Math.PI : 0
  const back = g.legs >= 4 && leg.link % 2 === 1 ? Math.PI : 0
  return (side + back) % TAU
}

function armPhase(side: JointSide): number {
  return side === 'R' ? 0 : Math.PI
}

function leanTorso(b: PoseBuilder, body: Body, degrees: number): void {
  if (Math.abs(degrees) < 1e-6) return
  if (body.torso.length > 0) {
    const share = degrees / body.torso.length
    for (const j of body.torso) b.swing(j, body.forward, share)
  } else if (body.hips !== null) b.swing(body.hips, body.forward, degrees)
}

const GAIT = {
  walk: { thigh: 24, knee: 42, footLevel: 0.6, arm: 16, elbow: 14, elbowSwing: 10, shoulder: 2, spineYaw: 3, hipYaw: 4, hipRoll: 2, bob: -0.022, lateral: 0.01, lean: 0, headNod: 1.5, tail: 18, ear: 6, wing: 6, other: 10, legless: 6 },
  run: { thigh: 40, knee: 72, footLevel: 0.5, arm: 34, elbow: 62, elbowSwing: 12, shoulder: 4, spineYaw: 5, hipYaw: 6, hipRoll: 3, bob: 0.045, lateral: 0.006, lean: 6, headNod: 2, tail: 24, ear: 10, wing: 10, other: 16, legless: 10 }
} as const

function gaitPose(b: PoseBuilder, body: Body, p: MotionParams, t: number, kind: 'walk' | 'run'): void {
  const c = GAIT[kind]
  const { g, forward, back, up, height } = body
  const w = TAU * t
  for (const leg of body.upperLegs) {
    const phase = legPhase(g, leg)
    const thigh = c.thigh * p.stride * Math.sin(w + phase)
    const knee = c.knee * p.stride * Math.max(0, Math.cos(w + phase))
    b.swing(leg, forward, thigh)
    const lower = limb(g, leg, 'lowerLeg')
    if (lower !== null) b.swing(lower, back, knee)
    const foot = limb(g, leg, 'foot')
    if (foot !== null) b.swing(foot, forward, -c.footLevel * (thigh - knee))
  }
  for (const arm of body.upperArms) {
    const phase = armPhase(arm.side)
    const swing = Math.sin(w + phase)
    b.swing(arm, forward, c.arm * p.sway * swing)
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, (c.elbow + c.elbowSwing * Math.max(0, swing)) * p.sway)
    const shoulder = limb(g, arm, 'shoulder')
    if (shoulder !== null) b.swing(shoulder, forward, c.shoulder * p.sway * swing)
  }
  if (body.hips !== null) {
    b.spin(body.hips, up, -c.hipYaw * p.sway * Math.sin(w))
    b.spin(body.hips, forward, c.hipRoll * p.sway * Math.sin(w + Math.PI / 2))
    const legless = body.upperLegs.length === 0
    if (legless) {
      b.spin(body.hips, up, c.legless * p.sway * Math.sin(w))
      b.swing(body.hips, forward, 4 * p.stride * Math.sin(2 * w))
    }
    const bobShare = (1 - Math.cos(2 * w)) / 2
    const bob = (legless ? Math.abs(c.bob) * 1.5 : c.bob) * height * p.bounce * bobShare
    b.move(vScale(up, bob))
    b.move(vScale(g.axes.lateral, -c.lateral * height * p.sway * Math.cos(w)))
  }
  const twist = c.spineYaw * p.sway * Math.sin(w)
  for (const j of body.spine) b.spin(j, up, twist / Math.max(1, body.spine.length))
  for (const j of body.chest) b.spin(j, up, 0.6 * twist)
  leanTorso(b, body, p.lean + c.lean)
  for (const j of body.head) {
    b.spin(j, up, -0.5 * twist)
    b.swing(j, forward, c.headNod * Math.sin(2 * w))
  }
  body.tails.forEach((j, k) => b.spin(j, up, c.tail * p.sway * Math.sin(w + Math.PI / 2 - 0.7 * k)))
  body.ears.forEach((j, k) => b.swing(j, back, c.ear * Math.sin(2 * w + k)))
  body.wings.forEach((j, k) => b.swing(j, body.down, c.wing * Math.sin(2 * w + k)))
  body.others.forEach((j, k) => b.swing(j, forward, c.other * p.sway * Math.sin(w + (k * Math.PI) / 2)))
}

function idlePose(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const { g, forward, back, up, height } = body
  const w = TAU * t
  for (const j of body.spine) b.swing(j, forward, (1.2 * p.stride * Math.sin(w)) / Math.max(1, body.spine.length))
  for (const j of body.chest) b.swing(j, forward, 0.8 * p.stride * Math.sin(w))
  for (const j of body.head) {
    b.swing(j, forward, 1 * p.stride * Math.sin(w + 0.8))
    b.spin(j, up, 2.5 * p.sway * Math.sin(w + 2))
  }
  for (const arm of body.upperArms) {
    b.swing(arm, forward, 1.2 * p.sway * Math.sin(w + armPhase(arm.side)))
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, 6 + 1.5 * Math.sin(w))
  }
  if (body.hips !== null) {
    b.spin(body.hips, forward, 0.6 * p.sway * Math.sin(w))
    b.move(vScale(up, 0.004 * height * p.bounce * Math.sin(w)))
    if (body.upperLegs.length === 0) {
      b.spin(body.hips, up, 3 * p.sway * Math.sin(w))
      b.swing(body.hips, forward, 1.5 * p.stride * Math.sin(w + 1))
    }
  }
  leanTorso(b, body, p.lean)
  body.tails.forEach((j, k) => b.spin(j, up, 12 * p.sway * Math.sin(2 * w - 0.7 * k)))
  body.ears.forEach((j, k) => b.swing(j, back, 3 * Math.sin(2 * w + k)))
  body.wings.forEach((j, k) => b.swing(j, body.down, 4 * Math.sin(2 * w + k)))
  body.others.forEach((j, k) => b.swing(j, forward, 5 * p.sway * Math.sin(w + (k * Math.PI) / 2)))
}

const JUMP = {
  knee: curve([[0, 0], [0.3, 55], [0.45, 0], [0.6, 70], [0.75, 70], [0.88, 45], [1, 0]]),
  thigh: curve([[0, 0], [0.3, 30], [0.45, -12], [0.6, 40], [0.75, 40], [0.88, 25], [1, 0]]),
  spine: curve([[0, 0], [0.3, 18], [0.45, -6], [0.75, 0], [0.88, 12], [1, 0]]),
  arm: curve([[0, 0], [0.3, -38], [0.45, 75], [0.75, 75], [0.88, 15], [1, 0]]),
  elbow: curve([[0, 0], [0.3, 20], [0.45, 10], [0.75, 10], [1, 0]]),
  crouch: curve([[0, 0], [0.3, -0.09], [0.45, 0.02], [0.75, 0.02], [0.88, -0.06], [1, 0]]),
  tail: curve([[0, 0], [0.3, -10], [0.45, 20], [0.75, 20], [1, 0]])
}

function jumpPose(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const { g, forward, back, up, height } = body
  const knee = JUMP.knee(t) * p.stride
  const thigh = JUMP.thigh(t) * p.stride
  for (const leg of body.upperLegs) {
    b.swing(leg, forward, thigh)
    const lower = limb(g, leg, 'lowerLeg')
    if (lower !== null) b.swing(lower, back, knee)
    const foot = limb(g, leg, 'foot')
    if (foot !== null) b.swing(foot, forward, -0.5 * (thigh - knee))
  }
  for (const arm of body.upperArms) {
    b.swing(arm, forward, JUMP.arm(t) * p.sway)
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, JUMP.elbow(t) * p.sway)
  }
  leanTorso(b, body, JUMP.spine(t) * p.stride + p.lean)
  for (const j of body.head) b.swing(j, forward, -0.3 * JUMP.spine(t) * p.stride)
  if (body.hips !== null) {
    const flight = t > 0.45 && t < 0.75 ? Math.sin((Math.PI * (t - 0.45)) / 0.3) : 0
    const lift = JUMP.crouch(t) * p.stride * height + 0.28 * p.bounce * height * flight
    b.move(vScale(up, lift))
    if (body.upperLegs.length === 0) b.swing(body.hips, forward, 8 * p.stride * JUMP.spine(t) / 18)
  }
  body.tails.forEach((j) => b.swing(j, up, JUMP.tail(t) * p.sway))
  body.ears.forEach((j) => b.swing(j, up, 0.4 * JUMP.tail(t)))
  body.wings.forEach((j) => b.swing(j, up, 0.8 * JUMP.tail(t)))
  body.others.forEach((j, k) => b.swing(j, k % 2 === 0 ? forward : back, 0.3 * JUMP.arm(t) * p.sway))
}

function wavePose(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const { g, forward, up, height } = body
  const w = TAU * t
  const side = p.side
  const toward = sideVector(g, side)
  const waving = body.upperArms.filter((j) => j.side === side)
  const arms = waving.length > 0 ? waving : body.upperArms.slice(0, 1)
  for (const arm of arms) {
    b.swing(arm, toward, 80 * p.stride)
    b.swing(arm, forward, 10)
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, toward, 70 * p.stride + 20 * p.sway * Math.sin(2 * w))
    const hand = limb(g, arm, 'hand')
    if (hand !== null) b.swing(hand, toward, 10 * p.sway * Math.sin(2 * w + 0.5))
  }
  for (const arm of body.upperArms) {
    if (arms.includes(arm)) continue
    b.swing(arm, forward, 1.5 * p.sway * Math.sin(w))
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, 6)
  }
  for (const j of body.head) b.swing(j, toward, 4 * p.stride)
  for (const j of body.torso) b.swing(j, toward, 3 / Math.max(1, body.torso.length))
  if (body.hips !== null) {
    b.move(vScale(up, 0.003 * height * Math.sin(2 * w)))
    if (body.upperArms.length === 0) {
      b.swing(body.hips, toward, 10 * p.stride)
      b.spin(body.hips, up, 8 * p.sway * Math.sin(2 * w))
    }
  }
  body.tails.forEach((j, k) => b.spin(j, up, 20 * p.sway * Math.sin(2 * w - 0.7 * k)))
  body.ears.forEach((j, k) => b.swing(j, up, 5 * Math.sin(2 * w + k)))
  body.others.forEach((j, k) => b.swing(j, k % 2 === 0 ? toward : up, 8 * p.sway * Math.sin(2 * w + k)))
}

const BOW = curve([[0, 0], [0.3, 1], [0.6, 1], [1, 0]])

function bowPose(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const { g, forward, back, up, height } = body
  const c = BOW(t)
  leanTorso(b, body, 30 * p.stride * c)
  for (const j of body.head) b.swing(j, forward, 10 * p.stride * c)
  for (const arm of body.upperArms) b.swing(arm, back, 8 * c)
  if (body.hips !== null) {
    if (body.torso.length === 0 && body.upperLegs.length === 0) b.swing(body.hips, forward, 30 * p.stride * c)
    b.move(vScale(back, 0.04 * height * c))
    b.move(vScale(up, -0.01 * height * c))
  }
  body.tails.forEach((j) => b.swing(j, up, 10 * c))
  body.ears.forEach((j) => b.swing(j, forward, 6 * c))
  body.others.forEach((j) => b.swing(j, g.axes.up, -6 * c))
}

export function partJoints(graph: RigGraph, part: PartTarget, side: JointSide): RigJoint[] {
  switch (part) {
    case 'arm':
      return jointsOf(graph, 'upperArm').filter((j) => j.side === side)
    case 'leg':
      return jointsOf(graph, 'upperLeg').filter((j) => j.side === side)
    case 'head':
      return jointsOf(graph, 'head')
    case 'tail':
      return jointsOf(graph, 'tail')
  }
}

export function partTargetMissing(graph: RigGraph, template: MotionTemplateId, params: Pick<MotionParams, 'part' | 'side'>): boolean {
  return template === 'part' && partJoints(graph, params.part, params.side).length === 0
}

function partPose(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  idlePose(b, body, { ...p, stride: 1, sway: 1, bounce: 1 }, t)
  const { g, forward, back, up } = body
  const w = TAU * t
  const amplitude = 45 * p.sway
  if (amplitude < 1e-6) return
  const targets = partJoints(g, p.part, p.side)
  switch (p.part) {
    case 'arm':
      for (const arm of targets) {
        b.swing(arm, forward, amplitude * Math.sin(w))
        const lower = limb(g, arm, 'lowerArm')
        if (lower !== null) b.swing(lower, forward, (0.4 * amplitude * (1 + Math.sin(w))) / 2)
      }
      break
    case 'leg':
      for (const leg of targets) {
        const thigh = amplitude * Math.sin(w)
        b.swing(leg, forward, thigh)
        const lower = limb(g, leg, 'lowerLeg')
        if (lower !== null) b.swing(lower, back, 0.6 * amplitude * Math.max(0, Math.cos(w)))
        const foot = limb(g, leg, 'foot')
        if (foot !== null) b.swing(foot, forward, -0.5 * thigh)
      }
      break
    case 'head':
      for (const j of targets) {
        b.swing(j, forward, 0.3 * amplitude * Math.sin(w))
        b.spin(j, up, 0.6 * amplitude * Math.sin(2 * w))
      }
      break
    case 'tail':
      targets.forEach((j, k) => b.spin(j, up, amplitude * Math.sin(w - 0.7 * k)))
      break
  }
}

// revision 2

function idlePoseV2(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const before = b.offset
  idlePose(b, body, p, t)
  if (body.upperLegs.length > 0) b.offset = before
}

function wavePoseV2(b: PoseBuilder, body: Body, p: MotionParams, t: number): void {
  const { g, forward, up } = body
  const w = TAU * t
  const toward = sideVector(g, p.side)
  const waving = wavingArm(g, p.side)
  for (const arm of body.upperArms) {
    if (arm === waving) continue
    b.swing(arm, forward, 1.5 * p.sway * Math.sin(w))
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, 6)
  }
  if (waving !== null) {
    const hand = limb(g, waving, 'hand')
    if (hand !== null) b.swing(hand, toward, 10 * p.sway * Math.sin(2 * w + 0.5))
  }
  for (const j of body.head) b.swing(j, toward, 4 * p.stride)
  for (const j of body.torso) b.swing(j, toward, 3 / Math.max(1, body.torso.length))
  if (body.hips !== null && body.upperArms.length === 0) {
    b.swing(body.hips, toward, 10 * p.stride)
    b.spin(body.hips, up, 8 * p.sway * Math.sin(2 * w))
  }
  body.tails.forEach((j, k) => b.spin(j, up, 20 * p.sway * Math.sin(2 * w - 0.7 * k)))
  body.ears.forEach((j, k) => b.swing(j, up, 5 * Math.sin(2 * w + k)))
  body.others.forEach((j, k) => b.swing(j, k % 2 === 0 ? toward : up, 8 * p.sway * Math.sin(2 * w + k)))
}

function wavingArm(g: RigGraph, side: 'L' | 'R'): RigJoint | null {
  const arms = jointsOf(g, 'upperArm')
  return arms.find((j) => j.side === side) ?? arms[0] ?? null
}

/** Share of the raise on the shoulder joint. */
const WAVE_SHOULDER_SHARE = 0.2
/** Degrees at stride 1: raise from the hang, forward tilt, forearm fold. */
const WAVE_RAISE = 66
const WAVE_FORWARD = 10
const WAVE_FOLD = 85

/** Raises the arm to about 74° from hanging. */
function waveArmV2(g: RigGraph, rotation: Array<Quat | null>, p: MotionParams, t: number): void {
  const arm = wavingArm(g, p.side)
  if (arm === null) return
  const fore = limb(g, arm, 'lowerArm')
  const parent = arm.parent >= 0 ? g.joints[arm.parent] : undefined
  const shoulder = parent !== undefined && parent.role === 'shoulder' && !parent.helper ? parent : null
  const w = TAU * t
  const outward = sideVector(g, arm.side === 'C' ? p.side : arm.side)
  const hang = qRotate(accumulated(g, rotation, arm.index), arm.direction)
  const axis = vUnit(vCross(hang, outward)) ?? g.axes.forward
  const raise = WAVE_RAISE * p.stride * DEG
  const share = shoulder === null ? 0 : WAVE_SHOULDER_SHARE
  const oldArm = accumulated(g, rotation, arm.index)
  const oldFore = fore === null ? null : accumulated(g, rotation, fore.index)
  if (shoulder !== null) setWorldRotation(g, rotation, shoulder, qNormalize(qMul(qFromAxisAngle(axis, share * raise), accumulated(g, rotation, shoulder.index))))
  const lift = qFromAxisAngle(axis, raise)
  const raised = qRotate(lift, hang)
  const tiltAxis = vUnit(vCross(raised, g.axes.forward))
  const tilt = tiltAxis === null ? ([0, 0, 0, 1] as Quat) : qFromAxisAngle(tiltAxis, WAVE_FORWARD * DEG)
  const armWorld = qNormalize(qMul(tilt, qMul(lift, oldArm)))
  setWorldRotation(g, rotation, arm, armWorld)
  if (fore !== null && oldFore !== null) {
    const fold = qFromAxisAngle(axis, (WAVE_FOLD * p.stride + 20 * p.sway * Math.sin(2 * w)) * DEG)
    setWorldRotation(g, rotation, fore, qNormalize(qMul(tilt, qMul(lift, qMul(fold, oldFore)))))
  }
}

/** Keeps both ankles in place, lowers the pelvis where a straight leg cannot follow. Returns the offset used. */
function plantLegs(g: RigGraph, rotation: Array<Quat | null>, offset: Vec3, rules: LegRules): Vec3 {
  const legs = legChains(g, chainOptions(rules))
  if (legs.length === 0) return offset
  const hipsTurn = g.hips >= 0 ? accumulated(g, rotation, g.hips) : ([0, 0, 0, 1] as Quat)
  let used = offset
  for (let pass = 0; pass < 2; pass++) {
    let excess = 0
    for (const leg of legs) {
      const hip = worldPosition(g, rotation, used, leg.thigh.index)
      excess = Math.max(excess, vLength(vSub(leg.foot.position, hip)) - 0.9995 * (leg.l1 + leg.l2))
    }
    if (excess <= 0) break
    used = vSub(used, vScale(g.axes.up, excess))
  }
  for (const leg of legs) placeLeg(g, rotation, used, leg, leg.foot.position, [0, 0, 0, 1], null, hipsTurn)
  return used
}

function walkUpperV2(b: PoseBuilder, body: Body, p: MotionParams, t: number, kind: 'walk' | 'run' = 'walk'): void {
  const c = GAIT[kind]
  const { g, forward, back, up } = body
  // arms and hips reach their extremes at the heel strikes (t = 0 left, 0.5 right)
  const w = TAU * t + Math.PI / 2
  for (const arm of body.upperArms) {
    const swing = Math.sin(w + armPhase(arm.side))
    b.swing(arm, forward, c.arm * p.sway * swing)
    const lower = limb(g, arm, 'lowerArm')
    if (lower !== null) b.swing(lower, forward, (c.elbow + c.elbowSwing * Math.max(0, swing)) * p.sway)
    const shoulder = limb(g, arm, 'shoulder')
    if (shoulder !== null) b.swing(shoulder, forward, c.shoulder * p.sway * swing)
  }
  if (body.hips !== null) {
    b.spin(body.hips, up, -c.hipYaw * p.sway * Math.sin(w))
    b.spin(body.hips, forward, c.hipRoll * p.sway * Math.sin(w + Math.PI / 2))
  }
  const twist = c.spineYaw * p.sway * Math.sin(w)
  for (const j of body.spine) b.spin(j, up, twist / Math.max(1, body.spine.length))
  for (const j of body.chest) b.spin(j, up, 0.6 * twist)
  leanTorso(b, body, p.lean + c.lean)
  for (const j of body.head) {
    b.spin(j, up, -0.5 * twist)
    b.swing(j, forward, c.headNod * Math.sin(2 * w))
  }
  body.tails.forEach((j, k) => b.spin(j, up, c.tail * p.sway * Math.sin(w + Math.PI / 2 - 0.7 * k)))
  body.ears.forEach((j, k) => b.swing(j, back, c.ear * Math.sin(2 * w + k)))
  body.wings.forEach((j, k) => b.swing(j, body.down, c.wing * Math.sin(2 * w + k)))
  body.others.forEach((j, k) => b.swing(j, forward, c.other * p.sway * Math.sin(w + (k * Math.PI) / 2)))
}

/** Walk timing in fractions of a cycle from this foot's heel strike. */
const STEP_WALK = {
  /** Toe off. */
  stance: 0.62,
  /** End of the heel rocker. */
  flat: 0.08,
  /** From here the foot rolls over the ball. */
  heelOff: 0.36,
  /** Ankle under the hip. */
  mid: 0.3,
  /** Degrees: toe up at heel strike, heel up at toe off. */
  heelStrike: 8,
  toeOff: 30
} as const

/** Times are fractions of a cycle from this foot's strike, pitches are degrees, lengths are hip heights. */
interface Gait {
  kind: 'walk' | 'run'
  stance: number
  flat: number
  heelOff: number
  mid: number
  heelStrike: number
  toeOff: number
  /** Step length at stride 1. */
  stepShare: number
  lift: number
  bob: number
  /** Pelvis shift over the bearing foot at sway 1. */
  lateral: number
  kneeFrom: number
  kneeToeOff: number
  kneePeak: number
  kneePeakAt: number
  /** Least bend of a bearing knee in radians. 0 = straight, 0.99 of the leg length. */
  bearingBend: number
}

/** Minimum jerk: no speed and no acceleration at both ends. */
const minJerk = (s: number): number => s * s * s * (10 - 15 * s + 6 * s * s)
const smooth = (s: number): number => s * s * (3 - 2 * s)

interface Stepper {
  legs: LegChain[]
  up: Vec3
  forward: Vec3
  step: number
  feet: Array<{ leg: LegChain; ankle: Vec3; heel: Vec3; ball: Vec3; inward: Vec3; sole: FootSole | null }>
  hipHeight: number
  pitchAxis: Vec3
  gait: Gait
}

/** Sole points relative to the rest ankle and toes joint, and the floor height they stand on. */
interface FootSole {
  points: Array<{ fromAnkle: Vec3; toesJoint: Vec3 | null; fromToes: Vec3 | null; share: number }>
  ground: number
}
function footSole(g: RigGraph, leg: LegChain): FootSole | null {
  const spec = (g.soles ?? []).find((s) => s.foot === leg.foot.index)
  if (spec === undefined || spec.points.length === 0) return null
  const toes = spec.toes === null ? null : g.joints[spec.toes]!
  const up = g.axes.up
  return {
    points: spec.points.map((p) => ({
      fromAnkle: vSub(p.at, leg.foot.position),
      toesJoint: toes === null ? null : vSub(toes.position, leg.foot.position),
      fromToes: toes === null ? null : vSub(p.at, toes.position),
      share: toes === null ? 0 : clamp(p.toes, 0, 1)
    })),
    ground: Math.min(...spec.points.map((p) => vDot(p.at, up)))
  }
}
function bothSoles(g: RigGraph, legs: readonly LegChain[]): FootSole[] | null {
  const soles = legs.map((leg) => footSole(g, leg))
  if (soles.length !== 2 || soles.some((sole) => sole === null)) return null
  const floor = Math.min(...soles.map((sole) => sole!.ground))
  return soles.map((sole) => ({ ...sole!, ground: floor }))
}

function stepper(g: RigGraph, p: MotionParams, options: LegOptions = {}, soles = false, gait: Gait = WALK_GAIT): Stepper | null {
  const legs = legChains(g, options)
  if (legs.length !== 2 || legs[0]!.side === legs[1]!.side) return null
  const up = g.axes.up
  const forward = g.axes.forward
  const flat = (v: Vec3): Vec3 => vSub(v, vScale(up, vDot(v, up)))
  const ballOf = (leg: LegChain): Vec3 => {
    if (leg.toes !== null && vLength(vSub(leg.toes.position, leg.foot.position)) > 1e-6) return leg.toes.position
    return vAdd(leg.foot.position, vScale(vUnit(flat(leg.foot.direction)) ?? forward, Math.max(leg.foot.length, 0.25 * leg.l2)))
  }
  const footLength = Math.max(...legs.map((leg) => vLength(flat(vSub(ballOf(leg), leg.foot.position)))), 1e-4)
  // ball joint about 0.15 ankle-to-ball lengths above the sole, as on a human foot
  const ballHeight = Math.max(...legs.map((leg) => vLength(vSub(ballOf(leg), leg.foot.position))), 1e-4) * 0.15
  const ground = Math.min(...legs.map((leg) => vDot(ballOf(leg), up))) - ballHeight
  const onGround = (v: Vec3): Vec3 => vAdd(flat(v), vScale(up, ground))
  const centre = vScale(vAdd(legs[0]!.thigh.position, legs[1]!.thigh.position), 0.5)
  const hipHeight = Math.max(1e-4, vDot(centre, up) - ground)
  const feet = legs.map((leg) => {
    const ankle = leg.foot.position
    const lateral = vSub(flat(ankle), flat(centre))
    const across = vSub(lateral, vScale(forward, vDot(lateral, forward)))
    return {
      leg,
      ankle,
      heel: vAdd(onGround(ankle), vScale(forward, -0.25 * footLength)),
      ball: ballOf(leg),
      // feet closer to the line than in an A-pose
      inward: vScale(across, -0.35)
    }
  })
  const pitchAxis = vUnit(vCross(forward, vNeg(up))) ?? g.axes.lateral
  const both = soles ? bothSoles(g, feet.map((foot) => foot.leg)) : null
  return { legs, up, forward, step: gait.stepShare * hipHeight * p.stride, feet: feet.map((foot, k) => ({ ...foot, sole: both === null ? null : both[k]! })), hipHeight, pitchAxis, gait }
}

/** Heel-up pitch added between heel off and toe off (revision 3). */
interface FootV3 {
  rollExtra: (x: number) => number
}
const UNROLLED: FootV3 = { rollExtra: () => 0 }
/** Swing progress 0 → 1. LAUNCH is the push at the start: 0 = minimum jerk, up to 5 without overshoot. */
const LAUNCH = 3
const launch = (s: number): number => s * s * (LAUNCH + s * (10 - 3 * LAUNCH + s * (3 * LAUNCH - 15 + s * (6 - LAUNCH))))
/** Ankle (model frame) and pitch (radians, + = heel up) at `u`, the cycle fraction from heel strike. */
function footAt(st: Stepper, foot: Stepper['feet'][number], u: number, v3?: FootV3): { ankle: Vec3; pitch: number } {
  return onSole(st, foot, u, footPlan(st, foot, u, v3))
}

/** Raises the foot until its sole points clear the floor. The toes stay level from heel off on. */
function onSole(st: Stepper, foot: Stepper['feet'][number], u: number, where: { ankle: Vec3; pitch: number }): { ankle: Vec3; pitch: number } {
  const sole = foot.sole
  if (sole === null) return where
  const turn = qFromAxisAngle(st.pitchAxis, where.pitch)
  const toesLevel = u >= st.gait.heelOff
  let low = Infinity
  for (const point of sole.points) {
    let at = vAdd(where.ankle, qRotate(turn, point.fromAnkle))
    if (point.share > 0 && point.toesJoint !== null && point.fromToes !== null) {
      const joint = vAdd(where.ankle, qRotate(turn, point.toesJoint))
      const onToes = vAdd(joint, toesLevel ? point.fromToes : qRotate(turn, point.fromToes))
      at = vAdd(vScale(at, 1 - point.share), vScale(onToes, point.share))
    }
    low = Math.min(low, vDot(at, st.up))
  }
  const under = sole.ground - low
  return under > 0 ? { ankle: vAdd(where.ankle, vScale(st.up, under)), pitch: where.pitch } : where
}

function footPlan(st: Stepper, foot: Stepper['feet'][number], u: number, v3?: FootV3): { ankle: Vec3; pitch: number } {
  const STEP = st.gait
  const stride = 2 * st.step
  const travel = (x: number): Vec3 => vScale(st.forward, stride * (STEP.mid - x))
  const pivoted = (pivot: Vec3, restPivot: Vec3, pitch: number): Vec3 => vAdd(pivot, qRotate(qFromAxisAngle(st.pitchAxis, pitch), vSub(foot.ankle, restPivot)))
  const stance = (x: number): { ankle: Vec3; pitch: number } => {
    const move = vAdd(travel(x), foot.inward)
    if (x < STEP.flat) {
      const pitch = -STEP.heelStrike * DEG * (1 - smooth(x / STEP.flat))
      return { ankle: pivoted(vAdd(foot.heel, move), foot.heel, pitch), pitch }
    }
    if (x < STEP.heelOff) return { ankle: vAdd(foot.ankle, move), pitch: 0 }
    const rolled = STEP.toeOff * DEG * smooth((x - STEP.heelOff) / (STEP.stance - STEP.heelOff))
    const pitch = v3 === undefined ? rolled : rolled + v3.rollExtra(x)
    return { ankle: pivoted(vAdd(foot.ball, move), foot.ball, pitch), pitch }
  }
  if (u < STEP.stance) return stance(u)
  // swing, in world space (the body travels `stride` a cycle)
  const s = (u - STEP.stance) / (1 - STEP.stance)
  const from = onSole(st, foot, STEP.stance, stance(STEP.stance))
  const to = onSole(st, foot, 0, stance(0))
  const worldFrom = vAdd(from.ankle, vScale(st.forward, stride * STEP.stance))
  const worldTo = vAdd(to.ankle, vScale(st.forward, stride))
  const m = v3 === undefined ? minJerk(s) : launch(s)
  const world = vAdd(worldFrom, vScale(vSub(worldTo, worldFrom), m))
  const along = vSub(world, vScale(st.forward, stride * u))
  // the lift peaks early to clear the toes, the ankle is level by 40 % and turns toe-up for the landing
  const height = vDot(from.ankle, st.up) + (vDot(to.ankle, st.up) - vDot(from.ankle, st.up)) * m + STEP.lift * st.hipHeight * Math.sin(Math.PI * Math.pow(s, 0.75))
  const ankle = vAdd(vSub(along, vScale(st.up, vDot(along, st.up))), vScale(st.up, height))
  const pitch = from.pitch * (1 - smooth(Math.min(1, s / 0.4))) + to.pitch * smooth(Math.max(0, (s - 0.5) / 0.5))
  return { ankle, pitch }
}

/** Pelvis offsets along up over one cycle (model units): a gentle bob, lowered where a bearing leg would not reach.
 *  With `lateSwing` the swinging leg counts too once its foot is ahead of the hip. */
function pelvisHeights(g: RigGraph, st: Stepper, p: MotionParams, rotations: (t: number) => Array<Quat | null>, lateralAt: (t: number) => Vec3, lateSwing = false): number[] {
  const N = 64
  const STEP = st.gait
  const bob = STEP.bob * st.hipHeight * p.bounce
  const maxReach = (leg: LegChain): number => (STEP.bearingBend > 0 ? reachBent(leg, STEP.bearingBend) : 0.99 * (leg.l1 + leg.l2))
  const limit: number[] = []
  const wish: number[] = []
  for (let k = 0; k < N; k++) {
    const t = k / N
    const rot = rotations(t)
    let ceiling = Infinity
    for (const foot of st.feet) {
      const u = (t + (foot.leg.side === 'R' ? 0.5 : 0)) % 1
      const swinging = u >= STEP.stance
      if (swinging && !lateSwing) continue
      const at = swinging ? footAt(st, foot, u, UNROLLED) : footAt(st, foot, u)
      const hip = worldPosition(g, rot, lateralAt(t), foot.leg.thigh.index)
      const d = vSub(at.ankle, hip)
      if (swinging && vDot(d, st.forward) <= 0) continue
      const vertical = vDot(d, st.up)
      const across = vLength(vSub(d, vScale(st.up, vertical)))
      const L = swinging ? reachBent(foot.leg, kneeFloor(STEP, u)) : maxReach(foot.leg)
      if (across >= L) {
        // out of reach at any height, footReach pulls the foot in
        if (!swinging) ceiling = Math.min(ceiling, -1)
        continue
      }
      // |hip + y·up − ankle| ≤ L
      ceiling = Math.min(ceiling, vertical + Math.sqrt(L * L - across * across))
    }
    limit.push(ceiling)
    // the walk is lowest at double support, the jog at mid-stance
    if (STEP.kind === 'walk') wish.push(-bob * (1 - Math.cos(4 * Math.PI * (t - STEP.mid))) / 2)
    else wish.push(-bob * (1 + Math.cos(4 * Math.PI * (t - STEP.mid))) / 2)
  }
  // smooth and clamp in turns
  const margin = 0.0005 * st.hipHeight
  let y = wish.map((v, k) => Math.min(v, limit[k]! - margin))
  const kernel = [1, 4, 6, 4, 1]
  for (let pass = 0; pass < 24; pass++) {
    y = y.map((_, k) => kernel.reduce((s, w, i) => s + w * y[(k + i - 2 + N) % N]!, 0) / 16)
    y = y.map((v, k) => Math.min(v, limit[k]! - margin))
  }
  return y
}

interface SampleScope {
  walk?: { stepper: Stepper | null; heights?: number[]; reach?: FootReach[] }
}

function heightAt(heights: readonly number[], t: number): number {
  const at = (((t % 1) + 1) % 1) * heights.length
  const k = Math.floor(at)
  const f = at - k
  return heights[k % heights.length]! * (1 - f) + heights[(k + 1) % heights.length]! * f
}

/** Least knee bend (radians) over the cycle: 0 while the leg bears weight, KNEE_FLOOR_TOE_OFF at toe off,
 *  KNEE_FLOOR_PEAK at 0.3 of the swing. */
const KNEE_FLOOR_FROM = 0.5
const KNEE_FLOOR_TOE_OFF = 20 * DEG
const KNEE_FLOOR_PEAK = 40 * DEG
const KNEE_FLOOR_PEAK_AT = STEP_WALK.stance + 0.3 * (1 - STEP_WALK.stance)

const WALK_GAIT: Gait = {
  kind: 'walk',
  ...STEP_WALK,
  stepShare: 0.7,
  lift: 0.06,
  bob: 0.025,
  lateral: 0.012,
  kneeFrom: KNEE_FLOOR_FROM,
  kneeToeOff: KNEE_FLOOR_TOE_OFF,
  kneePeak: KNEE_FLOOR_PEAK,
  kneePeakAt: KNEE_FLOOR_PEAK_AT,
  bearingBend: 0
}
/** Jog with two flights a cycle, about 2.3 m/s on a 1.75 m character at default speed. */
const RUN_GAIT: Gait = {
  kind: 'run',
  stance: 0.36,
  flat: 0.05,
  heelOff: 0.2,
  mid: 0.15,
  heelStrike: 3,
  toeOff: 25,
  stepShare: 0.85,
  lift: 0.14,
  bob: 0.04,
  lateral: 0.006,
  kneeFrom: 0.2,
  kneeToeOff: 25 * DEG,
  kneePeak: 95 * DEG,
  kneePeakAt: 0.36 + 0.35 * (1 - 0.36),
  bearingBend: 20 * DEG
}
const gaitOf = (id: MotionTemplateId): Gait => (id === 'run' ? RUN_GAIT : WALK_GAIT)

function kneeFloor(gait: Gait, u: number, toeOff = gait.kneeToeOff): number {
  if (u <= gait.kneeFrom) return 0
  if (u <= gait.stance) return gait.kneeToeOff * smooth((u - gait.kneeFrom) / (gait.stance - gait.kneeFrom))
  if (u <= gait.kneePeakAt) return toeOff + (gait.kneePeak - toeOff) * smooth((u - gait.stance) / (gait.kneePeakAt - gait.stance))
  return gait.kneePeak * (1 - smooth(clamp((u - gait.kneePeakAt) / (1 - gait.kneePeakAt), 0, 1)))
}
const reachBent = (leg: LegChain, bend: number): number => Math.sqrt(leg.l1 * leg.l1 + leg.l2 * leg.l2 + 2 * leg.l1 * leg.l2 * Math.cos(bend))
const bendOf = (leg: LegChain, d: number): number => Math.acos(clamp((d * d - leg.l1 * leg.l1 - leg.l2 * leg.l2) / (2 * leg.l1 * leg.l2), -1, 1))

/** Keeps a leg at least `kneeFloor` bent. While the foot rolls, the heel comes up further about the ball joint.
 *  In the swing the ankle is raised toward the hip and then pulled in. */
interface FootReach {
  roll: number[]
  raise: number[]
  pull: number[]
}
const ROLL_SAMPLES = 32
const SWING_SAMPLES = 48
/** Most heel-up pitch that `footReach` adds while the foot rolls. */
const ROLL_EXTRA_MAX = 15 * DEG
function tableAt(table: readonly number[], s: number): number {
  const n = table.length - 1
  const at = clamp(s, 0, 1) * n
  const k = Math.min(n - 1, Math.floor(at))
  const f = at - k
  return table[k]! * (1 - f) + table[k + 1]! * f
}
/** Smooth curve at or above `need`: dilation, three binomial passes, clamp. Fixed ends keep their value. */
function envelope(need: number[], fixedStart: boolean, fixedEnd: boolean): number[] {
  if (need.every((v) => v === 0)) return need
  const n = need.length - 1
  const W = 6
  const reachOf = (k: number): number => Math.min(W, fixedStart ? k : W, fixedEnd ? n - k : W)
  let y = need.map((_, k) => {
    const w = reachOf(k)
    let m = 0
    for (let i = Math.max(0, k - w); i <= Math.min(n, k + w); i++) m = Math.max(m, need[i]!)
    return m
  })
  const at = (v: number[], i: number): number => (i < 0 ? (fixedStart ? 0 : v[0]!) : i > n ? (fixedEnd ? 0 : v[n]!) : v[i]!)
  const kernel = [1, 4, 6, 4, 1]
  for (let pass = 0; pass < 3; pass++) {
    const prev = y
    y = prev.map((_, k) => kernel.reduce((sum, w, i) => sum + w * at(prev, k + i - 2), 0) / 16)
  }
  y = y.map((v, k) => Math.max(v, need[k]!))
  if (fixedStart) y[0] = need[0]!
  if (fixedEnd) y[n] = need[n]!
  return y
}
function footReach(g: RigGraph, st: Stepper, foot: Stepper['feet'][number], rotationsAt: (t: number) => Array<Quat | null>, lateralAt: (t: number) => Vec3, heights: readonly number[]): FootReach {
  const leg = foot.leg
  const phaseOf = (u: number): number => (((u - (leg.side === 'R' ? 0.5 : 0)) % 1) + 1) % 1
  const hipAt = (u: number): Vec3 => {
    const t = phaseOf(u)
    return worldPosition(g, rotationsAt(t), vAdd(lateralAt(t), vScale(st.up, heightAt(heights, t))), leg.thigh.index)
  }
  const STEP = st.gait
  const rollSpan = STEP.stance - STEP.heelOff
  const needRoll: number[] = []
  for (let k = 0; k <= ROLL_SAMPLES; k++) {
    const x = STEP.heelOff + (k / ROLL_SAMPLES) * rollSpan
    const hip = hipAt(x)
    const most = reachBent(leg, kneeFloor(STEP, x))
    const far = (extra: number): number => vLength(vSub(footAt(st, foot, x, { rollExtra: () => extra }).ankle, hip))
    if (k === 0 || far(0) <= most) needRoll.push(0)
    else if (far(ROLL_EXTRA_MAX) > most) needRoll.push(ROLL_EXTRA_MAX)
    else {
      let lo = 0
      let hi = ROLL_EXTRA_MAX
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2
        if (far(mid) > most) lo = mid
        else hi = mid
      }
      needRoll.push(hi)
    }
  }
  const roll = envelope(needRoll, true, false).map((v) => Math.min(v, ROLL_EXTRA_MAX))
  const v3: FootV3 = { rollExtra: (x) => (x <= STEP.heelOff ? 0 : tableAt(roll, (x - STEP.heelOff) / rollSpan)) }
  // swing: raise first, pull in what is left. The knee floor starts from the bend at toe off
  const toeOffBend = Math.min(STEP.kneeToeOff, bendOf(leg, vLength(vSub(footAt(st, foot, STEP.stance, v3).ankle, hipAt(STEP.stance)))))
  const needRaise: number[] = []
  const needPull: number[] = []
  for (let k = 0; k <= SWING_SAMPLES; k++) {
    const s = k / SWING_SAMPLES
    const u = STEP.stance + s * (1 - STEP.stance)
    const hip = hipAt(u)
    const d = vSub(footAt(st, foot, u, v3).ankle, hip)
    const most = reachBent(leg, kneeFloor(STEP, u, toeOffBend))
    const below = -vDot(d, st.up)
    const across = vLength(vSub(d, vScale(st.up, vDot(d, st.up))))
    if (k === 0 || k === SWING_SAMPLES || vLength(d) <= most) {
      needRaise.push(0)
      needPull.push(0)
      continue
    }
    const keep = Math.min(across, 0.95 * most)
    needPull.push(across - keep)
    needRaise.push(Math.max(0, below - Math.sqrt(most * most - keep * keep)))
  }
  return { roll, raise: envelope(needRaise, true, true), pull: envelope(needPull, true, true) }
}

function walkLateral(g: RigGraph, st: Stepper, p: MotionParams): (x: number) => Vec3 {
  return (x) => vScale(sideVector(g, 'L'), st.gait.lateral * st.hipHeight * p.sway * Math.cos(TAU * (x - st.gait.mid)))
}

/** `reach`: largest horizontal hip–ankle distance of a bearing leg over its length. `drop`: deepest pelvis offset in
 *  hip heights. Null where the walk places no legs. */
export interface WalkDemand {
  reach: number
  drop: number
}
function walkDemand(graph: RigGraph, params: MotionParams, stance: MotionStance, revision: number, id: 'walk' | 'run' = 'walk'): WalkDemand | null {
  if (revision < 2 || !isKnownRevision(revision) || !graph.humanoid || !revisedIn(id, revision)) return null
  const rules = legRules(revision)
  const gait = gaitOf(id)
  const st = stepper(graph, params, chainOptions(rules), rules.soleContact, gait)
  if (st === null) return null
  const rotationsAt = (x: number): Array<Quat | null> => {
    const b = new PoseBuilder(graph)
    walkUpperV2(b, body(graph), params, x, gait.kind)
    return withStance(graph, b.rotation, stance, id)
  }
  const lateralAt = walkLateral(graph, st, params)
  const heights = pelvisHeights(graph, st, params, rotationsAt, lateralAt, rules.landingReach)
  let reach = 0
  for (let k = 0; k < heights.length; k++) {
    const t = k / heights.length
    const rot = rotationsAt(t)
    const offset = vAdd(lateralAt(t), vScale(st.up, heights[k]!))
    for (const foot of st.feet) {
      const u = (t + (foot.leg.side === 'R' ? 0.5 : 0)) % 1
      if (u >= gait.stance) continue
      const d = vSub(footAt(st, foot, u).ankle, worldPosition(graph, rot, offset, foot.leg.thigh.index))
      const across = vLength(vSub(d, vScale(st.up, vDot(d, st.up))))
      const full = foot.leg.l1 + foot.leg.l2
      reach = Math.max(reach, across / full)
    }
  }
  return { reach, drop: Math.max(0, -Math.min(...heights)) / st.hipHeight }
}

/** Reach in leg lengths, drop in hip heights. A deeper drop is a lunge. */
const WALK_REACH_MAX = 0.99
const WALK_DROP_MAX = 0.18
export type WalkInfeasibility = 'reach' | 'crouch'
export type WalkFeasibility = { ok: true; demand: WalkDemand | null } | { ok: false; reason: WalkInfeasibility; demand: WalkDemand }
export function walkFeasibility(graph: RigGraph, params: MotionParams, stance: MotionStance, revision: number, id: 'walk' | 'run' = 'walk'): WalkFeasibility {
  const demand = walkDemand(graph, params, stance, revision, id)
  if (demand === null) return { ok: true, demand: null }
  if (demand.reach >= WALK_REACH_MAX) return { ok: false, reason: 'reach', demand }
  if (demand.drop > WALK_DROP_MAX) return { ok: false, reason: 'crouch', demand }
  return { ok: true, demand }
}

export function walkStrideRange(graph: RigGraph, params: MotionParams, stance: MotionStance, revision: number, id: 'walk' | 'run' = 'walk'): { max: number | null } | null {
  const range = PARAM_RANGES.stride
  const steps = Math.round((range.max - range.min) / range.step)
  let max: number | null = null
  for (let k = 0; k <= steps; k++) {
    const stride = Math.round((range.min + k * range.step) * 1000) / 1000
    const f = walkFeasibility(graph, { ...params, stride }, stance, revision, id)
    if (f.demand === null) return null
    if (!f.ok) break
    max = stride
  }
  return { max }
}

/** `limit` = largest stride that works, null for none. */
export class MotionInfeasibleError extends Error {
  constructor(
    readonly reason: WalkInfeasibility,
    readonly stride: number,
    readonly limit: number | null,
    readonly template: 'walk' | 'run' = 'walk'
  ) {
    super(`this rig cannot ${template} stride ${stride} (${reason === 'reach' ? 'a bearing foothold is past the leg' : 'the pelvis would have to drop into a lunge'}); strides that work: ${limit === null ? 'none' : `up to ${limit}`}`)
    this.name = 'MotionInfeasibleError'
  }
}

function walkLegsV2(g: RigGraph, rotation: Array<Quat | null>, p: MotionParams, t: number, rotationsAt: (t: number) => Array<Quat | null>, scope: SampleScope, rules: LegRules, gait: Gait = WALK_GAIT): Vec3 | null {
  const walk = scope.walk ?? (scope.walk = { stepper: stepper(g, p, chainOptions(rules), rules.soleContact, gait) })
  const st = walk.stepper
  if (st === null) return null
  const lateralAt = walkLateral(g, st, p)
  const heights = walk.heights ?? (walk.heights = pelvisHeights(g, st, p, rotationsAt, lateralAt, rules.landingReach))
  const height = heightAt(heights, t)
  const offset = vAdd(lateralAt(t), vScale(st.up, height))
  const hipsTurn = g.hips >= 0 ? accumulated(g, rotation, g.hips) : ([0, 0, 0, 1] as Quat)
  const reach = rules.swingReach ? (walk.reach ?? (walk.reach = st.feet.map((foot) => footReach(g, st, foot, rotationsAt, lateralAt, heights)))) : null
  st.feet.forEach((foot, index) => {
    const u = ((t + (foot.leg.side === 'R' ? 0.5 : 0)) % 1 + 1) % 1
    const plan = reach === null ? null : reach[index]!
    const G = st.gait
    const where = plan === null ? footAt(st, foot, u) : footAt(st, foot, u, { rollExtra: (x) => (x <= G.heelOff ? 0 : tableAt(plan.roll, (x - G.heelOff) / (G.stance - G.heelOff))) })
    if (plan !== null && u > G.stance) {
      const s = (u - G.stance) / (1 - G.stance)
      const raise = tableAt(plan.raise, s)
      const pull = tableAt(plan.pull, s)
      let ankle = vAdd(where.ankle, vScale(st.up, raise))
      if (pull > 0) {
        const hip = worldPosition(g, rotation, offset, foot.leg.thigh.index)
        const toward = vSub(hip, ankle)
        const flat = vUnit(vSub(toward, vScale(st.up, vDot(toward, st.up))))
        if (flat !== null) ankle = vAdd(ankle, vScale(flat, pull))
      }
      where.ankle = ankle
    }
    const turn = qFromAxisAngle(st.pitchAxis, where.pitch)
    const toes: Quat | null = u >= G.heelOff ? [0, 0, 0, 1] : null
    placeLeg(g, rotation, offset, foot.leg, where.ankle, turn, toes, hipsTurn)
  })
  return offset
}

// stance

/** Outward and forward offset of the hanging arm, as fractions of straight down. */
const HANG_OUT = 0.14
const HANG_FORWARD = 0.05
/** Elbow bend in the natural stance, degrees. */
const ELBOW_EASE = 10

/** World deltas from the bind pose to hanging arms. All null when the rig is not a humanoid. */
function naturalStance(graph: RigGraph): Array<Quat | null> {
  const base: Array<Quat | null> = graph.joints.map(() => null)
  if (!graph.humanoid) return base
  const down = vNeg(graph.axes.up)
  for (const arm of jointsOf(graph, 'upperArm')) {
    const target = vUnit(vAdd(vAdd(down, vScale(sideVector(graph, arm.side), HANG_OUT)), vScale(graph.axes.forward, HANG_FORWARD)))
    const dir = vUnit(arm.direction)
    if (target === null || dir === null) continue
    const dot = clamp(dir[0] * target[0] + dir[1] * target[1] + dir[2] * target[2], -1, 1)
    const angle = Math.acos(dot)
    if (angle < 2 * DEG) continue
    const axis = vUnit(vCross(dir, target)) ?? graph.axes.forward
    base[arm.index] = qFromAxisAngle(axis, angle)
    const lower = limb(graph, arm, 'lowerArm')
    if (lower !== null) {
      const own = vCross(lower.direction, graph.axes.forward)
      const hanging = vCross(down, graph.axes.forward)
      const bendAxis = vLength(own) >= 0.25 ? vUnit(own) : vLength(hanging) >= 0.25 ? vUnit(hanging) : null
      if (bendAxis !== null) base[lower.index] = qFromAxisAngle(bendAxis, ELBOW_EASE * DEG)
    }
  }
  return base
}

function poseIn(scope: SampleScope, graph: RigGraph, id: MotionTemplateId, params: MotionParams, t: number, stance: MotionStance, revision: number): Pose {
  if (!isKnownRevision(revision)) throw new Error(`motion template revision ${revision} is not known to this build`)
  if (revisedIn(id, revision) && graph.humanoid) return poseAtV2(graph, id, params, t, stance, scope, legRules(revision))
  return poseAtV1(graph, id, params, t, stance)
}

function poseAtV2(graph: RigGraph, id: MotionTemplateId, params: MotionParams, t: number, stance: MotionStance, scope: SampleScope, rules: LegRules): Pose {
  const phase = ((t % 1) + 1) % 1
  const build = (x: number): { rotation: Array<Quat | null>; offset: Vec3 } => {
    const b = new PoseBuilder(graph)
    const bd = body(graph)
    if (id === 'idle') idlePoseV2(b, bd, params, x)
    else if (id === 'wave') wavePoseV2(b, bd, params, x)
    else walkUpperV2(b, bd, params, x, id === 'run' ? 'run' : 'walk')
    const rotation = withStance(graph, b.rotation, stance, id)
    return { rotation, offset: b.offset }
  }
  const { rotation, offset } = build(phase)
  if (id === 'walk' || id === 'run') {
    const walked = walkLegsV2(graph, rotation, params, phase, (x) => build(x).rotation, scope, rules, gaitOf(id))
    if (walked === null) return poseAtV1(graph, id, params, t, stance)
    return { rotation, offset: walked }
  }
  if (id === 'wave') {
    waveArmV2(graph, rotation, params, phase)
    if (rules.palmForward) {
      const palm = palmTwistOf(graph, params, stance)
      if (palm.applied) twistPalm(graph, rotation, palm)
    }
  }
  return { rotation, offset: plantLegs(graph, rotation, offset, rules) }
}

// wave palm (revision 7)

export type PalmReason = 'small' | 'no-arm' | 'no-front' | 'no-fingers' | 'degenerate' | 'uncertain' | 'unstable'
export type PalmTwist =
  | { applied: true; degrees: number; fore: RigJoint; hand: RigJoint }
  | { applied: false; reason: PalmReason; degrees: number | null }

const PALM_SAMPLES = 32
/** Largest deviation of a sample from the mean angle. */
const PALM_SPREAD_MAX_DEG = 30
/** Least sine between the wrist–knuckles line and the knuckle line. */
const PALM_FRAME_MIN_SIN = 0.5
/** Least distance of the thumb root from the palm plane, in palm widths. */
const PALM_THUMB_MIN_SHARE = 0.08

type FingerKind = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky'
function fingerKind(name: string): FingerKind | null {
  // "_" is a word character, so split at separators before using \b
  const s = name.replace(/[_\-.:|/]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').toLowerCase()
  if (/\bthumb/.test(s)) return 'thumb'
  if (/\bindex/.test(s)) return 'index'
  if (/\b(middle|mid)\b/.test(s)) return 'middle'
  if (/\bring\b/.test(s)) return 'ring'
  if (/\b(pinky|little)\b/.test(s)) return 'pinky'
  return null
}

/** Palm normal at rest from the first joint of each finger: (wrist → knuckles) × (index → little finger) on a right
 *  hand, reversed on a left one. `uncertain` without a thumb root on the palm side. */
function restPalmNormal(g: RigGraph, hand: RigJoint, side: JointSide): { normal: Vec3 } | { reason: PalmReason } {
  if (side !== 'L' && side !== 'R') return { reason: 'uncertain' }
  const roots = new Map<FingerKind, { joint: RigJoint; depth: number }>()
  for (const j of g.joints) {
    const kind = fingerKind(j.name)
    if (kind === null) continue
    let depth = 0
    let at = j.parent
    while (at >= 0 && at !== hand.index && depth < 3) {
      depth++
      at = g.joints[at]?.parent ?? -1
    }
    if (at !== hand.index) continue
    const known = roots.get(kind)
    if (known === undefined || depth < known.depth) roots.set(kind, { joint: j, depth })
  }
  const index = roots.get('index')?.joint
  const pinky = roots.get('pinky')?.joint
  if (index === undefined || pinky === undefined) return { reason: 'no-fingers' }
  const knuckles = (['index', 'middle', 'ring', 'pinky'] as const).map((k) => roots.get(k)?.joint).filter((j): j is RigJoint => j !== undefined)
  const mean = vScale(knuckles.reduce<Vec3>((sum, j) => vAdd(sum, j.position), [0, 0, 0]), 1 / knuckles.length)
  const long = vSub(mean, hand.position)
  const across = vSub(pinky.position, index.position)
  const cross = side === 'R' ? vCross(long, across) : vCross(across, long)
  if (vLength(long) < 1e-9 || vLength(across) < 1e-9 || vLength(cross) < PALM_FRAME_MIN_SIN * vLength(long) * vLength(across)) return { reason: 'degenerate' }
  const normal = vUnit(cross)!
  const thumb = roots.get('thumb')?.joint
  if (thumb === undefined || vDot(vSub(thumb.position, hand.position), normal) < PALM_THUMB_MIN_SHARE * vLength(across)) return { reason: 'uncertain' }
  return { normal }
}

const palmCache = new WeakMap<RigGraph, Map<string, PalmTwist>>()

/** Constant turn about the forearm that brings the palm to the front, averaged over the wave. Cached per graph. */
function palmTwistOf(graph: RigGraph, params: MotionParams, stance: MotionStance): PalmTwist {
  const key = `${params.side}|${params.stride}|${params.sway}|${stance}`
  let byKey = palmCache.get(graph)
  if (byKey === undefined) {
    byKey = new Map()
    palmCache.set(graph, byKey)
  }
  const known = byKey.get(key)
  if (known !== undefined) return known
  const found = measurePalmTwist(graph, params, stance)
  byKey.set(key, found)
  return found
}

function measurePalmTwist(graph: RigGraph, params: MotionParams, stance: MotionStance): PalmTwist {
  const arm = wavingArm(graph, params.side)
  const fore = arm === null ? null : limb(graph, arm, 'lowerArm')
  const hand = fore === null ? null : limb(graph, fore, 'hand')
  if (arm === null || fore === null || hand === null) return { applied: false, reason: 'no-arm', degrees: null }
  if (!graph.axes.forwardKnown) return { applied: false, reason: 'no-front', degrees: null }
  const rest = restPalmNormal(graph, hand, arm.side)
  if ('reason' in rest) return { applied: false, reason: rest.reason, degrees: null }
  const shoulder = arm.parent >= 0 ? graph.joints[arm.parent] : undefined
  const chestIndex = shoulder !== undefined && shoulder.role === 'shoulder' ? shoulder.parent : arm.parent
  const foreToHand = vSub(hand.position, fore.position)
  let sin = 0
  let cos = 0
  const angles: number[] = []
  for (let k = 0; k < PALM_SAMPLES; k++) {
    const b = new PoseBuilder(graph)
    wavePoseV2(b, body(graph), params, k / PALM_SAMPLES)
    const rotation = withStance(graph, b.rotation, stance, 'wave')
    waveArmV2(graph, rotation, params, k / PALM_SAMPLES)
    const axis = vUnit(qRotate(accumulated(graph, rotation, fore.index), foreToHand))
    if (axis === null) continue
    const normal = qRotate(accumulated(graph, rotation, hand.index), rest.normal)
    const chest = chestIndex >= 0 ? accumulated(graph, rotation, chestIndex) : ([0, 0, 0, 1] as Quat)
    const front = qRotate(chest, graph.axes.forward)
    const n = vUnit(vSub(normal, vScale(axis, vDot(normal, axis))))
    const f = vUnit(vSub(front, vScale(axis, vDot(front, axis))))
    if (n === null || f === null) continue
    const angle = Math.atan2(vDot(axis, vCross(n, f)), vDot(n, f))
    angles.push(angle)
    sin += Math.sin(angle)
    cos += Math.cos(angle)
  }
  if (angles.length === 0) return { applied: false, reason: 'degenerate', degrees: null }
  const mean = Math.atan2(sin, cos)
  const degrees = Math.round((mean / DEG) * 100) / 100
  const spread = Math.max(...angles.map((a) => Math.abs(Math.atan2(Math.sin(a - mean), Math.cos(a - mean))))) / DEG
  if (spread > PALM_SPREAD_MAX_DEG) return { applied: false, reason: 'unstable', degrees }
  if (Math.abs(degrees) < PALM_TWIST_MIN_DEG) return { applied: false, reason: 'small', degrees }
  return { applied: true, degrees, fore, hand }
}

function twistPalm(g: RigGraph, rotation: Array<Quat | null>, { fore, hand, degrees }: Extract<PalmTwist, { applied: true }>): void {
  const oldFore = accumulated(g, rotation, fore.index)
  const oldHand = accumulated(g, rotation, hand.index)
  const axis = vUnit(qRotate(oldFore, vSub(hand.position, fore.position)))
  if (axis === null) return
  setWorldRotation(g, rotation, fore, qNormalize(qMul(qFromAxisAngle(axis, (degrees / 2) * DEG), oldFore)))
  setWorldRotation(g, rotation, hand, qNormalize(qMul(qFromAxisAngle(axis, degrees * DEG), oldHand)))
}

export function wavePalm(graph: RigGraph, id: MotionTemplateId, params: MotionParams, stance: MotionStance, revision: number): PalmTwist | null {
  if (id !== 'wave' || revision < PALM_FORWARD_REVISION || !isKnownRevision(revision) || !graph.humanoid) return null
  return palmTwistOf(graph, params, stance)
}

/** The stance comes after the template's deltas and carries them down with the arm. */
function withStance(graph: RigGraph, rotation: Array<Quat | null>, stance: MotionStance, id: MotionTemplateId): Array<Quat | null> {
  if (stance !== 'natural' || id === 'part') return rotation
  const out = rotation.slice()
  naturalStance(graph).forEach((q, index) => {
    if (q === null) return
    const own = out[index]
    out[index] = own === null || own === undefined ? q : qNormalize(qMul(q, own))
  })
  return out
}

function poseAtV1(graph: RigGraph, id: MotionTemplateId, params: MotionParams, t: number, stance: MotionStance): Pose {
  const b = new PoseBuilder(graph)
  const bd = body(graph)
  const phase = MOTION_TEMPLATES[id].loop ? ((t % 1) + 1) % 1 : clamp(t, 0, 1)
  switch (id) {
    case 'idle':
      idlePose(b, bd, params, phase)
      break
    case 'walk':
      gaitPose(b, bd, params, phase, 'walk')
      break
    case 'run':
      gaitPose(b, bd, params, phase, 'run')
      break
    case 'jump':
      jumpPose(b, bd, params, phase)
      break
    case 'wave':
      wavePose(b, bd, params, phase)
      break
    case 'bow':
      bowPose(b, bd, params, phase)
      break
    case 'part':
      partPose(b, bd, params, phase)
      break
  }
  return { rotation: withStance(graph, b.rotation, stance, id), offset: b.offset }
}

// sampling

export interface MotionTrack {
  joint: number
  path: 'rotation' | 'translation'
  times: Float32Array
  /** Local values: xyzw per key for rotations, xyz for translations. */
  values: Float32Array
  /** glTF STEP, linear when absent. */
  interpolation?: 'step'
}

export interface MotionClip {
  name: string
  duration: number
  loop: boolean
  tracks: MotionTrack[]
  /** Forward speed at which planted feet stay put, model units per second. */
  speed?: number
}

export const MOTION_SAMPLE_RATE = 30

export function localRotation(joint: RigJoint, delta: Quat): Quat {
  const w = joint.worldRotation
  const inOwnFrame = qMul(qMul(qConj(w), delta), w)
  return qNormalize(qMul(joint.localRotation, inOwnFrame))
}

export function localTranslation(joint: RigJoint, offset: Vec3): Vec3 {
  const world = vAdd(joint.position, offset)
  return joint.parentWorldInverse === null ? world : m4Point(joint.parentWorldInverse, world)
}

/** `planted`: feet solved onto the floor. `unplanted`: idle or wave without leg chains. `revision1`: falls back to the
 *  first formula. `unchanged`: the template has no newer formula here. */
export function legCapability(graph: RigGraph, id: MotionTemplateId, revision: number): { mode: 'planted' | 'unplanted' | 'revision1' | 'unchanged'; legs: Array<'L' | 'R'>; humanoid: boolean; kneePlane: Array<LegChain['kneeFrom']> } {
  const chains = legChains(graph, chainOptions(legRules(revision)))
  const legs = chains.map((leg) => leg.side)
  const base = { legs, humanoid: graph.humanoid, kneePlane: chains.map((leg) => leg.kneeFrom) }
  if (!revisedIn(id, revision)) return { mode: 'unchanged', ...base }
  if (!graph.humanoid) return { mode: 'revision1', ...base }
  if (id === 'walk' || id === 'run') return { mode: stepper(graph, MOTION_TEMPLATES[id].defaults, {}, false, gaitOf(id)) === null ? 'revision1' : 'planted', ...base }
  return { mode: legs.length > 0 ? 'planted' : 'unplanted', ...base }
}

export function describeLegCapability(graph: RigGraph, ids: readonly MotionTemplateId[], revision: number): string {
  const chains = legChains(graph, chainOptions(legRules(revision)))
  const legs = chains.map((leg) => leg.side)
  const modes = ids.map((id) => `${id} ${legCapability(graph, id, revision).mode}`)
  const knees = revision >= 3 && chains.length > 0 ? `; knee plane ${chains.map((leg) => `${leg.side} ${leg.kneeFrom}`).join(', ')}` : ''
  return `leg chains ${legs.length === 0 ? 'none' : legs.join('+')}; revision ${revision}: ${modes.join(', ')}${knees}`
}

/** Stride at which one step is as long as the leg. Null without a leg geometry. */
export function walkStrideLimit(graph: RigGraph): number | null {
  if (!graph.humanoid) return null
  const st = stepper(graph, MOTION_TEMPLATES.walk.defaults)
  if (st === null || st.step <= 0) return null
  const leg = st.legs.reduce((sum, chain) => sum + chain.l1 + chain.l2, 0) / st.legs.length
  const range = PARAM_RANGES.stride
  const steps = Math.floor((leg / st.step - range.min) / range.step + 1e-9)
  return clamp(Math.round((range.min + steps * range.step) * 1000) / 1000, range.min, range.max)
}

function designedSpeed(graph: RigGraph, id: MotionTemplateId, params: MotionParams, revision: number): number | null {
  if (revision < 2 || (id !== 'walk' && !(id === 'run' && revision >= PLANTED_RUN_REVISION)) || !graph.humanoid) return null
  const st = stepper(graph, params, {}, false, gaitOf(id))
  return st === null ? null : (2 * st.step) / clipDuration(id, params)
}

export function sampleClip(graph: RigGraph, id: MotionTemplateId, params: MotionParams, name: string, stance: MotionStance, revision: number): MotionClip {
  const template = MOTION_TEMPLATES[id]
  if ((id === 'walk' || (id === 'run' && revision >= PLANTED_RUN_REVISION)) && revision >= FEASIBLE_WALK_REVISION && isKnownRevision(revision)) {
    const feasible = walkFeasibility(graph, params, stance, revision, id)
    if (!feasible.ok) throw new MotionInfeasibleError(feasible.reason, params.stride, walkStrideRange(graph, params, stance, revision, id)?.max ?? null, id)
  }
  const duration = clipDuration(id, params)
  const keys = Math.max(2, Math.round(duration * MOTION_SAMPLE_RATE) + 1)
  const times = new Float32Array(keys)
  for (let k = 0; k < keys; k++) times[k] = (k / (keys - 1)) * duration
  const scope: SampleScope = {}
  const poses: Pose[] = []
  for (let k = 0; k < keys; k++) poses.push(poseIn(scope, graph, id, params, times[k]! / duration, stance, revision))

  const tracks: MotionTrack[] = []
  graph.joints.forEach((joint, index) => {
    if (!poses.some((pose) => pose.rotation[index] !== null)) return
    const values = new Float32Array(keys * 4)
    let previous: Quat | null = null
    for (let k = 0; k < keys; k++) {
      const delta = poses[k]!.rotation[index] ?? [0, 0, 0, 1]
      let q = localRotation(joint, delta)
      if (previous !== null && qDot(previous, q) < 0) q = [-q[0], -q[1], -q[2], -q[3]]
      values.set(q, k * 4)
      previous = q
    }
    tracks.push({ joint: index, path: 'rotation', times, values })
  })
  const hips = graph.hips >= 0 ? graph.joints[graph.hips] : undefined
  if (hips !== undefined && poses.some((pose) => vLength(pose.offset) > 1e-9)) {
    const values = new Float32Array(keys * 3)
    for (let k = 0; k < keys; k++) values.set(localTranslation(hips, poses[k]!.offset), k * 3)
    tracks.push({ joint: hips.index, path: 'translation', times, values })
  }
  const speed = designedSpeed(graph, id, params, revision)
  return { name, duration, loop: template.loop, tracks, ...(speed !== null ? { speed } : {}) }
}
