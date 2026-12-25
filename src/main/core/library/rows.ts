import type { AssetId, BatchId, FolderId, ImageId, IsoDateTime, JobId, VersionId } from '@shared/common'
import type {
  Asset,
  AssetCategory,
  AssetFile,
  AssetFileFormat,
  AssetFileRole,
  AssetFlags,
  AssetKind,
  AssetOrigin,
  AssetVersion,
  Grade,
  GradeScope,
  MeshStats,
  QualityReport,
  RigSkipped,
  VersionOp,
  VersionProvenance,
  VersionRecipe
} from '@shared/domain/asset'
import { VERSION_FILES, assetUrl, versionDir } from '@shared/domain/asset'
import type { ImageMime, ImageOrigin, ImagePrepSummary, InputImage, InputImageKind } from '@shared/domain/image'
import type { PipelineManifest } from '@shared/domain/postprocess'
import type { AcceptanceReport } from '@shared/domain/preflight'
import type { AssetTypeId, PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { Model3dProviderId } from '@shared/domain/provider'
import type { Db } from '@main/db/types'

export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string' || text.length === 0) return fallback
  try {
    const value: unknown = JSON.parse(text)
    return value === null || value === undefined ? fallback : (value as T)
  } catch {
    return fallback
  }
}

export function jsonOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value)
}

// assets

/** `assets` row joined with its current version (ASSET_SELECT). */
export interface AssetRow {
  id: AssetId
  name: string
  slug: string
  category: AssetCategory
  asset_type: AssetTypeId | null
  tags: string
  favourite: number
  origin: AssetOrigin
  provider: Model3dProviderId | null
  prompt: string | null
  batch_id: BatchId | null
  folder_id: FolderId | null
  current_version_id: VersionId
  created_at: IsoDateTime
  updated_at: IsoDateTime
  deleted_at: IsoDateTime | null
  v_kind: AssetKind
  v_textured: number
  v_pbr: number
  v_rigged: number
  v_animated: number
  v_quad: number
  v_lods: number
  v_collider: number
  v_postprocessed: number
  v_triangles: number | null
  v_grade: Grade | null
  v_grade_scope: string | null
  v_sample: number
  v_thumb_rev: number
  v_turntable_rev: number
  v_thumb_error: string | null
  version_count: number
}

export const ASSET_SELECT = `SELECT a.id, a.name, a.slug, a.category, a.asset_type, a.tags, a.favourite, a.origin, a.provider, a.prompt,
  a.batch_id, a.folder_id, a.current_version_id, a.created_at, a.updated_at, a.deleted_at,
  v.kind AS v_kind, v.textured AS v_textured, v.pbr AS v_pbr, v.rigged AS v_rigged, v.animated AS v_animated,
  v.quad AS v_quad, v.lods AS v_lods, v.collider AS v_collider, v.postprocessed AS v_postprocessed,
  v.triangles AS v_triangles, v.grade AS v_grade, v.grade_scope AS v_grade_scope, v.sample AS v_sample,
  v.thumb_rev AS v_thumb_rev, v.turntable_rev AS v_turntable_rev,
  v.thumb_error AS v_thumb_error,
  (SELECT COUNT(*) FROM versions c WHERE c.asset_id = a.id) AS version_count
FROM assets a JOIN versions v ON v.id = a.current_version_id`

export function thumbnailUrl(assetId: AssetId, versionId: VersionId, rev: number): string | null {
  return rev > 0 ? assetUrl(`${versionDir(assetId, versionId)}/${VERSION_FILES.thumbnail}`, rev) : null
}

export function turntableUrl(assetId: AssetId, versionId: VersionId, rev: number): string | null {
  return rev > 0 ? assetUrl(`${versionDir(assetId, versionId)}/${VERSION_FILES.turntable}`, rev) : null
}

/** Message of the last failed render, null once there is a picture. */
function thumbnailErrorOf(rev: number, error: string | null): string | null {
  return rev > 0 ? null : error
}

function gradeScopeFrom(text: string | null): GradeScope | null {
  return text === 'full' || text === 'unprocessed' || text === 'unmeasured' ? text : null
}

