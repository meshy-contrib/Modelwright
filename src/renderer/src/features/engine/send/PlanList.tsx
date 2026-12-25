// Step 3 of the send dialog. Assets with the same format choices share one question.

import type { ReactNode } from 'react'
import { ArrowRight, TriangleAlert } from 'lucide-react'
import type { LocalizedText, VersionId } from '@shared/common'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import type { AskDecision, DeliveryFormat, DeliveryPlan, FormatChoice, FormatDropCode, ServiceLevel, UnityProject } from '@shared/domain/engine'
import { FORMAT_OF_CHOICE } from '@shared/domain/engine'
import { gradeOf, gradeScopeOf } from '@shared/domain/asset'
import type { AssetVersion } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import { GradeBadge, SampleBadge, useGradeQualifier } from '@/features/assets/components'
import { AssetThumb, ErrorCallout, Thumb } from '@/features/common'
import type { ThumbnailFacts } from '@/features/common'
import { useText, useTranslation } from '@/i18n'
import { Badge, Button, Skeleton, Spinner } from '@/ui'
import { FormatQuestion } from '../components/FormatQuestion'
import { FormatBadge, LevelBadge } from '../components/badges'
import type { ResolvedVersion } from './resolveVersions'
import type { PlanEntry } from './usePlans'

const LEVEL_ORDER: readonly ServiceLevel[] = ['B', 'A1', 'A0']

export interface QuestionGroup {
  key: string
  decision: AskDecision
  versionIds: VersionId[]
  /** Sum, null = unknown. */
  credits: number | null
  /** null = no provider, or several */
  provider: Model3dProviderId | null
}

export function questionKey(decision: AskDecision): string {
  return `${decision.options.join(',')}|${decision.recommended}`
}

export function questionGroups(versionIds: readonly VersionId[], entries: Readonly<Record<string, PlanEntry>>): QuestionGroup[] {
  const groups = new Map<string, QuestionGroup>()
  for (const versionId of versionIds) {
    const plan = entries[versionId]?.plan
    if (plan === undefined || plan === null || plan.decision.action !== 'ask') continue
    const key = questionKey(plan.decision)
    const group = groups.get(key)
    const provider = plan.cloudConvertProvider ?? null
    if (group === undefined) groups.set(key, { key, decision: plan.decision, versionIds: [versionId], credits: plan.cloudConvertCredits, provider })
    else {
      group.versionIds.push(versionId)
      group.credits = group.credits === null || plan.cloudConvertCredits === null ? null : group.credits + plan.cloudConvertCredits
      if (group.provider !== provider) group.provider = null
    }
  }
  return [...groups.values()]
}

/** Without an asset: the folder stem of the plan ("WoodenCrate_ab12cd" → "WoodenCrate"). */
export function displayName(resolved: ResolvedVersion | undefined, targetDir: string | null | undefined, fallback: string): string {
  if (resolved !== undefined && resolved.asset !== null) return resolved.asset.name
  const stem = targetDir?.split('/').pop()?.replace(/_[0-9a-z]{6}(_\w+)?$/, '')
  return stem !== undefined && stem !== '' ? stem : fallback
}

/** Falls back to the asset's thumbnail. */
export function thumbnailOf(resolved: ResolvedVersion | undefined): ThumbnailFacts | null {
  if (resolved === undefined || resolved.version === null || resolved.asset === null) return null
  const { version, asset } = resolved
  return version.thumbnailUrl !== null || (version.thumbnailError ?? '') !== '' ? version : asset
}

export interface FormatOverride {
  format: SidecarModelFormat
  /** `picked` in the dialog, `preferred` by the project. */
  source: 'picked' | 'preferred'
  planned: SidecarModelFormat | null
  code: FormatDropCode | null
  reason: LocalizedText
}

/** null = nothing pinned, or the pin is followed. */
export function planOverride(plan: DeliveryPlan | null | undefined, picked: DeliveryFormat): FormatOverride | null {
  const dropped = plan?.decision.dropped
  if (plan === null || plan === undefined || dropped === undefined || dropped.format === 'auto') return null
  return {
    format: dropped.format,
    source: picked !== 'auto' ? 'picked' : 'preferred',
    planned: plan.decision.action === 'deliver' ? plan.decision.format : null,
    code: dropped.code ?? null,
    reason: dropped.reason
  }
}

function VersionGrade({ version }: { version: AssetVersion }) {
  const qualifier = useGradeQualifier()
  return <GradeBadge grade={gradeOf(version)} size="sm" hideUngraded qualifier={qualifier(gradeScopeOf(version.acceptance))} />
}

interface PlanRowProps {
  resolved: ResolvedVersion | undefined
  /** Set when this row sends an older version. */
  current: AssetVersion | null
  /** Set when the row was switched to the current version. */
  askedFor: AssetVersion | null
  onUseVersion: (versionId: VersionId) => void
  disabled: boolean
  entry: PlanEntry | undefined
  override: FormatOverride | null
  choice: FormatChoice | null | undefined
  onRetry: () => void
}

