// Tracks are bound by bone uuid: FBX names may hold dots, slashes or duplicates.
import * as THREE from 'three'
import { computeVisibleBounds } from './framing'
import type { Mat4, Quat, Vec3 } from '@shared/motion/math'
import { clipsFromMotions } from '@shared/motion/recipe'
import { REST_CHANNEL_TOLERANCE, restChannels } from '@shared/motion/restChannels'
import type { JointPose } from '@shared/motion/restChannels'
import type { InfeasibleRecipe, MotionsFile } from '@shared/motion/recipe'
import type { RigGraph, SkeletonInput, SkeletonNode } from '@shared/motion/rigGraph'
import { SOLE_MIN_WEIGHT, pickSoles, soleJoints } from '@shared/motion/soles'
import type { SoleCandidate, SoleSpec } from '@shared/motion/soles'
import type { MotionClip } from '@shared/motion/templates'
import { SPEED_SPACE_ROOT } from '@shared/motion/speedSpace'
import type { ClipStatement } from '@shared/motion/speedSpace'

/** Rest pose in the model root's frame, parents before children. */
export interface RestSkeleton {
  input: SkeletonInput
  bones: THREE.Object3D[]
}

const filePoses = new WeakMap<THREE.Object3D, JointPose>()

export function filePoseOf(bone: THREE.Object3D): JointPose | null {
  return filePoses.get(bone) ?? null
}

/** Undoes `poseToBind`, for the joint defaults of an export. */
export function restoreFilePose(root: THREE.Object3D): void {
  root.traverse((object) => {
    const pose = filePoses.get(object)
    if (pose === undefined) return
    object.position.fromArray(pose.translation)
    object.quaternion.fromArray(pose.rotation)
    object.scale.fromArray(pose.scale)
    object.updateMatrix()
  })
  root.updateMatrixWorld(true)
}

/** Constant tracks for unkeyed bone values where the file's pose differs from `rest`. */
export function addRestTracks(clip: THREE.AnimationClip, rest: RestSkeleton): void {
  const index = new Map(rest.bones.map((bone, k) => [bone.uuid, k]))
  const keyed = new Set<string>()
  let first = Infinity
  let last = -Infinity
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.')
    const joint = index.get(track.name.slice(0, dot))
    const property = track.name.slice(dot + 1)
    const path = property === 'quaternion' ? 'rotation' : property === 'position' ? 'translation' : property === 'scale' ? 'scale' : null
    if (joint !== undefined && path !== null) keyed.add(`${joint}:${path}`)
    if (track.times.length > 0) {
      first = Math.min(first, track.times[0]!)
      last = Math.max(last, track.times[track.times.length - 1]!)
    }
  }
  if (!(last >= first)) return
  const channels = restChannels(
    rest.input,
    (joint) => {
      const bone = rest.bones[joint]
      return bone === undefined ? null : filePoseOf(bone)
    },
    (joint, path) => keyed.has(`${joint}:${path}`)
  )
  const times = last > first ? [first, last] : [first]
  for (const channel of channels) {
    const bone = rest.bones[channel.joint]!
    const values = times.flatMap(() => channel.value)
    clip.tracks.push(
      channel.path === 'rotation'
        ? new THREE.QuaternionKeyframeTrack(`${bone.uuid}.quaternion`, times, values)
        : new THREE.VectorKeyframeTrack(`${bone.uuid}.${channel.path === 'translation' ? 'position' : 'scale'}`, times, values)
    )
  }
}

const SAME_FILE_POSE = 1e-5

const TRS_PATHS: ReadonlyArray<{ property: 'position' | 'quaternion' | 'scale'; read: (pose: JointPose) => readonly number[] }> = [
  { property: 'position', read: (pose) => pose.translation },
  { property: 'quaternion', read: (pose) => pose.rotation },
  { property: 'scale', read: (pose) => pose.scale }
]

