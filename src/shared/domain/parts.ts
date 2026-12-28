// 拆件建模: verdict on what to split, sheets per part with checks, then models per part, assembly and rig.

import type { AssetId, ImageId, JobId, LocalizedText, PlanId, StoredText, VersionId } from '../common'
import type { ViewSlot } from './image'
import type { AssetTypeId, StyleId } from './preset'

// parts

export type PartRole = 'head' | 'hair' | 'body' | 'outer' | 'shoes' | 'accessory' | 'movable'

export type PartId = string

export interface PartSpec {
  id: PartId
  role: PartRole
  label: LocalizedText
  draw: LocalizedText
  /** Share of the tier's triangle ceiling. */
  faceShare: number
  maxShells: number
  /** Parts it may sit inside or around, exempt from the interpenetration check. */
  nests: PartId[]
}

export type PartOrigin = 'template' | 'user' | 'analysis'

// gate one: occlusion verdict

export type PartsRoute = 'whole' | 'parts'

export type OcclusionReasonCode =
  | 'hair_over_face' // bangs or hair hide part of the face, visible when the head turns
  | 'loose_garment' // skirt, cape, coat: legs and body show when walking
  | 'separable_accessory' // weapon, wings, tail, hat: moves or swaps on its own
  | 'static_asset' // props, buildings: nothing is hidden by motion
  | 'nothing_to_split' // tight body, nothing occluded
  | 'user'

export interface OcclusionReason {
  code: OcclusionReasonCode
  text: LocalizedText
}

export interface OcclusionVerdict {
  route: PartsRoute
  reasons: OcclusionReason[]
}

// checks

/** C1–C6 image checks on a part sheet, G1–G7 geometry checks on a generated part. */
export type CheckId =
  | 'C1_views' // four views, order known
  | 'C2_height' // four views the same height
  | 'C3_silhouette' // inside the whole-body silhouette, right size
  | 'C4_part' // the part's own completeness rule
  | 'C5_clean' // plain background, no stray pieces
  | 'C6_style' // palette close to the reference
  | 'G1_closed' // no open edges
  | 'G2_shells' // one shell (or the part's allowance)
  | 'G3_faces' // within the part's budget
  | 'G4_proportion' // bounding box matches the sheet
  | 'G5_relief' // painted lines did not become relief
  | 'G6_backface' // nothing carved or painted on the back of a head
  | 'G7_waves' // the skull surface has no ripples

export type CheckLevel = 'pass' | 'warn' | 'fail'

export interface CheckResult {
  id: CheckId
  level: CheckLevel
  value: number | null
  text: StoredText
}

// sheets

/** `geometry` fixes the shape, `texture` carries the paint. */
export type SheetKind = 'geometry' | 'texture'

/** What C1 reads a profile's direction from: jaw and nose, toes, or prompt order (figure 2 left, 4 right). */
export type ProfileRule = 'head' | 'feet' | 'none'

export interface PartSheetCheckOptions {
  symmetricSides: boolean
  profileRule: ProfileRule
  /** C4: geometry sheet of a head, line work on it becomes relief. */
  blankFace: boolean
  noSkin?: boolean
  profileWidthMax?: number | null
  /** Replace the contour line with the colour behind it. */
  stripOutline?: boolean
}

export type SheetStatus =
  | 'pending'
  | 'drawing'
  | 'checking'
  | 'review'
  | 'approved'
  | 'redo'
  | 'failed'

/** Drawing in progress, stored before the request `parts:<plan>:<part>:<kind>:<attempt>` is sent. */
export interface SheetTrial {
  attempt: number
  imageId: ImageId | null
}

export interface SheetResult {
  status: SheetStatus
  imageId: ImageId | null
  views: Partial<Record<ViewSlot, ImageId>> | null
  checks: CheckResult[]
}

export interface PartSheet {
  kind: SheetKind
  /** `drawing` and `checking` occur only in older plans, `normalizeSheet` reads them as interrupted. */
  status: SheetStatus
  /** Highest attempt, 1 = first drawing. Part of the request ids, so numbers are not reused. */
  attempt: number
  imageId: ImageId | null
  views: Partial<Record<ViewSlot, ImageId>> | null
  checks: CheckResult[]
  note: string | null
  trial?: SheetTrial | null
  previous?: SheetResult | null
}

// models

export type PartModelStatus = 'pending' | 'generating' | 'checking' | 'ready' | 'failed'

export interface PartGeometryReport {
  triangles: number
  openEdges: number
  shells: number
  checks: CheckResult[]
}

/** 模具: a part filed for reuse. */
export interface PartMould {
  /** `original` = from the app's generic mannequin prompt, `derived` = from a third-party sheet under its license. */
  tier: 'original' | 'derived'
  license: string
}

export interface PartModel {
  status: PartModelStatus
  jobId: JobId | null
  assetId: AssetId | null
  versionId: VersionId | null
  geometry: PartGeometryReport | null
  mould?: PartMould | null
  /** Model before a regeneration, restored when that job fails or is cancelled. */
  previous?: PartModelResult | null
}

