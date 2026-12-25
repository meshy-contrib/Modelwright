// Local mesh post-processing. The Unity sidecar (src/shared/bridge/sidecar.ts) is derived from the manifest.

import type { NeuronClipName, NeuronOverride } from '../mesh/neuronRig'
import type { WeightFixOutcome, WeightFixRequest } from '../mesh/skirtFix'
import type { MotionsFile } from '../motion/recipe'
import type { AssetId, Bounds3, IsoDateTime, Quat, Vec3, VersionId } from '../common'
import type { Grade, QualityIssue, QualityReport } from './asset'
import type { PivotRule, PlatformId, PresetSelection, ScaleAxis } from './preset'

// node naming of a processed GLB

/** Parent node of the collider meshes, its subtree is not rendered. */
export const COLLIDER_ROOT_NODE = 'Colliders'
/** Convex hulls: `UCX_<name>_NN`. */
export const COLLIDER_NODE_PREFIX = 'UCX_'
/** Non-convex proxy `UMC_<name>`, written when no LOD fits `ColliderRequest.maxMeshTriangles`. */
export const MESH_COLLIDER_NODE_PREFIX = 'UMC_'
/** `<name>_LOD<n>`, same rule as the Unity plugin. */
export const LOD_NODE_RE = /_LOD(\d+)$/i

/** Smallest target of an LOD level, smaller ones are not built. */
export const LOD_MIN_TRIANGLES = 64

/** The glTF mesh gets the same name, glTFast names child objects after the mesh. */
export function lodNodeName(name: string, level: number): string {
  return `${name}_LOD${level}`
}

export function colliderNodeName(name: string, index: number): string {
  return `${COLLIDER_NODE_PREFIX}${name}_${String(index).padStart(2, '0')}`
}

export type NodeRole = { kind: 'renderable' } | { kind: 'lod'; level: number } | { kind: 'collider' }

/** Ancestors nearest first. In three pass `object.userData.name ?? object.name`, GLTFLoader renames duplicates. */
export function nodeRole(name: string, ancestorNames: readonly string[]): NodeRole {
  const chain = [name, ...ancestorNames]
  for (const n of chain) {
    if (n === COLLIDER_ROOT_NODE || n.startsWith(COLLIDER_NODE_PREFIX) || n.startsWith(MESH_COLLIDER_NODE_PREFIX)) {
      return { kind: 'collider' }
    }
  }
  for (const n of chain) {
    const m = LOD_NODE_RE.exec(n)
    if (m !== null) return { kind: 'lod', level: Number(m[1]) }
  }
  return { kind: 'renderable' }
}

// specs

export type ColliderMode = 'none' | 'auto' | 'box' | 'sphere' | 'capsule' | 'convex' | 'mesh'

/** Metres, glTF space. The sidecar carries only the kind, the plugin fits it again (sphere becomes box). */
export type ColliderSpec =
  | { type: 'box'; center: Vec3; size: Vec3; rotation: Quat }
  | { type: 'sphere'; center: Vec3; radius: number }
  /** `direction` 0 = X, 1 = Y, 2 = Z as in Unity's CapsuleCollider; `height` includes the caps. */
  | { type: 'capsule'; center: Vec3; radius: number; height: number; direction: 0 | 1 | 2; rotation: Quat }
  /** Node `Colliders/UCX_<name>_NN`, at most 64 vertices and 255 triangles. */
  | { type: 'convex'; node: string; triangles: number }
  /** First node of the last LOD, or the proxy `Colliders/UMC_<name>`. */
  | { type: 'mesh'; node: string }

// Screen heights are Unity's LOD.screenRelativeTransitionHeight: the share of the viewport height down to which a level
// is shown. Values descend, below the last one the object is culled.

export interface LodLevelSpec {
  /** Triangles relative to LOD0: 0.5, 0.25, 0.125. */
  ratio: number
  /** meshoptimizer target error, relative to the mesh extent. */
  maxError: number
  screenHeight: number
}

/**
 * Empty `levels` = no LODs. From the preset's screen heights h: lod0ScreenHeight = h[0],
 * levels[i].screenHeight = h[i + 1], cullHeight = last h.
 */
export interface LodSpec {
  lod0ScreenHeight: number
  levels: LodLevelSpec[]
  /** Equals the last level's `screenHeight`, also after the worker dropped a level. */
  cullHeight: number
}

export interface ColliderRequest {
  mode: ColliderMode
  /** 1 = upright (characters), 2 = along Z (quadrupeds). */
  capsuleDirection: 0 | 1 | 2
  /** `trunk` = fit to the vertices in the lowest 25 % of the height (trees). */
  capsuleFit: 'bounds' | 'trunk'
  maxHullVertices: number
  maxMeshTriangles: number
}

