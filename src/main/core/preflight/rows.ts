// Row builders. Group, default severity and label come from src/shared/data/checklists.ts.

import { AppFailure, appError } from '@shared/common'
import type { ImageId, LocalizedText, StoredText } from '@shared/common'
import { formatCount, PREFLIGHT_RULES } from '@shared/data/checklists'
import type { PreflightRuleRow } from '@shared/data/checklists'
import type { ViewSlot } from '@shared/domain/image'
import type {
  AutoFix,
  CheckSeverity,
  PreflightCheck,
  PreflightCheckId,
  PreflightGroup,
  PreflightRuleId,
  PreflightSkipReason,
  PreflightStatus
} from '@shared/domain/preflight'

const RULES: ReadonlyMap<PreflightRuleId, PreflightRuleRow> = new Map(PREFLIGHT_RULES.map((r) => [r.id, r]))

export function rule(id: PreflightRuleId): PreflightRuleRow {
  const row = RULES.get(id)
  if (row === undefined) throw new AppFailure(appError('internal', `Pre-flight rule ${id} is missing from the checklist table`))
  return row
}

export interface RowExtra {
  severity?: CheckSeverity
  detail?: LocalizedText | null
  value?: number | null
  imageId?: ImageId | null
  view?: ViewSlot | null
  autoFix?: AutoFix | null
}

/** Skipped with a detail = not evaluated, without = does not apply. */
function skipReasonOf(status: PreflightStatus, extra: Pick<RowExtra, 'detail'>): PreflightSkipReason | null {
  if (status !== 'skipped') return null
  return (extra.detail ?? null) !== null ? 'not_evaluated' : 'not_applicable'
}

export function ruleCheck(id: PreflightRuleId, status: PreflightStatus, extra: RowExtra = {}): PreflightCheck {
  const row = rule(id)
  return {
    id,
    group: row.group,
    severity: extra.severity ?? row.severity,
    status,
    skipReason: skipReasonOf(status, extra),
    label: row.label,
    detail: extra.detail ?? null,
    value: extra.value ?? null,
    imageId: extra.imageId ?? null,
    view: extra.view ?? null,
    autoFix: extra.autoFix ?? null
  }
}

/** Rows outside the checklist table (`img:<finding>`, `param:<code>`). */
export function customCheck(
  id: PreflightCheckId,
  group: PreflightGroup,
  severity: CheckSeverity,
  status: PreflightStatus,
  label: LocalizedText,
  extra: Omit<RowExtra, 'severity'> = {}
): PreflightCheck {
  return {
    id,
    group,
    severity,
    status,
    skipReason: skipReasonOf(status, extra),
    label,
    detail: extra.detail ?? null,
    value: extra.value ?? null,
    imageId: extra.imageId ?? null,
    view: extra.view ?? null,
    autoFix: extra.autoFix ?? null
  }
}

const SEVERITY_RANK: Record<CheckSeverity, number> = { info: 0, warn: 1, block: 2 }

export function worse(a: CheckSeverity, b: CheckSeverity): CheckSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b
}

/** Caps the weight of a vision-model opinion. */
export function lighter(a: CheckSeverity, b: CheckSeverity): CheckSeverity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b
}

const PROPER_NOUNS = /^(Unity|Modelwright|Tripo|Meshy|Hunyuan|Tencent|Quest|English|Chinese)/

/** "At least…" -> "at least…", while "FBX…", "LOD0…", "Unity…" stay. */
function continued(en: string): string {
  return /^[A-Z](?:[a-z]|\s)/.test(en) && !PROPER_NOUNS.test(en) ? en.charAt(0).toLowerCase() + en.slice(1) : en
}

/** One line separated by semicolons, without duplicates. */
export function joinTexts(texts: readonly StoredText[]): LocalizedText {
  const zh = [...new Set(texts.map((t) => t.zh))]
  const en = [...new Set(texts.map((t) => t.en))]
  const ja = [...new Set(texts.map((t) => t.ja ?? t.en))]
  return { zh: zh.join('；'), en: en.map((part, i) => (i === 0 ? part : continued(part))).join('; '), ja: ja.join('；') }
}

export function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)))
}

export function count(value: number): string {
  return formatCount(value)
}

export function amountText(value: number): string {
  return (Math.round(value * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
}
