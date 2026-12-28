import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { RefreshCw, RotateCcw } from 'lucide-react'
import type { CloudOp, CredentialMode, Model3dDescriptor, Model3dProviderCatalog, Model3dProviderId, ProviderConfigStatus } from '@shared/domain/provider'
import type { KeySlot, Model3dProviderSettings } from '@shared/domain/settings'
import { ExternalLinkButton, ProviderGuide, useMoneyBasis, useUnitMoney } from '@/features/common'
import { describeError, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { useBalance, useProvidersStore, useSecretsStore, useSetting } from '@/stores'
import { Badge, Callout, Card, Field, IconButton, NumberField, Select, Spinner, Tooltip, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import { FormRow, LABEL_WIDTH, MONO_INPUT, Row } from '../components/layout'
import { MainlandCallout, mainlandOf, needsProxy, useMainlandMark } from '../components/mainland'
import { StoredEndpointNote, saveEndpoint, useEndpointDraftError } from '../components/endpoint'
import { Disclosure } from '../components/misc'
import { SecretControl, TestButton, TestOutcome, useSecretTest, useSlotLabel } from '../components/secrets'
import { TextSettingField } from '../components/TextSetting'
import { saveSettings } from '../lib/save'
import { keyConsole, missingGenerateOps, needsKey, providerPatch, recommendedModel, regionInUse } from './model'

const GLYPH: Record<Model3dProviderId, string> = {
  tripo: 'bg-accent/16 text-accent-text',
  meshy: 'bg-cyan/12 text-cyan',
  hunyuan: 'bg-info/14 text-info',
  demo: 'bg-hover text-muted'
}

const AUTO_MODEL = '@recommended'
const AUTO_REGION = 'auto'
const MAX_POOL_LIMIT = 50

/** Region main reports for a key accepted at a custom base URL. */
const CUSTOM_REGION = 'custom'

function useRegionLabel(catalog: Model3dProviderCatalog): (region: string) => string {
  const { t } = useTranslation('settings')
  const text = useText()
  return (region) => {
    const row = catalog.regions.find((r) => r.id === region)
    if (row !== undefined) return text(row.label)
    return region === CUSTOM_REGION ? t('providers.region.custom') : region
  }
}

// keys

interface CredentialBlockProps {
  catalog: Model3dProviderCatalog
  mode: CredentialMode
  several: boolean
  /** `auto` = main probes. */
  region: string | null
  /** The address the key is tested against, when the user set one. */
  baseUrl: string | null
  onChanged: () => void
}

function CredentialBlock({ catalog, mode, several, region, baseUrl, onChanged }: CredentialBlockProps) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const text = useText()
  const slotLabel = useSlotLabel()
  const regionLabel = useRegionLabel(catalog)
  const f = useFormat()
  const first = mode.slots[0] as KeySlot
  // a result holds for one address
  const test = useSecretTest(
    first,
    () => {
      void useProvidersStore.getState().refreshStatus()
      if (catalog.balance) void useProvidersStore.getState().refreshBalance(catalog.id, true)
    },
    `${region ?? ''}|${baseUrl ?? ''}`
  )
  const complete = useSecretsStore((s) => mode.slots.every((slot) => s.statuses.find((row) => row.slot === slot)?.present === true))
  const pair = mode.slots.length > 1

  const unlocks = mode.ops === null ? t('providers.credential.unlocksAll') : t('providers.credential.unlocks', { ops: f.list(mode.ops.map((op) => tc(`op.${op}`))) })
  const models =
    mode.models === null
      ? null
      : t('providers.credential.models', { models: f.list(mode.models.map((id) => text(catalog.models.find((m) => m.id === id)?.label) || id)) })
  // Tripo has one account per region
  const bound = mode.region !== undefined ? catalog.regions.find((r) => r.id === mode.region) : undefined
  const boundHost = bound ? new URL(bound.baseUrl).host : null

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', several && 'rounded-md border border-line bg-raised/70 p-3')}>
      {several && (
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn('min-w-0 truncate text-base text-fg', bound && 'font-semibold')}>
                {bound ? text(bound.label) : text(mode.label)}
              </span>
              <Badge size="sm" tone={complete ? 'success' : 'neutral'} appearance={complete ? 'soft' : 'outline'}>
                {complete ? t('providers.credential.satisfied') : t('providers.credential.incomplete')}
              </Badge>
            </div>
            <p className="text-sm text-subtle">{bound ? `${text(mode.label)} · ${boundHost}` : models === null ? unlocks : `${unlocks} · ${models}`}</p>
          </div>
          {bound?.console !== undefined && (
            <ExternalLinkButton url={bound.console} className="shrink-0">
              {t('providers.card.getKey')}
            </ExternalLinkButton>
          )}
        </div>
      )}
      {mode.slots.map((slot, index) => {
        const last = index === mode.slots.length - 1
        const control = (
          <SecretControl
            slot={slot}
            keyPrefix={index === 0 ? mode.keyPrefix : null}
            region={region}
            onChanged={onChanged}
            actions={last && complete ? <TestButton test={test} label={pair ? t('providers.credential.testPair') : undefined} /> : undefined}
          />
        )
        if (!pair) return <div key={slot}>{control}</div>
        return (
          <div key={slot} className="grid min-w-0 grid-cols-[148px_minmax(0,1fr)] items-start gap-2">
            <span className="flex min-h-8 min-w-0 items-center text-sm text-muted">
              <span className="truncate">{slotLabel(slot)}</span>
            </span>
            {control}
          </div>
        )
      })}
      <TestOutcome test={test} regionLabel={regionLabel} />
    </div>
  )
}

