import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { importedToClip } from '../../../src/shared/motion/recipe'
import { mapSkeleton } from '../../../src/shared/motion/rigGraph'
import { captureRestSkeleton } from '../../../src/renderer/src/viewer/motionClips'
import { isSameSkeleton, sampleLocalClip, unsupportedChannels } from '../../../src/renderer/src/viewer/sameSkeleton'
import { bringClip } from '../../../src/renderer/src/features/motion/importCore'
import type { SourceSide } from '../../../src/renderer/src/features/motion/importCore'
import { sampleSourceClips } from '../../../src/renderer/src/viewer/retargetSource'
import { applyRefresh, planRefresh, settleRefreshItem } from '../../../src/renderer/src/features/motion/refreshPlan'
import type { AttachedClipRef } from '../../../src/renderer/src/features/motion/refreshPlan'
import type { ImportedClip } from '../../../src/shared/motion/recipe'

/** GLTFLoader strips dots from bone names and keeps the original in userData. */
function bone(name: string, parent: THREE.Object3D, x: number, y: number, z = 0, original?: string): THREE.Bone {
  const b = new THREE.Bone()
  b.name = name
  if (original !== undefined) b.userData.name = original
  b.position.set(x, y, z)
  parent.add(b)
  return b
}

function biped(options: { armScale?: number; armatureScale?: number; dotted?: boolean } = {}) {
  const root = new THREE.Group()
  const armature = new THREE.Group()
  armature.name = 'Armature'
  if (options.armatureScale !== undefined) armature.scale.setScalar(options.armatureScale)
  root.add(armature)
  const hips = bone('Hips', armature, 0, 1)
  const spine = bone('Spine', hips, 0, 0.2)
  const head = bone('Head', spine, 0, 0.4)
  const armL = bone(options.dotted ? 'UpperArmL' : 'UpperArm_L', spine, -0.2, 0.3, 0, options.dotted ? 'UpperArm.L' : undefined)
  if (options.armScale !== undefined) armL.scale.setScalar(options.armScale)
  const handL = bone('HandL', armL, -0.4, 0)
  const legL = bone('LeftUpLeg', hips, -0.1, -0.05)
  const footL = bone('LeftFoot', legL, 0, -0.9)
  const legR = bone('RightUpLeg', hips, 0.1, -0.05)
  const footR = bone('RightFoot', legR, 0, -0.9)
  const bones = [hips, spine, head, armL, handL, legL, footL, legR, footR]
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0, 0.1, 1, 0, 0, 1.2, 0], 3))
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4))
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial())
  armature.add(mesh)
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton(bones))
  return { root, bones, hips, armL, legL, armature }
}
const q = (deg: number, axis: THREE.Vector3 = new THREE.Vector3(1, 0, 0)): number[] => new THREE.Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180).toArray()

describe('isSameSkeleton', () => {
  it('tells different joint and armature scales apart', () => {
    const a = captureRestSkeleton(biped().root)!
    expect(isSameSkeleton(a.input, captureRestSkeleton(biped().root)!.input)).toBe(true)
    expect(isSameSkeleton(a.input, captureRestSkeleton(biped({ armScale: 2 }).root)!.input)).toBe(false)
    expect(isSameSkeleton(a.input, captureRestSkeleton(biped({ armatureScale: 0.01 }).root)!.input)).toBe(false)
  })
})

