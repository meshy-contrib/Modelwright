import { ACCEPTANCE_MANIFEST_RULES } from '@shared/data/checklists'
import { gradeScopeOf } from '@shared/domain/asset'
import type { AssetVersion, GradeScope } from '@shared/domain/asset'
import type { AcceptanceRuleId } from '@shared/domain/preflight'

/** `gradeScopeOf` of the report. Reports of older versions do not name the judged gates, there the measurements decide. */
export function versionGradeScope(version: AssetVersion): GradeScope | null {
  const { acceptance: report, stats, quality, pipeline } = version
  if (report !== null && report.gatesJudged === undefined && stats === null && quality === null && pipeline === null) return 'unmeasured'
  return gradeScopeOf(report)
}

const MANIFEST_RULES: ReadonlySet<AcceptanceRuleId> = new Set(ACCEPTANCE_MANIFEST_RULES)

export function openChecks(version: AssetVersion): number {
  return (version.acceptance?.checks ?? []).filter((check) => check.status === 'skipped' && MANIFEST_RULES.has(check.id)).length
}
