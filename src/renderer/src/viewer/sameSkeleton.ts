// Motion import from a file with the target's own skeleton (same joint names, tree, rest pose and parent frames).
// Rotations and translations are copied joint for joint, scale is not.

import * as THREE from 'three'
import { IMPORTED_KEYS_MAX, newImportedId } from '@shared/motion/recipe'
import type { ImportedClip, ImportedTrack } from '@shared/motion/recipe'
import type { SkeletonInput } from '@shared/motion/rigGraph'
import { MOTION_SAMPLE_RATE } from '@shared/motion/templates'
import { fileClipsOnFilePose } from './motionClips'
import type { RestSkeleton } from './motionClips'

const POS_TOL = 1e-4
const ROT_TOL = 1e-4
const SCALE_TOL = 1e-4
/** Per matrix element, translations in model units. */
const FRAME_TOL = 1e-4

function closeVec(a: readonly number[], b: readonly number[], tol: number): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > tol) return false
  return true
}

/** Same joints by name, under the same parents, with the same rest pose. */
export function isSameSkeleton(a: SkeletonInput, b: SkeletonInput): boolean {
  const byName = new Map(b.nodes.map((node) => [node.name, node]))
  const names = new Set(a.nodes.map((node) => node.name))
  if (a.nodes.length !== b.nodes.length || names.size !== a.nodes.length || byName.size !== b.nodes.length) return false
  return a.nodes.every((node) => {
    const other = byName.get(node.name)
    if (other === undefined) return false
    const parentA = node.parent >= 0 ? (a.nodes[node.parent]?.name ?? null) : null
    const parentB = other.parent >= 0 ? (b.nodes[other.parent]?.name ?? null) : null
    // q and −q are the same rotation
    const dot = node.rotation[0] * other.rotation[0] + node.rotation[1] * other.rotation[1] + node.rotation[2] * other.rotation[2] + node.rotation[3] * other.rotation[3]
    return (
      parentA === parentB &&
      closeVec(node.translation, other.translation, POS_TOL) &&
      1 - Math.abs(dot) <= ROT_TOL &&
      closeVec(node.scale, other.scale, SCALE_TOL) &&
      // root joints may sit under a differently placed or scaled armature
      closeVec(node.parentWorld, other.parentWorld, FRAME_TOL)
    )
  })
}

function targetBone(track: THREE.KeyframeTrack, bones: readonly THREE.Object3D[]): THREE.Object3D | null {
  const dot = track.name.lastIndexOf('.')
  const target = dot >= 0 ? track.name.slice(0, dot) : track.name
  return bones.find((b) => b.uuid === target || b.name === target || (b.userData as { name?: unknown }).name === target) ?? null
}

function canonicalName(bone: THREE.Object3D, rest: RestSkeleton): string {
  const index = rest.bones.indexOf(bone)
  return index >= 0 ? rest.input.nodes[index]!.name : bone.name
}

/** Changing scale, scale other than the rest scale, and targets that are no joints. */
export function unsupportedChannels(clip: THREE.AnimationClip, rest: RestSkeleton): string[] {
  const out: string[] = []
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.')
    const property = dot >= 0 ? track.name.slice(dot + 1) : ''
    const bone = targetBone(track, rest.bones)
    if (bone === null) {
      out.push(`${track.name} (not a joint)`)
      continue
    }
    if (property === 'scale') {
      const values = track.values
      let varies = false
      for (let i = 3; i < values.length && !varies; i++) if (Math.abs(values[i]! - values[i % 3]!) > 1e-6) varies = true
      if (varies) out.push(`${canonicalName(bone, rest)}.scale (animated scale)`)
      else if (values.length >= 3 && (Math.abs(values[0]! - bone.scale.x) > 1e-4 || Math.abs(values[1]! - bone.scale.y) > 1e-4 || Math.abs(values[2]! - bone.scale.z) > 1e-4)) out.push(`${canonicalName(bone, rest)}.scale (held at another scale than rest)`)
    } else if (property !== 'quaternion' && property !== 'position') out.push(`${canonicalName(bone, rest)}.${property}`)
  }
  return out
}

