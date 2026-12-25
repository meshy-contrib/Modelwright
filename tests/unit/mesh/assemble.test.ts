import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import { KHRDracoMeshCompression } from '@gltf-transform/extensions'
import draco3d from 'draco3dgltf'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AssemblyResult } from '@shared/mesh/assembly'
import { assembleParts } from '@main/workers/mesh/assemble'
import { addMesh, box, glbJson, loadGlb, nodeBounds, nodeTriangles, removeDir, saveGlb, tempDir, uvSphere, validate } from './helpers'

let dir = ''
beforeAll(async () => {
  dir = await tempDir('assemble')
  const body = new Document()
  addMesh(body, 'Body', [{ mesh: uvSphere(16, 32, 1, [0, 1, 0]), material: null }])
  await saveGlb(body, path.join(dir, 'body.glb'))
})
afterAll(async () => {
  await removeDir(dir)
})

const partDocument = (): Document => {
  const doc = new Document()
  addMesh(doc, 'Hat', [{ mesh: box([-0.5, 0, -0.5], [0.5, 1, 0.5]), material: null }])
  return doc
}

const assemble = (part: string, output: string): Promise<AssemblyResult> =>
  assembleParts({
    basePath: path.join(dir, 'body.glb'),
    parts: [{ id: 'hair', path: path.join(dir, part), nominal: { y: [0.8, 1], depth: 'centre' }, manual: { scale: 1, translation: [0, 2, 0], yaw: 0 } }],
    outputPath: path.join(dir, output)
  })

describe('assembling parts', () => {
  it('writes an uncompressed file from a Draco-compressed part', async () => {
    const doc = partDocument()
    doc.createExtension(KHRDracoMeshCompression).setRequired(true)
    const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() })
    await writeFile(path.join(dir, 'draco.glb'), await io.writeBinary(doc))
    expect((await glbJson(path.join(dir, 'draco.glb'))).extensionsUsed).toEqual(['KHR_draco_mesh_compression'])

    await assemble('draco.glb', 'from-draco.glb')
    const output = path.join(dir, 'from-draco.glb')
    expect((await glbJson(output)).extensionsUsed).toBeUndefined()
    expect(nodeTriangles(await loadGlb(output), 'Hat')).toBe(12)
    expect((await validate(output)).errors).toBe(0)
  })

  it('leaves out the hidden scenes of a part', async () => {
    const doc = partDocument()
    const hidden = addMesh(doc, 'Hidden', [{ mesh: box([50, 0, 0], [51, 1, 1]), material: null }])
    doc.getRoot().getDefaultScene()!.removeChild(hidden)
    doc.createScene('Other').addChild(hidden)
    await saveGlb(doc, path.join(dir, 'scenes.glb'))

    await assemble('scenes.glb', 'from-scenes.glb')
    const output = await loadGlb(path.join(dir, 'from-scenes.glb'))
    expect(output.getRoot().listNodes().map((node) => node.getName()).sort()).toEqual(['Hat', 'hair'])
    expect(nodeBounds(output, 'hair').max).toEqual([0.5, 3, 0.5])
  })
})
