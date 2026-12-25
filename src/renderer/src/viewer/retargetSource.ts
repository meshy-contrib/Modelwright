// Source side of 动作重定向: world rotation per bone and the hips' position, in the model root's frame.

import * as THREE from 'three'
import type { Quat, Vec3 } from '@shared/motion/math'
import { MOTION_SAMPLE_RATE } from '@shared/motion/templates'
import type { SourceClipSamples, SourceFrame } from '@shared/motion/retarget'
import { clipLoops } from '@shared/motion/clipWords'
import { IMPORTED_KEYS_MAX } from '@shared/motion/recipe'
import { mapSkeleton } from '@shared/motion/rigGraph'
import type { RigGraph } from '@shared/motion/rigGraph'
import { captureRestSkeleton, fileClipsOnFilePose } from './motionClips'

export interface SampledSource {
  graph: RigGraph
  /** `index` because Mixamo names every clip mixamo.com. */
  clips: Array<SourceClipSamples & { index: number }>
}

/** Tolerance of a clip's length in keys, for float32 rounding. */
const KEY_SLACK = 1e-3

export interface SampleOptions {
  fps?: number
  maxSeconds?: number
  names?: readonly string[]
}

export function sampleSourceClips(root: THREE.Object3D, animations: readonly THREE.AnimationClip[], options: SampleOptions = {}): SampledSource | null {
  const rest = captureRestSkeleton(root)
  if (rest === null) return null
  const graph = mapSkeleton(rest.input)
  const fps = options.fps ?? MOTION_SAMPLE_RATE
  const maxSeconds = options.maxSeconds ?? 120
  const bones = rest.bones
  const saved = bones.map((bone) => ({ position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone() }))
  const hips = graph.hips >= 0 ? bones[graph.hips] : undefined
  root.updateMatrixWorld(true)
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const scratch = new THREE.Matrix4()
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  const mixer = new THREE.AnimationMixer(root)
  const clips: SampledSource['clips'] = []
  try {
    // unkeyed channels hold the file's value
    const playable = fileClipsOnFilePose(root, animations)
    for (const [n, clip] of animations.entries()) {
      const played = playable[n] ?? clip
      if (options.names !== undefined && !options.names.includes(clip.name)) continue
      // the key count is rounded up and spread over the span: the last key samples the end pose
      let duration = Math.min(maxSeconds, Math.max(0, clip.duration))
      let keys = Math.max(1, Math.ceil(duration * fps - KEY_SLACK) + 1)
      if (keys > IMPORTED_KEYS_MAX) {
        keys = IMPORTED_KEYS_MAX
        duration = (keys - 1) / fps
      }
      const action = mixer.clipAction(played)
      action.reset()
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
      action.enabled = true
      action.play()
      const frames: SourceFrame[] = []
      for (let k = 0; k < keys; k++) {
        const time = keys === 1 ? 0 : (duration * k) / (keys - 1)
        mixer.setTime(time)
        root.updateMatrixWorld(true)
        const rotations: Quat[] = bones.map((bone) => {
          scratch.multiplyMatrices(rootInverse, bone.matrixWorld).decompose(position, quaternion, scale)
          return [quaternion.x, quaternion.y, quaternion.z, quaternion.w]
        })
        let hipsPosition: Vec3 | null = null
        if (hips !== undefined) {
          scratch.multiplyMatrices(rootInverse, hips.matrixWorld).decompose(position, quaternion, scale)
          hipsPosition = [position.x, position.y, position.z]
        }
        frames.push({ rotations, hips: hipsPosition })
      }
      action.stop()
      mixer.uncacheClip(played)
      clips.push({ name: clip.name, fps, frames, loop: clipLoops(clip.name), index: n })
    }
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
  return { graph, clips }
}
