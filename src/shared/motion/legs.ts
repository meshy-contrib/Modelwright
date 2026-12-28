// Two-bone leg solver on a rig graph. A leg is placed by its ankle position and foot rotation in the world, the
// thigh, shin and foot deltas are computed back through the parents. Out of reach, the leg goes straight.
//
// The knee bends to the side of its rest offset from the hip–ankle line, turned with the pelvis. From revision 3 on
// (`bodyKneePlane`) it bends towards the body's front unless the rest offset is within 45° of it.

import type { Quat, Vec3 } from './math'
import { clamp, qConj, qMul, qNormalize, qRotate, vAdd, vCross, vDot, vLength, vScale, vSub, vUnit } from './math'
import type { RigGraph, RigJoint } from './rigGraph'

export interface LegChain {
  side: 'L' | 'R'
  thigh: RigJoint
  shin: RigJoint
  foot: RigJoint
  toes: RigJoint | null
  /** Hip → knee and knee → ankle at rest, model units. */
  l1: number
  l2: number
  /** Unit direction from the hip–ankle line to the knee at rest, forward for a straight leg. */
  kneeSide: Vec3
  /**
   * `rest` = the rest knee's offset, `body` = the body's front, `rest-unverified` = rest offset with unknown front,
   * `assumed` = straight leg and assumed front, `conflict` = the foot points against the front, rest offset used.
   */
  kneeFrom: 'rest' | 'body' | 'rest-unverified' | 'assumed' | 'conflict'
}

export interface LegOptions {
  bodyKneePlane?: boolean
}

/** cos 45°, see the file header. */
const KNEE_REST_AGREES = Math.SQRT1_2
/** cos 120° between foot and body front. */
const FOOT_AGAINST = -0.5

/** Horizontal foot direction at rest, null when it points mostly down. */
function footHeading(graph: RigGraph, foot: RigJoint, toes: RigJoint | null): Vec3 | null {
  const up = graph.axes.up
  const along = toes !== null && vLength(vSub(toes.position, foot.position)) > 1e-9 ? vSub(toes.position, foot.position) : foot.direction
  const flat = vSub(along, vScale(up, vDot(along, up)))
  return vLength(flat) >= 0.35 * vLength(along) ? vUnit(flat) : null
}

/** The joint of `role` under `joint`: a child, or the first one found below a helper child (a twist joint in the middle of a thigh). */
function child(graph: RigGraph, joint: RigJoint, role: RigJoint['role']): RigJoint | null {
  for (const index of joint.children) {
    const c = graph.joints[index]
    if (c !== undefined && c.role === role && !c.helper && c.length > 0) return c
  }
  for (const index of joint.children) {
    const c = graph.joints[index]
    if (c !== undefined && c.role === role && !c.helper) return c
  }
  for (const index of joint.children) {
    const c = graph.joints[index]
    const below = c !== undefined && c.helper ? child(graph, c, role) : null
    if (below !== null) return below
  }
  return null
}

export function legChains(graph: RigGraph, options: LegOptions = {}): LegChain[] {
  const out: LegChain[] = []
  for (const thigh of graph.joints) {
    if (thigh.role !== 'upperLeg' || thigh.helper || (thigh.side !== 'L' && thigh.side !== 'R')) continue
    const shin = child(graph, thigh, 'lowerLeg')
    const foot = shin === null ? null : child(graph, shin, 'foot')
    if (shin === null || foot === null) continue
    const l1 = vLength(vSub(shin.position, thigh.position))
    const l2 = vLength(vSub(foot.position, shin.position))
    if (l1 < 1e-6 || l2 < 1e-6) continue
    const toes = child(graph, foot, 'toes')
    const line = vUnit(vSub(foot.position, thigh.position)) ?? [0, -1, 0]
    const knee = vSub(shin.position, thigh.position)
    const off = vSub(knee, vScale(line, vDot(knee, line)))
    const forward = vSub(graph.axes.forward, vScale(line, vDot(graph.axes.forward, line)))
    const rest = vLength(off) > 0.01 * l1 ? vUnit(off) : null
    // revisions 1 and 2: rest offset, else forward
    let kneeSide: Vec3 = rest ?? vUnit(forward) ?? graph.axes.forward
    let kneeFrom: LegChain['kneeFrom'] = rest !== null ? 'rest' : graph.axes.forwardKnown ? 'body' : 'assumed'
    if (options.bodyKneePlane === true) {
      const front = graph.axes.forwardKnown ? vUnit(forward) : null
      const heading = footHeading(graph, foot, toes)
      if (front !== null && heading !== null && vDot(heading, graph.axes.forward) < FOOT_AGAINST) kneeFrom = 'conflict'
      else if (front === null) kneeFrom = rest !== null ? 'rest-unverified' : 'assumed'
      else if (rest !== null && vDot(rest, front) >= KNEE_REST_AGREES) kneeFrom = 'rest'
      else {
        kneeSide = front
        kneeFrom = 'body'
      }
    }
    out.push({ side: thigh.side, thigh, shin, foot, toes, l1, l2, kneeSide, kneeFrom })
  }
  return out
}

export function accumulated(graph: RigGraph, finals: ReadonlyArray<Quat | null>, index: number): Quat {
  const chain: number[] = []
  for (let at = index; at >= 0; at = graph.joints[at]?.parent ?? -1) chain.push(at)
  let q: Quat = [0, 0, 0, 1]
  for (let k = chain.length - 1; k >= 0; k--) {
    const d = finals[chain[k]!]
    if (d !== null && d !== undefined) q = qNormalize(qMul(q, d))
  }
  return q
}

