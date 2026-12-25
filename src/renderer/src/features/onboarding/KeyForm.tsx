import { useMemo, useState } from 'react'
import { Eye, EyeOff, PlugZap } from 'lucide-react'
import type { CredentialMode, Model3dProviderCatalog } from '@shared/domain/provider'
import { SECRET_MAX_LENGTH, SECRET_SLOTS } from '@shared/domain/settings'
import type { SecretSlot, SecretStatus, SecretTestResult, SettingsPatch } from '@shared/domain/settings'
import { ErrorCallout, ExternalLinkButton } from '@/features/common'
import { useAsyncCallback } from '@/hooks'
import { i18n, useFormat, useText, useTranslation } from '@/i18n'
import { useSecretsStore, useSetting, useSettingsStore } from '@/stores'
import { Button, Callout, Field, Input, RadioCards, SegmentedControl } from '@/ui'
import type { CalloutTone } from '@/ui'

/** Short name of a region id (`custom` = the user's own address), null when it has none. */
function useRegionName(catalog: Model3dProviderCatalog): (id: string) => string | null {
  const { t } = useTranslation('onboarding')
  const text = useText()
  return (id) => {
    if (id === 'auto') return t('key.regionAuto')
    if (i18n.exists(`onboarding:key.regionName.${id}`)) return t(`key.regionName.${id}`)
    const region = catalog.regions.find((row) => row.id === id)
    return region !== undefined ? text(region.label) : null
  }
}

/** `ops` null = all ops of the provider. */
function useUnlocks(catalog: Model3dProviderCatalog): (mode: CredentialMode) => string {
  const { t } = useTranslation('onboarding')
  const text = useText()
  return (mode) => {
    const parts = [mode.ops === null ? t('key.unlocksAll') : t('key.unlocksSome', { ops: mode.ops.map((op) => t(`common:op.${op}`)).join(t('key.listSeparator')) })]
    if (mode.models !== null) {
      const names = mode.models.map((id) => {
        const model = catalog.models.find((row) => row.id === id)
        return model !== undefined ? text(model.label) : id
      })
      parts.push(t('key.unlocksModels', { models: names.join(t('key.listSeparator')) }))
    }
    return parts.join(' · ')
  }
}

function TestResult({ result, catalog }: { result: SecretTestResult; catalog: Model3dProviderCatalog }) {
  const { t } = useTranslation('onboarding')
  const text = useText()
  const f = useFormat()
  const regionName = useRegionName(catalog)

  if (result.ok) {
    const facts: string[] = []
    const region = result.region !== null ? regionName(result.region) : null
    if (region !== null) facts.push(t('key.result.region', { region }))
    if (result.balance !== null) facts.push(t('key.result.balance', { amount: f.credits(result.balance.available, result.balance.unit) }))
    if (result.latencyMs !== null) facts.push(t('key.result.latency', { ms: Math.round(result.latencyMs) }))
    return (
      <Callout tone="success" title={t('key.result.ok')}>
        <p data-selectable>{facts.length > 0 ? facts.join(' · ') : text(result.message)}</p>
      </Callout>
    )
  }

  const kind = result.failure ?? 'other'
  const tone: CalloutTone = kind === 'network' || kind === 'insufficient_credits' ? 'warning' : 'danger'
  return (
    <Callout tone={tone} title={t(`key.result.${kind}.title`)}>
      <p data-selectable>{text(result.message)}</p>
      <p className="pt-1">{t(`key.result.${kind}.advice`)}</p>
    </Callout>
  )
}

/** The outcome can mount below the visible part of the step. */
const intoView = (element: HTMLElement | null): void => element?.scrollIntoView({ block: 'nearest' })

export interface KeyFormProps {
  catalog: Model3dProviderCatalog
}