// The app shows skinned models in their bind pose. Channels a clip leaves unkeyed get constant tracks with the file's
// own pose, on a clone.
export function fileClipsOnFilePose(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): THREE.AnimationClip[] {
  const differing: Array<{ bone: THREE.Object3D; property: 'position' | 'quaternion' | 'scale'; value: number[] }> = []
  const byName = new Map<string, THREE.Object3D[]>()
  const byUuid = new Map<string, THREE.Object3D>()
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity)
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
  const world = new THREE.Vector3()
  root.updateMatrixWorld(true)
  root.traverse((object) => {
    byUuid.set(object.uuid, object)
    if (object.name !== '') {
      const list = byName.get(object.name)
      if (list === undefined) byName.set(object.name, [object])
      else list.push(object)
    }
    if (filePoses.has(object)) {
      object.getWorldPosition(world)
      lo.min(world)
      hi.max(world)
    }
  })
  const span = hi.x >= lo.x ? hi.distanceTo(lo) : 0
  const size = span > 0 ? span : 1
  let largest = 0
  root.traverse((object) => {
    const file = filePoses.get(object)
    if (file === undefined) return
    const now: JointPose = { translation: object.position.toArray() as Vec3, rotation: object.quaternion.toArray() as Quat, scale: object.scale.toArray() as Vec3 }
    for (const { property, read } of TRS_PATHS) {
      const a = read(file)
      let b = read(now)
      if (property === 'quaternion' && a.reduce((sum, v, k) => sum + v * b[k]!, 0) < 0) b = b.map((v) => -v)
      const scale = property === 'position' ? size : 1
      const d = Math.max(...a.map((v, k) => Math.abs(v - b[k]!))) / scale
      largest = Math.max(largest, d)
      if (d > REST_CHANNEL_TOLERANCE) differing.push({ bone: object, property, value: [...a] })
    }
  })
  if (differing.length === 0 || largest <= SAME_FILE_POSE) return [...clips]
  return clips.map((clip) => {
    if (isDesignedClip(clip)) return clip
    const keyed = new Set<string>()
    let first = Infinity
    let last = -Infinity
    for (const track of clip.tracks) {
      if (track.times.length > 0) {
        first = Math.min(first, track.times[0]!)
        last = Math.max(last, track.times[track.times.length - 1]!)
      }
      let parsed: ReturnType<typeof THREE.PropertyBinding.parseTrackName>
      try {
        parsed = THREE.PropertyBinding.parseTrackName(track.name)
      } catch {
        continue
      }
      // `Mesh.bones[Joint].quaternion` targets the object named by the index
      const name = parsed.objectName ? String(parsed.objectIndex ?? '') : parsed.nodeName
      const own = byUuid.get(name)
      const targets = own !== undefined ? [own] : (byName.get(name) ?? [])
      for (const target of targets) keyed.add(`${target.uuid}:${parsed.propertyName}`)
    }
    if (!(last >= first)) {
      first = 0
      last = Math.max(0, clip.duration)
    }
    const times = last > first ? [first, last] : [first]
    const tracks: THREE.KeyframeTrack[] = []
    for (const d of differing) {
      if (keyed.has(`${d.bone.uuid}:${d.property}`)) continue
      const values = times.flatMap(() => d.value)
      const path = `${d.bone.uuid}.${d.property}`
      tracks.push(d.property === 'quaternion' ? new THREE.QuaternionKeyframeTrack(path, times, values) : new THREE.VectorKeyframeTrack(path, times, values))
    }
    if (tracks.length === 0) return clip
    const copy = new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks, ...tracks], clip.blendMode)
    copy.userData = JSON.parse(JSON.stringify(clip.userData ?? {})) as Record<string, unknown>
    return copy
  })
}

function drawnHeight(root: THREE.Object3D): number {
  const bounds = new THREE.Box3()
  computeVisibleBounds(root, bounds, true)
  return bounds.getSize(new THREE.Vector3()).y
}

