import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { prune } from '@gltf-transform/functions'
import type { ConvertLocalRequest } from '@main/core/mesh/types'
import { fail } from './errors'
import { exportPrims, plyBytes, stlBytes, writeObjWithTextures } from './exports'
import type { ExportTransform } from './exports'
import { assertInputUntouched, decodeStorage, readModel, writeGlb } from './io'
import { dropHiddenScenes, isRigged, stripNodes } from './scene'
import { listUsedMaterials, pruneTextures, uniqueMaterialNames } from './textures'

const STEM_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

export async function convertLocal(request: ConvertLocalRequest): Promise<{ files: string[] }> {
  if (!STEM_RE.test(request.name)) {
    throw fail('invalid_input', `The export file name can only contain letters, digits, underscores, dots and hyphens ("${request.name}")`, '导出文件名只能包含英文字母、数字、下划线、点和连字符', '書き出しファイル名に使えるのは半角英字、数字、アンダースコア、ドット、ハイフンのみです')
  }
  const outputs = (request.format === 'obj' ? ['obj', 'mtl'] : [request.format]).map((ext) => path.join(request.outputDir, `${request.name}.${ext}`))
  assertInputUntouched(request.inputPath, request.outputDir, outputs)
  const { doc } = await readModel(request.inputPath)
  await decodeStorage(doc)
  await dropHiddenScenes(doc)
  await mkdir(request.outputDir, { recursive: true })

  const transform: ExportTransform = { scale: request.units === 'mm' ? 1000 : 1, zUp: request.upAxis === 'z' }

  if (request.format === 'glb') {
    stripNodes(doc, false)
    if (transform.scale !== 1 || transform.zUp) {
      // a root node carries the unit / axis change, which works for rigged models too
      const root = doc.getRoot()
      const scene = root.getDefaultScene() ?? root.listScenes()[0] ?? doc.createScene()
      const wrapper = doc.createNode(request.name).setScale([transform.scale, transform.scale, transform.scale])
      if (transform.zUp) wrapper.setRotation([Math.SQRT1_2, 0, 0, Math.SQRT1_2])
      for (const child of scene.listChildren()) {
        for (const other of root.listScenes()) other.removeChild(child)
        wrapper.addChild(child)
      }
      scene.addChild(wrapper)
    }
    // keepAttributes: UVs also survive on materials without textures
    await doc.transform(prune({ keepAttributes: true, keepIndices: true, keepSolidTextures: true, keepLeaves: true, keepExtras: true }))
    pruneTextures(doc)
    const file = path.join(request.outputDir, `${request.name}.glb`)
    await writeGlb(doc, file)
    return { files: [file] }
  }

  if (isRigged(doc)) {
    throw fail(
      'unsupported',
      `${request.format.toUpperCase()} export only supports static models. Export rigged or animated models as GLB or FBX`,
      `${request.format.toUpperCase()} 仅支持导出静态模型。带骨骼或动画的模型请导出为 GLB 或 FBX`,
      `${request.format.toUpperCase()} で書き出せるのは静的モデルのみです。ボーンやアニメーション付きのモデルは GLB か FBX で書き出してください`
    )
  }
  const prims = exportPrims(doc)
  if (prims.length === 0) throw fail('invalid_input', 'The model has no triangles to export', '模型中没有可导出的三角面', 'モデルに書き出せる三角ポリゴンがありません')

  if (request.format === 'obj') {
    uniqueMaterialNames(listUsedMaterials(doc), request.name)
    const files = await writeObjWithTextures(prims, request.outputDir, request.name, transform, (m) => m?.getName() || `${request.name}_Mat`, true)
    return { files: files.map((f) => f.path) }
  }
  const file = path.join(request.outputDir, `${request.name}.${request.format}`)
  await writeFile(file, request.format === 'stl' ? stlBytes(prims, transform) : plyBytes(prims, transform))
  return { files: [file] }
}
