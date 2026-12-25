import type { AppError, AssetId, BatchId, FolderId, ImageId, IsoDateTime, JobId, LocalizedText, StoredText, Vec3, VersionId } from '../common'
import type { PostprocessStage } from './job'
import type { PipelineManifest, PostProcessOptions, PostProcessOverrides } from './postprocess'
import type { AcceptanceReport } from './preflight'
import type { AssetTypeId, PlatformId, PresetSelection, ResolvedPreset, StyleId } from './preset'
import type { CloudOp, CloudRequest, Model3dProviderId, RigType, SkeletonSpec, TaskHandle, UpstreamFacts } from './provider'

// URL and path conventions

/** Scheme that serves library files to the renderer, with CORS and Range. */
const ASSET_URL_SCHEME = 'm3d-asset'
const ASSET_URL_HOST = 'lib'

/** Path segments are URI-encoded; `version` adds `?v=` as a cache buster for replaced files. */
export function assetUrl(relPath: string, version?: string | number): string {
  const encoded = relPath
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join('/')
  const base = `${ASSET_URL_SCHEME}://${ASSET_URL_HOST}/${encoded}`
  return version === undefined ? base : `${base}?v=${encodeURIComponent(String(version))}`
}

export function versionDir(assetId: AssetId, versionId: VersionId): string {
  return `assets/${assetId}/${versionId}`
}

export function inputImagePath(imageId: ImageId, ext: 'png' | 'jpg' | 'webp'): string {
  return `inputs/${imageId}.${ext}`
}

export const VERSION_FILES = {
  /** 512², transparent */
  thumbnail: 'thumb.webp',
  /** sprite sheet of 36 frames, 6×6 grid of 256 px */
  turntable: 'turntable.webp',
  taskRecord: 'task.json',
  pipelineManifest: 'pipeline.modelwright.json'
} as const

// categories and flags

export type AssetCategory =
  | 'character'
  | 'vehicle'
  | 'creature'
  | 'building'
  | 'furniture'
  | 'prop'
  | 'weapon'
  | 'clothing'
  | 'machine'
  | 'food'
  | 'nature'
  | 'abstract'

export const ASSET_CATEGORIES: ReadonlyArray<{ id: AssetCategory; label: LocalizedText }> = [
  { id: 'character', label: { zh: '角色', en: 'Characters', ja: 'キャラクター' } },
  { id: 'vehicle', label: { zh: '载具', en: 'Vehicles', ja: '乗り物' } },
  { id: 'creature', label: { zh: '生物', en: 'Creatures', ja: 'クリーチャー' } },
  { id: 'building', label: { zh: '建筑', en: 'Buildings', ja: '建物' } },
  { id: 'furniture', label: { zh: '家具', en: 'Furniture', ja: '家具' } },
  { id: 'prop', label: { zh: '道具', en: 'Props', ja: 'プロップ' } },
  { id: 'weapon', label: { zh: '武器', en: 'Weapons', ja: '武器' } },
  { id: 'clothing', label: { zh: '服饰', en: 'Clothing', ja: '衣装' } },
  { id: 'machine', label: { zh: '机械', en: 'Machines', ja: '機械' } },
  { id: 'food', label: { zh: '食物', en: 'Food', ja: '食べ物' } },
  { id: 'nature', label: { zh: '自然', en: 'Nature', ja: '自然' } },
  { id: 'abstract', label: { zh: '抽象', en: 'Abstract', ja: '抽象' } }
]

export const ASSET_TYPE_CATEGORY: Record<AssetTypeId, AssetCategory> = {
  character_humanoid: 'character',
  creature_quadruped: 'creature',
  prop_small: 'prop',
  prop_medium: 'prop',
  prop_large: 'prop',
  weapon: 'weapon',
  vehicle: 'vehicle',
  building: 'building',
  furniture: 'furniture',
  env_modular: 'building',
  foliage: 'nature',
  clothing_accessory: 'clothing',
  food: 'food',
  vfx_mesh: 'abstract'
}

