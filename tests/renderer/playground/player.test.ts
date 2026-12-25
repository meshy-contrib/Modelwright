import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { preparePlayer, removeRootTravel } from '@/features/playground/player'
import type { LoadedModel } from '@/viewer'

function rig() {
  const root = new THREE.Group()
  const hips = new THREE.Bone()
  hips.name = 'Hips'
  root.add(hips)
  return { root, hips }
}

it('shows the first level of a LOD chain without a level 0', () => {
  const root = new THREE.Group()
  const mesh = (name: string): THREE.Mesh => {
    const out = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1))
    out.name = name
    root.add(out)
    return out
  }
  const [shown, lower, hull] = [mesh('Robot_LOD1'), mesh('Robot_LOD2'), mesh('UCX_Robot_00')]
  const player = preparePlayer({ root, animations: [] } as unknown as LoadedModel, { faceSmoothing: false, motions: null })
  expect([shown.visible, lower.visible, hull.visible]).toEqual([true, false, false])
  expect(player.height).toBe(2)
})

it('turns an assembly to face ahead', () => {
  const root = new THREE.Group()
  const scene = new THREE.Group()
  scene.userData = { assemblyFrame: 1 }
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)))
  root.add(scene)
  preparePlayer({ root, animations: [] } as unknown as LoadedModel, { faceSmoothing: false, motions: null })
  const front = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion)
  expect(front.toArray().map((value) => Math.round(value))).toEqual([0, 0, 1])
})

describe('removeRootTravel', () => {
  it('keeps the bob and removes the forward travel', () => {
    const { root, hips } = rig()
    const clip = new THREE.AnimationClip('walk', 1, [new THREE.VectorKeyframeTrack('Hips.position', [0, 0.5, 1], [0, 1, 0, 0, 1.25, 1, 0, 1, 2])])
    const out = removeRootTravel(clip, hips, root, 0.1)!
    expect([...out.clip.tracks[0]!.values]).toEqual([0, 1, 0, 0, 1.25, 0, 0, 1, 0])
    expect(out.travel).toEqual([0, 0, 2])
  })

  it('removes the travel from the values and tangents of cubic spline keys', () => {
    const { root, hips } = rig()
    // in-tangent, value, out-tangent: a constant 2 m/s along z
    const key = (z: number): number[] => [0, 0, 2, 0, 1, z, 0, 0, 2]
    const clip = new THREE.AnimationClip('walk', 1, [new THREE.VectorKeyframeTrack('Hips.position', [0, 0.5, 1], [...key(0), ...key(1), ...key(2)])])
    const out = removeRootTravel(clip, hips, root, 0.1)!
    const still = [0, 0, 0, 0, 1, 0, 0, 0, 0]
    expect([...out.clip.tracks[0]!.values]).toEqual([...still, ...still, ...still])
    expect(out.travel).toEqual([0, 0, 2])
  })
})
