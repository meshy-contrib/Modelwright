// Builds a SkeletonInput from `{ name, parent, position }` specs (metres, +Y up). `aim: true` points every bone's
// local +Y at its first child, like Blender and FBX rigs; else the rest rotations are identity.
import type { Mat4, Quat, Vec3 } from '../../../src/shared/motion/math'
import { m4Compose, m4Decompose, m4Identity, m4Invert, m4Mul, m4Translation, qNormalize, vCross, vSub, vUnit } from '../../../src/shared/motion/math'
import type { SkeletonInput, SkeletonNode } from '../../../src/shared/motion/rigGraph'
import type { MotionClip } from '../../../src/shared/motion/templates'

export interface BoneSpec {
  name: string
  parent: string | null
  position: Vec3
}

function aimY(direction: Vec3): Quat {
  const from: Vec3 = [0, 1, 0]
  const dot = direction[1]
  if (dot > 1 - 1e-9) return [0, 0, 0, 1]
  if (dot < -1 + 1e-9) return [0, 0, 1, 0]
  const axis = vCross(from, direction)
  return qNormalize([axis[0], axis[1], axis[2], 1 + dot])
}

export function buildSkeleton(spec: readonly BoneSpec[], options: { aim?: boolean } = {}): SkeletonInput {
  const index = new Map(spec.map((bone, k) => [bone.name, k]))
  const world: Mat4[] = []
  const nodes: SkeletonNode[] = []
  spec.forEach((bone, k) => {
    const parentIndex = bone.parent === null ? -1 : (index.get(bone.parent) ?? -1)
    let rotation: Quat = [0, 0, 0, 1]
    if (options.aim) {
      const child = spec.find((other) => other.parent === bone.name)
      const direction = child === undefined ? null : vUnit(vSub(child.position, bone.position))
      if (direction !== null) rotation = aimY(direction)
    }
    const w = m4Compose(bone.position, rotation, [1, 1, 1])
    world[k] = w
    const parentWorld = parentIndex >= 0 ? world[parentIndex]! : m4Identity()
    const local = m4Mul(m4Invert(parentWorld)!, w)
    const { t, q, s } = m4Decompose(local)
    nodes.push({ name: bone.name, parent: parentIndex, world: w, parentWorld, translation: t, rotation: q, scale: s })
  })
  return { nodes }
}

/** Mirrors the left side (`.L` ↔ `.R`, `Left` ↔ `Right`, `L_` ↔ `R_`), x negated. */
export function mirrored(left: readonly BoneSpec[]): BoneSpec[] {
  const rename = (name: string): string => name.replace(/Left/g, 'Right').replace(/\.L$/, '.R').replace(/^L_/, 'R_').replace(/_L(\d)/, '_R$1')
  return left.map((bone) => ({ name: rename(bone.name), parent: bone.parent === null ? null : rename(bone.parent), position: [-bone.position[0], bone.position[1], bone.position[2]] }))
}

/** World positions of all nodes at keyframe `key` (forward kinematics over the local TRS). */
export function fkPositions(input: SkeletonInput, clip: MotionClip, key: number): Vec3[] {
  const locals = input.nodes.map((node) => ({ t: node.translation, q: node.rotation, s: node.scale }))
  for (const track of clip.tracks) {
    const local = locals[track.joint]!
    if (track.path === 'rotation') local.q = [track.values[key * 4]!, track.values[key * 4 + 1]!, track.values[key * 4 + 2]!, track.values[key * 4 + 3]!]
    else if (track.path === 'translation') local.t = [track.values[key * 3]!, track.values[key * 3 + 1]!, track.values[key * 3 + 2]!]
  }
  const worlds: Mat4[] = []
  input.nodes.forEach((node, k) => {
    const local = locals[k]!
    const parent = node.parent >= 0 ? worlds[node.parent]! : node.parentWorld
    worlds[k] = m4Mul(parent, m4Compose(local.t, local.q, local.s))
  })
  return worlds.map((w) => m4Translation(w))
}

