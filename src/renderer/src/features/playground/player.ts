// Prepares a loaded model as the player of the 试机场 and the 靶场.

import * as THREE from 'three'
import { nodeRole } from '@shared/domain/postprocess'
import type { Vec3 } from '@shared/motion/math'
import { uniformScaleOf } from '@shared/motion/speedSpace'
import { mappingOverrides, sameClipName } from '@shared/motion/recipe'
import type { MotionsFile } from '@shared/motion/recipe'
import { mapSkeleton } from '@shared/motion/rigGraph'
import type { RigGraph } from '@shared/motion/rigGraph'
import type { LoadedModel } from '@/viewer'
import { captureRestSkeleton, fileClipsOnFilePose, synthesiseMotionClips } from '@/viewer'
import { explicitLoop } from '@/viewer/motionClips'
import type { RestSkeleton } from '@/viewer/motionClips'
import { smoothModelFaces } from '@/viewer/faceSmoothing'
import { computeVisibleBounds } from '@/viewer/framing'
import { LodController } from '@/viewer/lod'
import { canonicalBindings } from './bindings'
import { declaredSpeed } from './pace'
import type { NaturalSpeed } from './pace'

export interface PreparedPlayer {
  root: THREE.Object3D
  clips: THREE.AnimationClip[]
  rest: RestSkeleton | null
  graph: RigGraph | null
  /** Metres, after `fitScale`. */
  height: number
  radius: number
  fitScale: number
  /** Saved motions without a clip on this rig. The file's clip of the same name plays. */
  standIns: string[]
}

/** Turns a horizontal forward axis onto +Z. Tripo characters can face +X. */
function forwardYaw(forward: Vec3): number {
  const length = Math.hypot(forward[0], forward[2])
  if (length < 1e-6) return 0
  const yaw = -Math.atan2(forward[0] / length, forward[2] / length)
  return Math.abs(yaw) < (3 * Math.PI) / 180 ? 0 : yaw
}

/** Feet on y = 0, centred on x / z. The caller scales the holder by `fitScale`. */
export function preparePlayer(loaded: LoadedModel, options: { faceSmoothing: boolean; motions: MotionsFile | null }): PreparedPlayer {
  const root = loaded.root
  // shows the first level of each LOD chain, as in the viewport
  new LodController(root)
  root.traverse((object) => {
    // GLTFLoader keeps the original name in userData
    if (nodeRole((object.userData as { name?: string }).name ?? object.name, []).kind === 'collider') object.visible = false
    const mesh = object as THREE.Mesh
    if (mesh.isMesh) {
      mesh.castShadow = true
      mesh.receiveShadow = false
      mesh.frustumCulled = false
    }
  })
  if (options.faceSmoothing) smoothModelFaces(root)
  // bind pose as rest pose: an animated FBX can store an animation frame in its nodes
  const rest = captureRestSkeleton(root)
  // designed clips (extras `designed: true`) go first: the bake writes them last, and roles go by order
  const ownClips = fileClipsOnFilePose(root, loaded.animations)
  const clips = [...ownClips.filter((clip) => explicitLoop(clip) !== null), ...ownClips.filter((clip) => explicitLoop(clip) === null)]
  let graph: RigGraph | null = null
  let standIns: string[] = []
  if (rest !== null && options.motions !== null && (options.motions.recipes.length > 0 || (options.motions.imported?.length ?? 0) > 0)) {
    const synthesised = synthesiseMotionClips(rest, options.motions)
    clips.unshift(...synthesised.clips)
    graph = synthesised.graph
    standIns = synthesised.unplayable.filter((name) => loaded.animations.some((clip) => sameClipName(clip.name, name)))
  }
  if (graph === null && rest !== null) graph = mapSkeleton(rest.input, options.motions === null ? undefined : mappingOverrides(options.motions))
  const seen = new Set<string>()
  const unique = clips.filter((clip) => (seen.has(clip.name.toLowerCase()) ? false : (seen.add(clip.name.toLowerCase()), true)))
  // file clips bind by name, designed ones by uuid: one path per bone (bindings.ts)
  const bound = canonicalBindings(root, unique)
  // the parts of an assembly face +X
  const assembled = root.children.some((scene) => scene.userData.assemblyFrame !== undefined)
  const yaw = graph !== null && graph.axes.forwardKnown ? forwardYaw(graph.axes.forward) : assembled ? forwardYaw([1, 0, 0]) : 0
  root.rotation.set(0, yaw, 0)
  root.updateMatrixWorld(true)
  const bounds = new THREE.Box3()
  if (!computeVisibleBounds(root, bounds, true)) bounds.setFromObject(root)
  const size = bounds.getSize(new THREE.Vector3())
  const rawHeight = Math.max(size.y, 1e-3)
  const fitScale = rawHeight < 0.3 || rawHeight > 6 ? 1.7 / rawHeight : 1
  const centre = bounds.getCenter(new THREE.Vector3())
  root.position.set(-centre.x, -bounds.min.y, -centre.z)
  const height = rawHeight * fitScale
  const radius = Math.min(1.2, Math.max(0.15, (Math.max(size.x, size.z) * fitScale) / 2))
  return { root, clips: bound, rest, graph, height, radius, fitScale, standIns }
}