/** `played` holds the file's values on unkeyed channels, `held` are the tracks added for that. */
function asTheFilePlaysIt(root: THREE.Object3D, clip: THREE.AnimationClip): { played: THREE.AnimationClip; held: THREE.KeyframeTrack[] } {
  const played = fileClipsOnFilePose(root, [clip])[0] ?? clip
  if (played === clip) return { played, held: [] }
  const own = new Set(clip.tracks)
  return { played, held: played.tracks.filter((track) => !own.has(track)) }
}

export function unsupportedForExactCopy(root: THREE.Object3D, clip: THREE.AnimationClip, rest: RestSkeleton): string[] {
  const out = unsupportedChannels(clip, rest)
  for (const track of asTheFilePlaysIt(root, clip).held) {
    const dot = track.name.lastIndexOf('.')
    const property = dot >= 0 ? track.name.slice(dot + 1) : ''
    const bone = targetBone(track, rest.bones)
    if (bone === null) out.push(`${track.name} (not keyed: the file holds a node that is not a joint away from its rest)`)
    else if (property === 'scale') {
      const v = track.values
      if (v.length >= 3 && (Math.abs(v[0]! - bone.scale.x) > 1e-4 || Math.abs(v[1]! - bone.scale.y) > 1e-4 || Math.abs(v[2]! - bone.scale.z) > 1e-4)) out.push(`${canonicalName(bone, rest)}.scale (not keyed: the file's default scale is not the rest scale)`)
    }
  }
  return out
}

export interface LocalSampleOptions {
  fps?: number
  maxSeconds?: number
  name: string
  source: string
  origin?: ImportedClip['origin'] | null
  loop: boolean
  id?: string
  createdAt?: string
}