export interface AssetFlags {
  textured: boolean
  pbr: boolean
  rigged: boolean
  animated: boolean
  /** A provider's quad result, or an imported FBX that measured mostly quads. */
  quad: boolean
  lods: boolean
  collider: boolean
  postprocessed: boolean
}

export type AssetKind = 'static' | 'rigged' | 'animated'

// files

export type AssetFileRole =
  | 'model' // primary model, one per version: canonical GLB, or the provider's FBX for quad and rigged results
  | 'model_source' // provider file `model` was derived from
  | 'model_export' // same model in another format: provider alternates, cloud conversions, local exports
  | 'texture' // external map, label = baseColor | normal | mask | emission | metallic | roughness …
  | 'animation' // label = clip name
  | 'motion' // 动作设计台: motions.json with designed clips and mapping corrections
  | 'thumbnail'
  | 'turntable'
  | 'preview'
  | 'manifest'
  | 'task_record'
  | 'other'

export type AssetFileFormat =
  | 'glb'
  | 'gltf'
  | 'fbx'
  | 'obj'
  | 'mtl'
  | 'stl'
  | 'usdz'
  | '3mf'
  | 'ply'
  | 'png'
  | 'jpg'
  | 'webp'
  | 'json'
  | 'zip'
  | 'bin'

export interface AssetFile {
  role: AssetFileRole
  format: AssetFileFormat
  path: string
  bytes: number
  sha256: string | null
  label: string | null
}

// mesh statistics and quality

/** Counts, `bbox*` and `size` cover LOD0 renderables; `<name>_LOD1..n` and `Colliders` are listed separately. */
export interface MeshStats {
  /** After triangulation. */
  triangles: number
  vertices: number
  /** Primitives × instances. */
  drawCalls: number
  /** Largest vertex count of a single engine mesh, 65 535 is the limit (QG-GEO-03). */
  maxMeshVertices: number
  /** Index = level; `[triangles]` without a chain. */
  lodTriangles: number[]
  colliderNodes: Array<{ node: string; triangles: number }>
  uv0: { present: boolean; outOfRangeShare: number }
  /** Source polygons of an FBX (PolygonVertexIndex); null for glTF, OBJ or when unreadable. */
  polygons: { triangles: number; quads: number; ngons: number } | null
  /**
   * `pipeline` = mesh worker (GLB / glTF), `renderer` = FBX / OBJ measured with the thumbnail. The latter leaves
   * `textures` empty, reports 4 influences (FBXLoader cap) and assumes UV0.
   */
  measuredBy: 'pipeline' | 'renderer'
  meshes: number
  materials: number
  textures: Array<{
    name: string
    slots: string[]
    mimeType: string
    width: number
    height: number
    bytes: number
  }>
  /** Metres, glTF space. */
  bboxMin: Vec3
  bboxMax: Vec3
  size: Vec3
  hasSkin: boolean
  bones: number
  maxInfluences: number
  animations: number
  /** Most targets on one LOD0 mesh; absent for FBX / OBJ and in older statistics. */
  morphTargets?: number
  fileBytes: number
}

export interface TopologyReport {
  triangles: number
  degenerate: number
  boundaryEdges: number
  nonManifoldEdges: number
  inconsistentEdges: number
  totalEdges: number
  components: Array<{ triangles: number; diagonal: number; closed: boolean; signedVolume: number }>
  floaters: number
  /** The largest closed component has a negative signed volume. */
  inverted: boolean
}

/** A no warnings, B warnings that were auto-fixed, C open warnings, D any error. */
export type Grade = 'A' | 'B' | 'C' | 'D'

export const GRADE_LABELS: Record<Grade, LocalizedText> = {
  A: { zh: '技术检查通过', en: 'Technical checks passed', ja: '技術チェックに合格' },
  B: { zh: '已自动修复', en: 'Auto-fixed', ja: '自動修復済み' },
  C: { zh: '建议处理', en: 'Needs attention', ja: '対応を推奨' },
  D: { zh: '不建议使用', en: 'Not recommended', ja: '使用は非推奨' }
}

