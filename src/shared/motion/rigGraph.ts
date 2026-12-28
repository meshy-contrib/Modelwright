// Rig graph (骨架图): gives every joint of a skeleton a role, a side and a place in its chain, plus the body axes.
// Bone names propose, the hierarchy and the rest pose decide.

import type { Mat4, Quat, Vec3 } from './math'
import { m4Decompose, m4Invert, m4Translation, vCross, vDot, vLength, vPerp, vScale, vSub, vUnit } from './math'
import type { SolePoint, SoleSpec } from './soles'

export type JointRole =
  | 'hips'
  | 'spine'
  | 'chest'
  | 'neck'
  | 'head'
  | 'shoulder'
  | 'upperArm'
  | 'lowerArm'
  | 'hand'
  | 'upperLeg'
  | 'lowerLeg'
  | 'foot'
  | 'toes'
  | 'tail'
  | 'ear'
  | 'wing'
  | 'other'

export const JOINT_ROLES: readonly JointRole[] = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder', 'upperArm', 'lowerArm', 'hand', 'upperLeg', 'lowerLeg', 'foot', 'toes', 'tail', 'ear', 'wing', 'other']

export type JointSide = 'L' | 'R' | 'C'

export interface SkeletonNode {
  name: string
  /** Index in `nodes`, -1 for a root. */
  parent: number
  /** Rest pose, in the model-root frame. */
  world: Mat4
  /** World matrix of the actual parent object, identity at the top level. */
  parentWorld: Mat4
  translation: Vec3
  rotation: Quat
  scale: Vec3
}

export interface SkeletonInput {
  nodes: SkeletonNode[]
  soles?: SoleSpec[]
}

export interface GraphSole {
  side: 'L' | 'R'
  foot: number
  toes: number | null
  points: SolePoint[]
}

export interface MappingOverrides {
  joints?: Record<string, { role?: JointRole; side?: JointSide }>
  forward?: Vec3 | null
}

export interface RigJoint {
  index: number
  name: string
  parent: number
  children: number[]
  role: JointRole
  side: JointSide
  /** Place in a chain of the same role. Legs: 0 = front pair, 1 = back pair. */
  link: number
  position: Vec3
  worldRotation: Quat
  localRotation: Quat
  /** For translation keys, null when singular. */
  parentWorldInverse: Mat4 | null
  /** Unit vector toward the chain child, a leaf continues its parent's direction. */
  direction: Vec3
  length: number
  by: 'name' | 'geometry' | 'override' | 'none'
  helper: boolean
}

export interface RigGraph {
  joints: RigJoint[]
  axes: { up: Vec3; forward: Vec3; lateral: Vec3; forwardKnown: boolean }
  height: number
  /** The root the templates move, -1 for an empty skeleton. */
  hips: number
  humanoid: boolean
  legs: number
  mapped: number
  soles?: GraphSole[]
}

// names

interface ParsedName {
  role: JointRole | null
  side: JointSide | null
  link: number | null
  helper: boolean
  root: boolean
}

const PREFIX_RE = /^(def|mch|org|ctrl|ctl|j_bip|j_sec|j_adj|bip01|bip|cc_base|mixamorig\d*|valvebiped|b_|bn_|jnt_)[-_.:]?/i
const SIDE_TOKENS: Record<string, JointSide> = { l: 'L', left: 'L', lft: 'L', lf: 'L', r: 'R', right: 'R', rgt: 'R', rt: 'R', c: 'C', center: 'C', centre: 'C', mid: 'C', middle: 'C' }
const HELPER_RE = /\b(end|nub|tip|top|eye|jaw|tongue|breast|bust|skirt|hair|cloth|ik|pole|target|prop|weapon|sleeve|strand|adj)\b/
const FINGER_RE = /\b(thumb|index|middle|ring|pinky|little|finger|digit|metacarpal)\b/
const NUMBER_RE = /^\d+$/

export function boneTokens(name: string): string[] {
  let s = name
  const colon = Math.max(s.lastIndexOf(':'), s.lastIndexOf('|'))
  if (colon >= 0) s = s.slice(colon + 1)
  s = s.replace(PREFIX_RE, '')
  s = s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').replace(/(\d)([A-Za-z])/g, '$1 $2')
  return s
    .split(/[\s_\-.|:/]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 0)
}

