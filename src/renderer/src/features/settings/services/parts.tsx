import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ProviderConfigStatus, ProviderFamily } from '@shared/domain/provider'
import type { KeySlot } from '@shared/domain/settings'
import { ExternalLinkButton } from '@/features/common'
import { useTranslation } from '@/i18n'
import { useProvidersStore, useSecretStatus } from '@/stores'
import { Badge, Card, Select } from '@/ui'
import type { SelectOption } from '@/ui'
import { FormRow, MONO_INPUT, Note } from '../components/layout'
import { SecretControl, TestButton, TestOutcome, useSecretTest } from '../components/secrets'
import { TextSetting } from '../components/TextSetting'

// status + card frame

export function useServiceStatus(family: Exclude<ProviderFamily, 'model3d'>, id: string): ProviderConfigStatus | undefined {
  return useProvidersStore((s) => s.statuses.find((row) => row.ref.family === family && row.ref.id === id))
}

export interface ServiceCardProps {
  name: string
  /** One line under the name. */
  tagline?: ReactNode
  isDefault: boolean
  configured: boolean | undefined
  keyPage?: string | null
  children: ReactNode
}

export function ServiceCard({ name, tagline, isDefault, configured, keyPage, children }: ServiceCardProps) {
  const { t } = useTranslation('settings')
  return (
    <Card role="group" aria-label={name}>
      <div className="flex items-start gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-md leading-5 font-semibold text-fg">{name}</h3>
            {isDefault && <Badge tone="accent">{t('state.isDefault')}</Badge>}
            {configured !== undefined && (
              <Badge tone={configured ? 'success' : 'neutral'} appearance={configured ? 'soft' : 'outline'}>
                {configured ? t('state.configured') : t('state.notConfigured')}
              </Badge>
            )}
          </div>
          {tagline !== undefined && tagline !== null && <p className="mt-0.5 text-sm text-muted">{tagline}</p>}
        </div>
        {keyPage !== undefined && keyPage !== null && (
          <ExternalLinkButton url={keyPage} className="shrink-0">
            {t('providers.card.getKey')}
          </ExternalLinkButton>
        )}
      </div>
      <div className="divide-y divide-line border-t border-line">{children}</div>
    </Card>
  )
}

// key row

export interface KeyRowProps {
  slot: KeySlot
  /** The endpoint works without a key (`keyOptional`, e.g. Ollama). A stored key is still sent. */
  optional?: boolean
  /** Address and model; a change drops the test result. */
  endpoint?: string
}

export function KeyRow({ slot, optional = false, endpoint }: KeyRowProps) {
  const { t } = useTranslation('settings')
  const refresh = (): void => void useProvidersStore.getState().refreshStatus()
  const test = useSecretTest(slot, refresh, endpoint)
  const present = useSecretStatus(slot)?.present ?? false
  return (
    <FormRow label={optional ? t('services.field.keyOptional') : t('services.field.key')} hint={optional ? t('services.field.keyOptionalHint') : undefined}>
      <SecretControl
        slot={slot}
        onChanged={refresh}
        actions={<TestButton test={test} />}
        emptyActions={optional && !present ? <TestButton test={test} label={t('test.endpoint')} size="md" /> : undefined}
      />
      <TestOutcome test={test} />
    </FormRow>
  )
}

// model picker

export interface ModelChoice {
  id: string
  label: string
  description?: string
  meta?: ReactNode
}

export interface ModelPickerProps {
  models: readonly ModelChoice[]
  /** '' = none */
  value: string
  allowCustom: boolean
  none?: { label: string; description?: string }
  /** Resolves false when refused. */
  onChange: (model: string) => Promise<boolean>
  label: string
}

const CUSTOM = '@custom'
const NONE = '@none'

/** Catalog models plus a free text id. A stored id missing from the catalog shows as typed text. */
export function ModelPicker({ models, value, allowCustom, none, onChange, label }: ModelPickerProps) {
  const { t } = useTranslation('settings')
  const listed = models.some((model) => model.id === value)
  const isNone = value === '' && none !== undefined
  const [typing, setTyping] = useState(false)
  const modelsKey = models.map((model) => model.id).join('|')
  useEffect(() => setTyping(false), [modelsKey])

  const selectable = models.length > 0 || none !== undefined
  const custom = allowCustom && (typing || (!listed && !isNone) || !selectable)
  const [message, setMessage] = useState<string | null>(null)

  const options: SelectOption[] = [
    ...(none !== undefined ? [{ value: NONE, label: none.label, description: none.description }] : []),
    ...models.map((model) => ({ value: model.id, label: model.label, description: model.description, meta: model.meta })),
    ...(allowCustom ? [{ value: CUSTOM, label: t('services.model.custom') }] : [])
  ]

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {selectable && (
        <Select
          aria-label={label}
          className="max-w-90"
          contentClassName="max-w-[520px]"
          options={options}
          value={custom ? CUSTOM : isNone ? NONE : listed ? value : undefined}
          onValueChange={(next) => {
            if (next === CUSTOM) {
              setTyping(true)
              return
            }
            setTyping(false)
            void onChange(next === NONE ? '' : next)
          }}
        />
      )}
      {!custom && listed && (() => {
        const chosen = models.find((model) => model.id === value)
        if (chosen === undefined || (chosen.description === undefined && chosen.meta === undefined)) return null
        return (
          <Note>
            {chosen.description}
            {chosen.description !== undefined && chosen.meta !== undefined && ' · '}
            {chosen.meta}
          </Note>
        )
      })()}
      {custom && (
        <>
          <TextSetting
            aria-label={label}
            className="max-w-90"
            inputClassName={MONO_INPUT}
            placeholder={t('services.model.customPlaceholder')}
            value={listed && typing ? '' : value}
            invalid={message !== null || (value === '' && none === undefined && !typing) || undefined}
            validate={(draft) => (draft === '' && none === undefined ? t('services.field.modelRequired') : null)}
            onMessage={setMessage}
            onCommit={async (next) => {
              const saved = await onChange(next)
              if (saved) setTyping(false)
              return saved
            }}
          />
          {message !== null ? (
            <p role="alert" className="text-sm text-danger">
              {message}
            </p>
          ) : value === '' && none === undefined ? (
            <p className="text-sm text-danger">{t('services.field.modelRequired')}</p>
          ) : (
            <Note>{t('services.model.customHint')}</Note>
          )}
        </>
      )}
    </div>
  )
}