/** Check number in the mesh worker's quality.ts and the acceptance row it maps to. */
export type QualityIssueCode =
  | 'triangles.over_budget' // #1  QG-GEO-02
  | 'vertices.high_ratio' // #2
  | 'vertices.over_mesh_limit' // #2  QG-GEO-03
  | 'materials.over_limit' // #3  QG-TEX-02
  | 'materials.blend' // #3
  | 'topology.boundary_edges' // #4a QG-GEO-07
  | 'topology.non_manifold' // #4b QG-GEO-07
  | 'topology.inconsistent_winding' // #4c QG-GEO-06
  | 'topology.degenerate' // #5  QG-GEO-04
  | 'topology.inverted' // #6  QG-GEO-06
  | 'topology.floaters' // #7  QG-GEO-05
  | 'attributes.missing_normals' // #8
  | 'attributes.missing_uv' // #8  QG-TEX-01
  | 'attributes.nan' // #8  QG-GEO-04
  | 'uv.out_of_range' // #9  QG-TEX-01
  | 'texture.over_size' // #10 QG-TEX-03
  | 'texture.npot' // #10 QG-TEX-03
  | 'texture.low_texel_density' // #11
  | 'texture.uneven_texel_density' // #11
  | 'bounds.implausible' // #13
  | 'skin.too_many_bones' // #14 QG-RIG-02
  | 'skin.too_many_influences' // #15 QG-RIG-02
  | 'validator.errors' // #16 QG-GEO-01

export const QUALITY_ISSUE_CODES = [
  'triangles.over_budget',
  'vertices.high_ratio',
  'vertices.over_mesh_limit',
  'materials.over_limit',
  'materials.blend',
  'topology.boundary_edges',
  'topology.non_manifold',
  'topology.inconsistent_winding',
  'topology.degenerate',
  'topology.inverted',
  'topology.floaters',
  'attributes.missing_normals',
  'attributes.missing_uv',
  'attributes.nan',
  'uv.out_of_range',
  'texture.over_size',
  'texture.npot',
  'texture.low_texel_density',
  'texture.uneven_texel_density',
  'bounds.implausible',
  'skin.too_many_bones',
  'skin.too_many_influences',
  'validator.errors'
] as const satisfies readonly QualityIssueCode[]

export interface QualityIssue {
  code: QualityIssueCode
  severity: 'info' | 'warn' | 'error'
  message: StoredText
  value: number | null
  limit: number | null
  autoFixable: boolean
  fixed: boolean
}

export interface QualityReport {
  grade: Grade
  stats: MeshStats
  issues: QualityIssue[]
  topology: TopologyReport | null
  /** Pixels per metre; null when untextured or not measurable. */
  texelDensity: { median: number } | null
  /** gltf-validator counts, null when not glTF. `codesComplete` false = the list of codes was cut short. */
  validator: { errors: number; errorCodes?: string[]; codesComplete?: boolean } | null
}

/** Validator codes `after` has and `before` did not, sorted. [] also when either side cannot be compared. */
export function introducedFormatErrors(before: Pick<QualityReport, 'validator'> | null, after: Pick<QualityReport, 'validator'> | null): string[] {
  const now = after?.validator ?? null
  if (now === null || now.errors === 0) return []
  const codes = now.errorCodes ?? []
  const was = before?.validator ?? null
  if (was === null || was.codesComplete === false) return []
  if (was.errorCodes === undefined) return now.errors > was.errors ? (codes.length > 0 ? [...codes] : ['VALIDATOR_ERRORS']) : []
  const known = new Set(was.errorCodes)
  return codes.filter((code) => !known.has(code)).sort()
}

// versions

/** `convert` copies the parent's primary model and adds the converted file as `model_export`. */
export type VersionOp =
  | 'generate'
  | 'texture'
  | 'remesh'
  | 'rig'
  | 'animate'
  | 'convert'
  | 'segment'
  | 'postprocess'
  | 'import'
  /** 局部修色: textures repainted by hand, geometry, skin and clips unchanged. */
  | 'texture_edit'

export interface VersionProvenance {
  provider: Model3dProviderId
  op: CloudOp
  model: string | null
  handle: TaskHandle | null
  creditsUsed: number | null
  creditsPartial?: true
  rigType: RigType | null
  partNames: string[] | null
}

