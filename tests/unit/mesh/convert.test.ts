import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Document } from '@gltf-transform/core'
import { KHRTextureTransform } from '@gltf-transform/extensions'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { convertLocal } from '@main/workers/mesh/convert'
import { addMesh, box, makePng, removeDir, saveGlb, tempDir } from './helpers'

let dir = ''
let input = ''
beforeAll(async () => {
  dir = await tempDir('convert')
  input = path.join(dir, 'in.glb')
  const doc = new Document()
  const material = doc.createMaterial('Paint').setBaseColorTexture(doc.createTexture('t').setImage(await makePng(4, 4, () => [0, 255, 0, 255])).setMimeType('image/png'))
  const transform = doc.createExtension(KHRTextureTransform).createTransform().setOffset([0.5, 0.25]).setScale([0.5, 0.5])
  material.getBaseColorTextureInfo()!.setExtension('KHR_texture_transform', transform)
  const mesh = addMesh(doc, 'Body', [
    { mesh: box([0, 0, 0], [1, 1, 1]), material },
    { mesh: box([2, 0, 0], [3, 1, 1]), material: null }
  ]).getMesh()!
  const colours = new Float32Array(24 * 4).fill(1)
  for (let i = 0; i < 24; i++) colours.set([0.2140411, 0, 1], i * 4)
  mesh.listPrimitives()[1]!.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(colours).setBuffer(doc.getRoot().listBuffers()[0]!))
  await saveGlb(doc, input)
})
afterAll(() => removeDir(dir))

it('writes the texture transform and the vertex colours into an OBJ', async () => {
  const outputDir = path.join(dir, 'obj')
  const { files } = await convertLocal({ inputPath: input, outputDir, name: 'Body', format: 'obj', units: 'm', upAxis: 'y' })
  const lines = (await readFile(files.find((file) => file.endsWith('.obj'))!, 'utf8')).split('\n')
  const uvs = lines.filter((line) => line.startsWith('vt ')).slice(0, 24)
  expect(new Set(uvs)).toEqual(new Set(['vt 0.5 0.75', 'vt 1 0.75', 'vt 1 0.25', 'vt 0.5 0.25']))
  const colours = lines.filter((line) => line.startsWith('v ')).map((line) => line.split(' ').slice(4).join(' '))
  expect(colours.slice(0, 24)).toEqual(Array<string>(24).fill('1 1 1'))
  expect(colours.slice(24)).toEqual(Array<string>(24).fill('0.5 0 1'))
})
