import { remoteSourceOf } from '@shared/domain/asset'
import type { ReactNode } from 'react'
import { CloudOff, Coins, KeyRound, Settings } from 'lucide-react'
import { useNavigate } from 'react-router'
import { PROMPT_RULE_ISSUE_CODES } from '@shared/data/checklists'
import type { AssetVersion } from '@shared/domain/asset'
import type { PreflightCheck } from '@shared/domain/preflight'
import type { Model3dProviderCatalog, Model3dProviderId, ParamIssue } from '@shared/domain/provider'
import { CostLabel, CostMoney, ErrorCallout, ProviderBadge } from '@/features/common'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { ROUTES, settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useProviderCatalogs } from '@/stores'
import { Button, Callout, Checkbox, Field, Select, Spinner, Tooltip, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import { useShortWindow } from '../../frame/useShortWindow'
import { handleExpiry } from '@shared/domain/retention'
import { chainKeptUntil, chainsFromTask, expiredTask } from './source'
import type { CloudOpState, OpProviders, PanelOp, Unavailable } from './useCloudOp'

export function UnavailableNotice({ reason, op, onNavigate }: { reason: Exclude<Unavailable, 'loading'>; op: PanelOp; onNavigate?: () => void }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-3 p-4">
      <Callout tone="info" icon={<CloudOff aria-hidden />} title={t(`cloud.unavailable.${reason}.title`)}>
        {t(`cloud.unavailable.${reason}.description`, { op: tc(`op.${op}`) })}
      </Callout>
      <Button
        variant="primary"
        leadingIcon={<Settings aria-hidden />}
        className="self-start"
        onClick={() => {
          onNavigate?.()
          void navigate(settingsPath('providers'))
        }}
      >
        {t('cloud.unavailable.openSettings')}
      </Button>
    </div>
  )
}