export function parseBoneName(name: string): ParsedName {
  const tokens = boneTokens(name)
  const flat = tokens.join('')
  const spaced = ' ' + tokens.join(' ') + ' '
  let side: JointSide | null = null
  // "middle" is also a finger: a side only when it stands alone
  for (const token of tokens) {
    const s = SIDE_TOKENS[token]
    if (s !== undefined) {
      if ((token === 'middle' || token === 'mid') && FINGER_RE.test(spaced) && /\b(finger|hand)\b/.test(spaced)) continue
      side = s
      break
    }
  }
  const numbers = tokens.filter((t) => NUMBER_RE.test(t))
  const link = numbers.length > 0 ? Number(numbers[numbers.length - 1]) : null
  const has = (word: string): boolean => spaced.includes(` ${word} `)
  const twist = has('twist') || has('roll')
  const root = has('root') || has('armature') || has('reference') || has('origin')
  const result = (role: JointRole | null, helper = false): ParsedName => ({ role, side, link, helper, root })

  if (FINGER_RE.test(spaced)) return result('other', true)
  if (HELPER_RE.test(spaced)) return result('other', true)
  if (has('neck')) return result('neck')
  if (twist) return result('other', true)
  if (root) return result(null)
  if (/\b(hips|hip|pelvis|cog|core|body)\b/.test(spaced)) return result('hips')
  if (/chest|ribcage|thorax|ribs/.test(flat)) return result('chest')
  if (/\b(spine|waist|abdomen|torso|back|belly|stomach)\b/.test(spaced)) return result('spine')
  if (has('head') || has('skull')) return result('head')
  if (/\b(shoulder|clavicle|collar|scapula)\b/.test(spaced)) return result('shoulder')
  if (/forearm|lowerarm|lowarm|elbow|ulna|radius/.test(flat) || (has('arm') && (has('lower') || has('low') || has('fore')))) return result('lowerArm')
  if (/upperarm|uparm|bicep|humerus/.test(flat) || has('arm') || has('arms')) return result('upperArm')
  if (/\b(hand|wrist|palm)\b/.test(spaced)) return result('hand')
  if (/thigh|upleg|upperleg|femur/.test(flat) || (has('leg') && (has('up') || has('upper')))) return result('upperLeg')
  if (/calf|shin|knee|lowerleg|lowleg|tibia/.test(flat) || has('leg') || has('legs')) return result('lowerLeg')
  if (/\b(foot|ankle|feet|paw|hoof)\b/.test(spaced)) return result('foot')
  if (/\b(toe|toes|toebase|ball)\b/.test(spaced) || /toebase/.test(flat)) return result('toes')
  if (has('tail')) return result('tail')
  if (has('ear') || has('ears') || has('antenna') || has('horn')) return result('ear')
  if (has('wing') || has('wings') || has('fin')) return result('wing')
  return result(null)
}

// mapping

const UP: Vec3 = [0, 1, 0]
const LEG_ORDER: readonly JointRole[] = ['upperLeg', 'lowerLeg', 'foot', 'toes']
const ARM_ORDER: readonly JointRole[] = ['shoulder', 'upperArm', 'lowerArm', 'hand']
const LIMB_ROLES = new Set<JointRole>([...LEG_ORDER, ...ARM_ORDER])

interface Work {
  index: number
  name: string
  parent: number
  children: number[]
  position: Vec3
  named: ParsedName
  override: { role?: JointRole; side?: JointSide } | undefined
  role: JointRole | null
  side: JointSide | null
  link: number
  by: RigJoint['by']
  helper: boolean
  depth: number
  next: number
}

function lowestCommonAncestor(work: Work[], a: number, b: number): number {
  const ancestors = new Set<number>()
  for (let n = a; n >= 0; n = work[n]!.parent) ancestors.add(n)
  for (let n = b; n >= 0; n = work[n]!.parent) if (ancestors.has(n)) return n
  return -1
}

function isAncestor(work: Work[], ancestor: number, node: number): boolean {
  for (let n = work[node]!.parent; n >= 0; n = work[n]!.parent) if (n === ancestor) return true
  return false
}

function chainFrom(work: Work[], start: number): number[] {
  const chain: number[] = []
  const seen = new Set<number>()
  for (let n = start; n >= 0 && !seen.has(n); n = work[n]!.next) {
    seen.add(n)
    if (!work[n]!.helper) chain.push(n)
  }
  return chain
}

function subtree(work: Work[], root: number): number[] {
  const out: number[] = []
  const stack = [root]
  while (stack.length > 0) {
    const n = stack.pop()!
    out.push(n)
    for (const c of work[n]!.children) stack.push(c)
  }
  return out
}

