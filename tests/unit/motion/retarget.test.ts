import { describe, expect, it } from 'vitest'
import { qFromAxisAngle, qMul, qRotate, vLength, vSub, vUnit } from '../../../src/shared/motion/math'
import type { Quat, Vec3 } from '../../../src/shared/motion/math'
import { clipsFromMotions, emptyMotions, parseMotionsFile } from '../../../src/shared/motion/recipe'
import type { ImportedClip } from '../../../src/shared/motion/recipe'
import { pairJoints, qBetween, retargetClip, yawBetween } from '../../../src/shared/motion/retarget'
import type { SourceFrame } from '../../../src/shared/motion/retarget'
import { mapSkeleton } from '../../../src/shared/motion/rigGraph'
import type { RigGraph, SkeletonInput } from '../../../src/shared/motion/rigGraph'
import { ROBOT_BONES, buildSkeleton, fkPositions, mixamoBiped } from './skeletons'

const mixamoInput = buildSkeleton(mixamoBiped(''), { aim: true })
const mixamo = mapSkeleton(mixamoInput)
const robotInput = buildSkeleton(ROBOT_BONES, { aim: true })
const robot = mapSkeleton(robotInput)
/** Hips above the lowest foot joint in metres, robot / Mixamo. */
const HIP_RATIO = 0.43 / 0.98

const nodeIndex = (input: SkeletonInput, name: string): number => {
  const k = input.nodes.findIndex((n) => n.name === name)
  if (k < 0) throw new Error(`no node ${name}`)
  return k
}
const jointIndex = (graph: RigGraph, name: string): number => {
  const k = graph.joints.findIndex((j) => j.name === name)
  if (k < 0) throw new Error(`no joint ${name}`)
  return k
}
const descendants = (graph: RigGraph, index: number): number[] => {
  const out: number[] = []
  const walk = (i: number): void => {
    out.push(i)
    for (const child of graph.joints[i]!.children) walk(child)
  }
  walk(index)
  return out
}
function frameOf(graph: RigGraph, turns: Array<{ joint: string; delta: Quat }>, hipsOffset: Vec3 = [0, 0, 0]): SourceFrame {
  const rotations: Quat[] = graph.joints.map((j) => j.worldRotation)
  for (const turn of turns) for (const i of descendants(graph, jointIndex(graph, turn.joint))) rotations[i] = qMul(turn.delta, graph.joints[i]!.worldRotation)
  const hips = graph.joints[graph.hips]!.position
  return { rotations, hips: [hips[0] + hipsOffset[0], hips[1] + hipsOffset[1], hips[2] + hipsOffset[2]] }
}
function direction(input: SkeletonInput, clip: ImportedClip, key: number, from: string, to: string): Vec3 {
  const { clips } = clipsFromMotions(input, { ...emptyMotions(), imported: [clip] })
  const posed = fkPositions(input, clips[0]!, key)
  return vUnit(vSub(posed[nodeIndex(input, to)]!, posed[nodeIndex(input, from)]!))!
}
const near = (a: Vec3, b: Vec3, tolerance = 0.08): boolean => vLength(vSub(a, b)) <= tolerance
/** The skeleton rests in an A-pose; this swings the left arm across the body. */
const ARM_DOWN: Quat = qFromAxisAngle([0, 0, 1], -Math.PI / 2)
const restDirection = (from: string, to: string): Vec3 => vUnit(vSub(mixamo.joints[jointIndex(mixamo, to)]!.position, mixamo.joints[jointIndex(mixamo, from)]!.position))!