export const TRIPO_BONES: BoneSpec[] = [
  // a real Tripo rig in metres, twist helpers included, left is −Z
  { name: 'Root', parent: null, position: [0.0815, 0, 0.0472] },
  { name: 'Hip', parent: 'Root', position: [0.3698, 0.2586, 0.0291] },
  { name: 'Waist', parent: 'Hip', position: [0.3699, 0.2586, 0.0291] },
  { name: 'Spine01', parent: 'Waist', position: [0.3851, 0.291, 0.0269] },
  { name: 'Spine02', parent: 'Spine01', position: [0.4242, 0.3506, 0.0308] },
  { name: 'NeckTwist01', parent: 'Spine02', position: [0.4651, 0.3966, 0.0413] },
  { name: 'NeckTwist02', parent: 'NeckTwist01', position: [0.4808, 0.4167, 0.0444] },
  { name: 'Head', parent: 'NeckTwist02', position: [0.4911, 0.4299, 0.0464] },
  { name: 'L_Clavicle', parent: 'Spine02', position: [0.4689, 0.3993, 0.0223] },
  { name: 'L_Upperarm', parent: 'L_Clavicle', position: [0.4899, 0.4007, -0.0289] },
  { name: 'L_Forearm', parent: 'L_Upperarm', position: [0.4018, 0.3525, -0.0833] },
  { name: 'L_ForearmTwist01', parent: 'L_Forearm', position: [0.4019, 0.3526, -0.0833] },
  { name: 'L_ForearmTwist02', parent: 'L_ForearmTwist01', position: [0.3764, 0.3228, -0.0987] },
  { name: 'L_Hand', parent: 'L_Forearm', position: [0.351, 0.293, -0.1141] },
  { name: 'L_UpperarmTwist01', parent: 'L_Upperarm', position: [0.4899, 0.4007, -0.0289] },
  { name: 'L_UpperarmTwist02', parent: 'L_UpperarmTwist01', position: [0.4459, 0.3767, -0.0561] },
  { name: 'R_Clavicle', parent: 'Spine02', position: [0.4614, 0.394, 0.0604] },
  { name: 'R_Upperarm', parent: 'R_Clavicle', position: [0.4549, 0.3909, 0.1143] },
  { name: 'R_Forearm', parent: 'R_Upperarm', position: [0.392, 0.2947, 0.1376] },
  { name: 'R_Hand', parent: 'R_Forearm', position: [0.4272, 0.2127, 0.1273] },
  { name: 'R_ForearmTwist01', parent: 'R_Forearm', position: [0.392, 0.2947, 0.1376] },
  { name: 'R_ForearmTwist02', parent: 'R_ForearmTwist01', position: [0.4096, 0.2537, 0.1325] },
  { name: 'R_UpperarmTwist01', parent: 'R_Upperarm', position: [0.4549, 0.3909, 0.1143] },
  { name: 'R_UpperarmTwist02', parent: 'R_UpperarmTwist01', position: [0.4235, 0.3428, 0.1259] },
  { name: 'Pelvis', parent: 'Hip', position: [0.3698, 0.2586, 0.0291] },
  { name: 'L_Thigh', parent: 'Pelvis', position: [0.3803, 0.2509, -0.0231] },
  { name: 'L_Calf', parent: 'L_Thigh', position: [0.3469, 0.0812, -0.017] },
  { name: 'L_CalfTwist01', parent: 'L_Calf', position: [0.347, 0.0812, -0.017] },
  { name: 'L_CalfTwist02', parent: 'L_CalfTwist01', position: [0.3112, 0.0975, -0.0179] },
  { name: 'L_Foot', parent: 'L_Calf', position: [0.2611, 0.1202, -0.0192] },
  { name: 'L_ToeBase', parent: 'L_Foot', position: [0.2615, 0.0997, -0.0121] },
  { name: 'L_ThighTwist01', parent: 'L_Thigh', position: [0.3803, 0.251, -0.0231] },
  { name: 'L_ThighTwist02', parent: 'L_ThighTwist01', position: [0.3636, 0.1661, -0.0201] },
  { name: 'R_Thigh', parent: 'Pelvis', position: [0.3592, 0.2661, 0.0813] },
  { name: 'R_Calf', parent: 'R_Thigh', position: [0.3902, 0.1001, 0.0744] },
  { name: 'R_Foot', parent: 'R_Calf', position: [0.3077, 0.0455, 0.0619] },
  { name: 'R_ToeBase', parent: 'R_Foot', position: [0.3303, 0.0395, 0.0631] },
  { name: 'R_CalfTwist01', parent: 'R_Calf', position: [0.3902, 0.1002, 0.0744] },
  { name: 'R_CalfTwist02', parent: 'R_CalfTwist01', position: [0.3558, 0.0774, 0.0692] },
  { name: 'R_ThighTwist01', parent: 'R_Thigh', position: [0.3592, 0.2661, 0.0813] },
  { name: 'R_ThighTwist02', parent: 'R_ThighTwist01', position: [0.3747, 0.1831, 0.0779] }
]

