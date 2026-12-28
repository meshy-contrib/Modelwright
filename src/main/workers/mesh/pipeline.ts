// Post-processing pipeline. Static models are extracted into world-space WorkPrims, edited there and written back as a
// new scene. Rigged and animated models take the `wrapper` path: geometry stays, a new root node places it.

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Document, Material } from '@gltf-transform/core'
import type { Vec3 } from '@shared/common'
import { VERSION_FILES } from '@shared/domain/asset'
import type { QualityReport } from '@shared/domain/asset'
import { LOD_NODE_RE, SIMPLIFY_ERROR_MAX } from '@shared/domain/postprocess'
import { mapSkeleton } from '@shared/motion/rigGraph'
import type { ColliderSpec, LodInfo, PipelineBudgetOutcome, PipelineFaceOutcome, PipelineMotionOutcome, PipelineNeuronOutcome, PipelineStep, PostProcessOptions, PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import type { PostProcessRequest } from '@main/core/mesh/types'
import { lodInfoOf, planLevels, writeScene } from './build'
import type { PlannedLevel } from './build'
import { fitColliders, fitWrapperCollider } from './colliders'
import type { ColliderMesh } from './colliders'
import { fail } from './errors'
import { smoothDocumentFaces, smoothPrimFaces } from './face'
import { applyMotions, scaleStatedSpeeds, skeletonInputFromDocument } from './motion'
import { runMotionsOnly } from './motionsOnly'
import { applyNeuronRig } from './neuron'
import { applyWeightFix } from './weightFix'
import type { WeightFixOutcome } from '@shared/mesh/skirtFix'
import { exportPrims, plyBytes, stlBytes, writeObjWithTextures, NO_EXPORT_TRANSFORM } from './exports'
import {
  computeSmoothNormals,
  dropUnusedVertices,
  flatShadePrim,
  joinByMaterial,
  reorderPrim,
  sanitizePrim,
  totalTriangles,
  vertexCount,
  weldPrim
} from './geometry'
import type { WorkPrim } from './geometry'
import { analyzeDocument, materialHasTexture } from './inspect'
import type { Analysis } from './inspect'
import { assertInputUntouched, decodeStorage, readGlbBytes, readModel, writeGlb } from './io'
import { buildLods } from './lods'
import type { LodBuild } from './lods'
import { buildManifest, describeRig } from './manifest'
import { applyPlanToPoint, bakeNormalize, boundsOfPrims, flattenBottom, planNormalize, planToRootTransform, yawToFaceZ } from './normalize'
import { gradeDocument, markFixed } from './quality'
import type { GradeLimits } from './quality'
import { morphTargetsKept } from '@shared/domain/postprocess'
import { dropHiddenScenes, extractNodePrims, isLod0Renderable, isRigged, listMeshNodes, variantMappings } from './scene'
import { simplifyWithinError } from './simplify'
import { capInfluences } from './skin'
import { asciiName, listUsedMaterials, processTextures, pruneTextures } from './textures'
import { fixTopology, removeCollapsedTriangles } from './topology'
import { packUvSets } from './uvSets'
import { validateModel } from './validate'

interface Part {
  name: string
  pivot: Vec3
  prims: WorkPrim[]
}

function limitsOf(options: PostProcessOptions): GradeLimits {
  return {
    triangleBudgetMax: options.triangleBudget?.max ?? null,
    textureMaxSize: options.textures.maxSize,
    materialsMax: options.limits.materialsMax,
    bonesMax: options.limits.bonesMax,
    influencesMax: options.maxInfluences,
    maxVertsPerMesh: options.maxVertsPerMesh,
    minTexelDensityPxPerM: options.limits.minTexelDensityPxPerM
  }
}

function planSteps(options: PostProcessOptions, mode: 'processed' | 'wrapper', hasSkin: boolean, staticModel = mode === 'processed'): PipelineStep[] {
  const steps: PipelineStep[] = ['read', 'grade_before']
  if (mode === 'processed') {
    steps.push('clean')
    if (options.face === 'auto') steps.push('face')
    steps.push('fix_topology')
    if (options.triangleBudget !== null) steps.push('clamp_budget')
    steps.push('normalize', 'textures', 'lods')
  } else {
    // 权重整理 first because the skirt top is a height in the input's frame
    if (hasSkin && (options.weightFix ?? null) !== null) steps.push('weight_fix')
    steps.push('normalize')
    if (options.face === 'auto') steps.push('face')
    steps.push('textures')
    if (hasSkin) steps.push('skin')
  }
  if (options.collider.mode !== 'none') steps.push('colliders')
  steps.push('finalize')
  if (mode === 'processed' && options.neuronRig !== null) steps.push('neuron_rig')
  if (options.motions !== null) steps.push('motion')
  steps.push('write', 'grade_after')
  if (options.exports.length > 0 && staticModel) steps.push('exports')
  return steps
}

function extractParts(doc: Document, options: PostProcessOptions): Part[] {
  const nodes = listMeshNodes(doc).filter((n) => isLod0Renderable(n.role))
  if (options.clean.join) {
    const prims: WorkPrim[] = []
    for (const info of nodes) prims.push(...extractNodePrims(info))
    return [{ name: options.name, pivot: [0, 0, 0], prims }]
  }
  const taken = new Set<string>()
  const parts: Part[] = []
  nodes.forEach((info, index) => {
    const prims = extractNodePrims(info)
    if (prims.length === 0) return
    let base = asciiName(info.name.replace(LOD_NODE_RE, ''))
    if (base === '' || base === options.name) base = `${options.name}_Part${index + 1}`
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`
    taken.add(name.toLowerCase())
    parts.push({ name, pivot: [info.world[12]!, info.world[13]!, info.world[14]!], prims })
  })
  return parts
}

function allPrims(parts: readonly Part[]): WorkPrim[] {
  const out: WorkPrim[] = []
  for (const part of parts) out.push(...part.prims)
  return out
}

function dropEmpty(parts: Part[]): void {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]!
    part.prims = part.prims.filter((p) => p.indices.length > 0)
    if (part.prims.length === 0) parts.splice(i, 1)
  }
}

/** Decimates towards `target` when above `max`, within `simplifyError`. `after` may still exceed `max`. */
function clampParts(
  parts: Part[],
  budget: { target: number; max: number },
  simplifyError: number
): { before: number; after: number; error: number; seamsCollapsed: boolean } | null {
  const before = totalTriangles(allPrims(parts))
  if (before <= budget.max) return null
  const target = Math.max(1, Math.min(budget.target, budget.max))
  const outcome = simplifyWithinError(parts.map((p) => p.prims), target, simplifyError, budget.max)
  parts.forEach((part, index) => {
    part.prims = outcome.prims[index] ?? []
  })
  dropEmpty(parts)
  return { before, after: outcome.triangles, error: outcome.error, seamsCollapsed: outcome.seamsCollapsed }
}

function explainShortfall(report: QualityReport, max: number, simplifyError: number): void {
  const canWiden = simplifyError < SIMPLIFY_ERROR_MAX
  for (const found of report.issues) {
    if (found.code !== 'triangles.over_budget' || found.fixed) continue
    found.autoFixable = false
    found.message = {
      zh: `三角面数 ${report.stats.triangles.toLocaleString('en-US')} 仍超出预算 ${max.toLocaleString('en-US')}。可${canWiden ? '放宽形变容差、' : ''}改用云端重拓扑，或提高面数预算`,
      en: `${report.stats.triangles.toLocaleString('en-US')} triangles still exceed the budget of ${max.toLocaleString('en-US')}. You can ${canWiden ? 'widen the tolerance, ' : ''}use a cloud remesh, or raise the budget`,
      ja: `三角ポリゴン数 ${report.stats.triangles.toLocaleString('en-US')} がまだ上限 ${max.toLocaleString('en-US')} を超えています。${canWiden ? '変形の許容誤差を広げるか、' : ''}クラウドのリトポロジーを使うか、ポリゴン数の予算を上げてください`
    }
  }
}

function materialsOf(prims: readonly WorkPrim[]): Material[] {
  const out = new Set<Material>()
  for (const prim of prims) {
    if (prim.material !== null) out.add(prim.material)
    for (const entry of prim.variants ?? []) out.add(entry.material)
  }
  return [...out]
}

function pruneMaterials(doc: Document): void {
  const used = new Set(listUsedMaterials(doc))
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) for (const entry of variantMappings(prim)) used.add(entry.material)
  }
  for (const material of doc.getRoot().listMaterials()) {
    if (!used.has(material)) material.dispose()
  }
  pruneTextures(doc)
}

export async function runPostProcess(request: PostProcessRequest, onProgress: (progress: PostProcessProgress) => void): Promise<PostProcessResult> {
  if (request.options.motionsOnly === true) return runMotionsOnly(request, onProgress)
  const { options } = request
  const createdAt = new Date().toISOString()
  let plan = planSteps(options, 'processed', false)
  const run = async <T>(step: PipelineStep, body: () => Promise<T> | T): Promise<T> => {
    onProgress({ step, fraction: Math.max(0, plan.indexOf(step)) / plan.length })
    return body()
  }

  const modelPath = path.join(request.outputDir, `${options.name}.glb`)
  const manifestPath = path.join(request.outputDir, VERSION_FILES.pipelineManifest)
  assertInputUntouched(request.inputPath, request.outputDir, [modelPath, manifestPath], true)

  const loaded = await run('read', async () => {
    await mkdir(request.outputDir, { recursive: true })
    return readModel(request.inputPath)
  })
  const doc = loaded.doc
  const rigged = isRigged(doc)
  const skins = doc.getRoot().listSkins().length > 0
  plan = planSteps(options, rigged ? 'wrapper' : 'processed', skins)
  const limits = limitsOf(options)

  const graded: { report: QualityReport; analysis: Analysis } = await run('grade_before', async () => {
    const validator = await validateModel(loaded.bytes, loaded.isGlb, path.dirname(request.inputPath))
    const analysis = analyzeDocument(doc, loaded.bytes.byteLength)
    return { report: gradeDocument({ analysis, limits, validator }), analysis }
  })
  const before = graded.report
  // expressions (morph targets) survive if nothing rebuilds the vertices. A root node then places the model
  const morphCount = graded.analysis.stats.morphTargets ?? 0
  const keepMorphs = !rigged && morphCount > 0 && morphTargetsKept(options, graded.analysis.stats)
  const morphOutcome = morphCount > 0 && !rigged ? { count: morphCount, kept: keepMorphs } : null
  const mode: PostProcessResult['mode'] = rigged || keepMorphs ? 'wrapper' : 'processed'
  plan = planSteps(options, mode, skins, !rigged)
  await decodeStorage(doc)
  await dropHiddenScenes(doc)

  let missedBudget: number | null = null
  let clamped: { before: number; error: number; seamsCollapsed: boolean } | null = null
  let faceOutcome: PipelineFaceOutcome | null = null
  let neuronOutcome: PipelineNeuronOutcome | null = null
  let motionOutcome: PipelineMotionOutcome | null = null
  let weightFixOutcome: WeightFixOutcome | null = null
  let lods: LodInfo[] = []
  let cullHeight = 0
  let colliderSpecs: ColliderSpec[] = []
  let transform = { scaleApplied: 1, yawDegrees: options.normalize.yawDegrees as number, pivot: options.normalize.pivot, baked: mode === 'processed' }

  if (mode === 'processed') {
    const parts = await run('clean', () => {
      packUvSets(doc)
      const extracted = extractParts(doc, options)
      // manifest and Unity sidecar look slots up by material name. Without one it is glTF's default material
      let fallback: Material | null = null
      for (const part of extracted) {
        for (const prim of part.prims) {
          sanitizePrim(prim)
          if (prim.material === null) {
            fallback ??= doc.createMaterial('')
            prim.material = fallback
          }
        }
        part.prims = joinByMaterial(part.prims.filter((p) => p.indices.length > 0))
        for (const prim of part.prims) {
          if (prim.normal === null) computeSmoothNormals(prim)
          // a textured primitive needs TEXCOORD_0 to be valid glTF
          if (prim.uv0 === null && materialHasTexture(prim.material)) prim.uv0 = new Float32Array(vertexCount(prim) * 2)
          if (options.clean.weld) weldPrim(prim)
          dropUnusedVertices(prim)
        }
      }
      dropEmpty(extracted)
      return extracted
    })
    if (totalTriangles(allPrims(parts)) === 0) {
      throw fail('invalid_input', 'The model has no triangles to process', '模型中没有可处理的三角面', 'モデルに処理できる三角ポリゴンがありません')
    }

    if (options.face === 'auto') {
      await run('face', async () => {
        faceOutcome = await smoothPrimFaces(allPrims(parts))
      })
    }

    await run('fix_topology', () => {
      fixTopology(allPrims(parts), {
        dropDegenerate: options.clean.dropDegenerate,
        removeIslandsBelowAreaPct: options.clean.removeIslandsBelowAreaPct,
        fixInverted: options.clean.fixInverted,
        capHoles: options.clean.capHoles ?? null
      })
      dropEmpty(parts)
    })
    if (parts.length === 0) throw fail('invalid_input', 'No geometry is left after cleanup', '清理后模型没有剩余的几何体', 'クリーンアップ後、モデルにジオメトリが残っていません')

    const budget = options.triangleBudget
    if (budget !== null) {
      await run('clamp_budget', () => {
        const clamp = clampParts(parts, budget, options.simplifyError)
        if (clamp === null) {
          clamped = { before: totalTriangles(allPrims(parts)), error: 0, seamsCollapsed: false }
          return
        }
        clamped = { before: clamp.before, error: clamp.error, seamsCollapsed: clamp.seamsCollapsed }
        if (clamp.after > budget.max) missedBudget = budget.max
      })
    }

    await run('normalize', () => {
      const prims = allPrims(parts)
      const bounds = boundsOfPrims(prims)
      if (bounds === null) return
      const normalizePlan = planNormalize(bounds, options.normalize, true)
      bakeNormalize(prims, normalizePlan)
      for (const part of parts) {
        if (!options.clean.join) part.pivot = applyPlanToPoint(normalizePlan, part.pivot)
      }
      // a triangle whose three corners were snapped is now a line on the floor
      if (options.normalize.flattenBottom && flattenBottom(prims) && removeCollapsedTriangles(prims)) dropEmpty(parts)
      transform = { ...transform, scaleApplied: normalizePlan.scale }
    })

    await run('textures', async () => {
      await processTextures(doc, materialsOf(allPrims(parts)), {
        name: options.name,
        maxSize: options.textures.maxSize,
        maskHalf: options.textures.maskHalf,
        dropNormal: options.textures.dropNormal
      })
    })

    const planned: PlannedLevel[] = await run('lods', () => {
      const built: LodBuild =
        options.lods.levels.length > 0
          ? buildLods(parts, options.lods)
          : { levels: [{ level: 0, parts: parts.map((p) => p.prims), triangles: totalTriangles(allPrims(parts)), screenHeight: 0 }], cullHeight: 0 }
      const seen = new Set<WorkPrim>()
      for (const level of built.levels) {
        for (const prims of level.parts) {
          for (const prim of prims) {
            if (seen.has(prim)) continue
            seen.add(prim)
            if (options.shading === 'flat') flatShadePrim(prim)
            reorderPrim(prim)
          }
        }
      }
      cullHeight = built.cullHeight
      return planLevels(
        parts.map((p) => ({ name: p.name, pivot: p.pivot })),
        built.levels,
        options.maxVertsPerMesh
      )
    })
    lods = lodInfoOf(planned)

    let colliderMeshes: ColliderMesh[] = []
    if (options.collider.mode !== 'none') {
      await run('colliders', () => {
        const fit = fitColliders({
          name: options.name,
          request: options.collider,
          lod0: allPrims(parts),
          levels: lods.map((l) => ({ nodes: l.nodes, triangles: l.triangles }))
        })
        colliderSpecs = fit.specs
        colliderMeshes = fit.meshes
      })
    }

    await run('finalize', () => {
      writeScene(doc, options.name, planned, colliderMeshes)
      pruneMaterials(doc)
    })

    if (options.neuronRig !== null) {
      const request = options.neuronRig
      await run('neuron_rig', () => {
        neuronOutcome = applyNeuronRig(doc, options.name, planned, request)
      })
    }
    if (options.motions !== null) {
      const motions = options.motions
      await run('motion', () => {
        motionOutcome = applyMotions(doc, motions).outcome
      })
    }
  } else {
    // wrapper mode: scale / pivot / yaw on a new root node
    const restPose: WorkPrim[] = graded.analysis.prims
    const skinned = doc.getRoot().listSkins().length > 0
    let finalPositions = new Float32Array(0)
    const weightFix = options.weightFix ?? null
    if (skinned && weightFix !== null) {
      await run('weight_fix', () => {
        // the fix reads one set of four weights: fold further sets into it first
        capInfluences(doc, 4)
        weightFixOutcome = applyWeightFix(doc, weightFix)
      })
    }
    await run('normalize', () => {
      // no yaw chosen: turn a humanoid skeleton to face +Z (front in glTF and Unity)
      let normalize = options.normalize
      if (normalize.faceForward === true && normalize.yawDegrees === 0 && skinned) {
        const skeleton = skeletonInputFromDocument(doc)
        const graph = skeleton === null ? null : mapSkeleton(skeleton.input)
        if (graph !== null && graph.humanoid && graph.axes.forwardKnown) {
          const yaw = yawToFaceZ(graph.axes.forward)
          if (yaw !== 0) {
            normalize = { ...normalize, yawDegrees: yaw }
            transform = { ...transform, yawDegrees: yaw }
          }
        }
      }
      const bounds = boundsOfPrims(restPose)
      const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0] ?? doc.createScene()
      doc.getRoot().setDefaultScene(scene)
      const rootNode = doc.createNode(options.name)
      for (const child of scene.listChildren()) {
        for (const other of doc.getRoot().listScenes()) other.removeChild(child)
        rootNode.addChild(child)
      }
      scene.addChild(rootNode)
      if (bounds === null) return
      const normalizePlan = planNormalize(bounds, normalize, false)
      const trs = planToRootTransform(normalizePlan)
      rootNode.setTranslation(trs.translation).setRotation(trs.rotation).setScale(trs.scale)
      transform = { ...transform, scaleApplied: normalizePlan.scale }
      // stated speeds are in scene units, which the new root scales
      scaleStatedSpeeds(doc, normalizePlan.scale)
      let count = 0
      for (const prim of restPose) count += prim.position.length
      finalPositions = new Float32Array(count)
      let o = 0
      for (const prim of restPose) {
        for (let i = 0; i < prim.position.length; i += 3) {
          const p = applyPlanToPoint(normalizePlan, [prim.position[i]!, prim.position[i + 1]!, prim.position[i + 2]!])
          finalPositions[o++] = p[0]
          finalPositions[o++] = p[1]
          finalPositions[o++] = p[2]
        }
      }
    })
    if (options.face === 'auto') {
      await run('face', async () => {
        faceOutcome = await smoothDocumentFaces(doc)
      })
    }
    await run('textures', async () => {
      await processTextures(doc, listUsedMaterials(doc), {
        name: options.name,
        maxSize: options.textures.maxSize,
        maskHalf: options.textures.maskHalf,
        dropNormal: options.textures.dropNormal
      })
    })
    if (skinned) {
      await run('skin', () => {
        capInfluences(doc, options.maxInfluences)
      })
    }
    if (options.collider.mode !== 'none') {
      await run('colliders', () => {
        colliderSpecs = fitWrapperCollider(finalPositions, options.collider, skinned)
      })
    }
    await run('finalize', () => {
      pruneTextures(doc)
    })
    if (options.motions !== null) {
      const motions = options.motions
      await run('motion', () => {
        motionOutcome = applyMotions(doc, motions).outcome
      })
    }
  }

  const scene = doc.getRoot().getDefaultScene()
  if (transform.yawDegrees !== 0 && scene !== null) {
    // says that the character faces +X, which the turn has changed
    const { assemblyFrame: _, ...extras } = scene.getExtras()
    scene.setExtras(extras)
  }

  const written = await run('write', () => writeGlb(doc, modelPath, `Modelwright ${request.generatorVersion}`))

  const { after, manifest, finalDoc } = await run('grade_after', async () => {
    const reread = await readGlbBytes(written)
    const validator = await validateModel(written, true, null)
    const analysis = analyzeDocument(reread, written.byteLength)
    const report: QualityReport = markFixed(before, gradeDocument({ analysis, limits, validator }))
    if (missedBudget !== null) explainShortfall(report, missedBudget, options.simplifyError)
    if (mode === 'wrapper') {
      lods = [{ level: 0, nodes: analysis.nodes.map((n) => n.name), triangles: analysis.stats.triangles, screenHeight: 0 }]
      cullHeight = 0
    }
    const asked = options.triangleBudget
    const budget: PipelineBudgetOutcome | null =
      asked === null
        ? null
        : {
            target: asked.target,
            max: asked.max,
            before: clamped?.before ?? analysis.stats.triangles,
            after: analysis.stats.triangles,
            reached: analysis.stats.triangles <= asked.max,
            errorBound: options.simplifyError,
            errorUsed: Math.min(options.simplifyError, Number((clamped?.error ?? 0).toPrecision(4))),
            seamsCollapsed: clamped?.seamsCollapsed ?? false
          }
    const built = buildManifest({
      request,
      after: report,
      budget,
      face: faceOutcome,
      neuronRig: neuronOutcome,
      motions: motionOutcome,
      weightFix: weightFixOutcome,
      morphTargets: morphOutcome,
      lods,
      cullHeight,
      colliders: colliderSpecs,
      materials: listUsedMaterials(reread),
      transform,
      rig: describeRig(reread, analysis.stats),
      createdAt
    })
    await writeFile(manifestPath, JSON.stringify(built, null, 2), 'utf8')
    return { after: report, manifest: built, finalDoc: reread }
  })

  // exports: LOD0, no collider nodes, metres, +Y up, static models only
  const extraFiles: PostProcessResult['extraFiles'] = []
  if (options.exports.length > 0 && !rigged) {
    await run('exports', async () => {
      const prims = exportPrims(finalDoc)
      for (const format of new Set(options.exports)) {
        if (format === 'obj') {
          extraFiles.push(...(await writeObjWithTextures(prims, request.outputDir, options.name, NO_EXPORT_TRANSFORM, (m) => m?.getName() || `${options.name}_Mat`)))
        } else {
          const file = path.join(request.outputDir, `${options.name}.${format}`)
          await writeFile(file, format === 'stl' ? stlBytes(prims, NO_EXPORT_TRANSFORM) : plyBytes(prims, NO_EXPORT_TRANSFORM))
          extraFiles.push({ path: file, role: 'model_export', label: format })
        }
      }
    })
  }

  const last = plan[plan.length - 1] ?? 'grade_after'
  onProgress({ step: last, fraction: 1 })
  return { mode, modelPath, manifestPath, extraFiles, before, after, manifest }
}