describe('clip sampling and refresh', () => {
  it('writes tracks under the joint names of the file', () => {
    const rig = biped({ dotted: true })
    const rest = captureRestSkeleton(rig.root)!
    expect(rest.input.nodes[3]!.name).toBe('UpperArm.L')
    const clip = new THREE.AnimationClip('wave', 1, [new THREE.QuaternionKeyframeTrack(`${rig.armL.uuid}.quaternion`, [0, 1], [...q(0), ...q(40)])])
    const imported = sampleLocalClip(rig.root, rest, clip, { name: 'wave', source: 'f · wave', loop: true, fps: 10 })
    expect(imported.tracks.map((t) => t.joint)).toContain('UpperArm.L')
    const bound = importedToClip(mapSkeleton(rest.input), imported)
    expect(bound.tracks.filter((t) => t.path === 'rotation')).toHaveLength(1)
  })

  it('rounds the key count up and keeps the end pose', () => {
    const rig = biped()
    const rest = captureRestSkeleton(rig.root)!
    const clip = new THREE.AnimationClip('short', 1.05, [new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1.05], [...q(0), ...q(30)])])
    const imported = sampleLocalClip(rig.root, rest, clip, { name: 'short', source: 'f · short', loop: false, fps: 30 })
    expect(imported.keys).toBe(33)
    const leg = imported.tracks.find((t) => t.joint === 'LeftUpLeg' && t.path === 'rotation')!
    // compared by component: Quaternion.angleTo amplifies float noise near 0
    const last = leg.values.slice(32 * 4, 33 * 4)
    q(30).forEach((v, i) => expect(Math.abs(Math.abs(last[i]!) - Math.abs(v))).toBeLessThan(1e-5))
    expect((imported.keys - 1) / imported.fps).toBeCloseTo(1.0667, 3)
  })

  it('lists the channels an exact copy cannot carry', () => {
    const rig = biped()
    const rest = captureRestSkeleton(rig.root)!
    const grow = new THREE.AnimationClip('grow', 1, [new THREE.VectorKeyframeTrack(`${rig.armL.uuid}.scale`, [0, 1], [1, 1, 1, 2, 2, 2])])
    expect(unsupportedChannels(grow, rest)).toEqual(['UpperArm_L.scale (animated scale)'])
    const still = new THREE.AnimationClip('still', 1, [new THREE.VectorKeyframeTrack(`${rig.armL.uuid}.scale`, [0, 1], [1, 1, 1, 1, 1, 1]), new THREE.QuaternionKeyframeTrack(`${rig.armL.uuid}.quaternion`, [0, 1], [...q(0), ...q(10)])])
    expect(unsupportedChannels(still, rest)).toEqual([])
    const mesh = new THREE.AnimationClip('node', 1, [new THREE.VectorKeyframeTrack(`${rig.armature.uuid}.position`, [0, 1], [0, 0, 0, 0, 1, 0])])
    expect(unsupportedChannels(mesh, rest)[0]).toContain('not a joint')
    const held = new THREE.AnimationClip('held', 1, [new THREE.VectorKeyframeTrack(`${rig.armL.uuid}.scale`, [0, 1], [2, 2, 2, 2, 2, 2])])
    expect(unsupportedChannels(held, rest)).toEqual(['UpperArm_L.scale (held at another scale than rest)'])
  })

  it('settles a refresh by length and unsupported channels', () => {
    const clip = { keys: 33 }
    expect(settleRefreshItem(clip, undefined)).toBe('missing')
    expect(settleRefreshItem(clip, null)).toBe('empty')
    expect(settleRefreshItem(clip, { keys: 33, unsupported: ['UpperArm_L.scale (animated scale)'] })).toBe('unsupported')
    expect(settleRefreshItem(clip, { keys: 30, unsupported: [] })).toBe('length')
    expect(settleRefreshItem(clip, { keys: 33, unsupported: [] })).toBe('match')
  })
})