export type VersionRecipe =
  | { kind: 'cloud'; request: CloudRequest }
  | {
      kind: 'postprocess'
      options: PostProcessOptions
      overrides: PostProcessOverrides
      /** Version whose file the run read. `parentId` can change when a parent is deleted. Absent in older versions. */
      sourceVersionId?: VersionId | null
    }
  | {
      /** GLB of another version for 补全基础动作: converted from its FBX or copied. Size, facing and origin are kept. */
      kind: 'local_convert'
      from: 'fbx' | 'glb'
      sourceVersionId: VersionId
    }
  | {
      /** 局部修色: another version with repainted base-colour textures, the rest of the GLB is byte-identical. */
      kind: 'texture_edit'
      sourceVersionId: VersionId
      images: Array<{ index: number; width: number; height: number }>
      /** Editing session and save attempt; repeating the same save finds this version again. */
      sessionId: string
      revision: number
      basis?: { kind: 'postprocess'; options: PostProcessOptions; overrides: PostProcessOverrides; sourceVersionId?: VersionId | null } | null
    }
  | {
      kind: 'import'
      fileName: string
      /** 从链接导入: source link, for providers that only read links (TokenHub / 混元). Absent or null = a local file. */
      sourceUrl?: string | null
      sourceSha256?: string | null
    }

/** The rig step failed at the provider and the job went on as a static character. */
export interface RigSkipped {
  error: AppError
}

/** Immutable apart from `label` and the thumbnail files; every operation appends a version. */
export interface AssetVersion {
  id: VersionId
  assetId: AssetId
  parentId: VersionId | null
  /** 1-based position in the asset's history ("v3"). */
  index: number
  op: VersionOp
  label: string | null
  jobId: JobId | null
  provenance: VersionProvenance | null
  recipe: VersionRecipe
  prompt: string | null
  inputImageIds: ImageId[]
  preset: { selection: PresetSelection; resolved: ResolvedPreset } | null
  files: AssetFile[]
  modelPath: string
  modelFormat: 'glb' | 'fbx' | 'obj'
  kind: AssetKind
  flags: AssetFlags
  stats: MeshStats | null
  quality: QualityReport | null
  acceptance: AcceptanceReport | null
  pipeline: PipelineManifest | null
  thumbnailUrl: string | null
  thumbnailError?: string | null
  /** Bundled sample of the demo provider; versions post-processed from one count too. */
  sample?: boolean
  rigSkipped?: RigSkipped | null
  createdAt: IsoDateTime
}

/** From the acceptance report, else the mesh worker. */
export function gradeOf(version: Pick<AssetVersion, 'acceptance' | 'quality'>): Grade | null {
  return version.acceptance?.grade ?? version.quality?.grade ?? null
}

// what a grade covers

/**
 * unprocessed: size, pivot, LOD and collider rows are still open.
 * unmeasured: the model was not opened yet, the letter is a placeholder.
 */
export type GradeScope = 'full' | 'unprocessed' | 'unmeasured'

export function gradeScopeOf(report: Pick<AcceptanceReport, 'gates' | 'provisional' | 'gatesJudged'> | null | undefined): GradeScope | null {
  if (report === null || report === undefined) return null
  if (report.gatesJudged !== undefined && !report.gatesJudged.includes('A')) return 'unmeasured'
  // older reports have no `provisional`; for them gate B marks a complete one
  return (report.provisional ?? !report.gates.includes('B')) ? 'unprocessed' : 'full'
}

export const SAMPLE_TAGS: LocalizedText = { zh: '示例', en: 'sample', ja: 'サンプル' }

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (!sameJson(left[key], right[key])) return false
  }
  return true
}

/** Nearest version (itself included) not made by local post-processing. */
export function unprocessedSource(version: AssetVersion, versions: readonly AssetVersion[]): AssetVersion {
  const byId = new Map(versions.map((v) => [v.id, v]))
  let node = version
  for (let depth = 0; depth < 64 && node.op === 'postprocess' && node.parentId !== null; depth++) {
    const parent = byId.get(node.parentId)
    if (parent === undefined) break
    node = parent
  }
  return node
}