/** Turns the joint to `world` by a delta under its parents. */
export function setWorldRotation(graph: RigGraph, finals: Array<Quat | null>, joint: RigJoint, world: Quat): void {
  const parent: Quat = joint.parent >= 0 ? accumulated(graph, finals, joint.parent) : [0, 0, 0, 1]
  finals[joint.index] = qNormalize(qMul(qConj(parent), world))
}

export function worldPosition(graph: RigGraph, finals: ReadonlyArray<Quat | null>, offset: Vec3, index: number): Vec3 {
  const chain: number[] = []
  for (let at = index; at >= 0; at = graph.joints[at]?.parent ?? -1) chain.push(at)
  chain.reverse()
  let accum: Quat = [0, 0, 0, 1]
  let pos: Vec3 | null = null
  let prev: RigJoint | null = null
  for (const at of chain) {
    const joint = graph.joints[at]!
    if (prev === null) pos = joint.position
    else pos = vAdd(pos!, qRotate(accum, vSub(joint.position, prev.position)))
    if (at === graph.hips) pos = vAdd(pos!, offset)
    const d = finals[at]
    if (d !== null && d !== undefined) accum = qNormalize(qMul(accum, d))
    prev = joint
  }
  return pos ?? graph.joints[index]!.position
}

/** Rotation from the orthonormal frame `a` to `b` (columns e1, e2, e3). */
function qFromFrames(a: [Vec3, Vec3, Vec3], b: [Vec3, Vec3, Vec3]): Quat {
  // R = B · Aᵀ
  const m = (r: number, c: number): number => b[0][r]! * a[0][c]! + b[1][r]! * a[1][c]! + b[2][r]! * a[2][c]!
  const m00 = m(0, 0), m11 = m(1, 1), m22 = m(2, 2)
  const trace = m00 + m11 + m22
  let q: Quat
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    q = [(m(2, 1) - m(1, 2)) * s, (m(0, 2) - m(2, 0)) * s, (m(1, 0) - m(0, 1)) * s, 0.25 / s]
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    q = [0.25 * s, (m(0, 1) + m(1, 0)) / s, (m(0, 2) + m(2, 0)) / s, (m(2, 1) - m(1, 2)) / s]
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    q = [(m(0, 1) + m(1, 0)) / s, 0.25 * s, (m(1, 2) + m(2, 1)) / s, (m(0, 2) - m(2, 0)) / s]
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    q = [(m(0, 2) + m(2, 0)) / s, (m(1, 2) + m(2, 1)) / s, 0.25 * s, (m(1, 0) - m(0, 1)) / s]
  }
  return qNormalize(q)
}

/** [dir, side, dir × side], with `hint` made perpendicular to `dir`. */
function frame(dir: Vec3, hint: Vec3): [Vec3, Vec3, Vec3] | null {
  const e1 = vUnit(dir)
  if (e1 === null) return null
  const e2 = vUnit(vSub(hint, vScale(e1, vDot(hint, e1))))
  if (e2 === null) return null
  return [e1, e2, vCross(e1, e2)]
}

/** Ankle at `ankle` (world), foot and toes turned by world deltas. Returns how far off the ankle ends. */
export function placeLeg(graph: RigGraph, finals: Array<Quat | null>, offset: Vec3, leg: LegChain, ankle: Vec3, footTurn: Quat, toesTurn: Quat | null, pelvisTurn: Quat): number {
  const hip = worldPosition(graph, finals, offset, leg.thigh.index)
  const toTarget = vSub(ankle, hip)
  const reach = leg.l1 + leg.l2
  const d = clamp(vLength(toTarget), Math.abs(leg.l1 - leg.l2) + 1e-6, reach - 1e-7)
  const line = vUnit(toTarget) ?? vUnit(vSub(leg.foot.position, leg.thigh.position))!
  const bend = qRotate(pelvisTurn, leg.kneeSide)
  const side = vUnit(vSub(bend, vScale(line, vDot(bend, line)))) ?? vUnit(vCross(line, graph.axes.lateral)) ?? graph.axes.forward
  const cosA = clamp((leg.l1 * leg.l1 + d * d - leg.l2 * leg.l2) / (2 * leg.l1 * d), -1, 1)
  const sinA = Math.sqrt(1 - cosA * cosA)
  const knee = vAdd(hip, vAdd(vScale(line, leg.l1 * cosA), vScale(side, leg.l1 * sinA)))
  const reached = vAdd(hip, vScale(line, d))
  const restThigh = vSub(leg.shin.position, leg.thigh.position)
  const restShin = vSub(leg.foot.position, leg.shin.position)
  const fThighRest = frame(restThigh, leg.kneeSide)
  const fShinRest = frame(restShin, leg.kneeSide)
  const fThigh = frame(vSub(knee, hip), side)
  const fShin = frame(vSub(reached, knee), side)
  if (fThighRest === null || fShinRest === null || fThigh === null || fShin === null) return vLength(vSub(ankle, leg.foot.position))
  const qThigh = qFromFrames(fThighRest, fThigh)
  const qShin = qFromFrames(fShinRest, fShin)
  setWorldRotation(graph, finals, leg.thigh, qThigh)
  setWorldRotation(graph, finals, leg.shin, qShin)
  setWorldRotation(graph, finals, leg.foot, footTurn)
  if (leg.toes !== null) {
    if (toesTurn === null) finals[leg.toes.index] = null
    else setWorldRotation(graph, finals, leg.toes, toesTurn)
  }
  return vLength(vSub(ankle, reached))
}
