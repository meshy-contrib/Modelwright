import { describe, expect, it } from 'vitest'
import type { RigGraph } from '../../../src/shared/motion/rigGraph'
import { boneTokens, describeGraph, jointsOf, mapSkeleton, parseBoneName } from '../../../src/shared/motion/rigGraph'
import { MOTION_REVISION, normaliseParams, sampleClip } from '../../../src/shared/motion/templates'
import { QUADRUPED_BONES, ROBOT_BONES, TRIPO_BONES, buildSkeleton, fkPositions, mixamoBiped, scrambled } from './skeletons'

const joint = (graph: RigGraph, name: string) => {
  const found = graph.joints.find((j) => j.name === name)
  if (found === undefined) throw new Error(`no joint ${name}`)
  return found
}
const roleOf = (graph: RigGraph, name: string): string => `${joint(graph, name).role}${joint(graph, name).side === 'C' ? '' : '.' + joint(graph, name).side}`
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!

/** The Mixamo biped with a twist joint halfway down each upper arm and thigh, as the parent of the next joint. */
function twistBiped(): ReturnType<typeof mixamoBiped> {
  const bones = mixamoBiped('')
  const between = (upper: string, lower: string, name: string): void => {
    const a = bones.find((bone) => bone.name === upper)!
    const b = bones.find((bone) => bone.name === lower)!
    b.parent = name
    bones.splice(bones.indexOf(b), 0, { name, parent: upper, position: [(a.position[0] + b.position[0]) / 2, (a.position[1] + b.position[1]) / 2, (a.position[2] + b.position[2]) / 2] })
  }
  for (const side of ['Left', 'Right']) {
    between(`${side}Arm`, `${side}ForeArm`, `${side}ArmTwist`)
    between(`${side}UpLeg`, `${side}Leg`, `${side}UpLegRoll`)
  }
  return bones
}

describe('bone names', () => {
  it('splits bone names into tokens', () => {
    expect(boneTokens('mixamorig:LeftUpLeg')).toEqual(['left', 'up', 'leg'])
    expect(boneTokens('J_Bip_L_UpperArm')).toEqual(['l', 'upper', 'arm'])
    expect(boneTokens('DEF-thigh.L')).toEqual(['thigh', 'l'])
    expect(boneTokens('Spine02')).toEqual(['spine', '02'])
    expect(boneTokens('L_ThighTwist01')).toEqual(['l', 'thigh', 'twist', '01'])
    expect(boneTokens('arm_L1_2')).toEqual(['arm', 'l', '1', '2'])
  })

  it('reads role and side from common bone names', () => {
    const cases: Array<[string, string | null, string | null]> = [
      ['mixamorig:Hips', 'hips', null],
      ['mixamorig:Spine2', 'spine', null],
      ['mixamorig:LeftArm', 'upperArm', 'L'],
      ['mixamorig:LeftForeArm', 'lowerArm', 'L'],
      ['mixamorig:RightHand', 'hand', 'R'],
      ['mixamorig:LeftUpLeg', 'upperLeg', 'L'],
      ['mixamorig:LeftLeg', 'lowerLeg', 'L'],
      ['mixamorig:LeftToeBase', 'toes', 'L'],
      ['L_Clavicle', 'shoulder', 'L'],
      ['L_Upperarm', 'upperArm', 'L'],
      ['R_Forearm', 'lowerArm', 'R'],
      ['L_Thigh', 'upperLeg', 'L'],
      ['R_Calf', 'lowerLeg', 'R'],
      ['Pelvis', 'hips', null],
      ['Waist', 'spine', null],
      ['NeckTwist01', 'neck', null],
      ['UpperLeg.L', 'upperLeg', 'L'],
      ['LowerArm.R', 'lowerArm', 'R'],
      ['J_Bip_C_UpperChest', 'chest', 'C'],
      ['J_Bip_L_Shoulder', 'shoulder', 'L'],
      ['DEF-shin.L', 'lowerLeg', 'L'],
      ['DEF-upper_arm.R', 'upperArm', 'R'],
      ['Core', 'hips', null],
      ['arm_L1', 'upperArm', 'L'],
      ['tail_C1_2', 'tail', 'C'],
      ['ear_R1', 'ear', 'R'],
      ['Bone.0', null, null]
    ]
    for (const [name, role, side] of cases) {
      const parsed = parseBoneName(name)
      expect(parsed.role, name).toBe(role)
      expect(parsed.side, name).toBe(side)
      expect(parsed.helper, name).toBe(false)
    }
  })

  it('marks twists, fingers and end bones as helpers', () => {
    for (const name of ['L_ThighTwist01', 'R_ForearmTwist02', 'mixamorig:LeftHandIndex1', 'LeftHandThumb3', 'HeadTop_End', 'LeftToe_End', 'J_Sec_Hair1_01']) {
      expect(parseBoneName(name).helper, name).toBe(true)
    }
  })
})