/** A-pose, Mixamo names, facing +Z, left at +X, 1.85 m. */
export function mixamoBiped(prefix = 'mixamorig:'): BoneSpec[] {
  const left: BoneSpec[] = [
    { name: `${prefix}LeftShoulder`, parent: `${prefix}Spine2`, position: [0.08, 1.5, 0] },
    { name: `${prefix}LeftArm`, parent: `${prefix}LeftShoulder`, position: [0.2, 1.5, 0] },
    { name: `${prefix}LeftForeArm`, parent: `${prefix}LeftArm`, position: [0.26, 1.22, 0] },
    { name: `${prefix}LeftHand`, parent: `${prefix}LeftForeArm`, position: [0.3, 0.96, 0] },
    { name: `${prefix}LeftHandIndex1`, parent: `${prefix}LeftHand`, position: [0.31, 0.9, 0.02] },
    { name: `${prefix}LeftUpLeg`, parent: `${prefix}Hips`, position: [0.1, 0.95, 0] },
    { name: `${prefix}LeftLeg`, parent: `${prefix}LeftUpLeg`, position: [0.1, 0.5, 0] },
    { name: `${prefix}LeftFoot`, parent: `${prefix}LeftLeg`, position: [0.1, 0.08, 0] },
    { name: `${prefix}LeftToeBase`, parent: `${prefix}LeftFoot`, position: [0.1, 0.02, 0.12] },
    { name: `${prefix}LeftToe_End`, parent: `${prefix}LeftToeBase`, position: [0.1, 0.02, 0.2] }
  ]
  return [
    { name: `${prefix}Hips`, parent: null, position: [0, 1, 0] },
    { name: `${prefix}Spine`, parent: `${prefix}Hips`, position: [0, 1.1, 0] },
    { name: `${prefix}Spine1`, parent: `${prefix}Spine`, position: [0, 1.25, 0] },
    { name: `${prefix}Spine2`, parent: `${prefix}Spine1`, position: [0, 1.4, 0] },
    { name: `${prefix}Neck`, parent: `${prefix}Spine2`, position: [0, 1.55, 0] },
    { name: `${prefix}Head`, parent: `${prefix}Neck`, position: [0, 1.65, 0] },
    { name: `${prefix}HeadTop_End`, parent: `${prefix}Head`, position: [0, 1.85, 0] },
    ...left,
    ...mirrored(left)
  ]
}

/** Same biped with its arms hanging, a little out and forward. */
export function hangingBiped(prefix = 'mixamorig:'): BoneSpec[] {
  return mixamoBiped(prefix).map((bone) => {
    const sign = bone.position[0] < 0 ? -1 : 1
    switch (bone.name.replace(prefix, '').replace(/^(Left|Right)/, '')) {
      case 'Arm':
        return { ...bone, position: [sign * 0.2, 1.5, 0] }
      case 'ForeArm':
        return { ...bone, position: [sign * 0.27, 0.985, 0.026] }
      case 'Hand':
        return { ...bone, position: [sign * 0.3, 0.7, 0.08] }
      case 'HandIndex1':
        return { ...bone, position: [sign * 0.31, 0.62, 0.1] }
      default:
        return bone
    }
  })
}

