// The checklist from `preflight:run`. Block rows stop the button.

import { useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ChevronDown, CircleAlert, CircleCheck, CircleDashed, CircleHelp, Info, RefreshCw, TriangleAlert, Wand2 } from 'lucide-react'
import { IMAGE_FINDING_RULE, PREFLIGHT_GROUPS } from '@shared/data/checklists'
import type { ImageFinding } from '@shared/domain/image'
import type { PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import { CostMoney, ErrorCallout } from '@/features/common'
import { blockingChecks } from '@/features/flows'
import { findingKey, fixOf, isWorkerFix, useFixLabel } from '@/features/imageprep'
import type { PrepFixId } from '@/features/imageprep'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { enginePath, settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useBalance, useProvidersStore } from '@/stores'
import { Badge, Button, Checkbox, IconButton, Section, Spinner, cn } from '@/ui'
import { TextLink, usePlanContext } from '../context'
import { editEntry, fixEntry, targetOfImage } from '../intake'
import { useDraft } from '../store'
import type { Plan } from '../usePlan'

const STATEMENT_ROWS: readonly string[] = ['PF-ACC-03', 'PF-ACC-04']

interface PreflightCounts {
  blocking: PreflightCheck[]
  warnings: PreflightCheck[]
  needCost: boolean
  needRights: boolean
}

const TARGET_MISSING = 'param:target_missing'

export function countsOf(report: PreflightReport | null): PreflightCounts {
  const failing = report?.checks.filter((check) => check.status === 'fail') ?? []
  return {
    blocking: report === null ? [] : blockingChecks(report),
    warnings: failing.filter((check) => check.severity === 'warn' && !STATEMENT_ROWS.includes(check.id)),
    needCost: failing.some((check) => check.id === 'PF-ACC-03'),
    needRights: failing.some((check) => check.id === 'PF-ACC-04')
  }
}

function findingsOfRow(check: PreflightCheck, findings: readonly ImageFinding[]): ImageFinding[] {
  return findings.filter((finding) => {
    const row = IMAGE_FINDING_RULE[finding.id]
    const matches = row !== null ? row === check.id : check.id === `img:${finding.id}`
    return matches && (check.imageId === null || finding.imageId === null || finding.imageId === check.imageId)
  })
}

function StatusIcon({ check }: { check: PreflightCheck }) {
  if (check.status === 'skipped') return <CircleDashed aria-hidden className="size-4 text-subtle" />
  if (check.status === 'pass') return <CircleCheck aria-hidden className="size-4 text-success" />
  if (check.severity === 'block') return <CircleAlert aria-hidden className="size-4 text-danger" />
  if (check.severity === 'warn') return <TriangleAlert aria-hidden className="size-4 text-warning" />
  return <Info aria-hidden className="size-4 text-info" />
}

/** Counts code points, like main. */
function clampChars(value: string, max: number): string {
  const chars = [...value]
  return chars.length <= max ? value : chars.slice(0, max).join('').trimEnd()
}

/** Rows that were not judged, as one line. */
function Folded({ title, note, rows, action }: { title: string; note: string | null; rows: PreflightCheck[]; action?: ReactNode }) {
  const text = useText()
  const [open, setOpen] = useState(false)
  return (
    <li className="flex flex-col">
      <div className="flex items-start gap-2 py-1">
        <span className="flex h-5 shrink-0 items-center">
          <CircleDashed aria-hidden className="size-4 text-subtle" />
        </span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="group/fold flex min-w-0 flex-1 cursor-default flex-col rounded-xs text-left">
          <span className="flex items-center gap-1 text-sm text-subtle group-hover/fold:text-fg">
            <span className="min-w-0">{title}</span>
            <ChevronDown aria-hidden className={cn('size-3.5 shrink-0 transition-transform', !open && '-rotate-90')} />
          </span>
          {note !== null && <span className="text-xs text-subtle">{note}</span>}
        </button>
        {action}
      </div>
      {open && (
        <ul className="mb-1 ml-6 flex list-disc flex-col gap-0.5 pl-3.5 text-xs text-subtle marker:text-line-strong">
          {rows.map((check, index) => (
            <li key={`${check.id}-${index}`}>
              {text(check.label)}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function Row({ check, plan, brief = false }: { check: PreflightCheck; plan: Plan; brief?: boolean }) {
  const { t } = useTranslation('generate')
  const prep = useTranslation('imageprep').t
  const text = useText()
  const navigate = useNavigate()
  const fixLabel = useFixLabel()
  const draft = useDraft()
  const [fixing, setFixing] = useState(false)
  const failing = check.status === 'fail'
  const fix = check.autoFix

  const image = check.group === 'image' && failing ? targetOfImage(check.imageId, check.view) : null
  const rowFindings = image !== null ? findingsOfRow(check, image.entry.findings) : []
  const upscaled = image?.entry.prepared.prep?.options.frame.allowUpscale ?? false
  let imageFix: PrepFixId | null = null
  for (const finding of rowFindings) {
    imageFix = fixOf(finding, { upscaled })
    if (imageFix !== null) break
  }
  // set-level findings carry their fix in the row
  if (imageFix === null && image !== null && fix !== null && fix.kind === 'image' && isWorkerFix(fix.fix)) imageFix = fix.fix
  if (imageFix === 'split-sheet' && plan.viewSlots.length === 0) imageFix = null
  const lead = rowFindings[0]

  const runImageFix = (which: PrepFixId): void => {
    if (image === null) return
    setFixing(true)
    fixEntry(image.target, which, plan.provider)
      .catch((thrown: unknown) => presentError(thrown, { title: t('preflight.fixFailed') }))
      .finally(() => setFixing(false))
  }

  const actions: ReactNode[] = []
  if (failing && image !== null) {
    if (imageFix !== null) {
      const which = imageFix
      actions.push(
        <Button key="image-fix" size="sm" variant="secondary" leadingIcon={<Wand2 aria-hidden />} loading={fixing} disabled={draft.work !== null && !fixing} onClick={() => runImageFix(which)}>
          {fixLabel(which)}
        </Button>
      )
    }
    actions.push(
      <TextLink key="editor" className="text-sm" onClick={() => void editEntry(image.target, plan.provider).catch((thrown: unknown) => presentError(thrown))}>
        {t('preflight.openEditor')}
      </TextLink>
    )
  } else if (failing && fix !== null) {
    if (fix.kind === 'postprocess') {
      actions.push(
        <Button
          key="postprocess"
          size="sm"
          variant="secondary"
          leadingIcon={<Wand2 aria-hidden />}
          onClick={() => draft.setOneClick({ postprocess: true }, plan.settings.defaults.oneClick)}
        >
          {text(fix.label)}
        </Button>
      )
    } else if (fix.kind === 'navigate' && fix.target !== 'imageprep') {
      const go = (): void => {
        if (fix.target === 'settings.keys') void navigate(settingsPath('providers', plan.provider))
        else if (fix.target === 'engine') void navigate(enginePath({ projectPath: plan.deliverTo }))
        else if (fix.target === 'preset') {
          draft.setOpen('preset', true)
          requestAnimationFrame(() => document.querySelector('[data-step="preset"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
        } else if (fix.url !== null) void invoke('app:openExternal', { url: fix.url }).catch((thrown: unknown) => presentError(thrown))
      }
      actions.push(
        <TextLink key="navigate" className="text-sm" onClick={go}>
          {text(fix.label)}
        </TextLink>
      )
    }
  }
  if (failing && check.id === TARGET_MISSING) {
    actions.push(
      <Button key="new-asset" size="sm" variant="secondary" leadingIcon={<Wand2 aria-hidden />} onClick={() => draft.patch({ toCurrentAsset: false })}>
        {t('preflight.newAsset')}
      </Button>
    )
  }
  if (failing && draft.mode === 'text') {
    const limit = plan.catalog.prompt.maxChars
    const negativeLimit = plan.catalog.prompt.negativeMaxChars
    const tooLong = [...draft.prompt.trim()].length > limit || (negativeLimit !== null && [...draft.negativePrompt.trim()].length > negativeLimit)
    if (check.id === 'PF-TXT-01' && tooLong) {
      actions.push(
        <Button
          key="clamp"
          size="sm"
          variant="secondary"
          leadingIcon={<Wand2 aria-hidden />}
          onClick={() =>
            draft.patch({
              prompt: clampChars(draft.prompt.trim(), limit),
              ...(negativeLimit !== null ? { negativePrompt: clampChars(draft.negativePrompt.trim(), negativeLimit) } : {})
            })
          }
        >
          {t('preflight.clampPrompt', { max: limit })}
        </Button>
      )
    }
    const style = plan.tables.styles.find((row) => row.id === plan.selection.style)
    if (check.id === 'PF-TXT-03' && style !== undefined && draft.prompt.trim().length > 0) {
      // cut the prompt if needed to fit the style words
      const suffix = `, ${style.promptEn}`
      const room = Math.max(0, limit - [...suffix].length)
      actions.push(
        <TextLink key="style" className="text-sm" onClick={() => draft.patch({ prompt: `${clampChars(draft.prompt.trim(), room)}${suffix}` })}>
          {t('preflight.appendStyle')}
        </TextLink>
      )
    }
  }

  const statement = failing && fix !== null && fix.kind === 'acknowledge'
  const applied = fix !== null && fix.kind === 'param' ? fix : null
  const found = failing && check.detail !== null
  // these two name the view in their text
  const viewLabel = check.view !== null && check.id !== 'PF-IMG-13' && check.id !== 'img:multiview.lookalike' ? t('preflight.view', { view: t(`multiview.slot.${check.view}`) }) : null

  return (
    <li
      className={cn(
        'flex gap-2 py-1.5',
        failing && (check.severity !== 'info' || statement) && 'rounded-md border px-2',
        failing && statement && 'border-info/30 bg-info/8',
        failing && !statement && check.severity === 'block' && 'border-danger/35 bg-danger/8',
        failing && !statement && check.severity === 'warn' && 'border-warning/30 bg-warning/8'
      )}
      data-check={check.id}
      data-status={check.status}
    >
      <span className="flex h-5 shrink-0 items-center">{statement ? <CircleHelp aria-hidden className="size-4 text-info" /> : <StatusIcon check={check} />}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {found ? (
          <>
            <p className="text-sm text-fg">
              {viewLabel !== null && <span className="text-muted">{viewLabel} · </span>}
              {text(check.detail)}
            </p>
            {!statement && !brief && (
              <p className="text-xs text-subtle">
                {t('preflight.rule', { rule: text(check.label) })}
              </p>
            )}
          </>
        ) : (
          <>
            <p className={cn('text-sm', check.status === 'skipped' ? 'text-subtle' : 'text-fg')}>
              {viewLabel !== null && <span className="text-muted">{viewLabel} · </span>}
              {text(check.label)}
            </p>
            {check.detail !== null && (
              <p className="text-sm text-subtle">
                {text(check.detail)}
              </p>
            )}
          </>
        )}
        {failing && lead !== undefined && !brief && <p className="text-xs text-subtle">{prep(`finding.${findingKey(lead)}`)}</p>}
        {applied !== null && (
          <p className="flex items-start gap-1 text-xs text-subtle">
            <Wand2 aria-hidden className="mt-0.5 size-3 shrink-0 text-cyan" />
            <span>{t('preflight.appliedFix', { fix: text(applied.label) })}</span>
          </p>
        )}
        {actions.length > 0 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{actions}</div>}
        {statement && (
          <Checkbox
            checked={check.id === 'PF-ACC-03' ? draft.costConfirmed !== null && draft.costConfirmed + 1e-9 >= (check.value ?? 0) : draft.rightsConfirmed}
            onCheckedChange={(value) => {
              if (check.id === 'PF-ACC-03') draft.patch({ costConfirmed: value === true ? (plan.report?.cost?.max ?? check.value ?? 0) : null })
              else draft.patch({ rightsConfirmed: value === true })
            }}
            label={<span className="text-sm">{text(fix.label)}</span>}
          />
        )}
      </div>
    </li>
  )
}

function CostLine({ plan }: { plan: Plan }) {
  const { t } = useTranslation('generate')
  const f = useFormat()
  const balanceEntry = useBalance(plan.provider)
  const { cost } = plan
  const report = plan.reportCurrent ? plan.report : null
  const balance = report?.balance ?? balanceEntry.balance
  const free = cost !== null && cost.max === 0
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line bg-raised px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-muted">{t('preflight.cost.estimate')}</span>
        <span className="text-md font-semibold text-fg tabular-nums">
          {cost === null ? (plan.pricing ? '…' : t('preflight.cost.unknown')) : free ? t('preflight.cost.free') : f.costEstimate(cost)}
        </span>
      </div>
      {!free && <CostMoney cost={cost} className="self-end" />}
      {plan.catalog.balance && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted">{t('preflight.cost.balance')}</span>
          <span className="flex items-center gap-1 text-fg tabular-nums">
            {balance !== null ? f.credits(balance.available, balance.unit) : t('preflight.cost.noBalance')}
            <IconButton size="xs" label={t('preflight.cost.refresh')} loading={balanceEntry.loading} onClick={() => void useProvidersStore.getState().refreshBalance(plan.provider, true)}>
              <RefreshCw aria-hidden />
            </IconButton>
          </span>
        </div>
      )}
      {report !== null && report.balanceAfter !== null && !free && balance !== null && (
        <span className={cn('self-end text-xs tabular-nums', report.balanceAfter < 0 ? 'text-danger' : 'text-subtle')}>{t('preflight.cost.after', { amount: f.credits(report.balanceAfter, balance.unit) })}</span>
      )}
    </div>
  )
}

export function PreflightIssues() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const counts = countsOf(plan.report)
  const rows = [...counts.blocking, ...counts.warnings]
  if (plan.preflightError === null && rows.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {plan.preflightError !== null && <ErrorCallout error={plan.preflightError} title={t('preflight.failed')} compact onRetry={() => void plan.evaluate().catch(() => undefined)} />}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {rows.map((check, index) => (
            <Row key={`${check.id}-${check.imageId ?? ''}-${index}`} check={check} plan={plan} brief />
          ))}
        </ul>
      )}
    </div>
  )
}

export function PreflightSection() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const text = useText()
  const [all, setAll] = useState(false)
  const report = plan.report
  const counts = countsOf(report)
  // the batch dialog checks and prices every item
  if (draft.mode === 'batch') return null

  const summary =
    report === null ? (
      plan.inputIssue !== null ? (
        t('summary.preflightIdle')
      ) : (
        t('summary.preflightChecking')
      )
    ) : counts.blocking.length > 0 ? (
      <Badge tone="danger" size="sm">
        {t('summary.preflightBlock', { count: counts.blocking.length })}
      </Badge>
    ) : counts.warnings.length > 0 ? (
      <Badge tone="warning" size="sm">
        {t('summary.preflightWarn', { count: counts.warnings.length })}
      </Badge>
    ) : counts.needCost || counts.needRights ? (
      <Badge tone="info" size="sm">
        {t('summary.preflightConfirm', { count: Number(counts.needCost) + Number(counts.needRights) })}
      </Badge>
    ) : (
      <Badge tone="success" size="sm">
        {t('summary.preflightPass')}
      </Badge>
    )

  const checks = report?.checks ?? []
  const passed = checks.filter((check) => check.status === 'pass').length
  const unevaluated = checks.filter((check) => check.status === 'skipped' && check.skipReason === 'not_evaluated')
  const inapplicable = checks.filter((check) => check.status === 'skipped' && check.skipReason !== 'not_evaluated')
  const visible = (check: PreflightCheck): boolean => check.status === 'fail' || (check.status === 'pass' && (all || check.autoFix?.kind === 'param'))
  const groups = PREFLIGHT_GROUPS.map((group) => {
    const waiting = all ? unevaluated.filter((check) => check.group === group.id) : []
    const reasons = [...new Set(waiting.map((check) => text(check.detail)))]
    return { group, rows: checks.filter((check) => check.group === group.id && visible(check)), waiting: reasons.map((reason) => ({ reason, rows: waiting.filter((check) => text(check.detail) === reason) })) }
  }).filter((entry) => entry.rows.length + entry.waiting.length > 0)
  const inapplicableBy = PREFLIGHT_GROUPS.map((group) => ({ group, count: inapplicable.filter((check) => check.group === group.id).length })).filter((entry) => entry.count > 0)
  // vision rows are judged by "AI 检查" in the image editor
  const reviewable = draft.mode === 'image' && draft.image !== null

  return (
    <Section
      step={4}
      title={t('step.preflight')}
      summary={summary}
      done={report !== null && plan.reportCurrent && counts.blocking.length === 0 && !counts.needCost && !counts.needRights}
      open={draft.open.preflight}
      onOpenChange={(open) => draft.setOpen('preflight', open)}
      actions={plan.checking && plan.inputIssue === null ? <Spinner size="sm" className="mr-1.5 text-subtle" aria-label={t('summary.preflightChecking')} /> : undefined}
    >
      <div className="flex flex-col gap-2.5">
        {plan.preflightError !== null && <ErrorCallout error={plan.preflightError} title={t('preflight.failed')} compact onRetry={() => void plan.evaluate().catch(() => undefined)} />}
        {report === null ? (
          plan.preflightError === null && <p className="text-sm text-subtle">{plan.inputIssue !== null ? t('preflight.idle') : t('summary.preflightChecking')}</p>
        ) : (
          <>
            {groups.length === 0 && (
              <p className="flex items-center gap-2 text-base text-fg">
                <CircleCheck aria-hidden className="size-4 text-success" />
                {t('preflight.allPassed', { count: passed })}
              </p>
            )}
            {groups.map(({ group, rows, waiting }) => (
              <div key={group.id} className="flex flex-col gap-1">
                <span className="text-xs text-subtle">{text(group.label)}</span>
                <ul className="flex flex-col gap-1">
                  {rows.map((check, index) => (
                    <Row key={`${check.id}-${check.imageId ?? ''}-${index}`} check={check} plan={plan} />
                  ))}
                  {waiting.map((entry) => (
                    <Folded
                      key={entry.reason}
                      title={t('preflight.unevaluated', { count: entry.rows.length })}
                      note={entry.reason}
                      rows={entry.rows}
                      action={
                        group.id === 'image' && reviewable ? (
                          <TextLink className="shrink-0 text-xs" onClick={() => void editEntry('image', plan.provider).catch((thrown: unknown) => presentError(thrown))}>
                            {t('preflight.review')}
                          </TextLink>
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              </div>
            ))}
            {all && inapplicable.length > 0 && (
              <ul className="flex flex-col border-t border-line pt-1.5">
                <Folded
                  title={t('preflight.inapplicable', { count: inapplicable.length })}
                  note={inapplicableBy.map((entry) => t('preflight.groupCount', { group: text(entry.group.label), count: entry.count })).join(' · ')}
                  rows={inapplicable}
                />
              </ul>
            )}
            <div className="flex items-center gap-2 text-xs text-subtle">
              <span className="min-w-0">
                {t('preflight.passed', { count: passed })}
                {unevaluated.length > 0 && <> · {t('preflight.waiting', { count: unevaluated.length })}</>}
                {inapplicable.length > 0 && <> · {t('preflight.skipped', { count: inapplicable.length })}</>}
              </span>
              <TextLink className="ml-auto shrink-0" onClick={() => setAll(!all)}>
                {all ? t('preflight.onlyIssues') : t('preflight.showAll', { count: checks.length })}
              </TextLink>
            </div>
          </>
        )}
        <CostLine plan={plan} />
      </div>
    </Section>
  )
}