describe('mapSkeleton on named rigs', () => {
  it('maps a Tripo rig', () => {
    const graph = mapSkeleton(buildSkeleton(TRIPO_BONES))
    expect(graph.humanoid).toBe(true)
    expect(joint(graph, 'Hip').role).toBe('hips')
    expect(graph.hips).toBe(joint(graph, 'Hip').index)
    expect(joint(graph, 'Pelvis').role).toBe('other')
    expect(joint(graph, 'Root').role).toBe('other')
    expect(roleOf(graph, 'Waist')).toBe('spine')
    expect(roleOf(graph, 'Spine01')).toBe('spine')
    expect(roleOf(graph, 'Spine02')).toBe('chest')
    expect(joint(graph, 'Waist').link).toBe(0)
    expect(joint(graph, 'Spine01').link).toBe(1)
    expect(roleOf(graph, 'NeckTwist01')).toBe('neck')
    expect(roleOf(graph, 'NeckTwist02')).toBe('neck')
    expect(roleOf(graph, 'Head')).toBe('head')
    expect(roleOf(graph, 'L_Clavicle')).toBe('shoulder.L')
    expect(roleOf(graph, 'L_Upperarm')).toBe('upperArm.L')
    expect(roleOf(graph, 'L_Forearm')).toBe('lowerArm.L')
    expect(roleOf(graph, 'L_Hand')).toBe('hand.L')
    expect(roleOf(graph, 'R_Upperarm')).toBe('upperArm.R')
    expect(roleOf(graph, 'L_Thigh')).toBe('upperLeg.L')
    expect(roleOf(graph, 'L_Calf')).toBe('lowerLeg.L')
    expect(roleOf(graph, 'L_Foot')).toBe('foot.L')
    expect(roleOf(graph, 'L_ToeBase')).toBe('toes.L')
    expect(roleOf(graph, 'R_Foot')).toBe('foot.R')
    for (const name of ['L_ThighTwist01', 'L_ThighTwist02', 'R_CalfTwist02', 'L_ForearmTwist01', 'R_UpperarmTwist02']) {
      expect(joint(graph, name).helper, name).toBe(true)
      expect(joint(graph, name).role, name).toBe('other')
    }
    // left is −Z, so the character faces +X; the feet are posed oddly
    expect(graph.axes.forwardKnown).toBe(true)
    expect(dot(graph.axes.lateral, [0, 0, -1])).toBeGreaterThan(0.95)
    expect(dot(graph.axes.forward, [1, 0, 0])).toBeGreaterThan(0.95)
    expect(graph.legs).toBe(2)
    expect(jointsOf(graph, 'upperArm')).toHaveLength(2)
    expect(describeGraph(graph)).toContain('humanoid')
  })

  it('maps a Mixamo rig with its namespace', () => {
    const graph = mapSkeleton(buildSkeleton(mixamoBiped()))
    expect(graph.humanoid).toBe(true)
    expect(roleOf(graph, 'mixamorig:Hips')).toBe('hips')
    expect(roleOf(graph, 'mixamorig:Spine')).toBe('spine')
    expect(roleOf(graph, 'mixamorig:Spine1')).toBe('spine')
    expect(roleOf(graph, 'mixamorig:Spine2')).toBe('chest')
    expect(roleOf(graph, 'mixamorig:Neck')).toBe('neck')
    expect(roleOf(graph, 'mixamorig:Head')).toBe('head')
    expect(joint(graph, 'mixamorig:HeadTop_End').helper).toBe(true)
    expect(roleOf(graph, 'mixamorig:LeftShoulder')).toBe('shoulder.L')
    expect(roleOf(graph, 'mixamorig:LeftArm')).toBe('upperArm.L')
    expect(roleOf(graph, 'mixamorig:LeftForeArm')).toBe('lowerArm.L')
    expect(roleOf(graph, 'mixamorig:LeftHand')).toBe('hand.L')
    expect(joint(graph, 'mixamorig:LeftHandIndex1').helper).toBe(true)
    expect(roleOf(graph, 'mixamorig:RightUpLeg')).toBe('upperLeg.R')
    expect(roleOf(graph, 'mixamorig:RightLeg')).toBe('lowerLeg.R')
    expect(roleOf(graph, 'mixamorig:RightFoot')).toBe('foot.R')
    expect(roleOf(graph, 'mixamorig:RightToeBase')).toBe('toes.R')
    expect(joint(graph, 'mixamorig:RightToe_End').helper).toBe(true)
    expect(dot(graph.axes.lateral, [1, 0, 0])).toBeGreaterThan(0.99)
    expect(dot(graph.axes.forward, [0, 0, 1])).toBeGreaterThan(0.99)
    expect(graph.axes.forwardKnown).toBe(true)
    expect(jointsOf(graph, 'spine').map((j) => j.name)).toEqual(['mixamorig:Spine', 'mixamorig:Spine1'])
  })

  it('follows a limb through a twist joint in the middle of it', () => {
    const graph = mapSkeleton(buildSkeleton(twistBiped()))
    const plain = mapSkeleton(buildSkeleton(mixamoBiped('')))
    expect(graph.humanoid).toBe(true)
    expect(joint(graph, 'LeftArmTwist').helper).toBe(true)
    expect(roleOf(graph, 'LeftForeArm')).toBe('lowerArm.L')
    expect(roleOf(graph, 'RightHand')).toBe('hand.R')
    expect(roleOf(graph, 'RightFoot')).toBe('foot.R')
    for (const name of ['LeftArm', 'RightArm', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg']) {
      expect(joint(graph, name).length, name).toBeCloseTo(joint(plain, name).length, 9)
      expect(dot(joint(graph, name).direction, joint(plain, name).direction), name).toBeGreaterThan(0.999)
      expect(joint(graph, name).link, name).toBe(joint(plain, name).link)
    }
  })

  it('walks the same with twist joints in the limbs', () => {
    const twisted = buildSkeleton(twistBiped())
    const plain = buildSkeleton(mixamoBiped(''))
    const walk = (input: typeof plain) => sampleClip(mapSkeleton(input), 'walk', normaliseParams('walk', undefined), 'walk', 'natural', MOTION_REVISION)
    const a = walk(twisted)
    const b = walk(plain)
    const at = (input: typeof plain, name: string): number => input.nodes.findIndex((n) => n.name === name)
    for (const key of [0, 7, 15, 22]) {
      const moved = fkPositions(twisted, a, key)
      const expected = fkPositions(plain, b, key)
      for (const name of ['LeftFoot', 'RightFoot', 'LeftHand', 'RightHand', 'Head']) {
        const p = moved[at(twisted, name)]!
        const q = expected[at(plain, name)]!
        expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${name} at key ${key}`).toBeLessThan(1e-6)
      }
    }
  })

  it('puts the hips below a weightless root', () => {
    const bones = mixamoBiped('')
    bones[0] = { ...bones[0]!, parent: 'root' }
    const graph = mapSkeleton(buildSkeleton([{ name: 'root', parent: null, position: [0, 0, 0] }, ...bones]))
    expect(roleOf(graph, 'Hips')).toBe('hips')
    expect(roleOf(graph, 'root')).toBe('other')
    expect(graph.humanoid).toBe(true)
  })

  it('maps the demo robot', () => {
    const graph = mapSkeleton(buildSkeleton(ROBOT_BONES))
    expect(graph.humanoid).toBe(true)
    expect(roleOf(graph, 'Hips')).toBe('hips')
    expect(roleOf(graph, 'Root')).toBe('other')
    expect(roleOf(graph, 'Spine')).toBe('spine')
    expect(roleOf(graph, 'Head')).toBe('head')
    expect(roleOf(graph, 'UpperArm.L')).toBe('upperArm.L')
    expect(roleOf(graph, 'LowerArm.R')).toBe('lowerArm.R')
    expect(roleOf(graph, 'Hand.L')).toBe('hand.L')
    expect(roleOf(graph, 'UpperLeg.L')).toBe('upperLeg.L')
    expect(roleOf(graph, 'LowerLeg.R')).toBe('lowerLeg.R')
    expect(roleOf(graph, 'Foot.L')).toBe('foot.L')
    expect(dot(graph.axes.forward, [0, 0, 1])).toBeGreaterThan(0.99)
    expect(graph.axes.forwardKnown).toBe(true)
    // hips, spine, head, arms and legs of three
    expect(graph.mapped).toBe(15)
  })
})

describe('mapSkeleton by geometry', () => {
  it('finds the body without meaningful bone names', () => {
    const graph = mapSkeleton(buildSkeleton(scrambled(ROBOT_BONES)))
    // b01 hips, b02 spine, b03 head, b04/b05 left arm, b06/b07 right arm, b08.. legs
    expect(joint(graph, 'b01').role).toBe('hips')
    expect(joint(graph, 'b00').role).toBe('other')
    expect(joint(graph, 'b02').role).toBe('spine')
    expect(joint(graph, 'b03').role).toBe('head')
    expect(joint(graph, 'b04').role).toBe('upperArm')
    expect(joint(graph, 'b05').role).toBe('lowerArm')
    expect(joint(graph, 'b06').role).toBe('upperArm')
    expect(joint(graph, 'b08').role).toBe('upperLeg')
    expect(joint(graph, 'b09').role).toBe('lowerLeg')
    expect(joint(graph, 'b10').role).toBe('foot')
    expect(joint(graph, 'b13').role).toBe('foot')
    expect(joint(graph, 'b04').side).not.toBe(joint(graph, 'b06').side)
    expect(joint(graph, 'b08').side).not.toBe(joint(graph, 'b11').side)
    expect(joint(graph, 'b08').side).toBe(joint(graph, 'b10').side)
    expect(joint(graph, 'b04').side).toBe(joint(graph, 'b08').side)
    expect(graph.humanoid).toBe(true)
    expect(graph.axes.forwardKnown).toBe(false)
    expect(graph.joints.filter((j) => j.by === 'geometry').length).toBeGreaterThanOrEqual(12)
  })

  it('maps a four-legged creature', () => {
    const graph = mapSkeleton(buildSkeleton(QUADRUPED_BONES))
    expect(graph.humanoid).toBe(false)
    expect(graph.legs).toBe(4)
    const legs = jointsOf(graph, 'upperLeg')
    expect(legs.filter((j) => j.link === 0)).toHaveLength(2)
    expect(legs.filter((j) => j.link === 1)).toHaveLength(2)
    const front = legs.filter((j) => j.link === 0)
    const back = legs.filter((j) => j.link === 1)
    expect(Math.min(...front.map((j) => dot(j.position, graph.axes.forward)))).toBeGreaterThan(Math.max(...back.map((j) => dot(j.position, graph.axes.forward))))
    expect(jointsOf(graph, 'tail').map((j) => j.link)).toEqual([0, 1, 2])
    expect(jointsOf(graph, 'head')).toHaveLength(1)
    expect(jointsOf(graph, 'lowerLeg')).toHaveLength(4)
    expect(jointsOf(graph, 'foot')).toHaveLength(4)
    expect(graph.axes.forwardKnown).toBe(true)
    expect(dot(graph.axes.forward, [0, 0, 1])).toBeGreaterThan(0.9)
    expect(describeGraph(graph)).toContain('quadruped')
  })
})

describe('part rigs', () => {
  it('reads part chains from the joint names', () => {
    const graph = mapSkeleton(
      buildSkeleton([
        { name: 'Core', parent: null, position: [0, 0.5, 0] },
        { name: 'arm_L1', parent: 'Core', position: [0.4, 0.5, 0] },
        { name: 'arm_L1_2', parent: 'arm_L1', position: [0.7, 0.5, 0] },
        { name: 'arm_R1', parent: 'Core', position: [-0.4, 0.5, 0] },
        { name: 'arm_R1_2', parent: 'arm_R1', position: [-0.7, 0.5, 0] },
        { name: 'head_C1', parent: 'Core', position: [0, 0.9, 0] },
        { name: 'head_C1_2', parent: 'head_C1', position: [0, 1.1, 0] },
        { name: 'tail_C1', parent: 'Core', position: [0, 0.5, -0.4] }
      ])
    )
    expect(roleOf(graph, 'Core')).toBe('hips')
    expect(roleOf(graph, 'arm_L1')).toBe('upperArm.L')
    expect(roleOf(graph, 'arm_L1_2')).toBe('lowerArm.L')
    expect(roleOf(graph, 'arm_R1_2')).toBe('lowerArm.R')
    expect(roleOf(graph, 'head_C1')).toBe('neck')
    expect(roleOf(graph, 'head_C1_2')).toBe('head')
    expect(roleOf(graph, 'tail_C1')).toBe('tail')
  })
})

describe('overrides', () => {
  it('lets the user overrule a joint and the facing direction', () => {
    const graph = mapSkeleton(buildSkeleton(ROBOT_BONES), { joints: { Head: { role: 'tail', side: 'C' } }, forward: [-1, 0, 0] })
    expect(roleOf(graph, 'Head')).toBe('tail')
    expect(joint(graph, 'Head').by).toBe('override')
    expect(dot(graph.axes.forward, [-1, 0, 0])).toBeGreaterThan(0.99)
    expect(graph.axes.forwardKnown).toBe(true)
  })
})
