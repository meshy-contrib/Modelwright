import { KeyRound } from 'lucide-react'
import type { ImageDialect, ImageModelDescriptor, ImageProviderCatalog } from '@shared/domain/image'
import { IMAGE_PROVIDER_IDS } from '@shared/domain/provider'
import type { ImageProviderId } from '@shared/domain/provider'
import { useFormat, useText, useTranslation } from '@/i18n'
import { useProviderCatalogs, useProvidersStore, useSecretStatus, useSetting } from '@/stores'
import { Button, Field, Select, Skeleton } from '@/ui'
import type { SelectOption } from '@/ui'
import { FormRow, Group, LABEL_WIDTH, MONO_INPUT, Row } from '../components/layout'
import { MainlandCallout, mainlandOf, needsProxy, useMainlandMark } from '../components/mainland'
import { StoredEndpointNote, saveEndpoint, useEndpointDraftError } from '../components/endpoint'
import { TestButton, TestOutcome, useSecretTest } from '../components/secrets'
import { TextSettingField } from '../components/TextSetting'
import { saveSettings } from '../lib/save'
import { KeyRow, ModelPicker, ServiceCard, useServiceStatus } from './parts'
import type { ModelChoice } from './parts'

const NONE = '@none'
const DIALECTS: readonly ImageDialect[] = ['openai', 'ark', 'dashscope', 'siliconflow', 'zhipu', 'custom']

function isDialect(id: string): id is ImageDialect {
  return (DIALECTS as readonly string[]).includes(id)
}

function useImageChoices(): (models: readonly ImageModelDescriptor[]) => ModelChoice[] {
  const { t } = useTranslation('settings')
  const text = useText()
  const f = useFormat()
  return (models) =>
    models.map((model) => {
      const facts = [model.maxRefs > 0 ? t('services.image.facts.refs', { count: model.maxRefs }) : t('services.image.facts.textOnly')]
      if (model.transparent === 'native') facts.push(t('services.image.facts.transparent'))
      if (model.promptLang === 'zh') facts.push(t('services.image.facts.promptZh'))
      else if (model.promptLang === 'en') facts.push(t('services.image.facts.promptEn'))
      if (model.retiresAt !== null) facts.push(t('services.image.facts.retires', { date: model.retiresAt }))
      else if (model.deprecated !== undefined) {
        facts.push(
          model.deprecated.replacement !== null
            ? t('services.image.facts.deprecatedFor', { date: model.deprecated.since, replacement: model.deprecated.replacement })
            : t('services.image.facts.deprecated', { date: model.deprecated.since })
        )
      }
      if (model.note !== undefined) facts.push(text(model.note))
      return {
        id: model.id,
        label: text(model.label),
        description: facts.join(' · '),
        meta: model.price !== null ? t(model.price.from === true ? 'services.image.facts.perImageFrom' : 'services.image.facts.perImage', { price: f.credits(model.price.amount, model.price.currency) }) : undefined
      }
    })
}