export function sameResultVersion(versions: readonly AssetVersion[], sourceId: VersionId, options: PostProcessOptions): AssetVersion | null {
  let found: AssetVersion | null = null
  for (const version of versions) {
    if (version.op !== 'postprocess' || version.recipe.kind !== 'postprocess') continue
    const readFrom = version.recipe.sourceVersionId !== undefined ? version.recipe.sourceVersionId : version.parentId
    if (readFrom !== sourceId || !sameJson(version.recipe.options, options)) continue
    if (found === null || version.index > found.index) found = version
  }
  return found
}

/** For a colour fix (局部修色) the post-process record it carries, else the version's own recipe. */
export function geometryRecipeOf(recipe: VersionRecipe): VersionRecipe {
  return recipe.kind === 'texture_edit' && recipe.basis !== undefined && recipe.basis !== null ? recipe.basis : recipe
}

export type AssetOrigin = 'text' | 'image' | 'multiview' | 'import'

export interface Asset {
  id: AssetId
  name: string
  /** ASCII PascalCase name for the engine. */
  slug: string
  category: AssetCategory
  assetType: AssetTypeId | null
  tags: string[]
  favourite: boolean
  /** null = 未归类 */
  folderId: FolderId | null
  origin: AssetOrigin
  provider: Model3dProviderId | null
  prompt: string | null
  batchId: BatchId | null
  currentVersionId: VersionId
  versionCount: number
  kind: AssetKind
  flags: AssetFlags
  triangles: number | null
  /** `acceptance.grade` of the current version, else `quality.grade`. */
  grade: Grade | null
  gradeScope?: GradeScope | null
  sample?: boolean
  thumbnailUrl: string | null
  turntableUrl: string | null
  thumbnailFailed?: boolean
  /** Deliveries that reached a project: `written`, `notified`, `deferred` and `imported`. */
  deliveryCount: number
  /** Names of the projects behind `deliveryCount`, latest first, at most eight. */
  deliveredTo?: string[]
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
  deletedAt: IsoDateTime | null
}

export interface TrashEntry {
  assetId: AssetId
  deletedAt: IsoDateTime
}

export interface AssetDetail {
  asset: Asset
  /** Oldest first. */
  versions: AssetVersion[]
}

export interface AssetPatch {
  name?: string
  slug?: string
  category?: AssetCategory
  assetType?: AssetTypeId | null
  tags?: string[]
  favourite?: boolean
  folderId?: FolderId | null
}

export type AssetSort =
  | 'created_desc'
  | 'created_asc'
  | 'updated_desc'
  | 'name_asc'
  | 'triangles_asc'
  | 'triangles_desc'
  /** best grade first, ungraded last */
  | 'grade_asc'
  /** worst grade first, ungraded last */
  | 'grade_desc'

export interface AssetQuery {
  /** Over name, slug, prompt and tags (FTS5 trigram, works for Chinese). */
  text: string | null
  categories: AssetCategory[] | null
  textured: boolean | null
  rigged: boolean | null
  favourite: boolean | null
  maxTriangles: number | null
  provider: Model3dProviderId | null
  batchId: BatchId | null
  // optional filters on the current version, absent or null = no filter
  folderId?: FolderId | 'inbox' | null
  pbr?: boolean | null
  animated?: boolean | null
  lods?: boolean | null
  collider?: boolean | null
  postprocessed?: boolean | null
  quad?: boolean | null
  /** Any of these grades; `none` = not graded yet. An empty list matches nothing. */
  grades?: Array<Grade | 'none'> | null
  origins?: AssetOrigin[] | null
  delivered?: boolean | null
  createdAfter?: IsoDateTime | null
  createdBefore?: IsoDateTime | null
  trash: 'exclude' | 'only'
  sort: AssetSort
  offset: number
  /** 1..200 */
  limit: number
}

export interface AssetPage {
  items: Asset[]
  total: number
  offset: number
}