export type PartModelResult = Pick<PartModel, 'jobId' | 'assetId' | 'versionId' | 'geometry' | 'mould'>

// plan

/** The three gates are where the user confirms before the flow goes on. */
export type PartsGate =
  | 'plan' // gate one: whole or in parts, and which parts
  | 'sheets'
  | 'sheets_review' // gate two: look at the sheets
  | 'models'
  | 'assembly_review' // gate three: assembled model in the viewport
  | 'done'

export interface PartEntry {
  spec: PartSpec
  origin: PartOrigin
  enabled: boolean
  sheets: { geometry: PartSheet; texture: PartSheet }
  model: PartModel
  /** The user checked which way this model version faces. */
  orientation?: { versionId: VersionId } | null
}

/** Submitted jobs and their outcome. */
export interface PartsLogEntry {
  /** `part_submitted`, `part_generated`, `part_failed`, `part_from_library`, `assembled`, `assembly_settled` */
  event: string
  partId: PartId | null
  data: Record<string, number | string | boolean | null>
}

/** Confirmed placement in the whole-body frame. A later model of the part is fitted into `slot`. */
export interface PartPlacementRecord {
  versionId: VersionId
  scale: number
  translation: [number, number, number]
  /** Degrees, see shared/mesh/partRotation.ts. */
  yaw: number
  pitch: number
  roll: number
  /** The same rotation as a glTF quaternion (x, y, z, w), used for replays; absent in older records. */
  rotation?: [number, number, number, number] | null
  sha256?: string | null
  slot: { min: [number, number, number]; max: [number, number, number] }
}

/** Layout of 「按当前摆放重新组装」, becomes `layout` when its import job succeeds. */
export interface PendingLayout {
  jobId: JobId
  /** `replay` = 按确认的摆放重新生成 from the same sources, keeps `confirmedAt`. Absent = confirm. */
  kind?: 'confirm' | 'replay'
  layout: PartsLayout
  status: 'importing' | 'failed'
  error: string | null
}

export interface PartsLayout {
  confirmedAt: string
  baseVersionId: VersionId
  assembledVersionId: VersionId | null
  baseSha256?: string | null
  /** ASSEMBLY_FRAME of shared/mesh/assemblyHolders.ts; absent in older layouts. */
  frame?: number | null
  parts: Record<PartId, PartPlacementRecord>
}

/** Shares of the head model's bounds: `bottom` / `top` along the height, `halfWidth` from the middle. */
export interface FaceRegion {
  bottom: number
  top: number
  halfWidth: number
  headVersionId?: VersionId | null
}

export interface PartsPlan {
  schema: 1
  id: PlanId
  assetId: AssetId
  assetType: AssetTypeId
  style: StyleId
  /** Whole-body sheet, else known views, else `subjectImageId`, a single picture whose view is unknown. */
  source: { sheetImageId: ImageId | null; views: Partial<Record<ViewSlot, ImageId>>; subjectImageId?: ImageId | null }
  baseVersionId: VersionId | null
  verdict: OcclusionVerdict
  parts: PartEntry[]
  /** Not read any more, plans of older versions carry it. */
  gate: PartsGate
  assembledVersionId: VersionId | null
  layout?: PartsLayout | null
  pendingLayout?: PendingLayout | null
  faceRegion?: FaceRegion | null
  createdAt: string
  updatedAt: string
  log: PartsLogEntry[]
}

function newPartSheet(kind: SheetKind): PartSheet {
  return { kind, status: 'pending', attempt: 0, imageId: null, views: null, checks: [], note: null }
}

export function newPartEntry(spec: PartSpec, origin: PartOrigin = 'template'): PartEntry {
  return {
    spec,
    origin,
    enabled: true,
    sheets: { geometry: newPartSheet('geometry'), texture: newPartSheet('texture') },
    model: { status: 'pending', jobId: null, assetId: null, versionId: null, geometry: null }
  }
}

export function newPartsPlan(input: {
  id: PlanId
  assetId: AssetId
  assetType: AssetTypeId
  style: StyleId
  source: PartsPlan['source']
  baseVersionId: VersionId | null
  verdict: OcclusionVerdict
  parts: PartEntry[]
  now: string
}): PartsPlan {
  return {
    schema: 1,
    id: input.id,
    assetId: input.assetId,
    assetType: input.assetType,
    style: input.style,
    source: input.source,
    baseVersionId: input.baseVersionId,
    verdict: input.verdict,
    parts: input.parts,
    gate: 'plan',
    assembledVersionId: null,
    createdAt: input.now,
    updatedAt: input.now,
    log: []
  }
}

export function worstLevel(results: readonly CheckResult[]): CheckLevel {
  let worst: CheckLevel = 'pass'
  for (const r of results) {
    if (r.level === 'fail') return 'fail'
    if (r.level === 'warn') worst = 'warn'
  }
  return worst
}