export function KeyForm({ catalog }: KeyFormProps) {
  const { t } = useTranslation('onboarding')
  const text = useText()
  const f = useFormat()
  const regionName = useRegionName(catalog)
  const unlocks = useUnlocks(catalog)
  const statuses = useSecretsStore((state) => state.statuses)
  const statusOf = (slot: SecretSlot): SecretStatus | undefined => statuses.find((row) => row.slot === slot)

  const modes = useMemo(() => catalog.credentials.filter((mode) => mode.slots.length > 0), [catalog])
  const [modeId, setModeId] = useState(() => (modes.find((mode) => mode.slots.every((slot) => statusOf(slot)?.present === true)) ?? modes[0])?.id ?? '')
  const mode = modes.find((row) => row.id === modeId) ?? modes[0]

  const [values, setValues] = useState<Partial<Record<SecretSlot, string>>>({})
  const [revealed, setRevealed] = useState(false)
  const [missing, setMissing] = useState<SecretSlot | null>(null)
  const [result, setResult] = useState<SecretTestResult | null>(null)

  const storedRegion = useSetting((settings) => settings.model3d.providers[catalog.id].region)
  const [pickedRegion, setPickedRegion] = useState<string | null>(null)
  const region = pickedRegion ?? storedRegion

  const slotInfo = (slot: SecretSlot): (typeof SECRET_SLOTS)[number] | undefined => SECRET_SLOTS.find((row) => row.slot === slot)
  const hasRegion = catalog.regions.length > 0 && (mode?.slots.some((slot) => slotInfo(slot)?.hasRegion === true) ?? false)
  // Tripo has one key per region: the credential picks the region, a different selected one goes back to `auto`
  const boundRegion = mode !== undefined && mode.region !== undefined && catalog.regions.some((row) => row.id === mode.region) ? mode.region : null
  const hostOf = (row: CredentialMode): string | null => {
    const base = row.region !== undefined ? catalog.regions.find((region) => region.id === row.region)?.baseUrl : undefined
    return base === undefined ? null : new URL(base).host
  }

  const test = useAsyncCallback(
    async (): Promise<SecretTestResult | null> => {
      if (mode === undefined || tooLong) return null
      const store = useSecretsStore.getState()
      const typed = mode.slots.map((slot) => ({ slot, value: (values[slot] ?? '').trim() }))
      const lacking = typed.find(({ slot, value }) => value === '' && statusOf(slot)?.present !== true)
      if (lacking !== undefined) {
        setMissing(lacking.slot)
        return null
      }
      setMissing(null)
      setResult(null)

      let stored = false
      for (const { slot, value } of typed) {
        if (value === '') continue
        await store.setSecret(slot, value, slotInfo(slot)?.hasRegion === true ? (boundRegion !== null && storedRegion !== boundRegion ? 'auto' : region) : null)
        stored = true
      }
      setValues({})
      setRevealed(false)
      if (!stored && hasRegion && boundRegion === null && region !== storedRegion) {
        const providers: NonNullable<NonNullable<SettingsPatch['model3d']>['providers']> = {}
        providers[catalog.id] = { region }
        await useSettingsStore.getState().patch({ model3d: { providers } })
      }
      const first = mode.slots[0]
      return first === undefined ? null : store.testSecret(first)
    },
    { onSuccess: (outcome) => setResult(outcome) }
  )

  if (mode === undefined) return null
  const anyStored = mode.slots.some((slot) => statusOf(slot)?.present === true)
  const anyTyped = mode.slots.some((slot) => (values[slot] ?? '').trim() !== '')
  const tooLong = mode.slots.some((slot) => (values[slot] ?? '').length > SECRET_MAX_LENGTH)

  // region picked here, else the one the key was accepted in, else the default console
  const keyRegion = boundRegion ?? (region !== 'auto' ? region : (result?.region ?? mode.slots.map((slot) => statusOf(slot)?.region ?? null).find((id) => id !== null) ?? null))
  const consoleRegion = catalog.regions.find((row) => row.id === keyRegion)
  const consoleUrl = consoleRegion?.console ?? catalog.homepage
  const consoleName = consoleRegion?.console !== undefined && consoleRegion.console !== catalog.homepage ? regionName(consoleRegion.id) : null
  const needsReentry = mode.slots.some((slot) => statusOf(slot)?.needsReentry === true)

  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault()
        void test.run()
      }}
    >
      {modes.length > 1 && (
        <Field label={t('key.mode')}>
          <RadioCards
            columns={1}
            size="sm"
            disabled={test.loading}
            value={mode.id}
            onValueChange={(next) => {
              setModeId(next)
              setMissing(null)
              setResult(null)
            }}
            options={modes.map((row) => ({ value: row.id, title: text(row.label), description: [hostOf(row), unlocks(row)].filter((part) => part !== null).join(' · ') }))}
            clampDescription={false}
          />
        </Field>
      )}

      {mode.slots.map((slot, index) => {
        const info = slotInfo(slot)
        const label = info !== undefined ? text(info.label) : slot
        const status = statusOf(slot)
        const value = values[slot] ?? ''
        const prefix = index === 0 ? mode.keyPrefix : null
        const placeholder =
          status?.present === true && status.hint !== null
            ? t('key.placeholderSaved', { hint: status.hint })
            : prefix !== null
              ? t('key.placeholderPrefix', { prefix })
              : t('key.placeholder')
        const offPrefix = prefix !== null && value.trim() !== '' && !value.trim().startsWith(prefix)
        const over = value.length > SECRET_MAX_LENGTH
        return (
          <Field
            key={slot}
            label={label}
            error={over ? t('key.tooLong', { length: f.number(value.length), max: f.number(SECRET_MAX_LENGTH) }) : missing === slot ? t('key.missing', { label }) : undefined}
            hint={offPrefix ? <span className="text-warning">{t('key.prefixWarning', { prefix })}</span> : undefined}
          >
            <Input
              type={revealed ? 'text' : 'password'}
              value={value}
              readOnly={test.loading}
              placeholder={placeholder}
              onChange={(event) => {
                const next = event.target.value
                setValues((current) => ({ ...current, [slot]: next }))
                if (missing === slot) setMissing(null)
                setResult(null)
              }}
              suffix={
                <button
                  type="button"
                  aria-label={t(revealed ? 'key.hide' : 'key.show')}
                  aria-pressed={revealed}
                  onClick={() => setRevealed(!revealed)}
                  className="-mr-1 flex size-6 cursor-default items-center justify-center rounded-xs text-subtle transition-colors duration-150 hover:bg-hover hover:text-fg"
                >
                  {revealed ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                </button>
              }
            />
          </Field>
        )
      })}

      {hasRegion && boundRegion === null && (
        <Field label={t('key.region')} hint={t('key.regionHint')}>
          <SegmentedControl
            size="sm"
            disabled={test.loading}
            value={region}
            onValueChange={(next) => {
              setPickedRegion(next)
              setResult(null)
            }}
            options={['auto', ...catalog.regions.map((row) => row.id)].map((id) => ({ value: id, label: regionName(id) ?? id }))}
            className="self-start"
          />
        </Field>
      )}

      {needsReentry && !anyTyped && (
        <Callout tone="warning" compact>
          {t('key.needsReentry')}
        </Callout>
      )}

      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" loading={test.loading} disabled={(!anyTyped && !anyStored) || tooLong} leadingIcon={<PlugZap aria-hidden />}>
          {t(anyTyped || !anyStored ? 'key.test' : 'key.retest')}
        </Button>
        {consoleUrl !== null && (
          <ExternalLinkButton url={consoleUrl} size="md">
            {consoleName !== null ? t('key.getKeyIn', { region: consoleName }) : t('key.getKey')}
          </ExternalLinkButton>
        )}
        {test.loading && <span className="min-w-0 truncate text-sm text-subtle">{t('key.testing')}</span>}
      </div>

      {test.error !== null && (
        <div ref={intoView} className="scroll-mb-4">
          <ErrorCallout error={test.error} title={t('key.saveFailed')} onDismiss={test.reset} />
        </div>
      )}
      {result !== null && !test.loading && (
        <div ref={intoView} className="scroll-mb-4">
          <TestResult result={result} catalog={catalog} />
        </div>
      )}
    </form>
  )
}
