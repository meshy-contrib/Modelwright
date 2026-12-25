import type { LlmModelDescriptor, LlmProviderCatalog, LlmProviderId } from '@shared/domain/provider'
import { LLM_PROVIDER_IDS } from '@shared/domain/provider'
import type { LlmSettings } from '@shared/domain/settings'
import { useText, useTranslation } from '@/i18n'
import { useProviderCatalogs, useProvidersStore, useSecretStatus, useSetting } from '@/stores'
import { Field, Select, Skeleton, Switch } from '@/ui'
import type { SelectOption } from '@/ui'
import { FormRow, Group, LABEL_WIDTH, MONO_INPUT, Row } from '../components/layout'
import { MainlandCallout, mainlandOf, needsProxy, useMainlandMark } from '../components/mainland'
import { StoredEndpointNote, saveEndpoint, useEndpointDraftError } from '../components/endpoint'
import { TextSettingField } from '../components/TextSetting'
import { saveSettings } from '../lib/save'
import { KeyRow, ModelPicker, ServiceCard, useServiceStatus } from './parts'
import type { ModelChoice } from './parts'

const NONE = '@none'
const CUSTOM_PROFILE = 'custom'

type Structured = LlmSettings['openaiCompat']['unlisted']['structured']
const STRUCTURED: readonly Structured[] = ['json_schema', 'json_object', 'none']

function useLlmChoices(): (models: readonly LlmModelDescriptor[]) => ModelChoice[] {
  const { t } = useTranslation('settings')
  const text = useText()
  return (models) =>
    models.map((model) => ({
      id: model.id,
      label: text(model.label),
      description: [
        model.vision ? t('services.llm.caps.vision') : t('services.llm.caps.noVision'),
        t(`services.llm.caps.structured.${model.structured}`),
        ...(model.note !== undefined ? [text(model.note)] : [])
      ].join(' · '),
      meta: model.default ? t('services.model.recommended') : undefined
    }))
}

function AnthropicCard({ catalog, isDefault }: { catalog: LlmProviderCatalog; isDefault: boolean }) {
  const { t } = useTranslation('settings')
  const endpointError = useEndpointDraftError()
  const text = useText()
  const choices = useLlmChoices()
  const config = useSetting((s) => s.llm.anthropic)
  const status = useServiceStatus('llm', catalog.id)
  const profile = catalog.profiles[0]
  const mainland = mainlandOf(profile, catalog)
  return (
    <ServiceCard name={text(catalog.label)} isDefault={isDefault} configured={status?.configured} keyPage={profile?.homepage ?? catalog.homepage}>
      {needsProxy(mainland) && (
        <Row>
          <MainlandCallout availability={mainland} />
        </Row>
      )}
      <KeyRow slot="llm.anthropic" endpoint={`${config.baseUrl ?? ''}|${config.model}`} />
      <FormRow label={t('services.field.model')}>
        <ModelPicker
          label={t('services.field.model')}
          models={choices(profile?.models ?? [])}
          value={config.model}
          allowCustom={catalog.customEndpoint}
          onChange={(model) => saveSettings({ llm: { anthropic: { model } } })}
        />
      </FormRow>
      <Row>
        <TextSettingField
          layout="horizontal"
          labelWidth={LABEL_WIDTH}
          label={t('services.field.baseUrlOptional')}
          hint={
            <>
              {t('services.field.baseUrlOfficial')}
              <StoredEndpointNote url={config.baseUrl} />
            </>
          }
          value={config.baseUrl ?? ''}
          placeholder={profile?.baseUrl ?? ''}
          inputClassName={MONO_INPUT}
          className="max-w-[520px]"
          validate={(draft) => (draft === '' ? null : endpointError(draft))}
          onCommit={(next) => saveEndpoint(next, { llm: { anthropic: { baseUrl: next === '' ? null : next } } })}
        />
      </Row>
    </ServiceCard>
  )
}