function OpenAiCompatCard({ catalog, isDefault }: { catalog: ImageProviderCatalog; isDefault: boolean }) {
  const { t } = useTranslation('settings')
  const endpointError = useEndpointDraftError()
  const text = useText()
  const choices = useImageChoices()
  const mark = useMainlandMark()
  const config = useSetting((s) => s.image.openaiCompat)
  const status = useServiceStatus('image', catalog.id)
  const profile = catalog.profiles.find((p) => p.id === config.dialect)
  const mainland = mainlandOf(profile, catalog)

  const dialects: SelectOption<ImageDialect>[] = catalog.profiles.flatMap((p) =>
    isDialect(p.id) ? [{ value: p.id, label: text(p.label), description: t(`services.image.dialect.${p.id}`), meta: mark(mainlandOf(p, catalog)) }] : []
  )
  const setDialect = (dialect: ImageDialect): void => {
    if (dialect === config.dialect) return
    const next = catalog.profiles.find((p) => p.id === dialect)
    const patch: { dialect: ImageDialect; baseUrl?: string; model?: string } = { dialect }
    if (next !== undefined && next.baseUrl !== '') patch.baseUrl = next.baseUrl
    const recommended = next?.models.find((m) => m.default) ?? next?.models[0]
    if (recommended !== undefined) patch.model = recommended.id
    void saveSettings({ image: { openaiCompat: patch } })
  }

  return (
    <ServiceCard name={text(catalog.label)} isDefault={isDefault} configured={status?.configured} keyPage={profile?.homepage ?? catalog.homepage}>
      <Row>
        <Field
          layout="horizontal"
          labelWidth={LABEL_WIDTH}
          label={t('services.image.dialect.label')}
          hint={
            <>
              {mainland === 'direct' && `${mark(mainland) ?? ''} · `}
              {t(`services.image.dialect.${config.dialect}`)}
            </>
          }
        >
          <Select<ImageDialect> className="max-w-90" contentClassName="max-w-[560px]" options={dialects} value={config.dialect} onValueChange={setDialect} />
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
          placeholder={profile !== undefined && profile.baseUrl !== '' ? profile.baseUrl : 'https://'}
          inputClassName={MONO_INPUT}
          className="max-w-[520px]"
          validate={(draft) => (draft === '' ? t('services.field.baseUrlRequired') : endpointError(draft))}
          onCommit={(baseUrl) => saveEndpoint(baseUrl, { image: { openaiCompat: { baseUrl } } })}
        />
      </Row>
      <FormRow label={t('services.field.model')}>
        <ModelPicker
          label={t('services.field.model')}
          models={choices(profile?.models ?? [])}
          value={config.model}
          allowCustom={catalog.customEndpoint}
          onChange={(model) => saveSettings({ image: { openaiCompat: { model } } })}
        />
      </FormRow>
      <KeyRow slot="image.openai-compat" endpoint={`${config.dialect}|${config.baseUrl}|${config.model}`} />
    </ServiceCard>
  )
}

