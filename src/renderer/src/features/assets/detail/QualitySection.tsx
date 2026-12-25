import { useState } from 'react'
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, CircleHelp, Info, TriangleAlert, Wrench } from 'lucide-react'
import type { LocalizedText, StoredText } from '@shared/common'
import type { AssetVersion, QualityIssueCode } from '@shared/domain/asset'
import { GRADE_LABELS, gradeOf } from '@shared/domain/asset'
import { usePresetLabel } from '@/features/common'
import { useText, useTranslation } from '@/i18n'
import { Badge, Section, cn } from '@/ui'
import { GradeBadge } from '../components'
import { openChecks, versionGradeScope } from './grade'

type Level = 'fail' | 'warn' | 'info'

interface Finding {
  key: string
  level: Level
  text: StoredText
  fix: LocalizedText | null
  fixed: boolean
  /** Gate C, from Unity's import receipt. Does not affect the grade. */
  unity: boolean
}

const ORDER: Record<Level, number> = { fail: 0, warn: 1, info: 2 }
const ICON: Record<Level, ReactNode> = {
  fail: <CircleAlert aria-hidden className="text-danger" />,
  warn: <TriangleAlert aria-hidden className="text-warning" />,
  info: <Info aria-hidden className="text-info" />
}

const COLLAPSED = 4

/** Mesh worker findings without an acceptance row. */
const NOT_GATED: ReadonlySet<QualityIssueCode> = new Set<QualityIssueCode>([
  'vertices.high_ratio',
  'materials.blend',
  'attributes.missing_normals',
  'texture.low_texel_density',
  'texture.uneven_texel_density',
  'bounds.implausible'
])

function findingsOf(version: AssetVersion): { findings: Finding[]; passed: number; manual: number } {
  const findings: Finding[] = []
  let passed = 0
  let manual = 0
  for (const check of version.acceptance?.checks ?? []) {
    if (check.status === 'pass') passed++
    else if (check.status === 'manual') manual++
    else if (check.status === 'fail' || check.status === 'warn') {
      findings.push({
        key: check.id,
        level: check.status === 'fail' && check.severity === 'block' ? 'fail' : 'warn',
        text: check.detail ?? check.label,
        fix: check.autoFix?.label ?? null,
        fixed: false,
        unity: check.gate === 'C'
      })
    }
  }
  const gated = version.acceptance !== null
  for (const issue of version.quality?.issues ?? []) {
    const outsideGate = issue.severity === 'info' || NOT_GATED.has(issue.code)
    if (gated && !outsideGate) continue
    findings.push({
      key: issue.code,
      level: gated ? 'info' : issue.severity === 'error' ? 'fail' : issue.severity === 'warn' ? 'warn' : 'info',
      text: issue.message,
      fix: null,
      fixed: issue.fixed,
      unity: false
    })
  }
  findings.sort((a, b) => ORDER[a.level] - ORDER[b.level])
  return { findings, passed, manual }
}

export interface QualitySectionProps {
  version: AssetVersion
  unreadable?: boolean
}

export function QualitySection({ version, unreadable = false }: QualitySectionProps) {
  const { t } = useTranslation('assets')
  const text = useText()
  const [expanded, setExpanded] = useState(false)
  const grade = gradeOf(version)
  const scope = versionGradeScope(version)
  const { findings, passed, manual } = findingsOf(version)
  const shown = expanded ? findings : findings.slice(0, COLLAPSED)
  // main sends a letter for unmeasured models too
  const unmeasured = scope === 'unmeasured'
  const unprocessed = scope === 'unprocessed'
  const open = unprocessed ? openChecks(version) : 0

  const against = version.acceptance?.judgedAgainst
  const presetLabel = usePresetLabel()
  const judged = grade === null || unmeasured || against === undefined ? null : against === null ? t('quality.against.none') : t(`quality.against.${against.source}`, { preset: presetLabel(against) })

  const unityFailed = findings.filter((finding) => finding.unity && finding.level === 'fail').length
  const unityWarned = findings.filter((finding) => finding.unity && finding.level !== 'fail').length

  return (
    <Section
      title={t('quality.title')}
      summary={grade === null ? t('quality.ungraded') : unmeasured ? t('quality.provisional') : unprocessed ? t('quality.notProcessedSummary') : text(GRADE_LABELS[grade])}
      actions={<GradeBadge grade={grade} tooltip={false} className="mr-2" />}
    >
      {grade === null ? (
        <p className="text-sm text-subtle">{t('quality.ungradedBody')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {(unmeasured || unprocessed) && (
            <p className="flex items-start gap-2 text-sm text-muted">
              <span className="flex h-[18px] shrink-0 items-center">
                {unmeasured ? <CircleHelp aria-hidden className="size-3.5 text-warning" /> : <Info aria-hidden className="size-3.5 text-info" />}
              </span>
              <span>{unmeasured ? t(unreadable ? 'quality.unreadable' : 'quality.unmeasured') : open > 0 ? t('quality.notProcessedNote', { count: open }) : t('quality.notProcessedPlain')}</span>
            </p>
          )}
          {(unityFailed > 0 || unityWarned > 0) && (
            <p className={cn('text-sm', unityFailed > 0 ? 'text-danger' : 'text-warning')}>
              {unityFailed > 0 ? t('quality.unity.failed', { count: unityFailed }) : t('quality.unity.warned', { count: unityWarned })}
            </p>
          )}
          {findings.length === 0 ? (
            !unmeasured && (
              <p className="flex items-center gap-2 text-sm text-muted">
                <CircleCheck aria-hidden className="size-4 shrink-0 text-success" />
                {t(unprocessed ? 'quality.cleanSoFar' : 'quality.clean')}
              </p>
            )
          ) : (
            <ul className="flex flex-col gap-1.5">
              {shown.map((finding) => (
                <li key={finding.key} className="flex items-start gap-2 text-sm">
                  <span className="flex h-[18px] shrink-0 items-center [&_svg]:size-3.5" role="img" aria-label={t(`quality.severity.${finding.level}`)}>
                    {ICON[finding.level]}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn('text-fg', finding.fixed && 'text-muted')} data-selectable>
                      {text(finding.text)}
                    </span>
                    {finding.unity && <span className="text-xs text-subtle">{t('quality.unity.row')}</span>}
                    {finding.fix !== null && (
                      <span className="flex items-center gap-1 pt-0.5 text-xs text-muted">
                        <Wrench aria-hidden className="size-3 shrink-0 text-accent-text" />
                        <span>{t('quality.fix', { fix: text(finding.fix) })}</span>
                      </span>
                    )}
                  </span>
                  {finding.fixed && (
                    <Badge tone="success" appearance="outline" size="sm" className="mt-px">
                      {t('quality.fixed')}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
          {findings.length > COLLAPSED && (
            <button
              type="button"
              aria-expanded={expanded}
              className="cursor-default self-start rounded-xs text-sm text-accent-text hover:underline"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t('quality.showLess') : t('quality.showAll', { count: findings.length })}
            </button>
          )}
          {(passed > 0 || manual > 0 || judged !== null) && (
            <div className="flex flex-col gap-0.5 text-xs text-subtle">
              {(passed > 0 || manual > 0) && (
                <p className="tabular-nums">
                  {[passed > 0 ? t('quality.passed', { count: passed }) : null, manual > 0 ? t('quality.manual', { count: manual }) : null].filter((part) => part !== null).join(' · ')}
                </p>
              )}
              {judged !== null && (
                <p data-selectable>
                  {judged}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