describe('motion retargeting', () => {
  it('aims the arm of an A-pose robot like a T-pose source', () => {
    const frames = [frameOf(mixamo, []), frameOf(mixamo, [{ joint: 'LeftArm', delta: ARM_DOWN }])]
    const { clip, paired, missing } = retargetClip(mixamo, { name: 'arm', fps: 30, frames, loop: true }, robot)
    expect(paired).toBeGreaterThanOrEqual(8)
    expect(missing).toEqual(expect.arrayContaining(['chest', 'neck']))
    expect(missing).not.toContain('foot.L')
    expect(clip.keys).toBe(2)
    const armRest = restDirection('LeftArm', 'LeftForeArm')
    expect(near(direction(robotInput, clip, 0, 'UpperArm.L', 'LowerArm.L'), armRest)).toBe(true)
    expect(near(direction(robotInput, clip, 1, 'UpperArm.L', 'LowerArm.L'), qRotate(ARM_DOWN, armRest))).toBe(true)
    expect(near(direction(robotInput, clip, 1, 'UpperArm.R', 'LowerArm.R'), restDirection('RightArm', 'RightForeArm'))).toBe(true)
  })

  it('reproduces the pose on the same skeleton', () => {
    const frames = [frameOf(mixamo, []), frameOf(mixamo, [{ joint: 'LeftArm', delta: ARM_DOWN }])]
    const { clip } = retargetClip(mixamo, { name: 'same', fps: 30, frames, loop: true }, mixamo)
    expect(near(direction(mixamoInput, clip, 0, 'LeftArm', 'LeftForeArm'), restDirection('LeftArm', 'LeftForeArm'))).toBe(true)
    expect(near(direction(mixamoInput, clip, 1, 'LeftArm', 'LeftForeArm'), qRotate(ARM_DOWN, restDirection('LeftArm', 'LeftForeArm')))).toBe(true)
    expect(near(direction(mixamoInput, clip, 1, 'LeftForeArm', 'LeftHand'), qRotate(ARM_DOWN, restDirection('LeftForeArm', 'LeftHand')))).toBe(true)
    const arm = clip.tracks.find((t) => t.joint === 'LeftArm' && t.path === 'rotation')!
    const rest = mixamo.joints[jointIndex(mixamo, 'LeftArm')]!.localRotation
    for (let i = 0; i < 4; i++) expect(arm.values[i]).toBeCloseTo(rest[i]!, 6)
  })

  it('scales hip travel by leg ratio and aligns the facing', () => {
    const frames = [frameOf(mixamo, []), frameOf(mixamo, [], [0, 0, 0.5])]
    const { clip } = retargetClip(mixamo, { name: 'walk', fps: 30, frames, loop: true }, robot)
    const { clips } = clipsFromMotions(robotInput, { ...emptyMotions(), imported: [clip] })
    const hips = nodeIndex(robotInput, 'Hips')
    const travelled = vSub(fkPositions(robotInput, clips[0]!, 1)[hips]!, fkPositions(robotInput, clips[0]!, 0)[hips]!)
    expect(travelled[2]).toBeCloseTo(0.5 * HIP_RATIO, 3)
    expect(Math.abs(travelled[0])).toBeLessThan(1e-6)
    // Mixamo skeleton mirrored to face −Z
    const flippedInput = buildSkeleton(
      mixamoBiped('').map((bone) => ({ ...bone, position: [-bone.position[0], bone.position[1], bone.position[2]] as Vec3 })),
      { aim: true }
    )
    const flipped = mapSkeleton(flippedInput)
    expect(flipped.axes.forward[2]).toBeLessThan(-0.9)
    const back = [frameOf(flipped, []), frameOf(flipped, [{ joint: 'LeftArm', delta: qFromAxisAngle([0, 0, 1], Math.PI / 2) }], [0, 0, -0.5])]
    const turned = retargetClip(flipped, { name: 'walk', fps: 30, frames: back, loop: true }, robot).clip
    const turnedClips = clipsFromMotions(robotInput, { ...emptyMotions(), imported: [turned] }).clips
    const went = vSub(fkPositions(robotInput, turnedClips[0]!, 1)[hips]!, fkPositions(robotInput, turnedClips[0]!, 0)[hips]!)
    expect(went[2]).toBeGreaterThan(0.2)
    const straight = retargetClip(mixamo, { name: 'arm', fps: 30, frames: [frameOf(mixamo, []), frameOf(mixamo, [{ joint: 'LeftArm', delta: ARM_DOWN }])], loop: true }, robot).clip
    expect(near(direction(robotInput, turned, 1, 'UpperArm.L', 'LowerArm.L'), direction(robotInput, straight, 1, 'UpperArm.L', 'LowerArm.L'), 0.05)).toBe(true)
    expect(near(direction(robotInput, turned, 1, 'UpperArm.L', 'LowerArm.L'), direction(robotInput, turned, 0, 'UpperArm.L', 'LowerArm.L'))).toBe(false)
    const inPlace = retargetClip(mixamo, { name: 'walk', fps: 30, frames, loop: true }, robot, { travel: false }).clip
    expect(inPlace.tracks.some((t) => t.path === 'translation')).toBe(false)
  })

  it('keeps a constant hip offset', () => {
    const hips = nodeIndex(robotInput, 'Hips')
    const restY = fkPositions(robotInput, { name: 'rest', duration: 1, loop: true, tracks: [] }, 0)[hips]![1]
    const heldAt = (offset: Vec3, frames = 2) => retargetClip(mixamo, { name: 'held', fps: 30, frames: Array.from({ length: frames }, () => frameOf(mixamo, [], offset)), loop: true }, robot).clip
    const hipY = (clip: ImportedClip, key: number): number => {
      const { clips } = clipsFromMotions(robotInput, { ...emptyMotions(), imported: [clip] })
      return fkPositions(robotInput, clips[0]!, key)[hips]![1]
    }
    for (const drop of [-0.1, 0.1, -0.0001]) {
      const clip = heldAt([0, drop, 0])
      expect(clip.tracks.some((t) => t.path === 'translation'), `held at ${drop}`).toBe(true)
      for (const key of [0, 1]) expect(hipY(clip, key) - restY).toBeCloseTo(drop * HIP_RATIO, 6)
    }
    const varying = retargetClip(mixamo, { name: 'v', fps: 30, frames: [frameOf(mixamo, [], [0, -0.1, 0]), frameOf(mixamo, [], [0, -0.10001, 0])], loop: true }, robot).clip
    expect(hipY(varying, 0)).toBeCloseTo(hipY(heldAt([0, -0.1, 0]), 0), 6)
    expect(heldAt([0, 0, 0]).tracks.some((t) => t.path === 'translation')).toBe(false)
    const inPlace = retargetClip(mixamo, { name: 'held', fps: 30, frames: [frameOf(mixamo, [], [0, -0.1, 0]), frameOf(mixamo, [], [0, -0.1, 0])], loop: true }, robot, { travel: false }).clip
    expect(inPlace.tracks.some((t) => t.path === 'translation')).toBe(false)
  })

  it('pairs chains of different lengths by position', () => {
    const pairs = pairJoints(mixamo, robot)
    expect(pairs.get(jointIndex(robot, 'Spine'))).toBe(jointIndex(mixamo, 'Spine1'))
    expect(pairs.get(jointIndex(robot, 'Hips'))).toBe(jointIndex(mixamo, 'Hips'))
    expect(pairs.get(jointIndex(robot, 'UpperArm.L'))).toBe(jointIndex(mixamo, 'LeftArm'))
    expect(pairs.get(jointIndex(robot, 'LowerLeg.R'))).toBe(jointIndex(mixamo, 'RightLeg'))
    const reverse = pairJoints(robot, mixamo)
    expect(reverse.get(jointIndex(mixamo, 'Spine'))).toBe(jointIndex(robot, 'Spine'))
    expect(reverse.get(jointIndex(mixamo, 'Spine1'))).toBe(jointIndex(robot, 'Spine'))
    expect(reverse.has(jointIndex(mixamo, 'Spine2'))).toBe(false)
  })

  it('survives a save and wins over a recipe of the same name', () => {
    const frames = [frameOf(mixamo, []), frameOf(mixamo, [{ joint: 'LeftArm', delta: ARM_DOWN }])]
    const { clip } = retargetClip(mixamo, { name: 'idle', fps: 30, frames, loop: true }, robot, { source: 'Soldier.glb · Idle' })
    const file = { ...emptyMotions(), recipes: [{ id: 'r1', name: 'idle', template: 'idle' as const, params: { speed: 1, stride: 1, bounce: 1, sway: 1, lean: 0, side: 'L' as const }, createdAt: 'x' }], imported: [clip] }
    const parsed = parseMotionsFile(JSON.parse(JSON.stringify(file)))!
    expect(parsed.imported).toHaveLength(1)
    expect(parsed.imported![0]!.tracks.length).toBe(clip.tracks.length)
    expect(parsed.imported![0]!.source).toBe('Soldier.glb · Idle')
    const { clips } = clipsFromMotions(robotInput, parsed)
    expect(clips.map((c) => c.name)).toEqual(['idle'])
    const older = parseMotionsFile(JSON.parse(JSON.stringify({ ...file, imported: [{ ...clip, name: 'Idle' }] })))!
    expect([older.imported![0]!.name, older.recipes[0]!.name]).toEqual(['Idle', 'idle 2'])
    expect(clipsFromMotions(robotInput, { ...parsed, imported: [{ ...parsed.imported![0]!, name: 'Idle' }] }).clips.map((c) => c.name)).toEqual(['Idle'])
    expect(clips[0]!.tracks.length).toBe(clip.tracks.length)
    expect(clips[0]!.duration).toBeCloseTo(1 / 30, 6)
    const broken = parseMotionsFile({ ...file, imported: [{ ...clip, tracks: [{ joint: 'Nowhere', path: 'rotation', values: [0, 0, 0, 1, 0, 0, 0, 1] }, { joint: 'Spine', path: 'rotation', values: [1] }] }, { name: 'x', tracks: [] }] })!
    expect(broken.imported).toHaveLength(1)
    expect(broken.imported![0]!.tracks).toHaveLength(1)
    expect(clipsFromMotions(robotInput, broken).clips[0]!.tracks).toHaveLength(0)
  })

  it('computes shortest arcs and yaw turns', () => {
    const q = qBetween([1, 0, 0], [0, 1, 0])
    expect(q[2]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(q[3]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(qBetween([0, 1, 0], [0, 1, 0])).toEqual([0, 0, 0, 1])
    const half = qBetween([0, 0, 1], [0, 0, -1])
    expect(half[3]).toBeCloseTo(0, 6)
    const yaw = yawBetween([0, 0.5, 1], [0, -0.5, -1], [0, 1, 0])
    expect(Math.abs(yaw[1])).toBeCloseTo(1, 6)
    expect(yawBetween([0, 1, 0], [0, 0, 1], [0, 1, 0])).toEqual([0, 0, 0, 1])
  })
})