export function hipsBone(player: PreparedPlayer): THREE.Object3D | null {
  if (player.graph === null || player.rest === null || player.graph.hips < 0) return null
  return player.rest.bones[player.graph.hips] ?? null
}

export function locomotionNaturalSpeed(clip: THREE.AnimationClip, player: PreparedPlayer, travel: Vec3 | null, axis: 'forward' | 'lateral' = 'forward'): NaturalSpeed | null {
  if (!(clip.duration > 0.05)) return null
  const root = player.root
  root.updateMatrixWorld(true)
  // null for a sheared or mirrored root, which has no single scale factor
  const worldScale = uniformScaleOf(root.matrixWorld.elements)
  const declared = declaredSpeed(clip)
  if (axis === 'forward' && travel === null && declared !== null && worldScale !== null) return { speed: declared * worldScale, source: 'declared' }
  const estimated = (speed: number | null): NaturalSpeed | null => (speed === null ? null : { speed, source: 'estimated' })
  if (travel !== null) {
    if (worldScale === null) return null
    const distance = Math.hypot(travel[0], travel[2]) * worldScale
    return estimated(distance > 1e-6 ? distance / clip.duration : null)
  }
  if (player.rest === null || player.graph === null) return null
  const feet = player.graph.joints.filter((j) => !j.helper && (j.role === 'foot' || j.role === 'toes'))
  const chosen = feet.some((j) => j.role === 'foot') ? feet.filter((j) => j.role === 'foot') : feet
  const bones = chosen.map((j) => player.rest!.bones[j.index]).filter((b): b is THREE.Object3D => b !== undefined)
  if (bones.length < 2) return null
  const all = player.rest.bones
  const saved = all.map((bone) => ({ position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone() }))
  const mixer = new THREE.AnimationMixer(root)
  let spread = 0
  let cycles = 1
  try {
    const action = mixer.clipAction(clip)
    action.reset()
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    // parent frame: +Z ahead, +X to the side (the root carries the forward yaw)
    const frame = root.parent ?? root
    const direction = new THREE.Vector3(axis === 'forward' ? 0 : 1, 0, axis === 'forward' ? 1 : 0).applyQuaternion(frame.getWorldQuaternion(new THREE.Quaternion())).setY(0).normalize()
    const samples = 48
    const p = new THREE.Vector3()
    // sign changes of the lead count the cycles (a clip can hold two)
    const lead: number[] = []
    for (let k = 0; k < samples; k++) {
      mixer.setTime((k / samples) * clip.duration)
      root.updateMatrixWorld(true)
      let min = Infinity
      let max = -Infinity
      const along: number[] = []
      for (const bone of bones) {
        const a = bone.getWorldPosition(p).dot(direction)
        along.push(a)
        if (a < min) min = a
        if (a > max) max = a
      }
      spread = Math.max(spread, max - min)
      lead.push(along[0]! - along[1]!)
    }
    action.stop()
    mixer.uncacheClip(clip)
    const mean = lead.reduce((s, v) => s + v, 0) / lead.length
    let crossings = 0
    for (let k = 1; k < lead.length; k++) if ((lead[k]! - mean) * (lead[k - 1]! - mean) < 0) crossings++
    cycles = Math.max(1, Math.round(crossings / 2))
  } finally {
    all.forEach((bone, i) => {
      const s = saved[i]!
      bone.position.copy(s.position)
      bone.quaternion.copy(s.quaternion)
      bone.scale.copy(s.scale)
    })
    root.updateMatrixWorld(true)
  }
  return estimated(spread > 1e-4 ? (2 * spread * cycles) / clip.duration : null)
}

const UPPER_BODY_ROLES: ReadonlySet<string> = new Set(['spine', 'chest', 'neck', 'head', 'shoulder', 'upperArm', 'lowerArm', 'hand'])

/** Tracks from spine to hands, null when the clip has none. */
export function upperBodyClip(clip: THREE.AnimationClip, player: PreparedPlayer, name: string): THREE.AnimationClip | null {
  const targets = upperBodyTargets(player)
  if (targets === null) return null
  const tracks = clip.tracks.filter((track) => targets.has(trackTarget(track)))
  if (tracks.length === 0) return null
  return new THREE.AnimationClip(name, clip.duration, tracks.map((track) => track.clone()))
}

function upperBodyTargets(player: PreparedPlayer): Set<string> | null {
  if (player.graph === null || player.rest === null) return null
  const targets = new Set<string>()
  for (const joint of player.graph.joints) {
    if (!UPPER_BODY_ROLES.has(joint.role)) continue
    const bone = player.rest.bones[joint.index]
    if (bone === undefined) continue
    targets.add(bone.uuid)
    targets.add(bone.name)
  }
  return targets
}