// balance

function BalanceRow({ catalog, status }: { catalog: Model3dProviderCatalog; status: ProviderConfigStatus | undefined }) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const locale = useLocale()
  const entry = useBalance(catalog.id)
  const money = useUnitMoney(catalog.id)
  const moneyBasis = useMoneyBasis()
  const configured = status?.configured ?? false
  const supported = catalog.balance && entry.supported
  // the store refreshes it when the key, region or address changes
  const balance = entry.balance
  useEffect(() => {
    if (configured && catalog.balance) void useProvidersStore.getState().refreshBalance(catalog.id)
  }, [catalog.id, catalog.balance, configured])

  const unit = balance?.unit ?? catalog.pricing.unit
  let content: ReactNode
  if (!supported) {
    content = <span className="text-base text-muted">{tc('cost.noBalanceApi')}</span>
  } else if (!configured) {
    content = <span className="text-base text-subtle">{t('providers.balance.needsKey')}</span>
  } else if (balance !== null) {
    const facts: string[] = []
    if (balance.frozen !== null && balance.frozen > 0) facts.push(t('providers.balance.frozen', { amount: f.credits(balance.frozen, unit) }))
    const worth = money !== null && unit === 'credits' ? t('providers.balance.worth', { money: f.credits(Math.round(balance.available * money.perUnit * 100) / 100, money.currency) }) : null
    if (worth !== null) facts.push(worth)
    facts.push(t('providers.balance.updated', { time: f.relativeTime(balance.fetchedAt) }))
    content = (
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="text-md font-semibold text-fg tabular-nums">{f.credits(balance.available, unit)}</span>
        <Tooltip content={worth !== null && money !== null ? moneyBasis(money) : null}>
          <span className="min-w-0 truncate text-sm text-subtle">{facts.join(' · ')}</span>
        </Tooltip>
        {entry.error !== null && <span className="shrink-0 text-sm text-warning">{t('providers.balance.failed')}</span>}
      </span>
    )
  } else if (entry.error !== null) {
    const message = describeError(entry.error, locale).message
    content = (
      <span className="min-w-0 py-1.5 text-base leading-5 break-words text-danger" data-selectable>
        {t('providers.balance.failed')}
        <span className="text-muted">{locale === 'en' ? `: ${message}` : `：${message}`}</span>
      </span>
    )
  } else {
    content = <Spinner size="sm" className="text-subtle" label={tc('state.loading')} />
  }

  return (
    <FormRow label={t('providers.card.balance')}>
      <div className="flex min-h-8 min-w-0 items-center gap-2">
        {content}
        {supported && configured && (
          <IconButton
            size="sm"
            label={t('providers.balance.refresh')}
            loading={entry.loading && (balance !== null || entry.error !== null)}
            className="shrink-0"
            onClick={() => void useProvidersStore.getState().refreshBalance(catalog.id, true)}
          >
            <RefreshCw aria-hidden />
          </IconButton>
        )}
      </div>
    </FormRow>
  )
}