function OpenAiCompatCard({ catalog, isDefault }: { catalog: LlmProviderCatalog; isDefault: boolean }) {
  const { t } = useTranslation('settings')
  const endpointError = useEndpointDraftError()
  const text = useText()
  const choices = useLlmChoices()
  const mark = useMainlandMark()
  const config = useSetting((s) => s.llm.openaiCompat)
  const status = useServiceStatus('llm', catalog.id)

  const profile = catalog.profiles.find((p) => p.id === config.profile)
  const listed = profile?.models.find((m) => m.id === config.model)
  const unlisted = config.model !== '' && listed === undefined
  const vision = listed !== undefined ? listed.vision : config.unlisted.vision
  const mainland = mainlandOf(profile, catalog)

  const profiles: SelectOption[] = [
    ...catalog.profiles.map((p) => ({ value: p.id, label: text(p.label), description: p.baseUrl, meta: mark(mainlandOf(p, catalog)) })),
    ...(catalog.customEndpoint ? [{ value: CUSTOM_PROFILE, label: t('services.llm.profile.custom'), description: t('services.llm.profile.customDescription') }] : [])
  ]
  const setProfile = (id: string): void => {
    if (id === config.profile) return
    const next = catalog.profiles.find((p) => p.id === id)
    // a preset sets address and recommended model, `custom` keeps them; the vision model is cleared either way
    const recommended = next?.models.find((m) => m.default) ?? next?.models[0]
    void saveSettings({
      llm: {
        openaiCompat: {
          profile: id,
          ...(next !== undefined ? { baseUrl: next.baseUrl, model: recommended?.id ?? '' } : {}),
          visionModel: null
        }
      }
    })
  }

  const visionChoices = choices((profile?.models ?? []).filter((m) => m.vision && m.id !== config.model))

  return (
    <ServiceCard name={text(catalog.label)} isDefault={isDefault} configured={status?.configured} keyPage={profile?.homepage ?? catalog.homepage}>
      <Row>
        <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('services.llm.profile.label')} hint={mainland === 'direct' ? mark(mainland) : undefined}>
          <Select className="max-w-90" contentClassName="max-w-[520px]" options={profiles} value={config.profile} onValueChange={setProfile} />
        </Field>
        {needsProxy(mainland) && (
          <div className="mt-2" style={{ paddingLeft: LABEL_WIDTH + 12 }}>
            <MainlandCallout availability={mainland} />
          </div>
        )}
      </Row>
      <Row>
        <TextSettingField
          layout="horizontal"
          labelWidth={LABEL_WIDTH}
          label={t('services.field.baseUrl')}
          hint={<StoredEndpointNote url={config.baseUrl} />}
          value={config.baseUrl}
          placeholder={profile?.baseUrl ?? 'https://'}
          inputClassName={MONO_INPUT}
          className="max-w-[520px]"
          validate={(draft) => (draft === '' ? t('services.field.baseUrlRequired') : endpointError(draft))}
          onCommit={(baseUrl) => saveEndpoint(baseUrl, { llm: { openaiCompat: { baseUrl } } })}
        />
      </Row>
      <FormRow label={t('services.field.model')}>
        <ModelPicker
          label={t('services.field.model')}
          models={choices(profile?.models ?? [])}
          value={config.model}
          allowCustom={catalog.customEndpoint}
          onChange={(model) => saveSettings({ llm: { openaiCompat: { model } } })}
        />
      </FormRow>
      {unlisted && (
        <FormRow label={t('services.llm.unlisted.title')} hint={t('services.llm.unlisted.hint')}>
          <div className="flex flex-col gap-2">
            <Field layout="inline" label={t('services.llm.unlisted.vision')} className="max-w-90">
              <Switch checked={config.unlisted.vision} onCheckedChange={(checked) => void saveSettings({ llm: { openaiCompat: { unlisted: { vision: checked } } } })} />
            </Field>
            <Field layout="vertical" label={t('services.llm.unlisted.structured')} className="max-w-90">
              <Select<Structured>
                options={STRUCTURED.map((value) => ({
                  value,
                  label: t(`services.llm.unlisted.structuredOption.${value}`),
                  description: t(`services.llm.unlisted.structuredDescription.${value}`)
                }))}
                value={config.unlisted.structured}
                onValueChange={(next) => void saveSettings({ llm: { openaiCompat: { unlisted: { structured: next } } } })}
              />
            </Field>
          </div>
        </FormRow>
      )}
      {(!vision || config.visionModel !== null) && config.model !== '' && (
        <FormRow label={t('services.llm.vision.label')} hint={t('services.llm.vision.hint')}>
          <ModelPicker
            label={t('services.llm.vision.label')}
            models={visionChoices}
            value={config.visionModel ?? ''}
            allowCustom={catalog.customEndpoint}
            none={{ label: t('services.llm.vision.none'), description: t('services.llm.vision.noneDescription') }}
            onChange={(model) => saveSettings({ llm: { openaiCompat: { visionModel: model === '' ? null : model } } })}
          />
        </FormRow>
      )}
      <KeyRow slot="llm.openai-compat" optional={profile?.keyOptional === true} endpoint={`${config.profile}|${config.baseUrl}|${config.model}`} />
    </ServiceCard>
  )
}