/** Named joints anchor the order, the others fill in between. */
function assignLimb(work: Work[], chain: number[], order: readonly JointRole[], side: JointSide): void {
  let pointer = 0
  let previous: JointRole | null = null
  for (let k = 0; k < chain.length; k++) {
    const w = work[chain[k]!]!
    const named: JointRole | null = w.named.role !== null && order.includes(w.named.role) && w.named.role !== previous ? w.named.role : null
    let role: JointRole
    if (k === 0 && named !== order[0] && !(order[0] === 'shoulder' && named === 'upperArm')) {
      role = chain.length >= order.length && order[0] === 'shoulder' ? 'shoulder' : order[0] === 'shoulder' ? 'upperArm' : order[0]!
      pointer = order.indexOf(role) + 1
    } else if (named !== null) {
      role = named
      pointer = order.indexOf(named) + 1
    } else if (pointer < order.length) {
      role = order[pointer++]!
    } else {
      role = 'other'
    }
    w.role = role
    w.by = named !== null && named === role ? 'name' : 'geometry'
    w.side = w.override?.side ?? w.named.side ?? side
    previous = role
  }
}

/** Joints before the last one named head become neck links, joints after it ears. */
function assignNeckHead(work: Work[], chain: number[]): number {
  const roles = chain.map((x) => work[x]!.override?.role ?? work[x]!.named.role)
  const headAt = roles.lastIndexOf('head')
  const headIndex = headAt >= 0 ? headAt : chain.length - 1
  chain.forEach((x, k) => {
    const w = work[x]!
    if (k < headIndex) {
      w.role = 'neck'
      w.link = k
    } else if (k === headIndex) w.role = 'head'
    else {
      const r = roles[k] ?? null
      w.role = r === 'ear' || r === null ? 'ear' : r
    }
    w.side = 'C'
    w.by = roles[k] === w.role ? 'name' : 'geometry'
  })
  return chain[headIndex] ?? -1
}

function assignEars(work: Work[], head: number, sideOf: (p: Vec3) => JointSide): void {
  if (head < 0) return
  for (const c of work[head]!.children) {
    const cw = work[c]!
    if (cw.helper || cw.role !== null) continue
    const r = cw.override?.role ?? cw.named.role
    if (r !== 'ear' && r !== null) continue
    for (const x of chainFrom(work, c)) {
      const w = work[x]!
      w.role = 'ear'
      w.side = w.side ?? sideOf(w.position)
      w.by = r === 'ear' ? 'name' : 'geometry'
    }
  }
}