/** Joints of resources/demo/models/robot.glb: `.L` / `.R` names, facing +Z. */
export const ROBOT_BONES: BoneSpec[] = [
  { name: 'Root', parent: null, position: [0, 0, 0] },
  { name: 'Hips', parent: 'Root', position: [0, 0.5, 0] },
  { name: 'Spine', parent: 'Hips', position: [0, 0.58, 0] },
  { name: 'Head', parent: 'Spine', position: [0, 0.9, 0] },
  { name: 'UpperArm.L', parent: 'Spine', position: [0.238, 0.82, 0] },
  { name: 'LowerArm.L', parent: 'UpperArm.L', position: [0.286, 0.635, 0] },
  { name: 'UpperArm.R', parent: 'Spine', position: [-0.238, 0.82, 0] },
  { name: 'LowerArm.R', parent: 'UpperArm.R', position: [-0.286, 0.635, 0] },
  { name: 'UpperLeg.L', parent: 'Hips', position: [0.095, 0.47, 0] },
  { name: 'LowerLeg.L', parent: 'UpperLeg.L', position: [0.095, 0.27, 0] },
  { name: 'Foot.L', parent: 'LowerLeg.L', position: [0.095, 0.07, 0] },
  { name: 'UpperLeg.R', parent: 'Hips', position: [-0.095, 0.47, 0] },
  { name: 'LowerLeg.R', parent: 'UpperLeg.R', position: [-0.095, 0.27, 0] },
  { name: 'Foot.R', parent: 'LowerLeg.R', position: [-0.095, 0.07, 0] },
  { name: 'Hand.L', parent: 'LowerArm.L', position: [0.329, 0.44, 0] },
  { name: 'Hand.R', parent: 'LowerArm.R', position: [-0.329, 0.44, 0] }
]

export function scrambled(spec: readonly BoneSpec[]): BoneSpec[] {
  const names = new Map(spec.map((bone, k) => [bone.name, `b${String(k).padStart(2, '0')}`]))
  return spec.map((bone) => ({ name: names.get(bone.name)!, parent: bone.parent === null ? null : names.get(bone.parent)!, position: bone.position }))
}

export const QUADRUPED_BONES: BoneSpec[] = scrambled([
  { name: 'hips', parent: null, position: [0, 0.6, 0] },
  { name: 'spine', parent: 'hips', position: [0, 0.65, 0.3] },
  { name: 'chest', parent: 'spine', position: [0, 0.7, 0.6] },
  { name: 'neck', parent: 'chest', position: [0, 0.8, 0.8] },
  { name: 'head', parent: 'neck', position: [0, 0.9, 1.0] },
  { name: 'FL1', parent: 'chest', position: [0.15, 0.55, 0.5] },
  { name: 'FL2', parent: 'FL1', position: [0.15, 0.3, 0.5] },
  { name: 'FL3', parent: 'FL2', position: [0.15, 0.05, 0.5] },
  { name: 'FR1', parent: 'chest', position: [-0.15, 0.55, 0.5] },
  { name: 'FR2', parent: 'FR1', position: [-0.15, 0.3, 0.5] },
  { name: 'FR3', parent: 'FR2', position: [-0.15, 0.05, 0.5] },
  { name: 'BL1', parent: 'hips', position: [0.15, 0.55, -0.1] },
  { name: 'BL2', parent: 'BL1', position: [0.15, 0.3, -0.1] },
  { name: 'BL3', parent: 'BL2', position: [0.15, 0.05, -0.1] },
  { name: 'BR1', parent: 'hips', position: [-0.15, 0.55, -0.1] },
  { name: 'BR2', parent: 'BR1', position: [-0.15, 0.3, -0.1] },
  { name: 'BR3', parent: 'BR2', position: [-0.15, 0.05, -0.1] },
  { name: 'tail1', parent: 'hips', position: [0, 0.6, -0.3] },
  { name: 'tail2', parent: 'tail1', position: [0, 0.55, -0.6] },
  { name: 'tail3', parent: 'tail2', position: [0, 0.5, -0.9] }
])
