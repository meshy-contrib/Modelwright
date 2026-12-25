// Constant channels that carry the bind pose inside a clip. Clips are designed on the bind pose, Unity and Blender play
// them over the joint transforms stored in the file. On Hunyuan rigs the two differ by up to a few millimetres.

import type { Quat, Vec3 } from './math'
import type { SkeletonInput } from './rigGraph'

export type RestPath = 'translation' | 'rotation' | 'scale'

export interface JointPose {
  translation: Vec3
  rotation: Quat
  scale: Vec3
}

export interface RestChannel {
  joint: number
  path: RestPath
  value: number[]
}

/** Rotation and scale as they are, translation relative to the skeleton's span. About float32 precision. */
export const REST_CHANNEL_TOLERANCE = 1e-7

function restSpan(input: SkeletonInput): number {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const node of input.nodes) {
    for (let k = 0; k < 3; k++) {
      const v = node.world[12 + k]!
      if (v < lo[k]!) lo[k] = v
      if (v > hi[k]!) hi[k] = v
    }
  }
  if (!(hi[0]! >= lo[0]!)) return 0
  return Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!)
}

/** Channels for joints whose stored value differs from the rest on a path the clip does not key. */
export function restChannels(
  input: SkeletonInput,
  stored: (joint: number) => JointPose | null,
  keyed: (joint: number, path: RestPath) => boolean
): RestChannel[] {
  const span = restSpan(input)
  const reach = REST_CHANNEL_TOLERANCE * (span > 0 ? span : 1)
  const out: RestChannel[] = []
  input.nodes.forEach((node, joint) => {
    const own = stored(joint)
    if (own === null) return
    const dot = node.rotation.reduce((sum, v, k) => sum + v * own.rotation[k]!, 0)
    const fileRotation = dot < 0 ? own.rotation.map((v) => -v) : [...own.rotation]
    const paths: Array<[RestPath, readonly number[], readonly number[], number]> = [
      ['translation', node.translation, own.translation, reach],
      ['rotation', node.rotation, fileRotation, REST_CHANNEL_TOLERANCE],
      ['scale', node.scale, own.scale, REST_CHANNEL_TOLERANCE]
    ]
    for (const [path, rest, file, tolerance] of paths) {
      if (keyed(joint, path)) continue
      if (rest.every((v, k) => Math.abs(v - file[k]!) <= tolerance)) continue
      out.push({ joint, path, value: [...rest] })
    }
  })
  return out
}