export function ProviderField<O extends PanelOp>({ providers, version }: { providers: OpProviders<O>; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const catalogs = useProviderCatalogs()
  const { candidates, provider, own, caps } = providers
  if (provider === null) return null
  const labelOf = (id: Model3dProviderId): string => {
    const label = catalogs?.model3d.find((entry) => entry.id === id)?.label
    return label !== undefined ? text(label) : id
  }
  const options: SelectOption<Model3dProviderId>[] = candidates.map((id) => ({ value: id, label: labelOf(id), meta: id === own ? t('cloud.provider.own') : undefined }))
  // a locally changed version is uploaded even to its own provider
  const source = caps?.source ?? null
  // TokenHub reads links only (从链接导入)
  const linked = source !== null && !source.upload && source.url && remoteSourceOf(version) !== null
  const way: 'chain' | 'upload' | 'link' | 'none' = source === null ? 'none' : chainsFromTask(source, version, provider) ? 'chain' : source.upload ? 'upload' : linked ? 'link' : 'none'
  // tasks expire (retention.ts), on Tripo after 7 days
  const keptUntil = source === null ? null : chainKeptUntil(source, version, provider)
  const gone = source === null ? null : expiredTask(source, version, provider)
  const hint =
    way === 'chain'
      ? gone !== null
        ? // ops without upload still chain from an expired task
          t('cloud.provider.chainLate', { date: f.dateTime(handleExpiry(gone) ?? '') })
        : keptUntil === null
          ? t('cloud.provider.sameHint')
          : t(source?.upload === true ? 'cloud.provider.sameHintUntil' : 'cloud.provider.sameHintUntilOnly', { provider: labelOf(provider), date: f.dateTime(keptUntil) })
      : way === 'upload'
        ? own !== null && own !== provider
          ? t('cloud.provider.otherHint', { provider: labelOf(own) })
          : gone !== null
            ? t('cloud.provider.expiredHint')
            : t('cloud.provider.importHint')
        : way === 'link'
          ? t('cloud.provider.linkHint')
          : undefined
  return (
    <Field label={t('cloud.provider.label')} hint={hint}>
      {candidates.length > 1 ? (
        <Select options={options} value={provider} onValueChange={providers.setProvider} />
      ) : (
        <div className="flex h-8 items-center gap-2 rounded-sm border border-line bg-raised px-2.5">
          <ProviderBadge provider={provider} size="md" appearance="soft" />
          <span className="truncate text-sm text-subtle">{t('cloud.provider.only')}</span>
        </div>
      )}
    </Field>
  )
}

function IssueLine({ issue, fixed }: { issue: ParamIssue; fixed: boolean }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  if (fixed) {
    return (
      <Callout compact tone="info" title={t('cloud.rules.fixed')}>
        {text(issue.message)}
      </Callout>
    )
  }
  if (issue.severity === 'info') {
    return (
      <p className="text-sm text-subtle">
        {text(issue.message)}
      </p>
    )
  }
  return (
    <Callout compact tone={issue.severity === 'block' ? 'danger' : 'warning'}>
      {text(issue.message)}
    </Callout>
  )
}

function CheckLine({ check, provider, onNavigate }: { check: PreflightCheck; provider: Model3dProviderId; onNavigate?: () => void }) {
  const text = useText()
  const navigate = useNavigate()
  const fix = check.autoFix
  let action: ReactNode = null
  if (fix !== null && fix.kind === 'navigate') {
    const go = (): void => {
      if (fix.target === 'top_up') {
        if (fix.url !== null) invoke('app:openExternal', { url: fix.url }).catch((thrown: unknown) => presentError(thrown))
        return
      }
      onNavigate?.()
      if (fix.target === 'settings.keys') void navigate(settingsPath('providers', provider))
      else if (fix.target === 'engine') void navigate(ROUTES.engine)
    }
    if (fix.target !== 'top_up' || fix.url !== null) {
      action = (
        <Button size="sm" variant="outline" leadingIcon={fix.target === 'settings.keys' ? <KeyRound aria-hidden /> : undefined} onClick={go}>
          {text(fix.label)}
        </Button>
      )
    }
  }
  return (
    <Callout compact tone={check.severity === 'block' ? 'danger' : 'warning'} action={action}>
      {text(check.detail ?? check.label)}
    </Callout>
  )
}

export interface CloudFooterProps {
  state: CloudOpState
  catalog: Model3dProviderCatalog
  submitLabel: string
  incomplete?: string | null
  gate?: string | null
  onNavigate?: () => void
}

export function CloudFooter({ state, catalog, submitLabel, incomplete = null, gate = null, onNavigate }: CloudFooterProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const short = useShortWindow()
  const { cost } = state
  const billing = t(`cloud.billing.${catalog.cancel}`)
  // Pre-flight repeats the provider's findings as `param:<code>`, skip those already listed.
  const listed = new Set(state.issues.map((issue) => `param:${issue.code}`))
  const promptRowFails = state.blockers.some((check) => check.id === 'PF-TXT-01')
  const issues = promptRowFails ? state.issues.filter((issue) => PROMPT_RULE_ISSUE_CODES[issue.code] === undefined) : state.issues
  const blockers = state.blockers.filter((check) => !listed.has(check.id))
  const warnings = state.warnings.filter((check) => !listed.has(check.id))
  return (
    <div className="flex flex-col gap-2.5">
      {incomplete !== null ? (
        <p className="text-sm text-subtle">
          {incomplete}
        </p>
      ) : (
        <>
          {state.error !== null && <ErrorCallout compact error={state.error} title={t('cloud.checkFailed')} onRetry={state.retry} />}
          {(state.fixes.length > 0 || issues.length > 0 || blockers.length > 0 || warnings.length > 0) && (
            <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto">
              {state.fixes.map((issue) => (
                <IssueLine key={`fix-${issue.code}-${issue.path}`} issue={issue} fixed />
              ))}
              {issues.map((issue) => (
                <IssueLine key={`${issue.code}-${issue.path}`} issue={issue} fixed={false} />
              ))}
              {blockers.map((check) => (
                <CheckLine key={check.id} check={check} provider={catalog.id} onNavigate={onNavigate} />
              ))}
              {warnings.map((check) => (
                <CheckLine key={check.id} check={check} provider={catalog.id} onNavigate={onNavigate} />
              ))}
            </div>
          )}
          {state.notes.map((check) => {
            const note = text(check.detail ?? check.label)
            return (
              <Tooltip key={check.id} content={short ? note : null} side="right">
                <p className={cn('rounded-xs text-xs text-subtle', short && 'truncate')} tabIndex={short ? 0 : undefined}>
                  {note}
                </p>
              </Tooltip>
            )
          })}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-1.5 text-muted">
              <Coins aria-hidden className="size-3.5 text-subtle" />
              {t('cloud.cost.label')}
            </span>
            {state.checking ? (
              <Spinner size="sm" className="text-subtle" label={t('cloud.checking')} />
            ) : cost !== null ? (
              <span className="flex items-baseline gap-2">
                <CostLabel estimate={cost} showIcon={false} className="text-base font-semibold text-fg" />
                <CostMoney cost={cost} />
              </span>
            ) : (
              <span className="text-subtle">{t('common:cost.unknown')}</span>
            )}
          </div>
          {state.confirmations.map((confirmation) => (
            <Checkbox
              key={confirmation.check.id}
              checked={confirmation.checked}
              onCheckedChange={(value) => confirmation.toggle(value === true)}
              label={text(confirmation.label)}
              description={!confirmation.checked && confirmation.check.status === 'fail' && confirmation.check.detail !== null ? text(confirmation.check.detail) : undefined}
            />
          ))}
        </>
      )}
      {incomplete === null && gate !== null && (
        <p className="text-sm text-warning">
          {gate}
        </p>
      )}
      <Button variant="primary" size="lg" fullWidth loading={state.submitting} aria-disabled={!state.canSubmit || incomplete !== null || gate !== null || undefined} onClick={state.submit}>
        {state.busy ? t('cloud.running') : submitLabel}
      </Button>
      {state.busy && (
        <p className="text-xs text-muted">
          {t('cloud.runningHint')}
        </p>
      )}
      <Tooltip content={short ? billing : null} side="right">
        <p className={cn('rounded-xs text-xs text-subtle', short && 'truncate')} tabIndex={short ? 0 : undefined}>
          {billing}
        </p>
      </Tooltip>
    </div>
  )
}
