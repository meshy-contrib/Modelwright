// Contract and message protocol of the mesh worker. Paths are absolute, bytes do not cross the port.
// The worker reads GLB / glTF only. Statistics and exports cover LOD0 renderables without colliders.

import type { SkeletonInput } from '@shared/motion/rigGraph'
import type { AppError, AssetId, VersionId } from '@shared/common'
import type { QualityReport } from '@shared/domain/asset'
import type { PostProcessOptions, PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import type { PresetSelection } from '@shared/domain/preset'
import type { NeuronAnalysis } from '@shared/mesh/neuronRig'
import type { PartMeshReport } from '@shared/mesh/partsReport'
import type { AssemblyMethod, AssemblyNominal, AssemblyOpening, AssemblyResult, ManualPlacement, SlotPlacement } from '@shared/mesh/assembly'

// requests

export interface InspectRequest {
  path: string
  /** null = neutral thresholds (no budget) */
  limits: {
    triangleBudgetMax: number | null
    textureMaxSize: number | null
    materialsMax: number | null
    bonesMax: number | null
    /** null = 4 */
    influencesMax: number | null
    maxVertsPerMesh: number | null
    minTexelDensityPxPerM: number | null
  } | null
}

/** Skinned or animated input runs in `wrapper` mode. */
export interface PostProcessRequest {
  inputPath: string
  /** Existing empty directory, receives `<name>.glb`, `pipeline.modelwright.json` and the exports. */
  outputDir: string
  options: PostProcessOptions
  identity: { assetId: AssetId | null; versionId: VersionId | null; preset: PresetSelection | null }
  generatorVersion: string
}

/** 拆件建模: geometry report per node (closedness, shells, size, relief). */
export interface PartGeometryRequest {
  path: string
}

/** 拆件建模: fits parts onto the base GLB. */
export interface AssembleRequest {
  basePath: string
  baseVersionId?: string | null
  baseSha256?: string | null
  /**
   * `nests`: parts this one sits on (hair → head), fitted before it.
   * `wraps`: parts it encloses sideways, they bound its scale from below.
   */
  parts: Array<{ id: string; path: string; nominal: AssemblyNominal; nests?: string[]; wraps?: string[]; method?: AssemblyMethod; opening?: AssemblyOpening | null; manual?: ManualPlacement | null; slot?: SlotPlacement | null; versionId?: string | null; sha256?: string | null }>
  outputPath: string
}

/** 神经元绑定: movable parts of the LOD0 geometry. */
export interface NeuronAnalyzeRequest {
  path: string
  /** Voxels along the longest side (24–96). */
  resolution: number
}

export interface ConvertLocalRequest {
  inputPath: string
  outputDir: string
  name: string
  format: 'glb' | 'obj' | 'stl' | 'ply'
  /** Library files are in metres. */
  units: 'm' | 'mm'
  /** `z` rotates +90° about X (slicers, CAD). */
  upAxis: 'y' | 'z'
}

/**
 * Model without colliders and MSFT_lod, plus external textures. LOD meshes take their node's name.
 * Decodes Draco / meshopt, re-encodes WebP / KTX2 as PNG, makes material names unique.
 */
export interface UnityPackRequest {
  inputPath: string
  outputDir: string
  slug: string
  /** `none` = textures, materials and bounds only (FBX deliveries, `inputPath` is the GLB counterpart). */
  format: 'glb' | 'obj' | 'none'
  /** false = LOD0 only. glTFast has no LOD convention and shows all levels at once. OBJ is always LOD0. */
  keepLods: boolean
  /** With leading underscore. */
  textureSuffixes: { baseColor: string; normal: string; mask: string; emission: string }
  texturePrefix: string
  /** Pixels, null = keep. */
  textureMaxSize: number | null
  /** The project's Lit material can be double-sided (URP, HDRP). */
  nativeDoubleSided?: boolean
  /** The GLB keeps all its textures, for a project without the plugin. */
  keepTextures?: boolean
}

export type UnityMaterialLimit = 'vertexColors' | 'uvSet' | 'uvTransform' | 'doubleSided'

/** File names are relative to `outputDir`. */
export interface UnityPackResult {
  modelFile: string | null
  /** LOD0 renderables, also for the bounds and counts below. */
  triangles: number
  vertices: number
  /** Metres, glTF space. */
  boundsMin: [number, number, number]
  boundsMax: [number, number, number]
  materials: Array<{
    sourceName: string
    baseColor: string | null
    normal: string | null
    /** R = metallic, G = occlusion, B = 255, A = smoothness, factors baked in. */
    mask: string | null
    emission: string | null
    baseColorFactor: [number, number, number, number]
    metallicFactor: number
    roughnessFactor: number
    emissiveFactor: [number, number, number]
    normalScale: number
    occlusionStrength: number
    maskHasOcclusion: boolean
    alphaMode: 'OPAQUE' | 'MASK' | 'BLEND'
    alphaCutoff: number
    doubleSided: boolean
    limits: UnityMaterialLimit[]
    /** The model file keeps the glTF material and the plugin uses the imported one. */
    keepImported: boolean
  }>
  textures: Array<{ file: string; role: 'baseColor' | 'normal' | 'mask' | 'emission'; hasAlpha: boolean }>
  /** Node names per level. [] without a chain or when `keepLods` is false. */
  lodNodes: string[][]
}

// service

export interface MeshCallOptions {
  signal?: AbortSignal
  /** Default 10 min from the send. A timeout restarts the worker and rejects with `timeout`. */
  timeoutMs?: number
}

/** Minimal port of Electron.UtilityProcess. */
export interface MeshWorkerProcess {
  postMessage(message: MeshWorkerRequest): void
  onMessage(listener: (message: MeshWorkerMessage) => void): void
  onExit(listener: (code: number | null) => void): void
  kill(): void
}

export type MeshWorkerFactory = () => MeshWorkerProcess

/**
 * `AppError.details.reason` of `invalid_input`. `details.missing` lists missing side files.
 *   empty          0 bytes
 *   not_glb        neither glTF signature nor .gltf extension
 *   glb_version    GLB container that is not version 2
 *   truncated      shorter than its header says, or without its binary chunk
 *   json           JSON chunk does not parse
 *   not_gltf       not glTF 2.0
 *   missing_files  a .bin or image is not there
 *   outside_files  a side file lies outside the model's folder
 *   too_large      over the size limit
 *   damaged        complete container, unreadable content
 */
export type MeshUnreadableReason =
  | 'empty'
  | 'not_glb'
  | 'glb_version'
  | 'truncated'
  | 'json'
  | 'not_gltf'
  | 'missing_files'
  | 'outside_files'
  | 'too_large'
  | 'damaged'

/**
 * A crash rejects the running request with `internal` and keeps the queue.
 * After three failed starts in a row the waiting calls reject with `unsupported`; the next call starts again.
 */
export interface MeshService {
  start(): Promise<void>
  stop(): Promise<void>
  inspect(request: InspectRequest, options?: MeshCallOptions): Promise<QualityReport>
  postProcess(
    request: PostProcessRequest,
    onProgress?: (p: PostProcessProgress) => void,
    options?: MeshCallOptions
  ): Promise<PostProcessResult>
  convertLocal(request: ConvertLocalRequest, options?: MeshCallOptions): Promise<{ files: string[] }>
  packForUnity(request: UnityPackRequest, options?: MeshCallOptions): Promise<UnityPackResult>
  neuronAnalyze(request: NeuronAnalyzeRequest, options?: MeshCallOptions): Promise<NeuronAnalysis>
  partGeometry(request: PartGeometryRequest, options?: MeshCallOptions): Promise<PartMeshReport>
  assemble(request: AssembleRequest, options?: MeshCallOptions): Promise<AssemblyResult>
  /** Joints parents first with rest TRS and world matrices, null without a skin. */
  skeleton(path: string, options?: MeshCallOptions): Promise<SkeletonInput | null>
}

// worker message protocol

/** main → worker, `id` correlates the reply. */
export type MeshWorkerRequest =
  | { id: number; type: 'inspect'; request: InspectRequest }
  | { id: number; type: 'postProcess'; request: PostProcessRequest }
  | { id: number; type: 'convertLocal'; request: ConvertLocalRequest }
  | { id: number; type: 'packForUnity'; request: UnityPackRequest }
  | { id: number; type: 'neuronAnalyze'; request: NeuronAnalyzeRequest }
  | { id: number; type: 'partGeometry'; request: PartGeometryRequest }
  | { id: number; type: 'assemble'; request: AssembleRequest }
  | { id: number; type: 'skeleton'; path: string }

/** worker → main */
export type MeshWorkerMessage =
  | { type: 'ready' }
  | { type: 'progress'; id: number; progress: PostProcessProgress }
  | { type: 'result'; id: number; kind: 'inspect'; value: QualityReport }
  | { type: 'result'; id: number; kind: 'postProcess'; value: PostProcessResult }
  | { type: 'result'; id: number; kind: 'convertLocal'; value: { files: string[] } }
  | { type: 'result'; id: number; kind: 'packForUnity'; value: UnityPackResult }
  | { type: 'result'; id: number; kind: 'neuronAnalyze'; value: NeuronAnalysis }
  | { type: 'result'; id: number; kind: 'partGeometry'; value: PartMeshReport }
  | { type: 'result'; id: number; kind: 'assemble'; value: AssemblyResult }
  | { type: 'result'; id: number; kind: 'skeleton'; value: SkeletonInput | null }
  | { type: 'error'; id: number; error: AppError }
