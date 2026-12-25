// 动作设计台 bake: samples the motions on the output's skeleton and writes glTF animations.

import type { Accessor, Document, Node } from '@gltf-transform/core'
import type { PipelineMotionOutcome } from '@shared/domain/postprocess'
import type { Mat4, Quat, Vec3 } from '@shared/motion/math'
import { m4Decompose, m4Identity, m4Invert, m4Mul, m4Point, m4Translation, qIdentity, qMul, qNormalize } from '@shared/motion/math'
import { SOLE_MIN_WEIGHT, pickSoles, soleJoints } from '@shared/motion/soles'
import type { SoleCandidate, SoleSpec } from '@shared/motion/soles'
import { findLegs, findSkirtHelpers, skirtHelperRotations, skirtRestPose } from '@shared/mesh/skirtFix'
import { clipsFromMotions, unplayableRecipes } from '@shared/motion/recipe'
import { restChannels } from '@shared/motion/restChannels'
import type { JointPose } from '@shared/motion/restChannels'
import { fail } from './errors'
import { listSkinSets } from './skin'
import type { MotionsFile } from '@shared/motion/recipe'
import { describeGraph } from '@shared/motion/rigGraph'
import type { SkeletonInput, SkeletonNode } from '@shared/motion/rigGraph'
import { SPEED_SPACE_FILE, statedSpeed, withoutSpeed } from '@shared/motion/speedSpace'
import type { MotionClip, MotionTrack } from '@shared/motion/templates'

/** Stored transforms this close to the bind pose are used as they are (translations relative to the height). */
const SAME_REST = 1e-5

/**
 * Motions are laid on the bind pose like in the viewer (`poseToBind`): joint world = mesh node world × inverse(IBM),
 * biggest skin first. When that changes the skinned height by more than twice, the stored pose is used.
 */
export interface RestPose {
  /** 'bind' = from the inverse bind matrices, 'stored' = the file's own transforms. */
  source: 'bind' | 'stored'
  world(node: Node): Mat4
  local(node: Node): Mat4
}

const STORED_REST: RestPose = { source: 'stored', world: (node) => Array.from(node.getWorldMatrix()), local: (node) => Array.from(node.getMatrix()) }

function skinnedHeight(doc: Document, world: (node: Node) => Mat4): number {
  let lo = Infinity
  let hi = -Infinity
  const element: number[] = []
  const j: number[] = []
  const w: number[] = []
  const p: number[] = []
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    const skin = node.getSkin()
    if (mesh === null || skin === null) continue
    const ibm = skin.getInverseBindMatrices()
    const mats: Mat4[] = skin.listJoints().map((joint, k) => {
      if (ibm === null || k >= ibm.getCount()) return world(joint)
      ibm.getElement(k, element)
      return m4Mul(world(joint), element)
    })
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION')
      const joints = prim.getAttribute('JOINTS_0')
      const weights = prim.getAttribute('WEIGHTS_0')
      if (position === null || joints === null || weights === null) continue
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, p)
        joints.getElement(i, j)
        weights.getElement(i, w)
        let y = 0
        let total = 0
        for (let k = 0; k < j.length; k++) {
          const weight = w[k] ?? 0
          const m = mats[j[k]!]
          if (!(weight > 0) || m === undefined) continue
          y += weight * m4Point(m, p as Vec3)[1]
          total += weight
        }
        if (total <= 0) continue
        y /= total
        if (y < lo) lo = y
        if (y > hi) hi = y
      }
    }
  }
  return hi > lo ? hi - lo : 0
}

