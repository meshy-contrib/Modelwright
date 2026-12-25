import * as THREE from 'three'
import { expect, it } from 'vitest'
import { ClipPlayer } from '@/features/playground/clipPlayer'

it('lets a reload finish when the base stops', () => {
  const root = new THREE.Group()
  const bone = (name: string): THREE.Bone => {
    const out = new THREE.Bone()
    out.name = name
    root.add(out)
    return out
  }
  const [leg, arm] = [bone('Leg'), bone('Arm')]
  const lifted = (name: string, bones: string[], height: number): THREE.AnimationClip =>
    new THREE.AnimationClip(name, 1, bones.map((b) => new THREE.VectorKeyframeTrack(`${b}.position`, [0, 1], [0, height, 0, 0, height, 0])))
  const player = new ClipPlayer(root, [lifted('Walk', ['Leg', 'Arm'], 1)])
  player.setLayers((clip) => ({ lower: lifted(`${clip.name}#lower`, ['Leg'], 1), upper: lifted(`${clip.name}#upper`, ['Arm'], 1) }))
  player.addClip(lifted('Reload#upper', ['Arm'], 3))

  player.play('Walk')
  player.playOverlay('Reload#upper', {})
  player.update(0.2)
  expect([leg, arm].map((b) => Math.round(b.position.y * 1e6) / 1e6)).toEqual([1, 3])

  player.stopBase()
  player.update(0.2)
  expect(player.evaluated()).toEqual({ base: [], ownership: 1, phase: 'owned', lead: 'Reload#upper' })
  expect([leg, arm].map((b) => Math.round(b.position.y * 1e6) / 1e6)).toEqual([0, 3])

  for (let i = 0; i < 20; i++) player.update(0.1)
  expect(player.evaluated().lead).toBeNull()
  expect([leg, arm].map((b) => Math.round(b.position.y * 1e6) / 1e6)).toEqual([0, 0])
})
