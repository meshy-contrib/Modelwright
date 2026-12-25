import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ImagePlus, X } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import type { InputImage } from '@shared/domain/image'
import type { ExtraParams, TexturePrompt, TextureQuality } from '@shared/domain/provider'
import { Thumb } from '@/features/common'
import { useAsyncCallback, useInvoke } from '@/hooks'
import { useText, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { Button, Field, IconButton, SegmentedControl, Select, Switch, Textarea, cn } from '@/ui'
import type { SegmentedOption, SelectOption } from '@/ui'
import { generationSource, imageIdsOf } from '../frame/recipe'
import type { Shown } from '../frame/useShown'
import { CloudFooter, ProviderField, UnavailableNotice } from './cloud/CloudParts'
import { ExtrasFields } from './cloud/ExtrasFields'
import { REFERENCE_IMAGE_ACCEPT, storeReferenceImage } from './cloud/referenceImage'
import { SourceProblemNotice } from './cloud/SourceProblemNotice'
import { chainsFromTask, sourceProblem } from './cloud/source'
import { useCloudOp, useOpProviders } from './cloud/useCloudOp'
import type { SpecOf } from './cloud/useCloudOp'
import { NoModelPanel, PanelShell } from './PanelShell'
import { TextureRepair } from './TextureRepairPanel'
import { useTextureMode } from './textureMode'
import type { TextureMode } from './textureMode'

type SourceKind = 'text' | 'image' | 'original'

interface TextureForm {
  source: SourceKind
  text: string
  image: InputImage | null
  model: string | null
  pbr: boolean
  quality: TextureQuality
  extra: ExtraParams
}

function defaultQuality(qualities: readonly TextureQuality[]): TextureQuality {
  return qualities.includes('standard') ? 'standard' : (qualities[0] ?? 'standard')
}

function TextureForVersion({ shown, version, top }: { shown: Shown; version: AssetVersion; top: ReactNode }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const providers = useOpProviders('texture', version, shown)
  const { caps, catalog, provider } = providers
  const fileInput = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<TextureForm | null>(null)

  const seedKey = `${version.id}|${provider ?? ''}`
  useEffect(() => setForm(null), [seedKey])
  // the original reference is only available when chaining from this provider's task
  const canKeep = caps !== null && provider !== null && chainsFromTask(caps.source, version, provider)
  useEffect(() => {
    if (form !== null || caps === null) return
    setForm({
      source: caps.promptModes.includes('text') ? 'text' : caps.promptModes.includes('image') ? 'image' : 'original',
      text: '',
      image: null,
      model: caps.models.find((option) => option.default)?.id ?? null,
      pbr: caps.pbr,
      quality: defaultQuality(caps.qualities),
      extra: {}
    })
  }, [form, caps])

  const origin = useMemo(() => generationSource(version, shown.versions), [version, shown.versions])
  const originIds = useMemo(() => (origin === null ? [] : imageIdsOf(origin.request)), [origin])
  const originImages = useInvoke('images:get', { ids: originIds }, { enabled: originIds.length > 0 })

  const upload = useAsyncCallback((file: File) => storeReferenceImage(file), {
    onSuccess: (image) => setForm((current) => (current === null ? current : { ...current, image })),
    onError: (error) => presentError(error, { title: t('texture.image.failed'), id: 'texture-reference' })
  })

  const problem = caps !== null && provider !== null ? sourceProblem(caps.source, version, provider) : null
  const incomplete = form === null ? null : form.source === 'text' && form.text.trim() === '' ? t('texture.incomplete.text') : form.source === 'image' && form.image === null ? t('texture.incomplete.image') : null

  const spec = useMemo<SpecOf<'texture'> | null>(() => {
    if (form === null || problem !== null) return null
    let prompt: TexturePrompt
    if (form.source === 'text') {
      if (form.text.trim() === '') return null
      prompt = { kind: 'text', text: form.text.trim(), styleImage: null }
    } else if (form.source === 'image') {
      if (form.image === null) return null
      prompt = { kind: 'image', image: { kind: 'library', imageId: form.image.id } }
    } else prompt = { kind: 'original' }
    return { op: 'texture', prompt, model: form.model, pbr: form.pbr, textureQuality: form.quality, seed: null, partNames: null, extra: form.extra }
  }, [form, problem])

  const onFixed = useCallback((fixed: SpecOf<'texture'>) => {
    const { prompt } = fixed
    setForm((current) => (current === null ? current : { ...current, text: prompt.kind === 'text' ? prompt.text : current.text, model: fixed.model, pbr: fixed.pbr, quality: fixed.textureQuality, extra: fixed.extra }))
  }, [])
  const cloud = useCloudOp({ op: 'texture', version, provider, spec, onFixed })

  if (providers.unavailable === 'loading') return <NoModelPanel module="texture" shown={{ ...shown, loading: true }} />
  if (providers.unavailable !== null || caps === null || catalog === null || provider === null) {
    return (
      <PanelShell module="texture" shown={shown} target={version}>
        <div className="p-4 pb-0">{top}</div>
        <UnavailableNotice reason={providers.unavailable ?? 'unsupported'} op="texture" />
      </PanelShell>
    )
  }

  const patch = (next: Partial<TextureForm>): void => setForm((current) => (current === null ? current : { ...current, ...next }))
  const sources: SegmentedOption<SourceKind>[] = []
  if (caps.promptModes.includes('text')) sources.push({ value: 'text', label: t('texture.source.text') })
  if (caps.promptModes.includes('image')) sources.push({ value: 'image', label: t('texture.source.image') })
  if (canKeep) sources.push({ value: 'original', label: t('texture.source.original') })
  const models: SelectOption[] = caps.models.map((option) => ({ value: option.id, label: text(option.label), description: option.note !== null ? text(option.note) : undefined }))
  const qualities: SegmentedOption<TextureQuality>[] = caps.qualities.map((quality) => ({ value: quality, label: t(`quality.texture.${quality}`) }))

  return (
    <PanelShell
      module="texture"
      shown={shown}
      target={version}
      footer={<CloudFooter state={cloud} catalog={catalog} submitLabel={t('texture.submit')} incomplete={problem !== null ? t('cloud.source.blocked') : incomplete} />}
    >
      {form !== null && (
        <div className="flex flex-col gap-4 p-4">
          {top}
          <ProviderField providers={providers} version={version} />
          {problem !== null && <SourceProblemNotice problem={problem} provider={text(catalog.label)} />}

          <Field label={t('texture.source.label')}>
            {sources.length > 1 ? (
              <SegmentedControl fullWidth options={sources} value={form.source} onValueChange={(next) => patch({ source: next })} />
            ) : (
              <p className="text-base text-fg">{t(`texture.source.${form.source}`)}</p>
            )}
          </Field>

          {form.source === 'text' && (
            <Field label={t('texture.prompt.label')} hint={t('texture.prompt.hint')}>
              <Textarea minRows={3} maxRows={8} limit={caps.promptMaxChars} placeholder={t('texture.prompt.placeholder')} value={form.text} onChange={(event) => patch({ text: event.target.value })} />
            </Field>
          )}

          {form.source === 'image' && (
            <Field label={t('texture.image.label')} hint={t('texture.image.hint')}>
              <div className="flex flex-col gap-2">
                {form.image !== null ? (
                  <div className="flex items-center gap-2.5 rounded-md border border-line bg-raised p-2">
                    <Thumb src={form.image.url} size={64} fit="cover" />
                    <span className="flex min-w-0 flex-1 flex-col text-sm">
                      <span className="truncate text-fg">{form.image.origin.type === 'file' ? form.image.origin.name : t('texture.image.fromAsset')}</span>
                      <span className="text-xs text-subtle tabular-nums">
                        {form.image.width} × {form.image.height}
                      </span>
                    </span>
                    <IconButton label={t('common:action.remove')} size="sm" onClick={() => patch({ image: null })}>
                      <X aria-hidden />
                    </IconButton>
                  </div>
                ) : (
                  <Button variant="outline" leadingIcon={<ImagePlus aria-hidden />} loading={upload.loading} onClick={() => fileInput.current?.click()}>
                    {t('texture.image.pick')}
                  </Button>
                )}
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  accept={REFERENCE_IMAGE_ACCEPT}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file !== undefined) void upload.run(file)
                  }}
                />
                {form.image === null && (originImages.data?.images.length ?? 0) > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs text-subtle">{t('texture.image.reuse')}</span>
                    <div className="flex flex-wrap gap-1.5">
                      {originImages.data?.images.map((image) => (
                        <button
                          key={image.id}
                          type="button"
                          className={cn('cursor-default rounded-sm ring-accent transition-shadow duration-150 hover:ring-2')}
                          aria-label={t('texture.image.useThis')}
                          onClick={() => patch({ image })}
                        >
                          <Thumb src={image.url} size={52} fit="cover" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Field>
          )}

          {form.source === 'original' && <p className="text-sm text-subtle">{t('texture.original.hint')}</p>}

          {models.length > 0 && (
            <Field label={t('texture.model.label')}>
              <Select options={models} value={form.model ?? undefined} onValueChange={(next) => patch({ model: next })} />
            </Field>
          )}

          {qualities.length > 1 && (
            <Field label={t('texture.quality.label')} hint={t(`texture.quality.hint.${form.quality}`)}>
              <SegmentedControl fullWidth options={qualities} value={form.quality} onValueChange={(next) => patch({ quality: next })} />
            </Field>
          )}

          <Field layout="inline" label={t('texture.pbr.label')} hint={caps.pbr ? t('texture.pbr.hint') : t('texture.pbr.unsupported')} disabled={!caps.pbr}>
            <Switch checked={form.pbr} onCheckedChange={(checked) => patch({ pbr: checked })} />
          </Field>
        </div>
      )}
      {form !== null && <ExtrasFields catalog={catalog} op="texture" value={form.extra} onChange={(extra) => patch({ extra })} />}
    </PanelShell>
  )
}

function ModeSwitch({ onChange, disabled = false }: { onChange?: (mode: TextureMode) => void; disabled?: boolean }) {
  const { t } = useTranslation('workspace')
  const mode = useTextureMode((s) => s.mode)
  const setMode = useTextureMode((s) => s.setMode)
  const options: SegmentedOption<TextureMode>[] = [
    { value: 'repair', label: t('repair.mode.repair') },
    { value: 'cloud', label: t('repair.mode.cloud') }
  ]
  return <SegmentedControl fullWidth options={options} value={mode} disabled={disabled} onValueChange={onChange ?? setMode} aria-label={t('repair.mode.label')} />
}

export function TexturePanel({ shown }: { shown: Shown }) {
  const mode = useTextureMode((s) => s.mode)
  if (shown.asset === null || shown.version === null) return <NoModelPanel module="texture" shown={shown} />
  if (mode === 'repair') return <TextureRepair key={shown.version.id} shown={shown} version={shown.version} top={(requestCloud, saving) => <ModeSwitch disabled={saving} onChange={(next) => { if (next === 'cloud') requestCloud() }} />} />
  return <TextureForVersion shown={shown} version={shown.version} top={<ModeSwitch />} />
}