function restPoseOf(doc: Document): RestPose {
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
    skin.listJoints().forEach((joint, k) => {
      if (targets.has(joint) || k >= ibm.getCount()) return
      ibm.getElement(k, inv)
      const bind = m4Invert(inv)
      if (bind !== null) targets.set(joint, m4Mul(world, bind))
    })
  }
  if (targets.size === 0) return STORED_REST
  const height = skinnedHeight(doc, STORED_REST.world)
  const scale = height > 1e-9 ? height : 1
  const differs = [...targets].some(([joint, target]) =>
    joint.getWorldMatrix().some((value, k) => {
      const d = Math.abs(value - target[k]!)
      return k >= 12 && k <= 14 ? d > SAME_REST * scale : d > SAME_REST
    })
  )
  if (!differs) return STORED_REST
  const memo = new Map<Node, Mat4>()
  const world = (node: Node): Mat4 => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const parent = node.getParentNode()
    const m = targets.get(node) ?? (parent === null ? Array.from(node.getMatrix()) : m4Mul(world(parent), Array.from(node.getMatrix())))
    memo.set(node, m)
    return m
  }
  // not a rest pose: three's Xbot keeps its vertices at 1/100 and scales them up in the bind
  const bound = skinnedHeight(doc, world)
  if (height > 1e-9 && bound > 1e-12 && (bound / height > 2 || bound / height < 0.5)) return STORED_REST
  const local = (node: Node): Mat4 => {
    if (!targets.has(node)) return Array.from(node.getMatrix())
    const parent = node.getParentNode()
    if (parent === null) return world(node)
    const parentInverse = m4Invert(world(parent))
    return parentInverse === null ? Array.from(node.getMatrix()) : m4Mul(parentInverse, world(node))
  }
  return { source: 'bind', world, local }
}

export function skeletonInputFromDocument(doc: Document, rest: RestPose = restPoseOf(doc)): { input: SkeletonInput; nodes: Node[] } | null {
  const skins = doc.getRoot().listSkins()
  if (skins.length === 0) return null
  const set = new Set<Node>()
  for (const skin of skins) for (const joint of skin.listJoints()) set.add(joint)
  if (set.size === 0) return null
  const index = new Map<Node, number>()
  const ordered: Node[] = []
  const visit = (node: Node): void => {
    if (index.has(node)) return
    const parent = node.getParentNode()
    if (parent !== null && set.has(parent)) visit(parent)
    index.set(node, ordered.length)
    ordered.push(node)
  }
  // the viewer's order (viewer/motionClips.ts captureRestSkeleton): scene depth first, then joints outside the scene.
  // The rig graph breaks ties between equally deep chains by it.
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0] ?? null
  if (scene !== null) {
    const walk = (node: Node): void => {
      if (set.has(node)) visit(node)
      for (const child of node.listChildren()) walk(child)
    }
    for (const node of scene.listChildren()) walk(node)
  }
  for (const node of set) visit(node)
  const nodes: SkeletonNode[] = ordered.map((node) => {
    const parent = node.getParentNode()
    const parentIndex = parent !== null ? (index.get(parent) ?? -1) : -1
    if (rest.source === 'bind') {
      const own = m4Decompose(rest.local(node))
      return { name: node.getName(), parent: parentIndex, world: rest.world(node), parentWorld: parent !== null ? rest.world(parent) : m4Identity(), translation: own.t, rotation: own.q, scale: own.s }
    }
    const parentWorld: Mat4 = parent !== null ? Array.from(parent.getWorldMatrix()) : m4Identity()
    return {
      name: node.getName(),
      parent: parentIndex,
      world: Array.from(node.getWorldMatrix()),
      parentWorld,
      translation: Array.from(node.getTranslation()) as Vec3,
      rotation: Array.from(node.getRotation()) as Quat,
      scale: Array.from(node.getScale()) as Vec3
    }
  })
  const input: SkeletonInput = { nodes }
  const soles = documentSoles(doc, input, index, rest)
  if (soles.length > 0) input.soles = soles
  return { input, nodes: ordered }
}