/** Same input, same graph. `overrides` win over names and geometry. */
export function mapSkeleton(input: SkeletonInput, overrides: MappingOverrides = {}): RigGraph {
  const nodes = input.nodes
  const work: Work[] = nodes.map((node, index) => {
    const named = parseBoneName(node.name)
    const override = overrides.joints?.[node.name]
    return {
      index,
      name: node.name,
      parent: node.parent,
      children: [],
      position: m4Translation(node.world),
      named,
      override,
      role: null,
      side: override?.side ?? named.side,
      link: 0,
      by: 'none',
      helper: named.helper && override?.role === undefined,
      depth: 0,
      next: -1
    }
  })
  for (const w of work) if (w.parent >= 0 && work[w.parent] !== undefined) work[w.parent]!.children.push(w.index)

  let minY = Infinity, maxY = -Infinity
  for (const w of work) {
    minY = Math.min(minY, w.position[1])
    maxY = Math.max(maxY, w.position[1])
  }
  const height = work.length > 0 && maxY - minY > 1e-6 ? maxY - minY : 1

  // A helper is followed only when the chain goes on below it and no other child does: a twist joint in the middle of an arm.
  const computeDepth = (n: number): number => {
    const w = work[n]!
    let best = -1, bestScore = -Infinity
    for (const c of w.children) {
      const d = computeDepth(c)
      const cw = work[c]!
      if (cw.helper && d === 0) continue
      const score = cw.helper ? d - 1000 : d
      if (score > bestScore) {
        bestScore = score
        best = c
      }
    }
    w.next = best
    w.depth = best < 0 ? 0 : (work[best]!.helper ? 0 : 1) + work[best]!.depth
    return w.depth
  }
  for (const w of work) if (w.parent < 0 || work[w.parent] === undefined) computeDepth(w.index)

  const empty = (): RigGraph => ({ joints: [], axes: { up: UP, forward: [0, 0, 1], lateral: [1, 0, 0], forwardKnown: false }, height, hips: -1, humanoid: false, legs: 0, mapped: 0 })
  if (work.length === 0) return empty()

  const namedRole = (role: JointRole): Work[] => work.filter((w) => (w.override?.role ?? w.named.role) === role && !w.helper)
  const belowBy = (w: Work, origin: Vec3, share: number): boolean => w.position[1] < origin[1] - share * height
  let hips = -1
  {
    const legs = namedRole('upperLeg')
    const spines = [...namedRole('spine'), ...namedRole('chest')]
    const left = legs.find((w) => w.side === 'L'), right = legs.find((w) => w.side === 'R')
    if (left !== undefined && right !== undefined && spines.length > 0) {
      const lowestSpine = spines.reduce((a, b) => (a.position[1] <= b.position[1] ? a : b))
      const lca = lowestCommonAncestor(work, lowestCommonAncestor(work, left.index, right.index), lowestSpine.index)
      if (lca >= 0) hips = lca
    }
    if (hips < 0) {
      const candidates = namedRole('hips').filter((w) => w.override?.role === 'hips' || !w.named.root)
      if (candidates.length > 0) {
        candidates.sort((a, b) => (isAncestor(work, a.index, b.index) ? -1 : isAncestor(work, b.index, a.index) ? 1 : b.children.length - a.children.length))
        hips = candidates[0]!.index
      }
    }
    if (hips < 0) {
      // by geometry: the shallowest joint with two or more chains that end below it
      let best = -1, bestDepthFromRoot = Infinity
      for (const w of work) {
        if (w.helper) continue
        const downward = w.children.filter((c) => {
          const chain = chainFrom(work, c)
          const end = chain.length > 0 ? work[chain[chain.length - 1]!]! : work[c]!
          return belowBy(end, w.position, 0.15)
        })
        if (downward.length < 2) continue
        let depthFromRoot = 0
        for (let n = w.parent; n >= 0; n = work[n]!.parent) depthFromRoot++
        if (depthFromRoot < bestDepthFromRoot) {
          bestDepthFromRoot = depthFromRoot
          best = w.index
        }
      }
      hips = best
    }
    if (hips < 0) {
      const roots = work.filter((w) => w.parent < 0 || work[w.parent] === undefined)
      hips = (roots.find((w) => !w.helper) ?? roots[0] ?? work[0]!).index
    }
  }
  const hipsWork = work[hips]!
  hipsWork.role = 'hips'
  hipsWork.side = 'C'
  hipsWork.by = (hipsWork.override?.role ?? hipsWork.named.role) === 'hips' ? 'name' : 'geometry'
  // Tripo has a Pelvis under its Hip
  for (const w of namedRole('hips')) if (w.index !== hips && w.override?.role !== 'hips') w.role = 'other'

  // axes: lateral from the named sides or a symmetric pair, forward from the handedness or the feet
  let lateral: Vec3 | null = null
  let forward: Vec3 | null = null
  let forwardKnown = false
  {
    const sum: Vec3 = [0, 0, 0]
    let pairs = 0
    const byKey = new Map<string, Work[]>()
    for (const w of work) {
      const role = w.override?.role ?? w.named.role
      if (role === null || role === 'other' || w.side === null || w.side === 'C') continue
      const key = `${role}:${w.named.link ?? 0}`
      const list = byKey.get(key) ?? []
      list.push(w)
      byKey.set(key, list)
    }
    for (const list of byKey.values()) {
      const l = list.find((w) => w.side === 'L'), r = list.find((w) => w.side === 'R')
      if (l === undefined || r === undefined) continue
      const d = vPerp(vSub(l.position, r.position), UP)
      if (vLength(d) < 1e-6 * height) continue
      const unit = vUnit(d)
      if (unit !== null) {
        sum[0] += unit[0]
        sum[1] += unit[1]
        sum[2] += unit[2]
        pairs++
      }
    }
    if (pairs > 0) lateral = vUnit(sum)
    if (lateral !== null) forwardKnown = true
  }
  if (overrides.forward !== undefined && overrides.forward !== null) {
    const f = vUnit(vPerp(overrides.forward, UP))
    if (f !== null) {
      forward = f
      forwardKnown = true
      lateral = vUnit(vCross(UP, forward))
    }
  }
  if (lateral === null) {
    // no sides: lateral is the horizontal axis across which most joints have a mirror twin
    const mirrorPairs = (axis: Vec3): number => {
      const tolerance = 0.03 * height
      let pairs = 0
      for (const a of work) {
        const offset = vDot(vSub(a.position, hipsWork.position), axis)
        if (Math.abs(offset) < tolerance) continue
        const mirrored = vSub(a.position, vScale(axis, 2 * offset))
        if (work.some((b) => b !== a && vLength(vSub(b.position, mirrored)) < tolerance)) pairs++
      }
      return pairs
    }
    const alongX = mirrorPairs([1, 0, 0])
    const alongZ = mirrorPairs([0, 0, 1])
    if (alongX === 0 && alongZ === 0) {
      const ends = hipsWork.children.map((c) => {
        const chain = chainFrom(work, c)
        return work[chain.length > 0 ? chain[chain.length - 1]! : c]!.position
      })
      let best: Vec3 | null = null, bestLen = 0
      for (let i = 0; i < ends.length; i++)
        for (let j = i + 1; j < ends.length; j++) {
          const d = vPerp(vSub(ends[i]!, ends[j]!), UP)
          const len = vLength(d)
          if (len > bestLen) {
            bestLen = len
            best = d
          }
        }
      const unit = best !== null && bestLen > 0.02 * height ? vUnit(best) : null
      lateral = unit ?? [1, 0, 0]
      if (unit !== null && lateral[0] < 0) lateral = vScale(lateral, -1)
    } else lateral = alongZ > alongX ? [0, 0, 1] : [1, 0, 0]
  }
  if (forward === null) {
    forward = vUnit(vCross(lateral, UP)) ?? [0, 0, 1]
    if (!forwardKnown) {
      const feet = [...namedRole('toes'), ...namedRole('foot')]
      const hint: Vec3 = [0, 0, 0]
      for (const toe of feet) {
        const parent = toe.parent >= 0 ? work[toe.parent]! : null
        if (parent === null) continue
        const d = vPerp(vSub(toe.position, parent.position), UP)
        const full = vLength(vSub(toe.position, parent.position))
        if (full < 1e-9 || vLength(d) < 0.35 * full) continue
        const u = vUnit(d)
        if (u !== null) {
          hint[0] += u[0]
          hint[1] += u[1]
          hint[2] += u[2]
        }
      }
      if (vLength(hint) < 0.5) {
        // long body (quadruped, fish): the deepest subtree leaves toward the head
        let farthest: Vec3 | null = null
        let farthestDepth = -1
        for (const c of hipsWork.children) {
          const chain: number[] = []
          for (const n of chainFrom(work, c)) {
            chain.push(n)
            if (work[n]!.children.filter((x) => !work[x]!.helper).length >= 2) break
          }
          const end = work[chain.length > 0 ? chain[chain.length - 1]! : c]!
          const roles = chain.map((x) => work[x]!.override?.role ?? work[x]!.named.role)
          const headward = roles.some((r) => r === 'head' || r === 'neck' || r === 'spine' || r === 'chest') || (end.position[1] > hipsWork.position[1] + 0.03 * height && !belowBy(end, hipsWork.position, 0.2))
          if (!headward) continue
          const d = vPerp(vSub(end.position, hipsWork.position), UP)
          if (Math.abs(vDot(d, lateral)) > 0.5 * vLength(d)) continue
          const depth = work[c]!.depth
          if (vLength(d) > 0.2 * height && depth > farthestDepth) {
            farthest = d
            farthestDepth = depth
          }
        }
        if (farthest !== null) {
          hint[0] = farthest[0]
          hint[1] = farthest[1]
          hint[2] = farthest[2]
        }
      }
      if (vLength(hint) > 0.5 * Math.min(1, 0.2 * height)) {
        if (vDot(hint, forward) < 0) {
          forward = vScale(forward, -1)
          lateral = vScale(lateral, -1)
        }
        forwardKnown = true
      }
    }
  }
  const axes: RigGraph['axes'] = { up: UP, forward, lateral, forwardKnown }
  const lateralAxis = axes.lateral
  const forwardAxis = axes.forward
  const sideOf = (p: Vec3): JointSide => {
    const x = vDot(vSub(p, hipsWork.position), lateralAxis)
    return Math.abs(x) < 0.02 * height ? 'C' : x > 0 ? 'L' : 'R'
  }

  const starts: number[] = []
  const collectStarts = (n: number): void => {
    for (const c of work[n]!.children) {
      const cw = work[c]!
      const role = cw.override?.role ?? cw.named.role
      // look through a second hips joint or an unnamed fork close to the hips
      const passThrough = !cw.helper && (role === null || role === 'other' || role === 'hips') && cw.children.length >= 2 && vLength(vSub(cw.position, hipsWork.position)) < 0.08 * height
      if (passThrough && cw.override?.role === undefined) {
        cw.role = 'other'
        cw.by = 'geometry'
        collectStarts(c)
      } else starts.push(c)
    }
  }
  collectStarts(hips)

  type Kind = 'leg' | 'arm' | 'neck' | 'spine' | 'tail' | 'other'
  const classified: Array<{ start: number; chain: number[]; kind: Kind; end: Vec3 }> = []
  for (const start of starts) {
    const chain = chainFrom(work, start)
    const endIndex = chain.length > 0 ? chain[chain.length - 1]! : start
    const end = work[endIndex]!.position
    const roles = chain.map((n) => work[n]!.override?.role ?? work[n]!.named.role)
    const first = roles[0] ?? null
    let trunkEnd = endIndex
    let forks = false
    for (const n of chain) {
      trunkEnd = n
      if (work[n]!.children.filter((c) => !work[c]!.helper).length >= 2) {
        forks = true
        break
      }
    }
    const trunk = work[trunkEnd]!
    let kind: Kind
    if (roles.some((r) => r !== null && LEG_ORDER.includes(r))) kind = 'leg'
    else if (first !== null && ARM_ORDER.includes(first)) kind = 'arm'
    else if (first === 'neck' || first === 'head') kind = 'neck'
    else if (roles.some((r) => r === 'spine' || r === 'chest' || r === 'neck' || r === 'head' || r === 'shoulder' || r === 'upperArm')) kind = 'spine'
    else if (roles.some((r) => r === 'tail')) kind = 'tail'
    else if (belowBy(trunk, hipsWork.position, 0.2)) kind = 'leg'
    else if (forks || trunk.position[1] > hipsWork.position[1] + 0.12 * height) kind = 'spine'
    else {
      const d = vSub(end, hipsWork.position)
      const back = -vDot(d, forwardAxis)
      const lateralOffset = Math.abs(vDot(d, lateralAxis))
      kind = chain.length >= 1 && back > 0.08 * height && back > lateralOffset ? 'tail' : 'other'
    }
    classified.push({ start, chain, kind, end })
  }
  const spines = classified.filter((c) => c.kind === 'spine')
  if (spines.length > 1) {
    spines.sort((a, b) => work[b.start]!.depth - work[a.start]!.depth)
    for (const extra of spines.slice(1)) extra.kind = 'other'
  }

  for (const leg of classified.filter((c) => c.kind === 'leg')) {
    const namedSide = leg.chain.map((n) => work[n]!.side).find((s): s is JointSide => s !== null && s !== 'C')
    assignLimb(work, leg.chain, LEG_ORDER, namedSide ?? sideOf(leg.end))
  }
  for (const arm of classified.filter((c) => c.kind === 'arm')) {
    const namedSide = arm.chain.map((n) => work[n]!.side).find((s): s is JointSide => s !== null && s !== 'C')
    const firstRole = work[arm.chain[0]!]!.override?.role ?? work[arm.chain[0]!]!.named.role
    assignLimb(work, arm.chain, firstRole === 'shoulder' ? ARM_ORDER : ARM_ORDER.slice(1), namedSide ?? sideOf(arm.end))
  }
  for (const neck of classified.filter((c) => c.kind === 'neck')) assignEars(work, assignNeckHead(work, neck.chain), sideOf)
  for (const tail of classified.filter((c) => c.kind === 'tail')) {
    tail.chain.forEach((n, k) => {
      const w = work[n]!
      w.role = 'tail'
      w.link = k
      w.side = 'C'
      w.by = w.named.role === 'tail' ? 'name' : 'geometry'
    })
  }
  const spine = classified.find((c) => c.kind === 'spine')
  if (spine !== undefined) {
    const torso: number[] = []
    let n = spine.start
    let branch = -1
    const seen = new Set<number>()
    while (n >= 0 && !seen.has(n)) {
      seen.add(n)
      const w = work[n]!
      const role = w.override?.role ?? w.named.role
      if (w.helper) {
        n = w.next
        continue
      }
      if (role === 'neck' || role === 'head') break
      const limbChildren = w.children.filter((c) => {
        const cw = work[c]!
        const r = cw.override?.role ?? cw.named.role
        if (cw.helper) return false
        if (r !== null && (ARM_ORDER.includes(r) || r === 'neck' || r === 'head' || r === 'wing')) return true
        if (r !== null && r !== 'other') return false
        const chain = chainFrom(work, c)
        const end = work[chain.length > 0 ? chain[chain.length - 1]! : c]!.position
        const d = vSub(end, w.position)
        return Math.abs(vDot(d, lateralAxis)) > 0.1 * height || (chain.length < 3 && d[1] > 0.05 * height)
      })
      torso.push(n)
      if (limbChildren.length >= 2 || (limbChildren.length >= 1 && w.children.length >= 2) || (role === 'chest' && w.children.length >= 2)) {
        branch = n
        break
      }
      if (w.next < 0) {
        branch = n
        break
      }
      n = w.next
    }
    if (branch < 0 && torso.length > 0) branch = torso[torso.length - 1]!
    torso.forEach((t, k) => {
      const w = work[t]!
      const role = w.override?.role ?? w.named.role
      const isChest = torso.length >= 2 && k === torso.length - 1
      w.role = isChest ? 'chest' : 'spine'
      w.link = isChest ? 0 : k
      w.side = 'C'
      w.by = role === w.role || (role === 'spine' && !isChest) ? 'name' : 'geometry'
    })
    if (branch >= 0) {
      const bw = work[branch]!
      const upward: number[] = []
      for (const child of bw.children) {
        let c = child
        while (work[c]!.helper && work[c]!.children.length === 1 && !torso.includes(c)) c = work[c]!.children[0]!
        const cw = work[c]!
        if (cw.helper || torso.includes(c)) continue
        const chain = chainFrom(work, c)
        if (chain.length === 0) continue
        const roles = chain.map((x) => work[x]!.override?.role ?? work[x]!.named.role)
        if (c !== child && !roles.some((r) => r === 'neck' || r === 'head')) continue
        const end = work[chain[chain.length - 1]!]!.position
        const d = vSub(end, bw.position)
        if (roles.some((r) => r === 'neck' || r === 'head')) {
          upward.push(c)
          continue
        }
        if (roles.some((r) => r === 'wing')) {
          chain.forEach((x, k) => {
            const w = work[x]!
            w.role = 'wing'
            w.link = k
            w.side = w.side ?? sideOf(w.position)
            w.by = 'name'
          })
          continue
        }
        const namedArm = roles.some((r) => r !== null && ARM_ORDER.includes(r))
        if (!namedArm && belowBy(work[chain[chain.length - 1]!]!, hipsWork.position, 0.2)) {
          // a chain that reaches far below the hips is a front leg
          const namedSide = chain.map((x) => work[x]!.side).find((s): s is JointSide => s !== null && s !== 'C')
          assignLimb(work, chain, LEG_ORDER, namedSide ?? sideOf(end))
          continue
        }
        if (namedArm || Math.abs(vDot(d, lateralAxis)) > 0.1 * height || (d[1] < 0.02 * height && vLength(d) > 0.1 * height)) {
          const namedSide = chain.map((x) => work[x]!.side).find((s): s is JointSide => s !== null && s !== 'C')
          // a short first link close to the chest is a shoulder
          const first = work[chain[0]!]!
          const second = chain.length > 1 ? work[chain[1]!]! : null
          const firstNamed = first.override?.role ?? first.named.role
          const shoulderFirst = firstNamed === 'shoulder' || (firstNamed === null && second !== null && chain.length >= 4 && vLength(vSub(second.position, first.position)) < 0.12 * height)
          assignLimb(work, chain, shoulderFirst ? ARM_ORDER : ARM_ORDER.slice(1), namedSide ?? sideOf(end))
          continue
        }
        if (d[1] > 0.03 * height) upward.push(c)
      }
      if (upward.length > 0) {
        upward.sort((a, b) => work[b]!.depth - work[a]!.depth)
        assignEars(work, assignNeckHead(work, chainFrom(work, upward[0]!)), sideOf)
      }
    }
  }

  for (const w of work) {
    if (w.override?.role !== undefined) {
      w.role = w.override.role
      w.by = 'override'
      w.helper = false
    } else if (w.role === null) {
      const r = w.named.role
      if (r !== null && !w.helper && (LIMB_ROLES.has(r) || r === 'tail' || r === 'ear' || r === 'wing')) {
        w.role = r
        w.by = 'name'
      } else {
        w.role = 'other'
        w.by = 'none'
      }
    }
    if (w.override?.side !== undefined) w.side = w.override.side
    if (w.side === null) w.side = w.role === 'other' || w.role === 'hips' || w.role === 'spine' || w.role === 'chest' || w.role === 'neck' || w.role === 'head' ? 'C' : sideOf(w.position)
  }

  // joints above the hips or carrying the body stay still
  {
    const structural = new Set(work.filter((w) => w.role !== null && w.role !== 'other' && !w.helper).map((w) => w.index))
    for (const w of work) {
      if (w.role !== 'other' || w.helper) continue
      if (isAncestor(work, w.index, hips) || subtree(work, w.index).some((n) => n !== w.index && structural.has(n))) w.helper = true
    }
  }

  {
    for (const side of ['L', 'R', 'C'] as const) {
      const legs = work.filter((w) => w.role === 'upperLeg' && w.side === side && !w.helper)
      legs.sort((a, b) => vDot(vSub(b.position, hipsWork.position), forwardAxis) - vDot(vSub(a.position, hipsWork.position), forwardAxis))
      legs.forEach((leg, k) => {
        leg.link = k
        for (const x of chainFrom(work, leg.index)) if (work[x]!.role !== 'other') work[x]!.link = k
      })
    }
  }

  const joints: RigJoint[] = work.map((w) => {
    const node = nodes[w.index]!
    const { q } = m4Decompose(node.world)
    let next = w.next >= 0 && !work[w.next]!.helper ? w.next : w.children.find((c) => !work[c]!.helper) ?? w.next
    // through helpers to the next joint of the chain
    let through = next
    for (let steps = 0; through >= 0 && work[through]!.helper && steps < work.length; steps++) through = work[through]!.next
    if (through >= 0) next = through
    let direction: Vec3 | null = null
    let length = 0
    if (next >= 0) {
      const d = vSub(work[next]!.position, w.position)
      length = vLength(d)
      direction = vUnit(d)
    }
    if (direction === null && w.parent >= 0 && work[w.parent] !== undefined) direction = vUnit(vSub(w.position, work[w.parent]!.position))
    return {
      index: w.index,
      name: w.name,
      parent: w.parent,
      children: w.children,
      role: w.role ?? 'other',
      side: w.side ?? 'C',
      link: w.link,
      position: w.position,
      worldRotation: q,
      localRotation: node.rotation,
      parentWorldInverse: m4Invert(node.parentWorld),
      direction: direction ?? [0, -1, 0],
      length,
      by: w.by,
      helper: w.helper
    }
  })
  const legs = joints.filter((j) => j.role === 'upperLeg' && !j.helper).length
  const has = (role: JointRole, side?: JointSide): boolean => joints.some((j) => j.role === role && !j.helper && (side === undefined || j.side === side))
  const humanoid = has('hips') && has('upperLeg', 'L') && has('upperLeg', 'R') && has('upperArm', 'L') && has('upperArm', 'R') && has('head') && legs === 2
  const soles: GraphSole[] = []
  for (const spec of input.soles ?? []) {
    const foot = joints.find((j) => j.name === spec.foot)
    const toes = spec.toes === null ? null : (joints.find((j) => j.name === spec.toes) ?? null)
    if (foot === undefined || foot.role !== 'foot' || foot.side !== spec.side) continue
    if (spec.toes !== null && (toes === null || toes.role !== 'toes' || toes.side !== spec.side)) continue
    soles.push({ side: spec.side, foot: foot.index, toes: toes === null ? null : toes.index, points: spec.points })
  }
  return {
    joints,
    axes,
    height,
    hips,
    humanoid,
    legs,
    mapped: joints.filter((j) => j.role !== 'other' && !j.helper).length,
    soles
  }
}

