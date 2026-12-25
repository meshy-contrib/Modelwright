// Writes the saved motions into a copy of the model, without the normalisation of the full pipeline.

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { VERSION_FILES } from '@shared/domain/asset'
import type { PipelineManifest, PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import type { PostProcessRequest } from '@main/core/mesh/types'
import { fail } from './errors'
import { analyzeDocument } from './inspect'
import { assertInputUntouched, decodeStorage, readGlbBytes, readModel, writeGlb } from './io'
import { buildManifest, describeMaterial, describeRig } from './manifest'
import { applyMotions } from './motion'
import { gradeDocument } from './quality'
import type { GradeLimits } from './quality'
import { listUsedMaterials } from './textures'
import { validateModel } from './validate'

export async function runMotionsOnly(request: PostProcessRequest, onProgress: (progress: PostProcessProgress) => void): Promise<PostProcessResult> {
  const { options } = request
  const motions = options.motions
  if (motions === null || (motions.recipes.length === 0 && (motions.imported?.length ?? 0) === 0)) {
    throw fail('invalid_input', 'There are no saved motions to bake', '没有可烘焙的已保存动作', 'ベイクできる保存済みのモーションがありません')
  }
  const createdAt = new Date().toISOString()
  const plan = ['read', 'grade_before', 'motion', 'write', 'grade_after'] as const
  const run = async <T>(step: (typeof plan)[number], body: () => Promise<T> | T): Promise<T> => {
    onProgress({ step, fraction: plan.indexOf(step) / plan.length })
    return body()
  }
  const modelPath = path.join(request.outputDir, `${options.name}.glb`)
  const manifestPath = path.join(request.outputDir, VERSION_FILES.pipelineManifest)
  assertInputUntouched(request.inputPath, request.outputDir, [modelPath, manifestPath], true)
  const limits: GradeLimits = {
    triangleBudgetMax: null,
    textureMaxSize: null,
    materialsMax: options.limits.materialsMax,
    bonesMax: options.limits.bonesMax,
    influencesMax: options.maxInfluences,
    maxVertsPerMesh: null,
    minTexelDensityPxPerM: options.limits.minTexelDensityPxPerM
  }

  const loaded = await run('read', async () => {
    await mkdir(request.outputDir, { recursive: true })
    return readModel(request.inputPath)
  })
  const doc = loaded.doc
  const before = await run('grade_before', async () => {
    const validator = await validateModel(loaded.bytes, loaded.isGlb, path.dirname(request.inputPath))
    const analysis = analyzeDocument(doc, loaded.bytes.byteLength)
    return gradeDocument({ analysis, limits, validator })
  })
  await decodeStorage(doc)
  const { outcome, reason } = await run('motion', () => applyMotions(doc, motions))
  if (outcome.clips.length === 0) {
    throw fail('invalid_input', `There are no motions to write to the model: ${reason}`, '没有可写入模型的动作', 'モデルに書き込めるモーションがありません')
  }
  const written = await run('write', () => writeGlb(doc, modelPath, `Modelwright ${request.generatorVersion}`))
  const { after, manifest } = await run('grade_after', async () => {
    const reread = await readGlbBytes(written)
    const validator = await validateModel(written, true, null)
    const analysis = analyzeDocument(reread, written.byteLength)
    const report = gradeDocument({ analysis, limits, validator })
    const source = options.sourceManifest ?? null
    const built: PipelineManifest =
      source !== null
        ? {
            ...source,
            assetId: request.identity.assetId,
            versionId: request.identity.versionId,
            preset: request.identity.preset,
            bounds: { min: report.stats.bboxMin, max: report.stats.bboxMax },
            triangles: report.stats.triangles,
            vertices: report.stats.vertices,
            materials: listUsedMaterials(reread).map(describeMaterial),
            rig: describeRig(reread, analysis.stats),
            quality: { grade: report.grade, issues: report.issues },
            motions: outcome,
            generator: { app: 'Modelwright', version: request.generatorVersion },
            createdAt
          }
        : buildManifest({
            request,
            after: report,
            budget: null,
            face: null,
            neuronRig: null,
            motions: outcome,
            weightFix: null,
            lods: [{ level: 0, nodes: analysis.nodes.map((n) => n.name), triangles: analysis.stats.triangles, screenHeight: 0 }],
            cullHeight: 0,
            colliders: [],
            materials: listUsedMaterials(reread),
            transform: { scaleApplied: 1, yawDegrees: 0, pivot: 'keep-origin', baked: false },
            rig: describeRig(reread, analysis.stats),
            createdAt
          })
    await writeFile(manifestPath, JSON.stringify(built, null, 2), 'utf8')
    return { after: report, manifest: built }
  })
  onProgress({ step: 'grade_after', fraction: 1 })
  return { mode: 'wrapper', modelPath, manifestPath, extraFiles: [], before, after, manifest }
}