// region, model, operations

function RegionRow({ catalog, settings, status }: { catalog: Model3dProviderCatalog; settings: Model3dProviderSettings; status: ProviderConfigStatus | undefined }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const regionLabel = useRegionLabel(catalog)
  const mark = useMainlandMark()
  const keyRejected = useSecretsStore((s) => s.statuses.some((row) => row.valid === false && catalog.credentials.some((mode) => mode.slots.some((slot) => slot === row.slot))))
  // with keys for two regions, "auto" means the first
  const regionModes = catalog.credentials.filter((mode) => mode.region !== undefined && mode.slots.length > 0)
  const bothKeys = useSecretsStore((s) => regionModes.length > 1 && regionModes.every((mode) => mode.slots.every((slot) => s.statuses.find((row) => row.slot === slot)?.present === true)))
  const pinned = settings.region !== AUTO_REGION && catalog.regions.some((r) => r.id === settings.region)
  const pinnedMode = regionModes.find((mode) => mode.region === settings.region)
  const pinnedKeyMissing = useSecretsStore((s) => pinnedMode !== undefined && !pinnedMode.slots.every((slot) => s.statuses.find((row) => row.slot === slot)?.present === true))
  const options: SelectOption[] = [
    { value: AUTO_REGION, label: t('providers.region.auto'), description: t('providers.region.autoHint'), meta: t('providers.region.recommended') },
    ...catalog.regions.map((region) => ({ value: region.id, label: text(region.label), description: region.baseUrl, meta: mark(mainlandOf(region, catalog)) }))
  ]
  const effective = status?.region ?? null
  // a custom address has no regions
  const customAddress = settings.baseUrl !== null && settings.baseUrl.trim() !== ''
  const hint = customAddress
    ? t('providers.region.customAddress')
    : pinned
      ? t(pinnedKeyMissing ? 'providers.region.pinnedMissing' : 'providers.region.pinned', { region: regionLabel(settings.region) })
      : bothKeys && effective !== null
        ? t('providers.region.both', { region: regionLabel(effective) })
        : effective !== null
          ? t('providers.region.effective', { region: regionLabel(effective) })
          : status?.configured === true
            ? keyRejected
              ? t('providers.region.rejected')
              : t('providers.region.unknown')
            : t(regionModes.length > 1 ? 'providers.region.needsKeyBound' : 'providers.region.needsKey')
  return (
    <Row>
      <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('providers.card.region')} hint={hint}>
        <Select
          value={pinned ? settings.region : AUTO_REGION}
          options={options}
          className="max-w-90"
          onValueChange={(region) => void saveSettings(providerPatch(catalog.id, { region }))}
        />
      </Field>
    </Row>
  )
}

function useModelDescription(catalog: Model3dProviderCatalog): (model: Model3dDescriptor) => string {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  return (model) => {
    const parts = [t(`providers.model.family.${model.family}`)]
    parts.push(model.faces !== null ? t('providers.model.faces', { min: f.number(model.faces.min), max: f.number(model.faces.max) }) : t('providers.model.facesAuto'))
    const missing = missingGenerateOps(model, catalog)
    if (missing.length > 0) parts.push(t('providers.model.onlyOps', { ops: model.ops.map((op) => tc(`op.${op}`)).join(' / ') }))
    return parts.join(' · ')
  }
}