describe('bringClip', () => {
  const target = (() => {
    const rig = biped()
    const rest = captureRestSkeleton(rig.root)!
    return { input: rest.input, graph: mapSkeleton(rest.input) }
  })()
  const origin = { path: 'assets/a/v/walk.glb', clip: 'walk', sha256: 'abc' }

  it('copies a clip exactly on the same skeleton', () => {
    const rig = biped()
    const clip = new THREE.AnimationClip('walk', 1, [new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1], [...q(0), ...q(25)])])
    const rest = captureRestSkeleton(rig.root)!
    const out = bringClip({ root: rig.root, rest, sampled: () => null }, clip, target, { name: 'walk', source: 'walk.glb · walk', origin, loop: true })!
    expect(out.method).toBe('exact')
    expect(out.clip.origin).toEqual(origin)
    expect(out.clip.tracks.some((t) => t.joint === 'LeftUpLeg')).toBe(true)
  })

  it('returns null when a retarget finds nothing to sample', () => {
    const rig = biped()
    const clip = new THREE.AnimationClip('grow', 1, [new THREE.VectorKeyframeTrack(`${rig.armL.uuid}.scale`, [0, 1], [1, 1, 1, 2, 2, 2]), new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1], [...q(0), ...q(25)])])
    const rest = captureRestSkeleton(rig.root)!
    expect(bringClip({ root: rig.root, rest, sampled: () => null }, clip, target, { name: 'grow', source: 'x · grow', origin, loop: true })).toBeNull()
  })

  it('retargets a clip of another skeleton', () => {
    const rig = biped({ armatureScale: 0.01 })
    const clip = new THREE.AnimationClip('walk', 1, [new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1], [...q(0), ...q(25)])])
    const rest = captureRestSkeleton(rig.root)!
    const sampled = (): ReturnType<SourceSide['sampled']> => {
      const s = sampleSourceClips(rig.root, [clip])
      return s === null || s.clips[0] === undefined ? null : { graph: s.graph, samples: s.clips[0] }
    }
    const out = bringClip({ root: rig.root, rest, sampled }, clip, target, { name: 'walk', source: 'x · walk', origin, loop: true })!
    expect(out).not.toBeNull()
    expect(out.method).toBe('retarget')
    expect(out.unsupported).toEqual([])
    expect(out.clip.tracks.length).toBeGreaterThan(0)
  })

  it('reports animated scale as an unsupported channel', () => {
    const rig = biped()
    const clip = new THREE.AnimationClip('grow', 1, [new THREE.VectorKeyframeTrack(`${rig.armL.uuid}.scale`, [0, 1], [1, 1, 1, 2, 2, 2]), new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1], [...q(0), ...q(25)])])
    const rest = captureRestSkeleton(rig.root)!
    const sampled = (): ReturnType<SourceSide['sampled']> => {
      const s = sampleSourceClips(rig.root, [clip])
      return s === null || s.clips[0] === undefined ? null : { graph: s.graph, samples: s.clips[0] }
    }
    const out = bringClip({ root: rig.root, rest, sampled }, clip, target, { name: 'grow', source: 'x · grow', origin, loop: true })!
    expect(out).not.toBeNull()
    expect(out.method).toBe('retarget')
    expect(out.unsupported).toEqual(['UpperArm_L.scale (animated scale)'])
  })
})

describe('bringClip with a stored pose', () => {
  const target = (() => {
    const rig = biped()
    const rest = captureRestSkeleton(rig.root)!
    return { input: rest.input, graph: mapSkeleton(rest.input) }
  })()
  const origin = { path: 'assets/a/v/held.glb', clip: 'kick', sha256: 'abc' }
  function held(options: { turn?: number; shift?: number; scale?: number; armatureScale?: number } = {}) {
    const rig = biped(options.armatureScale !== undefined ? { armatureScale: options.armatureScale } : {})
    const spine = rig.bones[1]!
    if (options.turn !== undefined) spine.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (options.turn * Math.PI) / 180)
    if (options.shift !== undefined) rig.armL.position.x += options.shift
    if (options.scale !== undefined) spine.scale.set(1, options.scale, 1)
    rig.root.updateMatrixWorld(true)
    const rest = captureRestSkeleton(rig.root)!
    const kick = new THREE.AnimationClip('kick', 1, [new THREE.QuaternionKeyframeTrack(`${rig.legL.uuid}.quaternion`, [0, 1], [...q(0), ...q(25)])])
    const sampled = (): ReturnType<SourceSide['sampled']> => {
      const s = sampleSourceClips(rig.root, [kick])
      return s === null || s.clips[0] === undefined ? null : { graph: s.graph, samples: s.clips[0] }
    }
    return { rig, rest, kick, side: { root: rig.root, rest, sampled } }
  }

  it('adds tracks for joints held away from the bind pose', () => {
    const { kick, side } = held({ turn: 20, shift: 0.05 })
    const out = bringClip(side, kick, target, { name: 'kick', source: 'held.glb · kick', origin, loop: false, id: 'imp_kept', createdAt: '2026-11-01T00:00:00.000Z' })!
    expect(out.method).toBe('exact')
    expect(out.unsupported).toEqual([])
    expect(out.clip.tracks.map((track) => `${track.joint}.${track.path}`).sort()).toEqual(['LeftUpLeg.rotation', 'Spine.rotation', 'UpperArm_L.translation'])
    expect([out.clip.id, out.clip.createdAt, out.clip.origin]).toEqual(['imp_kept', '2026-11-01T00:00:00.000Z', origin])
    const spine = out.clip.tracks.find((track) => track.joint === 'Spine' && track.path === 'rotation')!
    const turn = q(20, new THREE.Vector3(0, 0, 1))
    for (let k = 0; k < out.clip.keys; k++) expect(Math.max(...spine.values.slice(k * 4, k * 4 + 4).map((v, i) => Math.abs(v - turn[i]!)))).toBeLessThan(1e-6)
  })

  it('returns null for a clip that moves no joint', () => {
    const { side } = held({ turn: 20, shift: 0.05 })
    expect(bringClip(side, new THREE.AnimationClip('empty', 1, []), target, { name: 'empty', source: 'held.glb · empty', origin, loop: false })).toBeNull()
  })

  it('reports a held scale without a track as unsupported', () => {
    const { rest, kick, side } = held({ scale: 1.2 })
    expect(unsupportedChannels(kick, rest)).toEqual([])
    const out = bringClip(side, kick, target, { name: 'kick', source: 'held.glb · kick', origin, loop: false })
    expect(out).not.toBeNull()
    expect(out!.method).toBe('retarget')
    expect(out!.unsupported).toEqual(["Spine.scale (not keyed: the file's default scale is not the rest scale)"])
  })

  it('accepts a held scale when the skeleton differs', () => {
    const { kick, side } = held({ scale: 1.2, armatureScale: 0.01 })
    const out = bringClip(side, kick, target, { name: 'kick', source: 'held.glb · kick', origin, loop: false })!
    expect(out.method).toBe('retarget')
    expect(out.unsupported).toEqual([])
    expect(out.clip.tracks.length).toBeGreaterThan(0)
  })
})