export interface LibraryFacets {
  total: number
  byCategory: Record<AssetCategory, number>
  favourites: number
  trashed: number
  bytes: number
  byFlag?: Record<keyof AssetFlags, number>
  byGrade?: Record<Grade | 'none', number>
  delivered?: number
}

// post-processing many assets

export interface PostprocessPlanRequest {
  assetIds: AssetId[]
  /** `original` = nearest ancestor that was not post-processed locally, `current` = the current version. */
  from: 'original' | 'current'
  /**
   * null = clean-up without a preset. A null field takes the asset's own value: from its current version's preset, else
   * its type with the default platform and style.
   */
  preset: { assetType: AssetTypeId | null; platform: PlatformId | null; style: StyleId | null } | null
  overrides: PostProcessOverrides
}

/** `not_gltf` = FBX or OBJ, the pipeline reads GLB. `rigged` = decimating breaks skin weights. */
export type PostprocessSkipReason = 'not_gltf' | 'rigged' | 'file_missing' | 'busy' | 'trashed'

export interface PostprocessPlanRow {
  asset: Asset
  source: { versionId: VersionId; index: number; triangles: number | null }
  skip: PostprocessSkipReason | null
  stage: PostprocessStage
  options: PostProcessOptions
  same: { index: number } | null
}

export type LibraryChangeReason = 'created' | 'updated' | 'version_added' | 'thumbnail' | 'deleted' | 'restored' | 'relocated' | 'folders'

// Folders are database rows. An asset is in one folder at most, files stay under `assets/<id>`.

/** `general` is 「通用」, listed first. */
export type FolderSystemKind = 'general'

export interface Folder {
  id: FolderId
  /** null = a system folder with its default label */
  name: string | null
  slug: string
  system: FolderSystemKind | null
  coverImageId: ImageId | null
  coverUrl: string | null
  count: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export interface FolderList {
  folders: Folder[]
  inbox: number
}

export interface FolderPatch {
  name?: string | null
  coverImageId?: ImageId | null
}

export interface RemoteModelSource {
  url: string
  sha256: string
  bytes: number
  format: AssetFileFormat
}

export function remoteSourceOf(version: Pick<AssetVersion, 'recipe' | 'files'>): RemoteModelSource | null {
  const recipe = version.recipe
  if (recipe.kind !== 'import') return null
  const url = recipe.sourceUrl ?? null
  const sha256 = recipe.sourceSha256 ?? null
  if (url === null || sha256 === null || url === '' || sha256 === '') return null
  const model = version.files.find((file) => file.role === 'model')
  if (model === undefined || model.sha256 === null || model.sha256.toLowerCase() !== sha256.toLowerCase()) return null
  return { url, sha256: model.sha256.toLowerCase(), bytes: model.bytes, format: model.format }
}

/** Bone naming recorded by the task, else asked for by the recipe. */
function skeletonOf(version: AssetVersion): SkeletonSpec | null {
  const recorded = version.provenance?.handle?.data['skeleton']
  if (recorded === 'provider' || recorded === 'mixamo') return recorded
  const request = version.recipe.kind === 'cloud' ? version.recipe.request : null
  return request !== null && request.op === 'rig' ? request.skeleton : null
}

export function factsOfVersion(version: AssetVersion): UpstreamFacts {
  return {
    op: version.provenance?.op ?? null,
    model: version.provenance?.model ?? null,
    textured: version.flags.textured,
    rigged: version.flags.rigged,
    animated: version.flags.animated,
    quad: version.flags.quad,
    rigType: version.provenance?.rigType ?? null,
    skeleton: skeletonOf(version)
  }
}

/** File name in a reference written into an FBX, OBJ or MTL file, which can be an absolute path of another PC. */
export function referenceFileName(ref: string): string {
  const parts = ref.split(/[\\/]/)
  return (parts[parts.length - 1] ?? '').replace(/^[A-Za-z]:/, '')
}

/** Text of an OBJ, MTL or FBX file, which does not name its encoding: UTF-8, else `older`. Throws when neither fits. */
export function decodeText(bytes: ArrayBuffer | Uint8Array, older = 'latin1'): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder(older, { fatal: true }).decode(bytes)
  }
}