export interface PostProcessOptions {
  /**
   * ASCII slug: root `<name>`, `<name>_LOD0..n`, `Colliders/UCX_<name>_NN`. Textures are `<name>_BaseColor` / `_Normal`
   * / `_ORM` / `_Emissive`, with several materials `<name>_<Material>_BaseColor` and so on.
   */
  name: string
  platform: PlatformId | null
  /** Decimate LOD0 to `target` when it exceeds `max`; null = no decimation. */
  triangleBudget: { target: number; max: number } | null
  /** meshoptimizer target error of the budget clamp */
  simplifyError: number
  clean: {
    weld: boolean
    /** One mesh node, one primitive per material. false keeps part nodes and pivots, with LODs per part. */
    join: boolean
    dropDegenerate: boolean
    /** Remove components below this percentage of the surface area, 0 = keep all. */
    removeIslandsBelowAreaPct: number
    fixInverted: boolean
    capHoles?: { maxEdges: number; maxExtentShare: number } | null
  }
  normalize: {
    pivot: PivotRule
    /** Explicit pivot in the input file's coordinates (metres), overrides the rule. */
    pivotPoint: Vec3 | null
    /** Scale uniformly until `axis` measures `meters`; null = keep size. */
    scale: { axis: ScaleAxis; meters: number } | null
    /** Round each dimension to a multiple of this many metres (modular pieces); null = off. */
    snapToGrid: number | null
    /** Rotation about +Y in degrees, before baking. */
    yawDegrees: 0 | 90 | 180 | 270
    /** Turn a rigged humanoid to +Z in steps of 90° when `yawDegrees` is 0 (Tripo's rigs face +X). */
    faceForward?: boolean
    flattenBottom: boolean
  }
  textures: {
    /** Pixels, power of two; null = keep. */
    maxSize: number | null
    maskHalf: boolean
    dropNormal: boolean
  }
  /** `flat` = unweld and write face normals. */
  shading: 'smooth' | 'flat'
  /** 面部平滑: lays painted eyes, brows and mouth back onto the skin surface (shared/mesh/faceSmooth.ts). */
  face: 'auto' | 'off'
  neuronRig: NeuronRigRequest | null
  motions: MotionsFile | null
  /** Copy the model and add `motions`, skipping every other step. */
  motionsOnly?: boolean
  sourceManifest?: PipelineManifest | null
  weightFix?: WeightFixRequest | null
  lods: LodSpec
  collider: ColliderRequest
  /** 65535 on mobile, standalone VR and WebGL; null = no split. */
  maxVertsPerMesh: number | null
  /** Skin influences per vertex: 4, or 2 on mobile_low. */
  maxInfluences: number
  limits: { materialsMax: number; bonesMax: number; minTexelDensityPxPerM: number | null }
  /** Extra files next to the GLB: LOD0 without colliders, metres, +Y up. */
  exports: Array<'obj' | 'stl' | 'ply'>
}

export const ASSEMBLED_ASSET_TAG = 'assembled'

/** Morph targets survive when nothing rebuilds the vertices, else the shape the file opens with is baked in. */
export function morphTargetsKept(
  options: Pick<PostProcessOptions, 'triangleBudget' | 'lods' | 'maxVertsPerMesh' | 'shading' | 'neuronRig'>,
  stats: { triangles: number; maxMeshVertices: number }
): boolean {
  if (options.lods.levels.length > 0) return false
  if (options.triangleBudget !== null && stats.triangles > options.triangleBudget.max) return false
  if (options.maxVertsPerMesh !== null && stats.maxMeshVertices > options.maxVertsPerMesh) return false
  if (options.shading === 'flat') return false
  return options.neuronRig === null
}

/** Tripo's rig pre-check rejects reduced part shells that were joined into one mesh, so the parts stay apart. */
export function keepAssembledParts<T extends { clean: { join: boolean } }>(options: T, tags: readonly string[] | null | undefined): T {
  if (!options.clean.join || tags === null || tags === undefined || !tags.includes(ASSEMBLED_ASSET_TAG)) return options
  return { ...options, clean: { ...options.clean, join: false } }
}

/** Settings of the 后处理 panel; null = the preset's value. */
export interface PostProcessOverrides {
  /** Sets both `triangleBudget.target` and `.max`. */
  triangleTarget: number | null
  textureMaxSize: number | null
  pivot: PivotRule | null
  pivotPoint: Vec3 | null
  /** Metres along the preset's scale axis, or the longest side without a preset. */
  sizeMeters: number | null
  yawDegrees: 0 | 90 | 180 | 270 | null
  /** Levels beyond LOD0, 0..3. Screen heights come from the platform, else 0.6 / 0.3 / 0.12 / 0.03. */
  lodLevels: number | null
  colliderMode: ColliderMode | null
  exports: Array<'obj' | 'stl' | 'ply'> | null
  /** 形变容差: how far the surface may move during decimation, as a share of the model's extent. */
  simplifyError?: number | null
  neuronRig?: NeuronRigRequest | null
  motions?: MotionsFile | null
  motionsOnly?: boolean
  motionsSha256?: string | null
  weightFix?: WeightFixRequest | null
}