function TripoImageCard({ catalog, isDefault, onOpenProviders }: { catalog: ImageProviderCatalog; isDefault: boolean; onOpenProviders: () => void }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const choices = useImageChoices()
  const config = useSetting((s) => s.image.tripoImage)
  const status = useServiceStatus('image', catalog.id)
  const chinaKey = useSecretStatus('tripo')
  const globalKey = useSecretStatus('tripo_global')
  const [first, second] = status?.region === 'global' ? [globalKey, chinaKey] : [chinaKey, globalKey]
  const key = [first, second].find((k) => k?.present) ?? first
  const test = useSecretTest(key?.slot === 'tripo_global' ? 'tripo_global' : 'tripo', () => void useProvidersStore.getState().refreshStatus())
  const present = key?.present ?? false
  return (
    <ServiceCard name={text(catalog.label)} tagline={t('services.image.tripo.reuse')} isDefault={isDefault} configured={status?.configured}>
      <FormRow label={t('services.field.key')}>
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          {present ? (
            <span className="flex min-w-0 items-center gap-2">
              <KeyRound aria-hidden className="size-4 shrink-0 text-subtle" />
              <span className="text-base text-muted">{t('services.image.tripo.keyReady')}</span>
              <span className="font-mono text-base text-fg">{t('secret.hint', { hint: key?.hint ?? '' })}</span>
            </span>
          ) : (
            <span className="text-base text-subtle">{t('services.image.tripo.keyMissing')}</span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {present ? (
              <TestButton test={test} label={t('services.image.tripo.testKey')} />
            ) : (
              <Button size="sm" variant="outline" onClick={onOpenProviders}>
                {t('services.image.tripo.goProviders')}
              </Button>
            )}
          </span>
        </div>
        <TestOutcome test={test} />
      </FormRow>
      <FormRow label={t('services.field.model')}>
        <ModelPicker
          label={t('services.field.model')}
          models={choices(catalog.profiles[0]?.models ?? [])}
          value={config.model}
          allowCustom={catalog.customEndpoint}
          onChange={(model) => saveSettings({ image: { tripoImage: { model } } })}
        />
      </FormRow>
    </ServiceCard>
  )
}

function GeminiCard({ catalog, isDefault }: { catalog: ImageProviderCatalog; isDefault: boolean }) {
  const { t } = useTranslation('settings')
  const endpointError = useEndpointDraftError()
  const text = useText()
  const choices = useImageChoices()
  const config = useSetting((s) => s.image.gemini)
  const status = useServiceStatus('image', catalog.id)
  const profile = catalog.profiles[0]
  const official = profile?.baseUrl ?? ''
  const mainland = mainlandOf(profile, catalog)
  return (
    <ServiceCard name={text(catalog.label)} isDefault={isDefault} configured={status?.configured} keyPage={profile?.homepage ?? catalog.homepage}>
      {needsProxy(mainland) && (
        <Row>
          <MainlandCallout availability={mainland} />
        </Row>
      )}
      <KeyRow slot="image.gemini" endpoint={`${config.baseUrl ?? ''}|${config.model}`} />
      <FormRow label={t('services.field.model')}>
        <ModelPicker
          label={t('services.field.model')}
          models={choices(profile?.models ?? [])}
          value={config.model}
          allowCustom={catalog.unlistedModel !== null}
          onChange={(model) => saveSettings({ image: { gemini: { model } } })}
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
          placeholder={official}
          inputClassName={MONO_INPUT}
          className="max-w-[520px]"
          validate={(draft) => (draft === '' ? null : endpointError(draft))}
          onCommit={(next) => saveEndpoint(next, { image: { gemini: { baseUrl: next === '' ? null : next } } })}
        />
      </Row>
    </ServiceCard>
  )
}

export function ImageTab({ onOpenProviders }: { onOpenProviders: () => void }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const catalogs = useProviderCatalogs()
  const defaultProvider = useSetting((s) => s.image.defaultProvider)
  const dialect = useSetting((s) => s.image.openaiCompat.dialect)
  const statuses = useProvidersStore((s) => s.statuses)
  if (catalogs === null) {
    return (
      <div className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-16 rounded-lg" />
        <Skeleton className="h-56 rounded-lg" />
      </div>
    )
  }
  const catalogOf = (id: ImageProviderId): ImageProviderCatalog | undefined => catalogs.image.find((c) => c.id === id)
  const configured = (id: ImageProviderId): boolean => statuses.some((row) => row.ref.family === 'image' && row.ref.id === id && row.configured)
  const profileInUse = (catalog: ImageProviderCatalog): ImageProviderCatalog['profiles'][number] | undefined =>
    catalog.id === 'openai-compat' ? catalog.profiles.find((p) => p.id === dialect) : catalog.profiles[0]

  const options: SelectOption[] = [
    { value: NONE, label: t('services.image.default.none'), description: t('services.image.default.noneDescription') },
    ...IMAGE_PROVIDER_IDS.flatMap((id) => {
      const catalog = catalogOf(id)
      if (catalog === undefined) return []
      const ready = configured(id)
      return [
        {
          value: id,
          label: text(catalog.label),
          description: needsProxy(mainlandOf(profileInUse(catalog), catalog)) ? t('mainland.badge') : undefined,
          meta: ready ? undefined : t('services.image.default.needsSetup'),
          disabled: !ready && id !== defaultProvider
        }
      ]
    })
  ]
  const openai = catalogOf('openai-compat')
  const tripo = catalogOf('tripo-image')
  const gemini = catalogOf('gemini')

  return (
    <div>
      <Group>
        <Row>
          <Field
            layout="inline"
            label={t('services.image.default.title')}
            hint={
              defaultProvider === null ? (
                t('services.image.default.offHint')
              ) : configured(defaultProvider) || statuses.length === 0 ? (
                t('services.image.default.onHint')
              ) : (
                <span className="text-warning">{t('services.image.default.brokenHint')}</span>
              )
            }
          >
            <Select
              className="w-64"
              align="end"
              options={options}
              value={defaultProvider ?? NONE}
              onValueChange={(next) => void saveSettings({ image: { defaultProvider: next === NONE ? null : (next as ImageProviderId) } })}
            />
          </Field>
        </Row>
      </Group>
      <div className="flex flex-col gap-4">
        {openai !== undefined && <OpenAiCompatCard catalog={openai} isDefault={defaultProvider === 'openai-compat'} />}
        {tripo !== undefined && <TripoImageCard catalog={tripo} isDefault={defaultProvider === 'tripo-image'} onOpenProviders={onOpenProviders} />}
        {gemini !== undefined && <GeminiCard catalog={gemini} isDefault={defaultProvider === 'gemini'} />}
      </div>
    </div>
  )
}
