import path from 'node:path'
import { Document } from '@gltf-transform/core'
import { KHRMaterialsTransmission } from '@gltf-transform/extensions'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { UnityPackRequest } from '@main/core/mesh/types'
import { packForUnity } from '@main/workers/mesh/unity-pack'
import { addMesh, box, loadGlb, makePng, removeDir, saveGlb, tempDir } from './helpers'

const REQUEST: Omit<UnityPackRequest, 'inputPath' | 'outputDir'> = {
  slug: 'Visor',
  format: 'glb',
  keepLods: false,
  textureSuffixes: { baseColor: '_BaseColor', normal: '_Normal', mask: '_Mask', emission: '_Emission' },
  texturePrefix: 'T_',
  textureMaxSize: null,
  nativeDoubleSided: false
}

let dir: string
beforeAll(async () => {
  dir = await tempDir('unity-pack')
})
afterAll(() => removeDir(dir))

it('keeps the textures in the GLB for a project without the plugin', async () => {
  const doc = new Document()
  doc.createBuffer()
  const image = await makePng(8, 8, () => [180, 120, 60, 255])
  const wood = doc.createMaterial('Wood').setBaseColorTexture(doc.createTexture('Wood').setImage(image).setMimeType('image/png'))
  addMesh(doc, 'Crate', [{ mesh: box([0, 0, 0], [1, 1, 1]), material: wood }])
  const inputPath = path.join(dir, 'crate.glb')
  await saveGlb(doc, inputPath)
  const texturesInside = async (keepTextures: boolean): Promise<number> => {
    const outputDir = path.join(dir, `crate-${keepTextures}`)
    const pack = await packForUnity({ ...REQUEST, inputPath, outputDir, keepTextures })
    expect(pack.materials[0]).toMatchObject({ baseColor: 'T_Visor_BaseColor.png', keepImported: false })
    return (await loadGlb(path.join(outputDir, pack.modelFile!))).getRoot().listTextures().length
  }
  expect(await texturesInside(true)).toBe(1)
  expect(await texturesInside(false)).toBe(0)
})

it('keeps the extension textures of a material that stays glTF', async () => {
  const doc = new Document()
  doc.createBuffer()
  const image = await makePng(8, 8, () => [255, 255, 255, 255])
  const transmission = doc.createExtension(KHRMaterialsTransmission).createTransmission().setTransmissionFactor(1)
  transmission.setTransmissionTexture(doc.createTexture('Glass').setImage(image).setMimeType('image/png'))
  const glass = doc.createMaterial('Glass').setDoubleSided(true).setExtension('KHR_materials_transmission', transmission)
  addMesh(doc, 'Visor', [{ mesh: box([0, 0, 0], [1, 1, 1]), material: glass }])
  const inputPath = path.join(dir, 'visor.glb')
  await saveGlb(doc, inputPath)
  const outputDir = path.join(dir, 'out')
  const pack = await packForUnity({ ...REQUEST, inputPath, outputDir })
  expect(pack.materials[0]!.keepImported).toBe(true)
  const packed = await loadGlb(path.join(outputDir, pack.modelFile!))
  expect(packed.getRoot().listTextures().map((texture) => texture.getName())).toEqual(['Glass'])
})