export function toAsset(row: AssetRow, deliveryCount: number, deliveredTo: string[] = []): Asset {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    category: row.category,
    assetType: row.asset_type,
    tags: parseJson<string[]>(row.tags, []),
    favourite: row.favourite !== 0,
    folderId: row.folder_id,
    origin: row.origin,
    provider: row.provider,
    prompt: row.prompt,
    batchId: row.batch_id,
    currentVersionId: row.current_version_id,
    versionCount: row.version_count,
    kind: row.v_kind,
    flags: {
      textured: row.v_textured !== 0,
      pbr: row.v_pbr !== 0,
      rigged: row.v_rigged !== 0,
      animated: row.v_animated !== 0,
      quad: row.v_quad !== 0,
      lods: row.v_lods !== 0,
      collider: row.v_collider !== 0,
      postprocessed: row.v_postprocessed !== 0
    },
    triangles: row.v_triangles,
    grade: row.v_grade,
    gradeScope: row.v_grade === null ? null : gradeScopeFrom(row.v_grade_scope),
    sample: row.v_sample !== 0,
    thumbnailUrl: thumbnailUrl(row.id, row.current_version_id, row.v_thumb_rev),
    turntableUrl: turntableUrl(row.id, row.current_version_id, row.v_turntable_rev),
    thumbnailFailed: thumbnailErrorOf(row.v_thumb_rev, row.v_thumb_error) !== null,
    deliveryCount,
    deliveredTo,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at
  }
}

// versions and files

export interface VersionRow {
  id: VersionId
  asset_id: AssetId
  parent_id: VersionId | null
  idx: number
  op: VersionOp
  label: string | null
  job_id: JobId | null
  provenance: string | null
  task_id: string | null
  recipe: string
  prompt: string | null
  input_image_ids: string
  preset: string | null
  model_path: string
  model_format: 'glb' | 'fbx' | 'obj'
  kind: AssetKind
  textured: number
  pbr: number
  rigged: number
  animated: number
  quad: number
  lods: number
  collider: number
  postprocessed: number
  stats: string | null
  quality: string | null
  acceptance: string | null
  pipeline: string | null
  triangles: number | null
  grade: Grade | null
  grade_scope: string | null
  sample: number
  thumb_rev: number
  thumb_error: string | null
  rig_skipped: string | null
  created_at: IsoDateTime
}

export interface FileRow {
  version_id: VersionId
  path: string
  seq: number
  role: AssetFileRole
  format: AssetFileFormat
  bytes: number
  sha256: string | null
  label: string | null
  /** Digest of a save in progress (migration 10). */
  pending_sha256?: string | null
}

function toAssetFile(row: FileRow): AssetFile {
  return { role: row.role, format: row.format, path: row.path, bytes: row.bytes, sha256: row.sha256, label: row.label }
}

export function flagsOf(row: VersionRow): AssetFlags {
  return {
    textured: row.textured !== 0,
    pbr: row.pbr !== 0,
    rigged: row.rigged !== 0,
    animated: row.animated !== 0,
    quad: row.quad !== 0,
    lods: row.lods !== 0,
    collider: row.collider !== 0,
    postprocessed: row.postprocessed !== 0
  }
}

function toVersion(row: VersionRow, files: FileRow[]): AssetVersion {
  return {
    id: row.id,
    assetId: row.asset_id,
    parentId: row.parent_id,
    index: row.idx,
    op: row.op,
    label: row.label,
    jobId: row.job_id,
    provenance: parseJson<VersionProvenance | null>(row.provenance, null),
    recipe: parseJson<VersionRecipe>(row.recipe, { kind: 'import', fileName: '' }),
    prompt: row.prompt,
    inputImageIds: parseJson<ImageId[]>(row.input_image_ids, []),
    preset: parseJson<{ selection: PresetSelection; resolved: ResolvedPreset } | null>(row.preset, null),
    files: files.map(toAssetFile),
    modelPath: row.model_path,
    modelFormat: row.model_format,
    kind: row.kind,
    flags: flagsOf(row),
    stats: parseJson<MeshStats | null>(row.stats, null),
    quality: parseJson<QualityReport | null>(row.quality, null),
    acceptance: parseJson<AcceptanceReport | null>(row.acceptance, null),
    pipeline: parseJson<PipelineManifest | null>(row.pipeline, null),
    thumbnailUrl: thumbnailUrl(row.asset_id, row.id, row.thumb_rev),
    thumbnailError: thumbnailErrorOf(row.thumb_rev, row.thumb_error),
    sample: row.sample !== 0,
    rigSkipped: parseJson<RigSkipped | null>(row.rig_skipped, null),
    createdAt: row.created_at
  }
}