/** Some animated FBX files (Tripo's) store an animation frame as the default transforms. */
export function poseToBind(root: THREE.Object3D): void {
  root.updateMatrixWorld(true)
  // A bind pose that changes the drawn size more than twice is no rest pose (three's Xbot stores vertices at 1/100).
  // The file's own pose is used then.
  const shownHeight = drawnHeight(root)
  const meshes: THREE.SkinnedMesh[] = []
  root.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(object as THREE.SkinnedMesh)
  })
  meshes.sort((a, b) => (b.skeleton?.bones.length ?? 0) - (a.skeleton?.bones.length ?? 0))
  const targets = new Map<THREE.Object3D, THREE.Matrix4>()
  const base = new THREE.Matrix4()
  const bindInverse = new THREE.Matrix4()
  for (const mesh of meshes) {
    const skeleton = mesh.skeleton
    if (skeleton === undefined || skeleton === null || skeleton.bones.length === 0) continue
    // undeformed: bone.matrixWorld · boneInverse · bindMatrix = mesh.matrixWorld
    base.multiplyMatrices(mesh.matrixWorld, bindInverse.copy(mesh.bindMatrix).invert())
    skeleton.bones.forEach((bone, i) => {
      const boneInverse = skeleton.boneInverses[i]
      if (bone === undefined || bone === null || boneInverse === undefined || targets.has(bone)) return
      targets.set(bone, new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().copy(boneInverse).invert()))
    })
  }
  if (targets.size === 0) return
  const saved = new Map<THREE.Object3D, { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }>()
  for (const bone of targets.keys()) saved.set(bone, { position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone() })
  for (const [bone, s] of saved) if (!filePoses.has(bone)) filePoses.set(bone, { translation: s.position.toArray() as Vec3, rotation: s.quaternion.toArray() as Quat, scale: s.scale.toArray() as Vec3 })
  const local = new THREE.Matrix4()
  const parentInverse = new THREE.Matrix4()
  root.traverse((object) => {
    const target = targets.get(object)
    if (target === undefined) return
    const parent = object.parent
    if (parent !== null) local.multiplyMatrices(parentInverse.copy(parent.matrixWorld).invert(), target)
    else local.copy(target)
    local.decompose(object.position, object.quaternion, object.scale)
    object.updateMatrix()
    object.matrixWorld.copy(target)
  })
  root.updateMatrixWorld(true)
  const bindHeight = drawnHeight(root)
  if (shownHeight > 1e-6 && bindHeight > 1e-9 && (bindHeight / shownHeight > 2 || bindHeight / shownHeight < 0.5)) {
    for (const [bone, s] of saved) {
      bone.position.copy(s.position)
      bone.quaternion.copy(s.quaternion)
      bone.scale.copy(s.scale)
      bone.updateMatrix()
    }
    root.updateMatrixWorld(true)
  }
}

/** Relative to `root`. Call before any clip has posed the bones. */
export function captureRestSkeleton(root: THREE.Object3D): RestSkeleton | null {
  poseToBind(root)
  const bones: THREE.Bone[] = []
  root.traverse((object) => {
    if ((object as THREE.Bone).isBone) bones.push(object as THREE.Bone)
  })
  if (bones.length === 0) return null
  const set = new Set<THREE.Object3D>(bones)
  const ordered: THREE.Bone[] = []
  const index = new Map<THREE.Object3D, number>()
  const visit = (bone: THREE.Bone): void => {
    if (index.has(bone)) return
    const parent = bone.parent
    if (parent !== null && set.has(parent)) visit(parent as THREE.Bone)
    index.set(bone, ordered.length)
    ordered.push(bone)
  }
  for (const bone of bones) visit(bone)
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const scratch = new THREE.Matrix4()
  const relative = (object: THREE.Object3D): Mat4 => scratch.multiplyMatrices(rootInverse, object.matrixWorld).toArray() as number[]
  const nodes: SkeletonNode[] = ordered.map((bone) => {
    const parent = bone.parent
    // GLTFLoader strips dots, colons and slashes from node names and keeps the original in userData
    const original = (bone.userData as { name?: unknown }).name
    return {
      name: typeof original === 'string' && original.length > 0 ? original : bone.name,
      parent: parent !== null ? (index.get(parent) ?? -1) : -1,
      world: relative(bone),
      parentWorld: parent !== null ? relative(parent) : new THREE.Matrix4().toArray(),
      translation: bone.position.toArray() as Vec3,
      rotation: bone.quaternion.toArray() as Quat,
      scale: bone.scale.toArray() as Vec3
    }
  })
  const input: SkeletonInput = { nodes }
  const soles = restSoles(root, input, index, rootInverse)
  if (soles.length > 0) input.soles = soles
  return { input, bones: ordered }
}