export function jointsOf(graph: RigGraph, role: JointRole, side?: JointSide): RigJoint[] {
  const depth = (j: RigJoint): number => {
    let d = 0
    for (let p = j.parent; p >= 0; p = graph.joints[p]!.parent) d++
    return d
  }
  return graph.joints.filter((j) => j.role === role && !j.helper && (side === undefined || j.side === side)).sort((a, b) => a.link - b.link || depth(a) - depth(b))
}

export function sideVector(graph: RigGraph, side: JointSide): Vec3 {
  return side === 'R' ? vScale(graph.axes.lateral, -1) : graph.axes.lateral
}

export function describeGraph(graph: RigGraph): string {
  const counts = new Map<JointRole, number>()
  for (const j of graph.joints) if (!j.helper && j.role !== 'other') counts.set(j.role, (counts.get(j.role) ?? 0) + 1)
  const parts = [...counts.entries()].map(([role, n]) => (n > 1 ? `${role}×${n}` : role))
  return `${graph.humanoid ? 'humanoid' : graph.legs >= 4 ? 'quadruped' : graph.legs > 0 ? 'legged' : 'legless'}, ${graph.mapped}/${graph.joints.length} joints mapped (${parts.join(', ')}), forward ${graph.axes.forwardKnown ? 'known' : 'assumed'}`
}