/** From the vertices bound mostly to one foot and its toes, like the viewer's `restSoles`. */
function documentSoles(doc: Document, input: SkeletonInput, index: Map<Node, number>, rest: RestPose): SoleSpec[] {
  const joints = soleJoints(input)
  if (joints.length === 0) return []
  const role = new Map<number, { side: 'L' | 'R'; toes: boolean }>()
  for (const leg of joints) {
    role.set(leg.foot, { side: leg.side, toes: false })
    if (leg.toes !== null) role.set(leg.toes, { side: leg.side, toes: true })
  }
  const candidates: SoleCandidate[] = []
  const j: number[] = []
  const w: number[] = []
  const element: number[] = []
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    const skin = node.getSkin()
    if (mesh === null || skin === null) continue
    const skinJoints = skin.listJoints()
    const ibm = skin.getInverseBindMatrices()
    const mats: Mat4[] = skinJoints.map((joint, k) => {
      const world = rest.world(joint)
      if (ibm === null || k >= ibm.getCount()) return world
      ibm.getElement(k, element)
      return m4Mul(world, element)
    })
    const nodeOf = skinJoints.map((joint) => index.get(joint) ?? -1)
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION')
      if (position === null) continue
      const sets = listSkinSets(prim)
      if (sets.length === 0) continue
      const p: number[] = []
      for (let i = 0; i < position.getCount(); i++) {
        const sum = { L: 0, R: 0 }
        const toes = { L: 0, R: 0 }
        for (const set of sets) {
          set.joints.getElement(i, j)
          set.weights.getElement(i, w)
          for (let k = 0; k < j.length; k++) {
            const r = role.get(nodeOf[j[k]!] ?? -1)
            if (r === undefined) continue
            sum[r.side] += w[k] ?? 0
            if (r.toes) toes[r.side] += w[k] ?? 0
          }
        }
        const side = sum.L >= SOLE_MIN_WEIGHT ? 'L' : sum.R >= SOLE_MIN_WEIGHT ? 'R' : null
        if (side === null) continue
        position.getElement(i, p)
        const at: Vec3 = [0, 0, 0]
        let total = 0
        for (const set of sets) {
          set.joints.getElement(i, j)
          set.weights.getElement(i, w)
          for (let k = 0; k < j.length; k++) {
            const weight = w[k] ?? 0
            const m = mats[j[k]!]
            if (!(weight > 0) || m === undefined) continue
            const q = m4Point(m, p as Vec3)
            at[0] += weight * q[0]
            at[1] += weight * q[1]
            at[2] += weight * q[2]
            total += weight
          }
        }
        if (total <= 0) continue
        candidates.push({ side, at: [at[0] / total, at[1] / total, at[2] / total], weight: sum[side], toes: toes[side] / sum[side] })
      }
    }
  }
  return pickSoles(input, joints, candidates)
}

/** Drive of the 权重整理 skirt helpers as rotation tracks, except for helpers the clip animates itself. */
function skirtHelperTracks(skeleton: SkeletonInput, clip: MotionClip): MotionTrack[] {
  const nodes = skeleton.nodes
  const names = nodes.map((n) => n.name)
  const found = findSkirtHelpers(names)
  const legs = found === null ? null : findLegs(names)
  const turned = new Set(clip.tracks.filter((track) => track.path === 'rotation').map((track) => track.joint))
  const helpers = found === null ? null : found.filter((joint) => !turned.has(joint))
  const grid = clip.tracks[0]?.times
  if (helpers === null || helpers.length === 0 || legs === null || grid === undefined || grid.length === 0) return []
  const shared = clip.tracks.every((track) => track.times === grid)
  const times = shared ? grid : allKeyTimes(clip)
  const restWorld = (i: number): Quat => m4Decompose(nodes[i]!.world).q
  const restAt = (i: number): Vec3 => m4Translation(nodes[i]!.world)
  const rest = skirtRestPose(qIdentity(), restWorld(legs.hips), [restWorld(legs.thighL), restWorld(legs.thighR)], [restAt(legs.thighL), restAt(legs.thighR)], [restAt(legs.calfL), restAt(legs.calfR)])
  const rotationTracks = new Map<number, MotionTrack>()
  for (const track of clip.tracks) if (track.path === 'rotation') rotationTracks.set(track.joint, track)
  const parentRest = nodes.map((n) => m4Decompose(n.parentWorld).q)
  const world: Quat[] = nodes.map(() => qIdentity())
  const out = helpers.map((joint) => ({ joint, path: 'rotation' as const, times, values: new Float32Array(times.length * 4) }))
  for (let k = 0; k < times.length; k++) {
    for (let i = 0; i < nodes.length; i++) {
      const track = rotationTracks.get(i)
      const local: Quat = track === undefined ? nodes[i]!.rotation : shared ? (track.values.length >= (k + 1) * 4 ? [track.values[k * 4]!, track.values[k * 4 + 1]!, track.values[k * 4 + 2]!, track.values[k * 4 + 3]!] : nodes[i]!.rotation) : (trackValueAt(track, times[k]!) as Quat)
      const parent = nodes[i]!.parent
      world[i] = qNormalize(qMul(parent >= 0 ? world[parent]! : parentRest[i]!, local))
    }
    const rotations = skirtHelperRotations(rest, qIdentity(), world[legs.hips]!, [world[legs.thighL]!, world[legs.thighR]!])
    helpers.forEach((joint, s) => out[s]!.values.set(rotations[found!.indexOf(joint)]!, k * 4))
  }
  return out
}

