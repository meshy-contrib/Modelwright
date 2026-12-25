// Image measurements come from the renderer worker, vision rows from the prompt director's output.
// Parameter and cost rows run the provider's `validate` and `estimateCost` over the planned chain.

import type { VersionId } from '@shared/common'
import type { AssetVersion, QualityReport } from '@shared/domain/asset'
import type { GenerateJobRequest, ModelOpJobRequest } from '@shared/domain/job'
import type { Delivery } from '@shared/domain/engine'
import type { AcceptanceGate, AcceptancePresetSource, AcceptanceReport, AcceptanceRuleId, PreflightImageFindings, PreflightReport } from '@shared/domain/preflight'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { DirectorWarning, ImageReview } from '@shared/domain/prompt'
import type { Model3dProviderId } from '@shared/domain/provider'

export interface PreflightInput {
  request: GenerateJobRequest | ModelOpJobRequest
  imageFindings: PreflightImageFindings
  /** Output of the last `prompt:direct`, null = none. `source` absent = `'llm'`. */
  director: { warnings: DirectorWarning[]; imageReviews: ImageReview[]; source?: 'llm' | 'offline' | null } | null
}

export interface AcceptanceInput {
  version: AssetVersion
  quality: QualityReport | null
  /** null: generic thresholds in `gradeAcceptance`, the version's own preset in `PreflightService.acceptance`. */
  preset: ResolvedPreset | null
  /** Absent = `version`. Assumed presets (`asset_type` / `defaults`) apply to QG-GEO-02 and QG-GEO-03 only. */
  presetSource?: AcceptancePresetSource
  /** `A` after generation, `A` + `B` after post-processing. Gate C rows are always listed. */
  gates: AcceptanceGate[]
  /** Deliveries that reached a Unity project, looked up by the service when absent. */
  deliveries?: readonly Delivery[]
  confirmed?: readonly AcceptanceRuleId[]
}

export interface PreflightService {
  /** Makes one balance call (cached 60 s), which `signal` aborts. A failed call turns PF-ACC-01 into `info`. */
  run(input: PreflightInput, signal?: AbortSignal): Promise<PreflightReport>
  assertSubmittable(request: GenerateJobRequest | ModelOpJobRequest, signal?: AbortSignal): Promise<void>
  acceptance(input: AcceptanceInput): AcceptanceReport
  /**
   * Inspects a glTF version without a quality report first and stores the result.
   * The report itself is stored only with `selection: null`.
   */
  acceptanceFor(versionId: VersionId, selection: PresetSelection | null): Promise<AcceptanceReport>
  /** Returns the regraded report. Throws `not_found`, or `validation` for a row that cannot be ticked. */
  confirmAcceptance(versionId: VersionId, checkId: AcceptanceRuleId, confirmed: boolean): Promise<AcceptanceReport>
  forgetBalance(provider: Model3dProviderId): void
}