function PlanRow({ resolved, current, askedFor, onUseVersion, disabled, entry, override, choice, onRetry }: PlanRowProps) {
  const { t } = useTranslation('send')
  const text = useText()
  const plan = entry?.plan ?? null
  const version = resolved?.version ?? null
  const loading = entry === undefined || entry.status === 'loading'
  const name = displayName(resolved, plan?.targetDir, t('plan.unnamed'))
  const thumbnail = thumbnailOf(resolved)

  let format: ReactNode = null
  let reason: string | null = null
  if (plan !== null) {
    if (plan.decision.action === 'deliver') {
      format = <FormatBadge format={plan.decision.format} size="sm" />
      reason = text(plan.decision.reason)
    } else if (choice !== undefined && choice !== null) {
      format = <FormatBadge format={FORMAT_OF_CHOICE[choice]} size="sm" />
      reason = t(`plan.via.${choice}`)
    } else {
      format = (
        <Badge tone="warning" size="sm">
          {t('plan.needsChoice')}
        </Badge>
      )
      reason = text(plan.decision.reason)
    }
  }
  const mode = plan === null ? null : plan.redelivery ? 'update' : plan.sentBefore ? 'copy' : 'first'

  return (
    <li className="flex min-w-0 gap-3 px-3 py-2.5">
      {thumbnail !== null ? <AssetThumb asset={thumbnail} size={40} /> : <Thumb src={null} size={40} />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          {resolved === undefined && plan === null ? (
            <Skeleton className="h-4 w-32" />
          ) : (
            <span className="min-w-0 truncate text-base text-fg" title={name}>
              {name}
            </span>
          )}
          {version !== null && resolved !== undefined && resolved.asset !== null && (resolved.asset.versionCount > 1 || current !== null || askedFor !== null) && (
            <span className="shrink-0 text-xs text-subtle tabular-nums">
              v{version.index}
            </span>
          )}
          {version !== null && <VersionGrade version={version} />}
          {version !== null && version.sample === true && <SampleBadge />}
          <span className="flex-1" />
          {loading && <Spinner size="sm" className="text-subtle" />}
          {format}
          {plan !== null && <LevelBadge level={plan.serviceLevel} size="sm" />}
        </div>
        {plan !== null && (
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <ArrowRight aria-hidden className="size-3.5 shrink-0 text-subtle" />
            <span className="min-w-0 truncate font-mono" title={plan.targetDir} data-selectable>
              {plan.targetDir}
            </span>
            {mode !== null && (
              <Badge size="sm" appearance="outline" tone={mode === 'update' ? 'info' : 'neutral'}>
                {t(`plan.mode.${mode}`)}
              </Badge>
            )}
          </p>
        )}
        {version !== null && current !== null && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-warning">
            <span className="flex min-w-0 items-start gap-1.5">
              <TriangleAlert aria-hidden className="mt-[3px] size-3 shrink-0" />
              <span className="min-w-0">
                {gradeOf(current) !== null
                  ? t('plan.version.notCurrentGraded', { version: version.index, current: current.index, grade: gradeOf(current) })
                  : t('plan.version.notCurrent', { version: version.index, current: current.index })}
              </span>
            </span>
            <Button size="sm" variant="outline" className="h-6 px-2 text-xs" aria-disabled={disabled || undefined} onClick={() => !disabled && onUseVersion(current.id)}>
              {t('plan.version.sendCurrent', { version: current.index })}
            </Button>
          </div>
        )}
        {version !== null && current === null && askedFor !== null && (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted">
            <span className="min-w-0">{t('plan.version.switched', { version: version.index, asked: askedFor.index })}</span>
            <button
              type="button"
              className="cursor-default rounded-xs text-sm text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
              aria-disabled={disabled || undefined}
              onClick={() => !disabled && onUseVersion(askedFor.id)}
            >
              {t('plan.version.sendAsked', { version: askedFor.index })}
            </button>
          </p>
        )}
        {override !== null && (
          <p className="flex items-start gap-1.5 text-sm text-warning">
            <TriangleAlert aria-hidden className="mt-[3px] size-3 shrink-0" />
            <span className="min-w-0">
              {override.code !== null
                ? t(`plan.override.${override.source}`, { format: override.format.toUpperCase(), why: t(`plan.override.why.${override.code}`) })
                : text(override.reason)}
            </span>
          </p>
        )}
        {reason !== null && reason !== '' && <p className="text-sm text-subtle">{reason}</p>}
        {plan !== null && plan.warnings.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {plan.warnings.map((warning, index) => (
              <li key={index} className="flex items-start gap-1.5 text-sm text-warning">
                <TriangleAlert aria-hidden className="mt-[3px] size-3 shrink-0" />
                <span className="min-w-0">{text(warning)}</span>
              </li>
            ))}
          </ul>
        )}
        {entry?.status === 'error' && entry.error !== null && <ErrorCallout compact error={entry.error} title={t('plan.failed')} onRetry={onRetry} />}
        {entry === undefined && resolved !== undefined && <Skeleton className="h-3.5 w-64" />}
      </div>
    </li>
  )
}

