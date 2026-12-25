import { Document } from '@gltf-transform/core'
import { describe, expect, it } from 'vitest'
import { baseRecipes } from '@shared/motion/baseMotions'
import { emptyMotions } from '@shared/motion/recipe'
import { applyMotions } from '@main/workers/mesh/motion'
import { mixamoBiped } from '../motion/skeletons'

function rig(nameOf: (name: string) => string): Document {
  const doc = new Document()
  const bones = mixamoBiped()
  const nodes = new Map(bones.map((bone) => [bone.name, doc.createNode(nameOf(bone.name))]))
  const at = new Map(bones.map((bone) => [bone.name, bone.position]))
  const skin = doc.createSkin()
  const scene = doc.createScene()
  for (const bone of bones) {
    const node = nodes.get(bone.name)!
    const [x, y, z] = bone.parent === null ? [0, 0, 0] : at.get(bone.parent)!
    node.setTranslation([bone.position[0] - x, bone.position[1] - y, bone.position[2] - z])
    if (bone.parent === null) scene.addChild(node)
    else nodes.get(bone.parent)!.addChild(node)
    skin.addJoint(node)
  }
  return doc
}

describe('baking motions', () => {
  it.each([
    ['no names', () => ''],
    ['one shared name', () => 'joint']
  ])('bakes a rig whose joints have %s', (_, nameOf) => {
    const doc = rig(nameOf)
    const recipes = baseRecipes('job', { templates: ['idle'], stance: 'rest' }, '2026-01-01T00:00:00.000Z')
    expect(applyMotions(doc, { ...emptyMotions(), recipes }).outcome.clips).toEqual([recipes[0]!.name])
    const channels = doc.getRoot().listAnimations()[0]!.listChannels().filter((channel) => channel.getTargetPath() === 'rotation')
    expect(channels.length).toBeGreaterThan(5)
    expect(new Set(channels.map((channel) => channel.getTargetNode())).size).toBe(channels.length)
  })

  it('replaces a clip of the same name in another case', () => {
    const doc = rig((name) => name)
    for (const name of ['Idle', 'Wave']) doc.createAnimation(name)
    const recipes = baseRecipes('job', { templates: ['idle'], stance: 'rest' }, '2026-01-01T00:00:00.000Z')
    applyMotions(doc, { ...emptyMotions(), recipes })
    expect(doc.getRoot().listAnimations().map((animation) => animation.getName())).toEqual(['Wave', 'idle'])
  })
})
