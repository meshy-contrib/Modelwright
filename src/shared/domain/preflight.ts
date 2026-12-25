// Pre-flight checklist (before spending credits) and acceptance checklist (after generation and post-processing).
// The vision and prompt rows come from the prompt director's output and are `skipped` without it.

import type { DeliveryId, ImageId, IsoDateTime, LocalizedText, VersionId } from '../common'
import type { Grade } from './asset'
import type { ImageAutofixId, ImageFinding, ImageFindingId, ViewSlot } from './image'
import type { GenerateJobRequest, ModelOpJobRequest } from './job'
import type { PostProcessOverrides } from './postprocess'
import type { AssetTypeId, PlatformId, StyleId } from './preset'
import type { Balance, CostEstimate } from './provider'

// pre-flight

/** `block` stops submission, `warn` needs one confirmation, `info` is display only. */
export type CheckSeverity = 'block' | 'warn' | 'info'

export type PreflightGroup = 'image' | 'prompt' | 'preset' | 'params' | 'cost' | 'account' | 'engine'

export type PreflightRuleId =
  | 'PF-IMG-01' // resolution: shortest side ≥ 512 (1024+ recommended)
  | 'PF-IMG-02' // format and size within the provider's limits
  | 'PF-IMG-03' // exactly one subject
  | 'PF-IMG-04' // subject fully visible, not touching the border
  | 'PF-IMG-05' // background removed or plain
  | 'PF-IMG-06' // subject size (60–85 % of the frame recommended)
  | 'PF-IMG-07' // front or 3/4 view, low perspective distortion (vision LLM)
  | 'PF-IMG-08' // even lighting
  | 'PF-IMG-09' // no dominant transparent / mirror materials (vision LLM)
  | 'PF-IMG-10' // no very thin structures
  | 'PF-IMG-11' // no legible text or logos (vision LLM)
  | 'PF-IMG-12' // rigged characters: A or T pose (vision LLM)
  | 'PF-IMG-13' // multi-view: order, same object, style and scale
  | 'PF-TXT-01' // prompt length within the provider's limit
  | 'PF-TXT-02' // one object, not a scene; no emoji
  | 'PF-TXT-03' // style and asset-type fragments appended
  | 'PF-CFG-01' // asset type, platform and style selected
  | 'PF-CFG-02' // triangle target within the model's range, else local decimation
  | 'PF-CFG-03' // valid parameter combination (provider rules, with auto-fixes)
  | 'PF-CFG-04' // real-world size set and in range for the type
  | 'PF-CFG-05' // ASCII engine name valid, delivery path within the limit in Settings
  | 'PF-CFG-06' // model version pinned
  | 'PF-ACC-01' // key valid, balance sufficient
  | 'PF-ACC-02' // concurrency and queue
  | 'PF-ACC-03' // estimated cost confirmed
  | 'PF-ACC-04' // permission for likenesses, third-party IP and brand marks (user confirms)
  | 'PF-ACC-05' // Unity project linked, plugin online, pipeline detected

export type PreflightCheckId = PreflightRuleId | `img:${ImageFindingId}` | `param:${string}`

export type PreflightStatus = 'pass' | 'fail' | 'skipped'

/** `not_evaluated` = no AI review, balance API or price data to judge it with. */
export type PreflightSkipReason = 'not_applicable' | 'not_evaluated'

export type AutoFix =
  | { kind: 'image'; fix: ImageAutofixId; imageId: ImageId | null; label: LocalizedText }
  /** Already in `PreflightReport.fixedRequest`. */
  | { kind: 'param'; label: LocalizedText }
  | { kind: 'postprocess'; label: LocalizedText; overrides: Partial<PostProcessOverrides> }
  | {
      kind: 'navigate'
      label: LocalizedText
      target: 'settings.keys' | 'engine' | 'imageprep' | 'preset' | 'top_up'
      url: string | null
    }
  | { kind: 'acknowledge'; label: LocalizedText }

export interface PreflightCheck {
  id: PreflightCheckId
  group: PreflightGroup
  severity: CheckSeverity
  status: PreflightStatus
  skipReason?: PreflightSkipReason | null
  label: LocalizedText
  detail: LocalizedText | null
  value: number | null
  imageId: ImageId | null
  view: ViewSlot | null
  autoFix: AutoFix | null
}

export interface PreflightAcks {
  costAmount: number | null
  /** PF-ACC-04 for this job; `contentRightsAcknowledged` in the settings covers it unless `ip_risk` was reported. */
  contentRights: boolean
}