export interface PlanListProps {
  versionIds: readonly VersionId[]
  resolved: Record<string, ResolvedVersion> | undefined
  askedFor: Readonly<Record<string, VersionId>>
  onUseVersion: (sent: VersionId, instead: VersionId) => void
  entries: Readonly<Record<string, PlanEntry>>
  groups: readonly QuestionGroup[]
  /** By question group key. */
  choices: Readonly<Record<string, FormatChoice | null>>
  onChoice: (groupKey: string, choice: FormatChoice) => void
  remember: Readonly<Record<string, boolean>>
  onRemember: (groupKey: string, remember: boolean) => void
  project: UnityProject
  /** 自动 = the project's preference decides */
  pickedFormat: DeliveryFormat
  connected: boolean
  placeInScene: boolean
  disabled?: boolean
  onRetry: () => void
}

export function PlanList({
  versionIds,
  resolved,
  askedFor,
  onUseVersion,
  entries,
  groups,
  choices,
  onChoice,
  remember,
  onRemember,
  project,
  pickedFormat,
  connected,
  placeInScene,
  disabled = false,
  onRetry
}: PlanListProps) {
  const { t } = useTranslation('send')
  const text = useText()
  const groupOf = (versionId: VersionId): QuestionGroup | undefined => groups.find((group) => group.versionIds.includes(versionId))
  const levels = LEVEL_ORDER.filter((level) => versionIds.some((versionId) => entries[versionId]?.plan?.serviceLevel === level))

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul className="flex min-w-0 flex-col divide-y divide-line rounded-md border border-line bg-raised">
        {versionIds.map((versionId) => {
          const group = groupOf(versionId)
          const row = resolved?.[versionId]
          const currentId = row !== undefined && row.asset !== null && row.asset.currentVersionId !== versionId ? row.asset.currentVersionId : null
          const asked = askedFor[versionId]
          return (
            <PlanRow
              key={versionId}
              resolved={resolved === undefined ? undefined : (row ?? { versionId, asset: null, version: null })}
              current={currentId !== null ? (resolved?.[currentId]?.version ?? null) : null}
              askedFor={asked !== undefined ? (resolved?.[asked]?.version ?? null) : null}
              onUseVersion={(instead) => onUseVersion(versionId, instead)}
              disabled={disabled}
              entry={entries[versionId]}
              override={planOverride(entries[versionId]?.plan, pickedFormat)}
              choice={group === undefined ? undefined : (choices[group.key] ?? null)}
              onRetry={onRetry}
            />
          )
        })}
      </ul>

      {levels.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {levels.map((level) => (
            <li key={level} className="flex items-start gap-2 text-sm text-muted">
              <LevelBadge level={level} size="sm" explain={false} className="mt-px" />
              <span className="min-w-0">{t(level === 'B' ? (placeInScene ? 'plan.level.B' : 'plan.level.BNoPlace') : level === 'A1' ? 'plan.level.A1' : 'plan.level.A0')}</span>
            </li>
          ))}
        </ul>
      )}

      {groups.map((group) => {
        const names = group.versionIds.map((versionId) => displayName(resolved?.[versionId], entries[versionId]?.plan?.targetDir, t('plan.unnamed')))
        return (
          <section key={group.key} className="flex min-w-0 flex-col gap-2.5 rounded-md border border-warning/35 bg-warning/5 px-3 py-3">
            <div className="flex flex-col gap-0.5">
              <h4 className="text-base font-semibold text-fg">{text(group.decision.reason)}</h4>
              <p className="text-sm text-muted">
                {versionIds.length === 1
                  ? t('plan.questionOnly')
                  : group.versionIds.length === 1
                    ? t('plan.questionForOne', { name: names[0] ?? '' })
                    : t('plan.questionFor', { count: group.versionIds.length, names: [...names.slice(0, 3), ...(names.length > 3 ? ['…'] : [])].join(t('plan.nameSeparator')) })}
              </p>
            </div>
            <FormatQuestion
              hideReason
              decision={group.decision}
              value={choices[group.key] ?? null}
              onValueChange={(choice) => onChoice(group.key, choice)}
              project={project}
              connected={connected}
              convertCredits={group.credits}
              convertProvider={group.provider}
              remember={remember[group.key] ?? false}
              onRememberChange={(next) => onRemember(group.key, next)}
              disabled={disabled}
            />
          </section>
        )
      })}
    </div>
  )
}
