// Synthetic head: unit sphere with skin in front, hair on top and back, an eye carved 5 % deep with a raised iris.
import { Document } from '@gltf-transform/core'
import { describe, expect, it } from 'vitest'
import { smoothDocumentFaces } from '../../../src/main/workers/mesh/face'
import { isLightSkin, smoothFace, weldByPosition } from '../../../src/shared/mesh/faceSmooth'
import { SEGMENTS, DENT_DEPTH, DENT_RADIUS, sphere, allHead, SKIN, HAIR, EYE_WHITE, IRIS, paintHead, carvedEye, radialError } from './syntheticHead'
import type { Head } from './syntheticHead'
import { addMesh, makePng } from './helpers'

/** Every vertex of the head on the first of the joints, each joint the parent of the next. */
async function rigged(head: Head, joints: string[], scale = 1): Promise<Document> {
  const colour = new Float32Array(3)
  const image = await makePng(480, 240, (x, y) => {
    head.sample((x + 0.5) / 480, (y + 0.5) / 240, colour)
    return [colour[0]!, colour[1]!, colour[2]!, 255]
  })
  const count = head.position.length / 3
  const doc = new Document()
  const material = doc.createMaterial().setBaseColorTexture(doc.createTexture().setImage(image).setMimeType('image/png'))
  const node = addMesh(doc, 'Face', [{ mesh: { position: Array.from(head.position, (v) => v * scale), normal: Array.from(head.normal), uv: Array.from(head.uv), indices: Array.from(head.indices) }, material }])
  node.getMesh()!.listPrimitives()[0]!
    .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(count * 4)))
    .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0))))
  const skin = doc.createSkin()
  const nodes = joints.map((name) => doc.createNode(name))
  nodes.forEach((joint, i) => {
    skin.addJoint(joint)
    nodes[i - 1]?.addChild(joint)
  })
  node.setSkin(skin)
  return doc
}

function largestMove(before: Float32Array, after: Float32Array): number {
  let most = 0
  for (let i = 0; i < before.length; i += 3) most = Math.max(most, Math.hypot(after[i]! - before[i]!, after[i + 1]! - before[i + 1]!, after[i + 2]! - before[i + 2]!))
  return most
}