export function readVersionRow(db: Db, versionId: VersionId): VersionRow | undefined {
  return db.get<VersionRow>('SELECT * FROM versions WHERE id = ?', versionId)
}

export function readFileRows(db: Db, versionId: VersionId): FileRow[] {
  return db.all<FileRow>('SELECT * FROM files WHERE version_id = ? ORDER BY seq', versionId)
}

export function readVersion(db: Db, versionId: VersionId): AssetVersion | null {
  const row = readVersionRow(db, versionId)
  return row ? toVersion(row, readFileRows(db, versionId)) : null
}

export function readVersions(db: Db, assetId: AssetId): AssetVersion[] {
  const rows = db.all<VersionRow>('SELECT * FROM versions WHERE asset_id = ? ORDER BY idx, id', assetId)
  const files = db.all<FileRow>(
    'SELECT f.* FROM files f JOIN versions v ON v.id = f.version_id WHERE v.asset_id = ? ORDER BY f.version_id, f.seq',
    assetId
  )
  const byVersion = new Map<string, FileRow[]>()
  for (const file of files) {
    const list = byVersion.get(file.version_id)
    if (list) list.push(file)
    else byVersion.set(file.version_id, [file])
  }
  return rows.map((row) => toVersion(row, byVersion.get(row.id) ?? []))
}

export function readVersionsById(db: Db, versionIds: readonly VersionId[]): Map<VersionId, AssetVersion> {
  const wanted = JSON.stringify([...new Set(versionIds)])
  const rows = db.all<VersionRow>('SELECT * FROM versions WHERE id IN (SELECT value FROM json_each(?))', wanted)
  const files = db.all<FileRow>('SELECT * FROM files WHERE version_id IN (SELECT value FROM json_each(?)) ORDER BY version_id, seq', wanted)
  const byVersion = new Map<string, FileRow[]>()
  for (const file of files) {
    const list = byVersion.get(file.version_id)
    if (list) list.push(file)
    else byVersion.set(file.version_id, [file])
  }
  return new Map(rows.map((row) => [row.id, toVersion(row, byVersion.get(row.id) ?? [])]))
}

export function readAssetRow(db: Db, assetId: AssetId): AssetRow | undefined {
  return db.get<AssetRow>(`${ASSET_SELECT} WHERE a.id = ?`, assetId)
}

export function readAssetRows(db: Db, assetIds: readonly AssetId[]): AssetRow[] {
  return db.all<AssetRow>(`${ASSET_SELECT} WHERE a.id IN (SELECT value FROM json_each(?))`, JSON.stringify([...new Set(assetIds)]))
}

// images

export interface ImageRow {
  id: ImageId
  kind: InputImageKind
  path: string
  mime: ImageMime
  width: number
  height: number
  bytes: number
  has_alpha: number
  sha256: string
  origin: string
  prep: string | null
  created_at: IsoDateTime
}

export function toInputImage(row: ImageRow): InputImage {
  return {
    id: row.id,
    kind: row.kind,
    path: row.path,
    url: assetUrl(row.path),
    mime: row.mime,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    hasAlpha: row.has_alpha !== 0,
    sha256: row.sha256,
    origin: parseJson<ImageOrigin>(row.origin, { type: 'clipboard' }),
    prep: parseJson<ImagePrepSummary | null>(row.prep, null),
    createdAt: row.created_at
  }
}