function allKeyTimes(clip: MotionClip): Float32Array {
  const set = new Set<number>()
  for (const track of clip.tracks) for (const t of track.times) set.add(t)
  return Float32Array.from([...set].sort((a, b) => a - b))
}

export function trackValueAt(track: MotionTrack, t: number): number[] {
  const size = track.path === 'rotation' ? 4 : 3
  const times = track.times
  const n = times.length
  const at = (k: number): number[] => Array.from(track.values.subarray(k * size, k * size + size))
  if (n === 0) return []
  if (t <= times[0]!) return at(0)
  if (t >= times[n - 1]!) return at(n - 1)
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid]! <= t) lo = mid
    else hi = mid
  }
  const a = at(lo)
  if (track.interpolation === 'step') return a
  const b = at(hi)
  const span = times[hi]! - times[lo]!
  const u = span > 0 ? (t - times[lo]!) / span : 0
  if (size === 3) return [a[0]! + (b[0]! - a[0]!) * u, a[1]! + (b[1]! - a[1]!) * u, a[2]! + (b[2]! - a[2]!) * u]
  let dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!
  const sign = dot < 0 ? -1 : 1
  dot *= sign
  if (dot > 0.9995) return qNormalize([a[0]! + (sign * b[0]! - a[0]!) * u, a[1]! + (sign * b[1]! - a[1]!) * u, a[2]! + (sign * b[2]! - a[2]!) * u, a[3]! + (sign * b[3]! - a[3]!) * u])
  const theta = Math.acos(Math.min(1, dot))
  const s = Math.sin(theta)
  const wa = Math.sin((1 - u) * theta) / s
  const wb = (sign * Math.sin(u * theta)) / s
  return [a[0]! * wa + b[0]! * wb, a[1]! * wa + b[1]! * wb, a[2]! * wa + b[2]! * wb, a[3]! * wa + b[3]! * wb]
}

/** `file-scene/1` speeds are in scene units, which the new root scales. */
export function scaleStatedSpeeds(doc: Document, scale: number): void {
  if (!(scale > 0) || !Number.isFinite(scale) || scale === 1) return
  for (const animation of doc.getRoot().listAnimations()) {
    const extras = animation.getExtras() as Record<string, unknown>
    const stated = statedSpeed(extras)
    if (stated === null || stated.space !== SPEED_SPACE_FILE) continue
    const next = stated.speed * scale
    animation.setExtras(Number.isFinite(next) && next > 0 ? { ...extras, speed: next } : withoutSpeed(extras))
  }
}

/** Case does not count: a designed walk replaces the Walk of the file. */
function removeAnimations(doc: Document, names: readonly string[]): void {
  const removed = new Set(names.map((name) => name.toLowerCase()))
  for (const animation of doc.getRoot().listAnimations().filter((a) => removed.has(a.getName().toLowerCase()))) {
    const accessors = new Set<Accessor>()
    for (const sampler of animation.listSamplers()) {
      const input = sampler.getInput()
      const output = sampler.getOutput()
      if (input !== null) accessors.add(input)
      if (output !== null) accessors.add(output)
    }
    for (const channel of animation.listChannels()) channel.dispose()
    for (const sampler of animation.listSamplers()) sampler.dispose()
    animation.dispose()
    for (const accessor of accessors) if (accessor.listParents().every((p) => p.propertyType === 'Root')) accessor.dispose()
  }
}