function ModelRow({ catalog, settings, status }: { catalog: Model3dProviderCatalog; settings: Model3dProviderSettings; status: ProviderConfigStatus | undefined }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const describe = useModelDescription(catalog)
  const recommended = recommendedModel(catalog)
  if (recommended === undefined || catalog.models.length < 2) return null
  // null = all
  const reachable = status?.configured === true ? status.models : null
  const stored = settings.defaultModel !== null && catalog.models.some((m) => m.id === settings.defaultModel) ? settings.defaultModel : null
  const current = catalog.models.find((m) => m.id === stored) ?? recommended

  const tag = (model: Model3dDescriptor): ReactNode => {
    if (reachable !== null && !reachable.includes(model.id)) return t('providers.model.locked')
    if (model.status === 'preview') return t('providers.model.preview')
    if (model.status === 'deprecated') return t('providers.model.deprecated')
    return model.default ? t('providers.model.recommended') : undefined
  }
  const options: SelectOption[] = [
    { value: AUTO_MODEL, label: t('providers.model.auto', { name: text(recommended.label) }) },
    ...catalog.models.map((model) => ({
      value: model.id,
      label: text(model.label),
      description: describe(model),
      meta: tag(model),
      disabled: reachable !== null && !reachable.includes(model.id) && model.id !== stored
    }))
  ]
  return (
    <Row>
      <Field
        layout="horizontal"
        labelWidth={LABEL_WIDTH}
        label={t('providers.card.model')}
        hint={
          <>
            {describe(current)}
            {catalog.models.some((m) => m.family !== current.family) && <span className="block">{t('providers.model.presetNote')}</span>}
          </>
        }
      >
        <Select
          value={stored ?? AUTO_MODEL}
          options={options}
          className="max-w-90"
          contentClassName="max-w-[520px]"
          onValueChange={(model) => void saveSettings(providerPatch(catalog.id, { defaultModel: model === AUTO_MODEL ? null : model }))}
        />
      </Field>
    </Row>
  )
}

function OpsRow({ catalog, status, rejected }: { catalog: Model3dProviderCatalog; status: ProviderConfigStatus | undefined; rejected: boolean }) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const configured = status?.configured ?? false
  const usable: readonly CloudOp[] = configured && !rejected ? (status?.ops ?? catalog.ops) : []
  const money = useUnitMoney(catalog.id)
  const moneyBasis = useMoneyBasis()
  const cancelNote = needsKey(catalog) ? t(`providers.ops.cancel.${catalog.cancel}`) : null
  const price = money !== null ? t('providers.ops.price', { unit: text(catalog.pricing.unitLabel), money: f.credits(money.perUnit * 100, money.currency) }) : null
  const hint =
    cancelNote !== null || price !== null ? (
      <>
        {cancelNote}
        {cancelNote !== null && price !== null && ' '}
        {price !== null && money !== null && (
          <Tooltip content={moneyBasis(money)}>
            <span className="rounded-xs underline decoration-dotted underline-offset-2" tabIndex={0}>
              {price}
            </span>
          </Tooltip>
        )}
      </>
    ) : undefined
  return (
    <FormRow label={configured && !rejected ? t('providers.card.opsNow') : t('providers.card.ops')} hint={hint}>
      <div className="flex min-h-8 flex-wrap items-center gap-1.5">
        {catalog.ops.map((op) => {
          const on = usable.includes(op)
          return (
            <Tooltip key={op} content={on ? null : rejected ? t('test.rejectedHint') : configured ? t('providers.ops.unavailable') : t('providers.ops.notConfigured')}>
              <Badge
                tone={on ? 'accent' : 'neutral'}
                appearance={on ? 'soft' : 'outline'}
                className={cn(!on && 'text-subtle', !on && configured && !rejected && 'line-through decoration-subtle/60')}
              >
                {tc(`op.${op}`)}
              </Badge>
            </Tooltip>
          )
        })}
      </div>
    </FormRow>
  )
}

