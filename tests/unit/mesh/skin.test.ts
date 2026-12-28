import { Document } from '@gltf-transform/core'
import { describe, expect, it } from 'vitest'
import { capInfluences } from '@main/workers/mesh/skin'

/** One triangle under a two-joint skin, with the given weights per vertex. A second set binds the rest to joint 0. */
function skinned(weights: number[], second: number[] | null = null): { doc: Document; weightsOf(): number[]; jointsOf(): number[]; sets(): number } {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer))
    .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])).setBuffer(buffer))
    .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(weights)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2])).setBuffer(buffer))
  if (second !== null) {
    prim
      .setAttribute('JOINTS_1', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(12)).setBuffer(buffer))
      .setAttribute('WEIGHTS_1', doc.createAccessor().setType('VEC4').setArray(new Float32Array(second)).setBuffer(buffer))
  }
  const a = doc.createNode('Bone.0')
  const b = doc.createNode('Bone.1')
  a.addChild(b)
  const skin = doc.createSkin('Rig').addJoint(a).addJoint(b)
  const body = doc.createNode('Body').setMesh(doc.createMesh('Body').addPrimitive(prim)).setSkin(skin)
  doc.createScene().addChild(a).addChild(body)
  return {
    doc,
    weightsOf: () => [...(prim.getAttribute('WEIGHTS_0')!.getArray() as Float32Array)].map((v) => Math.round(v * 1000) / 1000),
    jointsOf: () => [...prim.getAttribute('JOINTS_0')!.getArray()!],
    sets: () => prim.listSemantics().filter((name) => name.startsWith('WEIGHTS_')).length
  }
}

describe('capInfluences', () => {
  it('binds a vertex without weights and brings the sums to one, also when nothing is capped', () => {
    const model = skinned([0, 0, 0, 0, 0.5, 0.25, 0, 0, 1, 0, 0, 0])
    capInfluences(model.doc, 4)
    expect(model.weightsOf()).toEqual([1, 0, 0, 0, 0.667, 0.333, 0, 0, 1, 0, 0, 0])
    expect(model.jointsOf().slice(0, 4)).toEqual([0, 0, 0, 0])
  })

  it('folds a second set of weights into the first', () => {
    const model = skinned([0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5, 0, 0, 0], [0.5, 0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0])
    capInfluences(model.doc, 4)
    expect(model.sets()).toBe(1)
    expect(model.weightsOf()).toEqual([0.5, 0.5, 0, 0, 0.667, 0.333, 0, 0, 1, 0, 0, 0])
    expect(model.jointsOf()).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
  })

  it('leaves clean weights as they are', () => {
    const model = skinned([1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0])
    const before = model.doc.getRoot().listAccessors().length
    capInfluences(model.doc, 4)
    expect(model.doc.getRoot().listAccessors()).toHaveLength(before)
    expect(model.weightsOf()).toEqual([1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0])
  })
})