export interface PreflightReport {
  createdAt: IsoDateTime
  checks: PreflightCheck[]
  /** Failing rows that block. A provider rule that restates a checklist rule is folded into that row. */
  blocking: number
  cost: CostEstimate | null
  balance: Balance | null
  balanceAfter: number | null
  fixedRequest: GenerateJobRequest | ModelOpJobRequest
}

export type PreflightImageFindings = ImageFinding[]

// acceptance (quality gate)

/** `A` after generation, `B` after local post-processing, `C` inside Unity, from the plugin's receipt. */
export type AcceptanceGate = 'A' | 'B' | 'C'

export type AcceptanceRuleId =
  | 'QG-GEO-01'
  | 'QG-GEO-02'
  | 'QG-GEO-03'
  | 'QG-GEO-04'
  | 'QG-GEO-05'
  | 'QG-GEO-06'
  | 'QG-GEO-07'
  | 'QG-GEO-08'
  | 'QG-GEO-09'
  | 'QG-XF-01'
  | 'QG-XF-02'
  | 'QG-XF-03'
  | 'QG-XF-04'
  | 'QG-XF-05'
  | 'QG-TEX-01'
  | 'QG-TEX-02'
  | 'QG-TEX-03'
  | 'QG-TEX-04'
  | 'QG-TEX-05'
  | 'QG-TEX-06'
  | 'QG-TEX-07'
  | 'QG-RIG-01'
  | 'QG-RIG-02'
  | 'QG-RIG-03'
  | 'QG-RIG-04'
  | 'QG-LOD-01'
  | 'QG-COL-01'
  | 'QG-FILE-01'
  | 'QG-FILE-02'
  | 'QG-FILE-03'
  | 'QG-VIS-01'
  | 'QG-U-01'
  | 'QG-U-02'
  | 'QG-U-03'
  | 'QG-U-04'
  | 'QG-U-05'

export type AcceptanceStatus = 'pass' | 'warn' | 'fail' | 'manual' | 'skipped'

/** `asset_type` and `defaults` are assumed for imports: from the asset's type, else the default selection. */
export type AcceptancePresetSource = 'version' | 'what_if' | 'asset_type' | 'defaults'

export interface AcceptanceCheck {
  id: AcceptanceRuleId
  gate: AcceptanceGate
  severity: CheckSeverity
  status: AcceptanceStatus
  label: LocalizedText
  detail: LocalizedText | null
  value: number | string | null
  limit: number | string | null
  /** Overrides of a post-processing run that would fix the row, `{}` = the preset as it is. */
  autoFix: { label: LocalizedText; overrides: Partial<PostProcessOverrides> } | null
  waitsFor?: 'delivery' | null
  /** Row settled by eye: false = open, true = ticked (`pass`). null = judged by measurement. */
  confirmed?: boolean | null
}

/**
 * Import the gate C rows refer to.
 *  - `not_delivered`: not sent to a project yet
 *  - `importing`: files written, a live editor has not answered yet
 *  - `delivered`: files written, no receipt to expect, rows are checked by eye in Unity
 *  - `receipt`: judged from the latest receipt. With `inspected: false` (older plugin) only the size is judged.
 */
export interface AcceptanceUnity {
  state: 'not_delivered' | 'importing' | 'delivered' | 'receipt'
  deliveryId: DeliveryId | null
  projectName: string | null
  at: IsoDateTime | null
  inspected: boolean
}

/**
 * Size, pivot, grid, LOD and collider rows need the pipeline manifest, the report is `provisional` without it.
 * An import without a preset is judged against an assumed one, for mesh size only (QG-GEO-02 / -03).
 * Gate C does not change `grade`.
 */
export interface AcceptanceReport {
  versionId: VersionId
  grade: Grade
  checks: AcceptanceCheck[]
  gates: AcceptanceGate[]
  /** Not measured yet, or manifest rows still open. false for measured FBX / OBJ, which have no local pipeline. */
  provisional?: boolean
  /** `A` once measured, `B` once the manifest rows were judged or do not apply. */
  gatesJudged?: AcceptanceGate[]
  judgedAgainst?: { assetType: AssetTypeId; platform: PlatformId; style: StyleId; source: AcceptancePresetSource } | null
  unity?: AcceptanceUnity
  confirmed?: AcceptanceRuleId[]
  createdAt: IsoDateTime
}