function restSoles(root: THREE.Object3D, input: SkeletonInput, index: Map<THREE.Object3D, number>, rootInverse: THREE.Matrix4): SoleSpec[] {
  const joints = soleJoints(input)
  if (joints.length === 0) return []
  const role = new Map<number, { side: 'L' | 'R'; toes: boolean }>()
  for (const leg of joints) {
    role.set(leg.foot, { side: leg.side, toes: false })
    if (leg.toes !== null) role.set(leg.toes, { side: leg.side, toes: true })
  }
  const candidates: SoleCandidate[] = []
  const v = new THREE.Vector3()
  root.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    const skinIndex = mesh.geometry.getAttribute('skinIndex')
    const skinWeight = mesh.geometry.getAttribute('skinWeight')
    if (skinIndex === undefined || skinWeight === undefined) return
    const nodeOf = mesh.skeleton.bones.map((bone) => index.get(bone) ?? -1)
    for (let i = 0; i < skinIndex.count; i++) {
      const sum = { L: 0, R: 0 }
      const toes = { L: 0, R: 0 }
      for (let k = 0; k < skinIndex.itemSize; k++) {
        const r = role.get(nodeOf[skinIndex.getComponent(i, k)] ?? -1)
        if (r === undefined) continue
        const w = skinWeight.getComponent(i, k)
        sum[r.side] += w
        if (r.toes) toes[r.side] += w
      }
      const side = sum.L >= SOLE_MIN_WEIGHT ? 'L' : sum.R >= SOLE_MIN_WEIGHT ? 'R' : null
      if (side === null) continue
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).applyMatrix4(rootInverse)
      candidates.push({ side, at: [v.x, v.y, v.z], weight: sum[side], toes: toes[side] / sum[side] })
    }
  })
  return pickSoles(input, joints, candidates)
}

/** `speed` is in units of the captured root's local frame. */
export type DesignedClipData = ClipStatement

/** Clips synthesised in this session. A re-imported export also carries `designed` in its userData. */
const synthesised = new WeakSet<THREE.AnimationClip>()

export function isDesignedClip(clip: THREE.AnimationClip): boolean {
  return synthesised.has(clip)
}

/** Loop flag of `{ designed, loop }` in userData or the file's animation extras, null when absent. */
export function explicitLoop(clip: THREE.AnimationClip): boolean | null {
  const data = clip.userData as { designed?: unknown; loop?: unknown } | null | undefined
  if (data === null || data === undefined || data.designed !== true || typeof data.loop !== 'boolean') return null
  return data.loop
}

export function threeClipFromMotion(clip: MotionClip, bones: readonly THREE.Object3D[]): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = []
  for (const track of clip.tracks) {
    const bone = bones[track.joint]
    if (bone === undefined) continue
    const times = Array.from(track.times)
    const values = Array.from(track.values)
    const interpolation = track.interpolation === 'step' ? THREE.InterpolateDiscrete : undefined
    tracks.push(track.path === 'rotation' ? new THREE.QuaternionKeyframeTrack(`${bone.uuid}.quaternion`, times, values, interpolation) : new THREE.VectorKeyframeTrack(`${bone.uuid}.position`, times, values, interpolation))
  }
  const result = new THREE.AnimationClip(clip.name, clip.duration, tracks)
  result.userData = { designed: true, loop: clip.loop, ...(clip.speed !== undefined ? { speed: clip.speed, speedSpace: SPEED_SPACE_ROOT } : {}) } satisfies DesignedClipData
  synthesised.add(result)
  return result
}

// `infeasible`: walks (revision ≥ 5) this rig cannot do. `unplayable`: names of all saved recipes that gave no clip.
export function synthesiseMotionClips(rest: RestSkeleton, file: MotionsFile): { graph: RigGraph; clips: THREE.AnimationClip[]; infeasible: InfeasibleRecipe[]; unplayable: string[] } {
  const { graph, clips, infeasible } = clipsFromMotions(rest.input, file)
  const playable = clips.filter((clip) => clip.tracks.length > 0)
  const made = new Set(playable.map((clip) => clip.name))
  const unplayable = [...new Set(file.recipes.map((recipe) => recipe.name))].filter((name) => !made.has(name))
  return { graph, clips: playable.map((clip) => threeClipFromMotion(clip, rest.bones)), infeasible, unplayable }
}