describe('face smoothing', () => {
  it('recognises light skin colours', () => {
    expect(isLightSkin(...SKIN)).toBe(true)
    expect(isLightSkin(250, 215, 220)).toBe(true) // pink, hue wraps through red
    expect(isLightSkin(...HAIR)).toBe(false)
    expect(isLightSkin(...EYE_WHITE)).toBe(false)
    expect(isLightSkin(...IRIS)).toBe(false)
    expect(isLightSkin(90, 60, 40)).toBe(false) // brown hair
  })

  it('welds vertices across a UV seam', () => {
    const head = sphere(() => 0, paintHead)
    const { remap, canon } = weldByPosition(head.position)
    expect(canon.length).toBeLessThan(head.position.length / 3)
    expect(remap[SEGMENTS]).toBe(remap[0])
  })

  it('smooths a carved eye and keeps the rest of the head', () => {
    const head = sphere(carvedEye, paintHead)
    const before = head.position.slice()
    const moved = smoothFace({ position: head.position, normal: head.normal, uv: head.uv, indices: head.indices, sampleColour: head.sample, headWeight: allHead(head) })
    expect(moved).toBeGreaterThan(200)
    const eye = radialError(head, before, (angle) => angle < DENT_RADIUS * 0.9)
    expect(eye.mean).toBeLessThan(DENT_DEPTH * 0.2)
    expect(eye.max).toBeLessThan(DENT_DEPTH * 0.45)
    const outside = radialError(head, before, (angle) => angle > DENT_RADIUS * 2.2)
    expect(outside.max).toBeLessThan(1e-6) // float32 round-off
    expect(outside.moved).toBe(0)
    for (let i = 0; i < head.position.length / 3; i += 97) {
      const dot = head.position[i * 3]! * head.normal[i * 3]! + head.position[i * 3 + 1]! * head.normal[i * 3 + 1]! + head.position[i * 3 + 2]! * head.normal[i * 3 + 2]!
      expect(dot).toBeGreaterThan(0.9)
    }
    const again = head.position.slice()
    smoothFace({ position: head.position, normal: head.normal, uv: head.uv, indices: head.indices, sampleColour: head.sample, headWeight: allHead(head) })
    expect(largestMove(again, head.position)).toBeLessThan(largestMove(before, again) * 0.5)
    const drift = radialError(head, again, () => true)
    expect(drift.max).toBeLessThan(DENT_DEPTH * 0.5)
  })

  it('smooths the same vertices in any file unit', async () => {
    const head = sphere(carvedEye, paintHead)
    const inMetres = await smoothDocumentFaces(await rigged(head, ['Head']))
    expect(inMetres.vertices).toBeGreaterThan(200)
    expect(await smoothDocumentFaces(await rigged(head, ['Head'], 100))).toEqual(inMetres)
  })

  it('reads the colours of each material that shares a texture', async () => {
    const alone = await smoothDocumentFaces(await rigged(sphere(carvedEye, paintHead), ['Head']))
    const doc = await rigged(sphere(carvedEye, paintHead), ['Head'])
    const mesh = doc.getRoot().listMeshes()[0]!
    const lit = mesh.listPrimitives()[0]!
    // a nearly black copy in front of it: no skin to find there
    const dark = lit.clone().setMaterial(lit.getMaterial()!.clone().setBaseColorFactor([0.05, 0.05, 0.05, 1]))
    mesh.removePrimitive(lit).addPrimitive(dark).addPrimitive(lit)
    expect(await smoothDocumentFaces(doc)).toEqual(alone)
  })

  it('ignores a head in the name of a node above the skeleton', async () => {
    const doc = await rigged(sphere(carvedEye, paintHead), ['Hips', 'Head'])
    const hips = doc.getRoot().listNodes().find((node) => node.getName() === 'Hips')!
    doc.createNode('RedheadGirl').addChild(hips)
    expect(await smoothDocumentFaces(doc)).toEqual({ vertices: 0 })
  })

  it('skips heads without a texture or paint', () => {
    const head = sphere(carvedEye, paintHead)
    const before = head.position.slice()
    expect(smoothFace({ position: head.position, normal: head.normal, uv: head.uv, indices: head.indices, sampleColour: null, headWeight: allHead(head) })).toBe(0)
    expect(head.position).toEqual(before)
    const plain = sphere(() => 0, (angle, y, z, out) => paintHead(angle, y, z, out, false))
    expect(smoothFace({ position: plain.position, normal: plain.normal, uv: plain.uv, indices: plain.indices, sampleColour: plain.sample, headWeight: allHead(plain) })).toBe(0)
  })

  it('leaves a protruding accessory in place', () => {
    const bow = sphere((angle) => (angle < DENT_RADIUS ? 0.3 * (1 - angle / DENT_RADIUS) : 0), paintHead) // 30 % of the radius
    const before = bow.position.slice()
    expect(smoothFace({ position: bow.position, normal: bow.normal, uv: bow.uv, indices: bow.indices, sampleColour: bow.sample, headWeight: allHead(bow) })).toBe(0)
    expect(bow.position).toEqual(before)
  })

  it('uses the head weights of a rigged model', () => {
    const head = sphere(carvedEye, paintHead)
    const vertices = head.position.length / 3
    const weights = new Float32Array(vertices)
    for (let i = 0; i < vertices; i++) weights[i] = head.position[i * 3 + 2]! > -0.1 ? 1 : 0
    const untouched = head.position.slice()
    expect(smoothFace({ position: untouched, normal: null, uv: head.uv, indices: head.indices, sampleColour: head.sample, headWeight: new Float32Array(vertices) })).toBe(0)
    expect(untouched).toEqual(head.position)
    expect(smoothFace({ position: head.position, normal: head.normal, uv: head.uv, indices: head.indices, sampleColour: head.sample, headWeight: weights })).toBeGreaterThan(200)
  })
})