/** `name:path` of the targets with more than one channel (validator: ANIMATION_DUPLICATE_TARGETS). */
function duplicateTargets(animation: ReturnType<Document['createAnimation']>): string[] {
  const seen = new Map<Node | null, Set<string>>()
  const twice = new Set<string>()
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode()
    const path = channel.getTargetPath() ?? '?'
    const paths = seen.get(node) ?? new Set<string>()
    if (paths.has(path)) twice.add(`${node?.getName() ?? '?'}:${path}`)
    seen.set(node, paths.add(path))
  }
  return [...twice]
}

/** Replaces clips of the same name and sets `extras: { designed: true, loop }`. `reason` says why nothing was written. */
export function applyMotions(doc: Document, file: MotionsFile): { outcome: PipelineMotionOutcome; reason: string | null } {
  const empty = (reason: string): ReturnType<typeof applyMotions> => ({ outcome: { clips: [], joints: 0, mapped: 0, humanoid: false }, reason })
  const rest = restPoseOf(doc)
  const skeleton = skeletonInputFromDocument(doc, rest)
  if (skeleton === null) return empty('no motions written: the model has no skeleton')
  if (file.recipes.length === 0 && (file.imported?.length ?? 0) === 0) return empty('no motions written: nothing was designed or imported')
  const { graph, clips, unknown, infeasible } = clipsFromMotions(skeleton.input, file)
  if (unknown.length > 0) {
    const listed = unplayableRecipes({ recipes: unknown })
    const en = listed.map((recipe) => `${recipe.name} (${recipe.revision === null ? 'invalid revision field' : `r${recipe.revision}`})`)
    const names = listed.map((recipe) => recipe.name).join('、')
    throw fail('invalid_input', `This version cannot play these motions: ${en.join(', ')}. Update the app, or delete them in the motion studio.`, `当前版本无法播放以下动作：${names}。请更新应用，或在动作设计台中删除这些动作。`, `次のモーションはこのバージョンで再生できません：${names}。アプリを更新するか、モーションスタジオで削除してください。`, { reason: 'unknown_revision', recipes: listed.map((recipe) => recipe.name) })
  }
  if (infeasible.length > 0) {
    const en = infeasible.map((recipe) => `${recipe.name} (stride ${recipe.stride}, ${recipe.limit === null ? 'no usable stride' : `at most ${recipe.limit}`})`)
    const zh = infeasible.map((recipe) => `${recipe.name}（步幅 ${recipe.stride}，${recipe.limit === null ? '没有可用步幅' : `最大 ${recipe.limit}`}）`)
    const ja = infeasible.map((recipe) => `${recipe.name}（歩幅 ${recipe.stride}、${recipe.limit === null ? '使える歩幅なし' : `最大 ${recipe.limit}`}）`)
    throw fail('invalid_input', `This rig cannot perform these motions: ${en.join(', ')}. Adjust them in the motion studio and save.`, `此骨架无法完成以下动作：${zh.join('、')}。请在动作设计台调整后保存。`, `次のモーションはこのスケルトンでは動かせません：${ja.join('、')}。モーションスタジオで調整して保存してください。`, { reason: 'infeasible_motion', recipes: infeasible.map((recipe) => recipe.name) })
  }
  const summary = describeGraph(graph)
  if (graph.mapped === 0) return empty(`no motions written: no joint could be given a role (${summary})`)

  const root = doc.getRoot()
  const buffer = root.listBuffers()[0] ?? doc.createBuffer()
  const written: string[] = []
  const storedOf = (index: number): JointPose | null => {
    const node = skeleton.nodes[index]
    return node === undefined ? null : { translation: Array.from(node.getTranslation()) as Vec3, rotation: Array.from(node.getRotation()) as Quat, scale: Array.from(node.getScale()) as Vec3 }
  }
  // a clip without tracks moves nothing on this rig
  const moving = clips.filter((clip) => clip.tracks.length > 0)
  removeAnimations(doc, moving.map((clip) => clip.name))
  for (const clip of moving) {
    clip.tracks.push(...skirtHelperTracks(skeleton.input, clip))
    // `loop` is read by the viewer and the Unity plugin (ClipIntent), `speed` is in the file's scene units
    const animation = doc.createAnimation(clip.name).setExtras({ designed: true, loop: clip.loop, ...(clip.speed !== undefined ? { speed: clip.speed, speedSpace: SPEED_SPACE_FILE } : {}) })
    // one time accessor per key list. Stepped curves have their own keys and STEP interpolation
    const timeAccessors = new Map<Float32Array, ReturnType<Document['createAccessor']>>()
    const timesOf = (keys: Float32Array): ReturnType<Document['createAccessor']> => {
      let accessor = timeAccessors.get(keys)
      if (accessor === undefined) {
        accessor = doc.createAccessor().setType('SCALAR').setArray(Float32Array.from(keys)).setBuffer(buffer)
        timeAccessors.set(keys, accessor)
      }
      return accessor
    }
    for (const track of clip.tracks) {
      const sampler = doc
        .createAnimationSampler()
        .setInterpolation(track.interpolation === 'step' ? 'STEP' : 'LINEAR')
        .setInput(timesOf(track.times))
        .setOutput(doc.createAccessor().setType(track.path === 'rotation' ? 'VEC4' : 'VEC3').setArray(Float32Array.from(track.values)).setBuffer(buffer))
      const channel = doc.createAnimationChannel().setTargetNode(skeleton.nodes[track.joint]!).setTargetPath(track.path).setSampler(sampler)
      animation.addSampler(sampler).addChannel(channel)
    }
    // joints the clip does not key get the bind pose as constant channels (shared/motion/restChannels.ts)
    if (rest.source === 'bind') {
      const keyed = new Set(clip.tracks.map((track) => `${track.joint}:${track.path}`))
      const channels = restChannels(skeleton.input, storedOf, (joint, path) => keyed.has(`${joint}:${path}`))
      if (channels.length > 0) {
        const first = Math.min(...clip.tracks.map((track) => track.times[0]!))
        const last = Math.max(...clip.tracks.map((track) => track.times[track.times.length - 1]!))
        const span = last > first ? [first, last] : [first]
        const restTimes = doc.createAccessor().setType('SCALAR').setArray(Float32Array.from(span)).setBuffer(buffer)
        for (const rested of channels) {
          const values = span.flatMap(() => rested.value)
          const sampler = doc
            .createAnimationSampler()
            .setInterpolation('LINEAR')
            .setInput(restTimes)
            .setOutput(doc.createAccessor().setType(rested.path === 'rotation' ? 'VEC4' : 'VEC3').setArray(Float32Array.from(values)).setBuffer(buffer))
          const channel = doc.createAnimationChannel().setTargetNode(skeleton.nodes[rested.joint]!).setTargetPath(rested.path).setSampler(sampler)
          animation.addSampler(sampler).addChannel(channel)
        }
      }
    }
    const twice = duplicateTargets(animation)
    if (twice.length > 0) {
      throw fail('internal', `Could not bake "${clip.name}": its animation channels are duplicated (${twice.join(', ')}).`, `动作「${clip.name}」烘焙失败，动画通道重复（${twice.join('、')}）。`, `モーション「${clip.name}」をベイクできませんでした。アニメーションチャンネルが重複しています（${twice.join('、')}）。`, { reason: 'duplicate_channels', clip: clip.name, targets: twice })
    }
    written.push(clip.name)
  }
  return { outcome: { clips: written, joints: graph.joints.length, mapped: graph.mapped, humanoid: graph.humanoid }, reason: written.length === 0 ? summary : null }
}
