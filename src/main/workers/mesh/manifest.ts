import type { WeightFixOutcome } from '@shared/mesh/skirtFix'
import type { Document, Material } from '@gltf-transform/core'
import type { MeshStats, QualityReport } from '@shared/domain/asset'
import { PIPELINE_MANIFEST_SCHEMA } from '@shared/domain/postprocess'
import type { ColliderSpec, LodInfo, ManifestMaterialInfo, PipelineBudgetOutcome, PipelineFaceOutcome, PipelineMotionOutcome, PipelineNeuronOutcome, PipelineManifest } from '@shared/domain/postprocess'
import type { PivotRule } from '@shared/domain/preset'
import type { PostProcessRequest } from '@main/core/mesh/types'
import { round6 } from './math'

export function describeMaterial(material: Material): ManifestMaterialInfo {
  const base = material.getBaseColorFactor()
  const emissive = material.getEmissiveFactor()
  const textures: ManifestMaterialInfo['textures'] = {}
  const baseColor = material.getBaseColorTexture()
  const normal = material.getNormalTexture()
  const orm = material.getMetallicRoughnessTexture() ?? material.getOcclusionTexture()
  const emissiveTexture = material.getEmissiveTexture()
  if (baseColor) textures.baseColor = baseColor.getName()
  if (normal) textures.normal = normal.getName()
  if (orm) textures.orm = orm.getName()
  if (emissiveTexture) textures.emissive = emissiveTexture.getName()
  return {
    name: material.getName(),
    alphaMode: material.getAlphaMode(),
    alphaCutoff: round6(material.getAlphaCutoff()),
    doubleSided: material.getDoubleSided(),
    baseColorFactor: [round6(base[0]), round6(base[1]), round6(base[2]), round6(base[3])],
    metallicFactor: round6(material.getMetallicFactor()),
    roughnessFactor: round6(material.getRoughnessFactor()),
    emissiveFactor: [round6(emissive[0]), round6(emissive[1]), round6(emissive[2])],
    normalScale: round6(material.getNormalScale()),
    occlusionStrength: round6(material.getOcclusionStrength()),
    textures,
    hasOcclusion: material.getOcclusionTexture() !== null
  }
}

export function describeRig(doc: Document, stats: MeshStats): PipelineManifest['rig'] {
  const skin = doc.getRoot().listSkins()[0]
  if (skin === undefined) return null
  let rootNode = skin.getSkeleton()?.getName() ?? ''
  if (rootNode === '') {
    // no skeleton root: top-most ancestor of the first joint that is itself a joint
    const joints = new Set(skin.listJoints())
    let node = skin.listJoints()[0] ?? null
    while (node !== null) {
      if (joints.has(node)) rootNode = node.getName()
      node = node.getParentNode()
    }
  }
  return { bones: stats.bones, maxInfluences: stats.maxInfluences, rootNode }
}

export interface ManifestInput {
  request: PostProcessRequest
  after: QualityReport
  budget: PipelineBudgetOutcome | null
  face: PipelineFaceOutcome | null
  neuronRig: PipelineNeuronOutcome | null
  motions: PipelineMotionOutcome | null
  morphTargets?: PipelineManifest['morphTargets']
  weightFix: WeightFixOutcome | null
  lods: LodInfo[]
  cullHeight: number
  colliders: ColliderSpec[]
  materials: Material[]
  transform: { scaleApplied: number; yawDegrees: number; pivot: PivotRule; baked: boolean }
  rig: PipelineManifest['rig']
  createdAt: string
}

export function buildManifest(input: ManifestInput): PipelineManifest {
  const { request, after } = input
  return {
    schema: PIPELINE_MANIFEST_SCHEMA,
    name: request.options.name,
    assetId: request.identity.assetId,
    versionId: request.identity.versionId,
    preset: request.identity.preset,
    coordinateSpace: 'gltf',
    unitsPerMetre: 1,
    bounds: { min: after.stats.bboxMin, max: after.stats.bboxMax },
    // nine significant digits keep a scale such as 0.00123456
    transform: { ...input.transform, scaleApplied: Number(input.transform.scaleApplied.toPrecision(9)) },
    triangles: after.stats.triangles,
    vertices: after.stats.vertices,
    lods: input.lods,
    cullHeight: input.cullHeight,
    colliders: input.colliders,
    materials: input.materials.map(describeMaterial),
    rig: input.rig,
    quality: { grade: after.grade, issues: after.issues },
    budget: input.budget,
    face: input.face,
    neuronRig: input.neuronRig,
    motions: input.motions,
    weightFix: input.weightFix,
    morphTargets: input.morphTargets ?? null,
    generator: { app: 'Modelwright', version: request.generatorVersion },
    createdAt: input.createdAt
  }
}