// advanced

function AdvancedRow({ catalog, settings, status }: { catalog: Model3dProviderCatalog; settings: Model3dProviderSettings; status: ProviderConfigStatus | undefined }) {
  const { t } = useTranslation('settings')
  const endpointError = useEndpointDraftError()
  const f = useFormat()
  const text = useText()
  const official = catalog.regions.find((r) => r.id === (status?.region ?? ''))?.baseUrl ?? catalog.regions[0]?.baseUrl ?? status?.baseUrl ?? ''
  const overridden = settings.baseUrl !== null && settings.baseUrl !== ''
  const changedPools = catalog.pools.filter((pool) => (settings.poolLimits[pool.id] ?? pool.defaultLimit) !== pool.defaultLimit).length
  // the demo provider has no endpoint
  const online = needsKey(catalog)
  const [refused, setRefused] = useState<{ pool: string; typed: number } | null>(null)
  return (
    <Row className="py-1.5">
      <Disclosure
        label={t('providers.card.advanced')}
        summary={online ? t('providers.card.advancedSummary') : t('providers.card.advancedSummaryOffline')}
        defaultOpen={overridden || changedPools > 0}
      >
        <div className="flex flex-col gap-3">
          {online && (
            <TextSettingField
              layout="horizontal"
              labelWidth={LABEL_WIDTH}
              label={t('providers.advanced.baseUrl')}
              hint={
                <>
                  {t('providers.advanced.baseUrlHint')}
                  {status?.baseUrl !== null && status?.baseUrl !== undefined && <span className="block font-mono text-xs break-all">{t('providers.advanced.baseUrlEffective', { url: status.baseUrl })}</span>}
                  <StoredEndpointNote url={settings.baseUrl} />
                </>
              }
              value={settings.baseUrl ?? ''}
              placeholder={official}
              inputClassName={MONO_INPUT}
              className="max-w-[520px]"
              // empty = official endpoint
              validate={(draft) => (draft === '' ? null : endpointError(draft))}
              onCommit={(next) => saveEndpoint(next, providerPatch(catalog.id, { baseUrl: next === '' ? null : next }))}
            />
          )}
          <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('providers.advanced.pools')} hint={t('providers.advanced.poolsHint')}>
            <div className="flex flex-col gap-1.5">
              {catalog.pools.map((pool) => {
                const value = settings.poolLimits[pool.id] ?? pool.defaultLimit
                const changed = value !== pool.defaultLimit
                const patch = (limit: number): void => {
                  const poolLimits: Record<string, number> = {}
                  poolLimits[pool.id] = limit
                  void saveSettings(providerPatch(catalog.id, { poolLimits }))
                }
                const typed = refused !== null && refused.pool === pool.id ? refused.typed : null
                return (
                  <div key={pool.id} className="flex min-w-0 flex-col gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <NumberField
                        size="sm"
                        className="w-24 shrink-0"
                        aria-label={t('providers.advanced.poolLabel', { pool: text(pool.label) })}
                        min={1}
                        max={MAX_POOL_LIMIT}
                        clamp={false}
                        value={value}
                        invalid={typed !== null || undefined}
                        onOutOfRange={(next) => setRefused({ pool: pool.id, typed: next })}
                        onInput={() => setRefused(null)}
                        onValueChange={(limit) => {
                          setRefused(null)
                          if (limit !== null) patch(limit)
                        }}
                      />
                      <span className="min-w-0 truncate text-sm text-fg">{text(pool.label)}</span>
                      <span className="shrink-0 text-sm text-subtle">{t('providers.advanced.poolDefault', { count: pool.defaultLimit })}</span>
                      {changed && (
                        <IconButton size="xs" label={t('action.restoreDefault')} onClick={() => patch(pool.defaultLimit)}>
                          <RotateCcw aria-hidden />
                        </IconButton>
                      )}
                    </div>
                    {typed !== null && (
                      <p role="alert" className="text-sm text-danger">
                        {t('number.outOfRange', { typed: f.number(typed), min: 1, max: MAX_POOL_LIMIT })}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </Field>
        </div>
      </Disclosure>
    </Row>
  )
}

// card

export interface ProviderCardProps {
  catalog: Model3dProviderCatalog
  status: ProviderConfigStatus | undefined
  isDefault: boolean
}

export function ProviderCard({ catalog, status, isDefault }: ProviderCardProps) {
  const { t } = useTranslation('settings')
  const text = useText()
  const settings = useSetting((s) => s.model3d.providers[catalog.id])
  const rejected = status?.keyRejected ?? false

  const keyed = needsKey(catalog)
  const configured = status?.configured ?? false
  const modes = catalog.credentials.filter((mode) => mode.slots.length > 0)
  const name = text(catalog.label)
  // keys work in one region, link that region's console
  const keyPage = keyConsole(catalog, settings.region, status?.region ?? null)
  const mainland = mainlandOf(regionInUse(catalog, settings.region, status?.region ?? null), catalog)

  return (
    <Card id={`provider-${catalog.id}`} aria-label={name} role="group" className="scroll-mt-6">
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-md text-md font-semibold', GLYPH[catalog.id])}>
          {name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-md leading-5 font-semibold text-fg">{name}</h3>
            {isDefault && (
              <Badge tone="accent">{t('state.isDefault')}</Badge>
            )}
            {status !== undefined &&
              (keyed && configured && rejected ? (
                <Badge tone="warning">{t('state.keyRejected')}</Badge>
              ) : (
                <Badge tone={!keyed ? 'neutral' : configured ? 'success' : 'neutral'} appearance={keyed && !configured ? 'outline' : 'soft'}>
                  {!keyed ? t('state.noKeyNeeded') : configured ? t('state.configured') : t('state.notConfigured')}
                </Badge>
              ))}
            {mainland === 'direct' && (
              <Badge tone="neutral" appearance="outline">
                {t('mainland.direct')}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted">{t(`providers.tagline.${catalog.id}`)}</p>
        </div>
        {keyPage !== null && (
          <ExternalLinkButton url={keyPage} className="shrink-0">
            {t('providers.card.getKey')}
          </ExternalLinkButton>
        )}
      </div>
      <div className="divide-y divide-line border-t border-line">
        {needsProxy(mainland) && (
          <Row>
            <MainlandCallout availability={mainland} />
          </Row>
        )}
        {keyed && (
          <Row className="py-1.5">
            <ProviderGuide catalog={catalog} variant="fold" defaultOpen={status !== undefined && !configured} />
          </Row>
        )}
        {keyed ? (
          <FormRow label={t('providers.card.key')}>
            <div className="flex min-w-0 flex-col gap-2.5">
              {modes.map((mode) => (
                <CredentialBlock
                  key={mode.id}
                  catalog={catalog}
                  mode={mode}
                  several={modes.length > 1}
                  region={catalog.regions.length > 0 ? settings.region : null}
                  baseUrl={settings.baseUrl}
                  onChanged={() => {
                    void useProvidersStore.getState().refreshStatus()
                  }}
                />
              ))}
            </div>
          </FormRow>
        ) : (
          <Row>
            <Callout tone="info" title={t('providers.demo.title')}>
              {t('providers.demo.body')}
            </Callout>
          </Row>
        )}
        {keyed && <BalanceRow catalog={catalog} status={status} />}
        {catalog.regions.length > 0 && <RegionRow catalog={catalog} settings={settings} status={status} />}
        <ModelRow catalog={catalog} settings={settings} status={status} />
        <OpsRow catalog={catalog} status={status} rejected={keyed && rejected} />
        <AdvancedRow catalog={catalog} settings={settings} status={status} />
      </div>
    </Card>
  )
}