describe('planRefresh', () => {
  const clip = (id: string, name: string, source: string, origin?: ImportedClip['origin']): ImportedClip => ({ id, name, source, ...(origin ? { origin } : {}), fps: 30, keys: 2, loop: true, tracks: [], createdAt: 'x' })
  it('matches clips by the path and hash of their origin', () => {
    const refs: AttachedClipRef[] = [
      { path: 'assets/a/v/walking.glb', label: 'walking.glb', sha256: 'aaa', clip: 'clip0' },
      { path: 'assets/a/v/walking-2.glb', label: 'walking.glb', sha256: 'bbb', clip: 'clip0' }
    ]
    const imported = [clip('1', 'walking', 'walking.glb · clip0', { path: 'assets/a/v/walking.glb', clip: 'clip0', sha256: 'aaa' }), clip('2', 'walking 2', 'walking.glb · clip0', { path: 'assets/a/v/walking-2.glb', clip: 'clip0', sha256: 'bbb' })]
    const plan = planRefresh(imported, refs)
    expect(plan.map((item) => [item.status, item.ref?.path])).toEqual([['match', 'assets/a/v/walking.glb'], ['match', 'assets/a/v/walking-2.glb']])
    const legacy = planRefresh([clip('3', 'walking', 'walking.glb · clip0')], refs)
    expect(legacy[0]!.status).toBe('ambiguous')
    const changed = planRefresh([clip('1', 'walking', 'walking.glb · clip0', { path: 'assets/a/v/walking.glb', clip: 'clip0', sha256: 'old' })], refs)
    expect(changed[0]!.status).toBe('missing')
  })
  it('adds a learned origin only to refreshed clips', () => {
    const file = { schema: 'modelwright.motions/1' as const, mapping: { joints: {}, forward: null }, recipes: [], imported: [clip('1', 'walking', 'walking.glb · clip0')] }
    const origin = { path: 'assets/a/v/walking.glb', clip: 'clip0', sha256: 'aaa' }
    expect(applyRefresh(file, new Map(), new Map(), new Map([['1', origin]])).imported![0]!.origin).toBeUndefined()
    expect(applyRefresh(file, new Map([['1', [{ joint: 'Hips', path: 'rotation' as const, values: [0, 0, 0, 1, 0, 0, 0, 1] }]]]), new Map(), new Map([['1', origin]])).imported![0]!.origin).toEqual(origin)
  })
})