function trackTarget(track: THREE.KeyframeTrack): string {
  const dot = track.name.lastIndexOf('.')
  return dot < 0 ? track.name : track.name.slice(0, dot)
}

/** Upper body (spine to hands) and the rest. A clip that keys one half plays whole. null without a mapped rig. */
export function bodyLayerSplit(player: PreparedPlayer): ((clip: THREE.AnimationClip) => { lower: THREE.AnimationClip; upper: THREE.AnimationClip } | null) | null {
  const targets = upperBodyTargets(player)
  if (targets === null || targets.size === 0) return null
  return (clip) => {
    const upper = clip.tracks.filter((track) => targets.has(trackTarget(track)))
    const lower = clip.tracks.filter((track) => !targets.has(trackTarget(track)))
    if (upper.length === 0 || lower.length === 0) return null
    return {
      lower: new THREE.AnimationClip(`${clip.name}#lower`, clip.duration, lower.map((track) => track.clone())),
      upper: new THREE.AnimationClip(`${clip.name}#base-upper`, clip.duration, upper.map((track) => track.clone()))
    }
  }
}

/**
 * Takes the net horizontal travel out of the hips track (Mixamo clips without In Place), sway and bob stay. The track
 * is in parent space (forward is local Y on a Tripo rig), the trend is judged in the model's frame.
 * null when there is no travel to remove.
 */
export function removeRootTravel(clip: THREE.AnimationClip, hips: THREE.Object3D, root: THREE.Object3D, minTravel: number): { clip: THREE.AnimationClip; travel: Vec3 } | null {
  const index = clip.tracks.findIndex((track) => track.name === `${hips.uuid}.position` || track.name === `${hips.name}.position`)
  if (index < 0) return null
  const source = clip.tracks[index]!
  const times = source.times
  const last = times.length - 1
  if (last < 1 || !(times[last]! > times[0]!)) return null
  root.updateMatrixWorld(true)
  // direction from parent to root space, with scale (a Tripo armature scales its bones by 0.01)
  const toModel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(hips.parent === null ? new THREE.Matrix4() : hips.parent.matrixWorld)
  const asDirection = (v: THREE.Vector3, m: THREE.Matrix4): THREE.Vector3 => v.clone().applyMatrix4(m).sub(new THREE.Vector3().applyMatrix4(m))
  const values = source.values
  // a glTF CUBICSPLINE key holds in-tangent, value and out-tangent
  const size = source.getValueSize()
  const at = size === 9 ? 3 : 0
  const end = last * size + at
  const delta = new THREE.Vector3(values[end]! - values[at]!, values[end + 1]! - values[at + 1]!, values[end + 2]! - values[at + 2]!)
  const model = asDirection(delta, toModel)
  const horizontal = new THREE.Vector3(model.x, 0, model.z)
  if (horizontal.length() < minTravel) return null
  const local = asDirection(horizontal, toModel.clone().invert())
  const out = clip.clone()
  const track = out.tracks[index]!
  const edited = track.values
  const span = times[last]! - times[0]!
  const lower = (offset: number, by: number): void => {
    edited[offset] = edited[offset]! - local.x * by
    edited[offset + 1] = edited[offset + 1]! - local.y * by
    edited[offset + 2] = edited[offset + 2]! - local.z * by
  }
  for (let i = 0; i <= last; i++) {
    lower(i * size + at, (times[i]! - times[0]!) / span)
    if (size !== 9) continue
    // tangents are per second
    lower(i * size, 1 / span)
    lower(i * size + 6, 1 / span)
  }
  return { clip: out, travel: [horizontal.x, horizontal.y, horizontal.z] }
}

/** Right hand, left hand, or the end of a forearm (`along` = grip along the bone, model units). null for a prop. */
export function handBone(player: PreparedPlayer): { bone: THREE.Object3D; direction: THREE.Vector3; along: number } | null {
  if (player.rest === null || player.graph === null) return null
  for (const role of ['hand', 'lowerArm'] as const) {
    for (const side of ['R', 'L'] as const) {
      const joint = player.graph.joints.find((entry) => entry.role === role && entry.side === side && !entry.helper)
      if (joint === undefined) continue
      const bone = player.rest.bones[joint.index]
      if (bone === undefined) continue
      // along the forearm: the hand of a Tripo rig points its fingers down and sideways while aiming
      const parent = role === 'hand' && joint.parent >= 0 ? player.graph.joints[joint.parent] : undefined
      const aim = parent !== undefined && parent.role === 'lowerArm' ? parent.direction : joint.direction
      return { bone, direction: new THREE.Vector3(aim[0], aim[1], aim[2]), along: role === 'hand' ? 0 : joint.length }
    }
  }
  return null
}
