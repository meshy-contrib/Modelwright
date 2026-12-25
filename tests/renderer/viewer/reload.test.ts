// @vitest-environment happy-dom

import * as THREE from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LoadedModel } from '@/viewer/loaders'
import { threeClipFromMotion } from '@/viewer/motionClips'

vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    capabilities = { getMaxAnisotropy: () => 1 }
    setClearColor(): void {}
    getPixelRatio = (): number => 1
    setPixelRatio(): void {}
    setSize(): void {}
    dispose(): void {}
    forceContextLoss(): void {}
  }
}))
vi.mock('@/viewer/environment', () => ({ createStudioEnvironment: () => ({ texture: null, dispose: () => undefined }) }))
const clip = (name: string): THREE.AnimationClip => new THREE.AnimationClip(name, 2, [new THREE.VectorKeyframeTrack('body.position', [0, 2], [0, 0, 0, 1, 0, 0])])
vi.mock('@/viewer/loaders', () => ({
  loadModel: async (): Promise<LoadedModel> => {
    const root = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    body.name = 'body'
    root.add(body)
    return { root, animations: [clip('idle'), clip('walk')], format: 'glb', fileBytes: 1, fbxPolygons: null, failedResources: [] }
  }
}))

const { Viewer } = await import('@/viewer/Viewer')
let viewer: InstanceType<typeof Viewer>
beforeEach(() => {
  viewer = new Viewer(document.createElement('canvas'))
})
afterEach(() => viewer.dispose())

it('goes on with the same clip, time and camera when the same file is loaded again', async () => {
  await viewer.load('a.glb')
  viewer.play('walk')
  viewer.seek(1.5)
  viewer.camera.position.set(1, 2, 3)
  await viewer.load('a.glb')
  expect(viewer.getAnimationState()).toMatchObject({ name: 'walk', time: 1.5, playing: true })
  expect(viewer.camera.position.toArray()).toEqual([1, 2, 3])
  await viewer.load('b.glb')
  expect(viewer.getAnimationState()).toMatchObject({ name: null, playing: false })
  expect(viewer.camera.position.toArray()).not.toEqual([1, 2, 3])
})

it('goes on with a designed clip once the designed clips are back', async () => {
  const walk = (): THREE.AnimationClip => threeClipFromMotion({ name: 'walk', duration: 2, loop: true, tracks: [] }, [])
  await viewer.load('a.glb')
  viewer.addAnimations([walk()])
  viewer.play(0)
  viewer.pause()
  viewer.seek(0.5)
  await viewer.load('a.glb')
  await viewer.load('a.glb')
  expect(viewer.getAnimationState().name).toBeNull()
  viewer.addAnimations([walk()])
  expect(viewer.getAnimationState()).toMatchObject({ index: 0, name: 'walk', time: 0.5, playing: false })
})

it('goes on with the same clip of the file when designed clips stand before it', async () => {
  await viewer.load('a.glb')
  viewer.addAnimations([threeClipFromMotion({ name: 'turn', duration: 2, loop: true, tracks: [] }, [])])
  viewer.play('idle')
  await viewer.load('a.glb')
  expect(viewer.getAnimationState().name).toBe('idle')
})