export function LlmTab() {
  const { t } = useTranslation('settings')
  const text = useText()
  const catalogs = useProviderCatalogs()
  const defaultProvider = useSetting((s) => s.llm.defaultProvider)
  const compatProfile = useSetting((s) => s.llm.openaiCompat.profile)
  const statuses = useProvidersStore((s) => s.statuses)
  const anthropicKey = useSecretStatus('llm.anthropic')?.present ?? false
  const compatKey = useSecretStatus('llm.openai-compat')?.present ?? false
  if (catalogs === null) {
    return (
      <div className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-16 rounded-lg" />
        <Skeleton className="h-56 rounded-lg" />
      </div>
    )
  }
  const catalogOf = (id: LlmProviderId): LlmProviderCatalog | undefined => catalogs.llm.find((c) => c.id === id)
  const configured = (id: LlmProviderId): boolean => statuses.some((row) => row.ref.family === 'llm' && row.ref.id === id && row.configured)
  const profileInUse = (catalog: LlmProviderCatalog): LlmProviderCatalog['profiles'][number] | undefined =>
    catalog.id === 'openai-compat' ? catalog.profiles.find((p) => p.id === compatProfile) : catalog.profiles[0]
  const options: SelectOption[] = [
    { value: NONE, label: t('services.llm.default.none'), description: t('services.llm.default.noneDescription') },
    ...LLM_PROVIDER_IDS.flatMap((id) => {
      const catalog = catalogOf(id)
      if (catalog === undefined) return []
      const ready = configured(id)
      return [
        {
          value: id,
          label: text(catalog.label),
          description: needsProxy(mainlandOf(profileInUse(catalog), catalog)) ? t('mainland.badge') : undefined,
          meta: ready ? undefined : t('services.llm.default.needsSetup'),
          disabled: !ready && id !== defaultProvider
        }
      ]
    })
  ]
  const anthropic = catalogOf('anthropic')
  const openai = catalogOf('openai-compat')
  const chosen = defaultProvider !== null ? catalogOf(defaultProvider) : undefined
  const keyMissing = defaultProvider === 'anthropic' ? !anthropicKey : chosen !== undefined && profileInUse(chosen)?.keyOptional !== true && !compatKey

  return (
    <div>
      <Group>
        <Row>
          <Field
            layout="inline"
            label={t('services.llm.default.title')}
            hint={
              defaultProvider === null ? (
                t('services.llm.default.offHint')
              ) : configured(defaultProvider) || statuses.length === 0 ? (
                t('services.llm.default.onHint')
              ) : (
                <span className="text-warning">
                  {keyMissing ? t('services.llm.default.brokenHint') : t('services.llm.default.brokenEndpointHint')}
                </span>
              )
            }
          >
            <Select
              className="w-64"
              align="end"
              options={options}
              value={defaultProvider ?? NONE}
              onValueChange={(next) => void saveSettings({ llm: { defaultProvider: next === NONE ? null : (next as LlmProviderId) } })}
            />
          </Field>
        </Row>
      </Group>
      <div className="flex flex-col gap-4">
        {anthropic !== undefined && <AnthropicCard catalog={anthropic} isDefault={defaultProvider === 'anthropic'} />}
        {openai !== undefined && <OpenAiCompatCard catalog={openai} isDefault={defaultProvider === 'openai-compat'} />}
      </div>
    </div>
  )
}