/** The key count is rounded up, so the saved clip is up to one key longer. */
export function sampleLocalClip(root: THREE.Object3D, rest: RestSkeleton, clip: THREE.AnimationClip, options: LocalSampleOptions): ImportedClip {
  const fps = options.fps ?? MOTION_SAMPLE_RATE
  const maxSeconds = options.maxSeconds ?? 120
  const bones = rest.bones
  const saved = bones.map((bone) => ({ position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone() }))
  const duration = Math.min(maxSeconds, Math.max(0, clip.duration))
  const keys = Math.max(1, Math.min(IMPORTED_KEYS_MAX, Math.ceil(duration * fps - 1e-6) + 1))
  const touched = new Set<number>()
  for (const track of clip.tracks) {
    const bone = targetBone(track, bones)
    if (bone !== null) touched.add(bones.indexOf(bone))
  }
  const rotations = new Map<number, Float32Array>()
  const translations = new Map<number, Float32Array>()
  for (const index of touched) {
    rotations.set(index, new Float32Array(keys * 4))
    translations.set(index, new Float32Array(keys * 3))
  }
  const hipsIndex = bones.findIndex((bone, i) => touched.has(i) && !(bone.parent as THREE.Bone | null)?.isBone)
  const { played, held } = asTheFilePlaysIt(root, clip)
  const heldTranslations = new Set<number>()
  if (touched.size > 0) {
    for (const track of held) {
      const bone = targetBone(track, bones)
      if (bone === null) continue
      const index = bones.indexOf(bone)
      if (track.name.endsWith('.quaternion') && !rotations.has(index)) rotations.set(index, new Float32Array(keys * 4))
      else if (track.name.endsWith('.position')) {
        if (!translations.has(index)) translations.set(index, new Float32Array(keys * 3))
        heldTranslations.add(index)
      }
    }
  }
  // Stepped tracks keep their own keys. A key before 0 s counts at 0 s, the last of several keys at one time wins.
  const stepped = new Map<string, { times: number[]; values: number[] }>()
  for (const track of played.tracks) {
    if (track.getInterpolation() !== THREE.InterpolateDiscrete) continue
    const dot = track.name.lastIndexOf('.')
    const property = dot >= 0 ? track.name.slice(dot + 1) : ''
    if (property !== 'quaternion' && property !== 'position') continue
    const bone = targetBone(track, bones)
    if (bone === null) continue
    const size = property === 'quaternion' ? 4 : 3
    const times: number[] = []
    const values: number[] = []
    let before: number[] | null = null
    for (let i = 0; i < track.times.length; i++) {
      const t = track.times[i]!
      const value = Array.from(track.values.subarray(i * size, i * size + size))
      if (t < 0) {
        before = value
        continue
      }
      if (t > duration + 1e-6) break
      if (times.length === 0 && t > 0 && before !== null) {
        times.push(0)
        values.push(...before)
      }
      if (times.length > 0 && t <= times[times.length - 1]!) values.splice(values.length - size, size, ...value)
      else {
        times.push(t)
        values.push(...value)
      }
    }
    if (times.length === 0 && before !== null) {
      times.push(0)
      values.push(...before)
    }
    if (times.length === 0 || times.length > IMPORTED_KEYS_MAX) continue
    stepped.set(`${bones.indexOf(bone)}:${property === 'quaternion' ? 'rotation' : 'translation'}`, { times, values })
  }
  const mixer = new THREE.AnimationMixer(root)
  try {
    const action = mixer.clipAction(played)
    action.reset()
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    for (let k = 0; k < keys; k++) {
      mixer.setTime(keys === 1 ? 0 : (duration * k) / (keys - 1))
      for (const [index, values] of rotations) {
        const bone = bones[index]!
        values[k * 4] = bone.quaternion.x
        values[k * 4 + 1] = bone.quaternion.y
        values[k * 4 + 2] = bone.quaternion.z
        values[k * 4 + 3] = bone.quaternion.w
      }
      for (const [index, values] of translations) {
        const bone = bones[index]!
        values[k * 3] = bone.position.x
        values[k * 3 + 1] = bone.position.y
        values[k * 3 + 2] = bone.position.z
      }
    }
    action.stop()
    mixer.uncacheClip(played)
  } finally {
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    bones.forEach((bone, i) => {
      const was = saved[i]!
      bone.position.copy(was.position)
      bone.quaternion.copy(was.quaternion)
      bone.scale.copy(was.scale)
    })
    root.updateMatrixWorld(true)
  }
  const tracks: ImportedTrack[] = []
  for (const [index, values] of rotations) {
    // shorter arc between neighbouring keys, for linear slerp in glTF readers
    for (let k = 1; k < keys; k++) {
      const a = values.subarray((k - 1) * 4, k * 4), b = values.subarray(k * 4, k * 4 + 4)
      if (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]! < 0) for (let i = 0; i < 4; i++) b[i] = -b[i]!
    }
    const kept = stepped.get(`${index}:rotation`)
    if (kept !== undefined) tracks.push({ joint: rest.input.nodes[index]!.name, path: 'rotation', values: kept.values, times: kept.times, interpolation: 'step' })
    else tracks.push({ joint: rest.input.nodes[index]!.name, path: 'rotation', values: Array.from(values) })
  }
  for (const [index, values] of translations) {
    const restPos = saved[index]!.position
    const kept = stepped.get(`${index}:translation`)
    const own = kept?.values ?? values
    let differs = index === hipsIndex || heldTranslations.has(index)
    for (let k = 0; k * 3 < own.length && !differs; k++) if (Math.abs(own[k * 3]! - restPos.x) > 1e-6 || Math.abs(own[k * 3 + 1]! - restPos.y) > 1e-6 || Math.abs(own[k * 3 + 2]! - restPos.z) > 1e-6) differs = true
    if (!differs) continue
    if (kept !== undefined) tracks.push({ joint: rest.input.nodes[index]!.name, path: 'translation', values: kept.values, times: kept.times, interpolation: 'step' })
    else tracks.push({ joint: rest.input.nodes[index]!.name, path: 'translation', values: Array.from(values) })
  }
  return { id: options.id ?? newImportedId(), name: options.name, source: options.source, ...(options.origin ? { origin: options.origin } : {}), fps, keys, loop: options.loop, tracks, createdAt: options.createdAt ?? new Date().toISOString() }
}