/** Settings of the 神经元绑定 step; changes are keyed by `NeuronInfo.id`. */
export interface NeuronRigRequest {
  /** Voxels along the longest side, 24–96. */
  resolution: number
  /** Vertex rings blended on each side of a part boundary, 0 = rigid parts. */
  blendRings: number
  neurons: Record<string, NeuronOverride>
  clips: Record<NeuronClipName, boolean>
}

export interface PipelineNeuronOutcome {
  neurons: number
  joints: number
}

export interface PipelineMotionOutcome {
  clips: string[]
  joints: number
  mapped: number
  humanoid: boolean
}

export const SIMPLIFY_ERROR_DEFAULT = 0.02
export const SIMPLIFY_ERROR_MIN = 0.005
export const SIMPLIFY_ERROR_MAX = 0.2
/** 严格 / 标准 / 宽松 / 很宽松 / 最大 */
export const SIMPLIFY_ERROR_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2] as const

export const NO_POSTPROCESS_OVERRIDES: PostProcessOverrides = {
  triangleTarget: null,
  textureMaxSize: null,
  pivot: null,
  pivotPoint: null,
  sizeMeters: null,
  yawDegrees: null,
  lodLevels: null,
  colliderMode: null,
  exports: null
}

export type PipelineStep =
  | 'read'
  | 'grade_before'
  | 'clean'
  | 'face'
  | 'fix_topology'
  | 'clamp_budget'
  | 'normalize'
  | 'textures'
  | 'skin'
  | 'lods'
  | 'colliders'
  | 'finalize'
  | 'neuron_rig'
  | 'weight_fix'
  | 'motion'
  | 'write'
  | 'grade_after'
  | 'exports'

export interface PostProcessProgress {
  step: PipelineStep
  fraction: number
}

export interface LodInfo {
  level: number
  /** [`<name>_LOD<n>`] when joined, else one `<Part>_LOD<n>` per part; several after a vertex split. */
  nodes: string[]
  triangles: number
  screenHeight: number
}

export interface PostProcessResult {
  /**
   * processed: static mesh, transforms baked into the vertices.
   * wrapper: GLB with skins or animations. No baking and no geometry steps; scale, pivot and yaw go on a new root node
   * `<name>`, textures are resized, skin influences capped and one capsule or box fitted.
   */
  mode: 'processed' | 'wrapper'
  modelPath: string
  manifestPath: string
  extraFiles: Array<{ path: string; role: 'model_export' | 'texture'; label: string | null }>
  before: QualityReport
  after: QualityReport
  manifest: PipelineManifest
}

export const PIPELINE_MANIFEST_SCHEMA = 'modelwright.asset/1'

export interface ManifestMaterialInfo {
  /** Unique; the Unity prefab builder maps slots by it. */
  name: string
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND'
  alphaCutoff: number
  doubleSided: boolean
  /** RGBA, linear */
  baseColorFactor: [number, number, number, number]
  metallicFactor: number
  roughnessFactor: number
  /** RGB, linear */
  emissiveFactor: [number, number, number]
  normalScale: number
  occlusionStrength: number
  textures: Partial<Record<'baseColor' | 'normal' | 'orm' | 'emissive', string>>
  hasOcclusion: boolean
}

export interface PipelineBudgetOutcome {
  target: number
  max: number
  before: number
  after: number
  reached: boolean
  errorBound: number
  errorUsed: number
  /** Edges across UV seams or hard edges were collapsed, the texture may stretch there. */
  seamsCollapsed: boolean
}

export interface PipelineFaceOutcome {
  /** Vertices moved. */
  vertices: number
}

export interface PipelineManifest {
  schema: typeof PIPELINE_MANIFEST_SCHEMA
  name: string
  assetId: AssetId | null
  versionId: VersionId | null
  preset: PresetSelection | null
  /** Right-handed, +Y up, +Z forward, metres. */
  coordinateSpace: 'gltf'
  unitsPerMetre: 1
  bounds: Bounds3
  /** `baked: false` = scale, yaw and pivot are on the root node (wrapper mode). */
  transform: { scaleApplied: number; yawDegrees: number; pivot: PivotRule; baked: boolean }
  triangles: number
  vertices: number
  lods: LodInfo[]
  cullHeight: number
  colliders: ColliderSpec[]
  materials: ManifestMaterialInfo[]
  rig: { bones: number; maxInfluences: number; rootNode: string } | null
  quality: { grade: Grade; issues: QualityIssue[] }
  budget?: PipelineBudgetOutcome | null
  /** null = the step was off, same for the next three */
  face?: PipelineFaceOutcome | null
  neuronRig?: PipelineNeuronOutcome | null
  motions?: PipelineMotionOutcome | null
  weightFix?: WeightFixOutcome | null
  morphTargets?: { count: number; kept: boolean } | null
  generator: { app: 'Modelwright'; version: string }
  createdAt: IsoDateTime
}
