import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Search, ShieldCheck } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { TEXT_MOTION_PRESET, defaultRigChoice } from '@shared/domain/provider'
import type { AnimationPreset, ExtraParams, RigCheckRecord, RigType, SkeletonSpec, TextMotionSpec } from '@shared/domain/provider'
import type { AppError, IsoDateTime } from '@shared/common'
import { asAppError } from '@/lib/errors'
import { invoke } from '@/ipc/client'
import { ErrorCallout } from '@/features/common'
import { useInvoke } from '@/hooks'
import { errorMessage, i18n, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { useAdvanced, useSettings } from '@/stores/settings'
import { Button, Callout, Checkbox, Field, Input, NumberField, RadioCards, SegmentedControl, Select, Skeleton, Switch, Textarea, cn } from '@/ui'
import type { RadioCardOption, SegmentedOption, SelectOption } from '@/ui'
import { useDebounced } from '../frame/useDebounced'
import { useWorkspace } from '../store'
import type { Shown } from '../frame/useShown'
import { CloudFooter, ProviderField, UnavailableNotice } from './cloud/CloudParts'
import { ExtrasFields } from './cloud/ExtrasFields'
import { SourceProblemNotice } from './cloud/SourceProblemNotice'
import { nearestSource, sourceProblem } from './cloud/source'
import { useCloudOp, useOpProviders } from './cloud/useCloudOp'
import type { SpecOf } from './cloud/useCloudOp'
import { ExternalClips } from './ExternalClips'
import { WeightFixCard } from './WeightFixCard'
import { NeuronStep } from './NeuronPanel'
import { NoModelPanel, PanelShell } from './PanelShell'

type Step = 'rig' | 'animate' | 'neuron'

const PRESET_PAGE = 60

// rig

interface RigForm {
  rigType: RigType | 'auto'
  skeleton: SkeletonSpec
  outFormat: 'glb' | 'fbx'
  model: string | null
  extra: ExtraParams
}

function RigStep({ shown, version, steps }: { shown: Shown; version: AssetVersion; steps: ReactNode }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const providers = useOpProviders('rig', version, shown)
  const { caps, catalog, provider } = providers
  const [form, setForm] = useState<RigForm | null>(null)

  const seedKey = `${version.id}|${provider ?? ''}`
  useEffect(() => setForm(null), [seedKey])
  useEffect(() => {
    if (form !== null || caps === null) return
    // Tripo: its own skeleton names, which its presets need, and GLB because its FBX has no texture.
    const choice = defaultRigChoice(caps)
    setForm({ rigType: caps.autoDetect ? 'auto' : (caps.rigTypes[0] ?? 'biped'), skeleton: choice.skeleton, outFormat: choice.outFormat, model: choice.model, extra: {} })
  }, [form, caps])

  const problem = caps !== null && provider !== null ? sourceProblem(caps.source, version, provider) : null
  const triangles = version.stats?.triangles ?? null
  const tooDense = caps !== null && caps.maxFaces !== null && triangles !== null && triangles > caps.maxFaces
  const needsTexture = caps !== null && caps.requiresTextured && !version.flags.textured
  const blocked = problem !== null || tooDense || needsTexture

  // Meshy rescales to a given height (default 1.7 m), so send the measured one
  const sourceHeight = version.stats?.size?.[1] ?? null
  const heightMeters = caps?.heightMeters === true && sourceHeight !== null && sourceHeight > 0.05 ? Math.round(sourceHeight * 1000) / 1000 : null
  const spec = useMemo<SpecOf<'rig'> | null>(
    () => (form === null || blocked ? null : { op: 'rig', rigType: form.rigType, skeleton: form.skeleton, outFormat: form.outFormat, heightMeters, model: form.model, extra: form.extra }),
    [form, blocked, heightMeters]
  )
  const onFixed = useCallback((fixed: SpecOf<'rig'>) => {
    setForm({ rigType: fixed.rigType, skeleton: fixed.skeleton, outFormat: fixed.outFormat, model: fixed.model, extra: fixed.extra })
  }, [])
  const cloud = useCloudOp({ op: 'rig', version, provider, spec, onFixed })

  // The rig job runs the provider's free pre-check itself before the paid task.
  const precheck = caps?.precheck === true && provider !== null
  // verdicts are stored per version, provider and region or endpoint
  const settings = useSettings()
  const providerSettings = provider === null ? null : (settings?.model3d.providers[provider] ?? null)
  const checkKey = `${version.id}|${provider ?? ''}|${providerSettings?.region ?? ''}|${providerSettings?.baseUrl ?? ''}`
  const [check, setCheck] = useState<{ key: string; record: RigCheckRecord | null } | null>(null)
  const [runningKeys, setRunningKeys] = useState<readonly string[]>([])
  const checking = runningKeys.includes(checkKey)
  const latestKey = useRef(checkKey)
  latestKey.current = checkKey
  const [checkError, setCheckError] = useState<{ key: string; error: AppError } | null>(null)
  useEffect(() => {
    if (!precheck) return
    let alive = true
    invoke('providers:rigCheck', { provider, versionId: version.id, run: false }).then(
      (record) => alive && setCheck({ key: checkKey, record }),
      () => alive && setCheck({ key: checkKey, record: null })
    )
    return () => {
      alive = false
    }
    // `checkKey` stands for the version, the provider and its address. A rig job has stored its own check when it ends.
  }, [checkKey, precheck, cloud.busy])
  const shownCheck = check !== null && check.key === checkKey ? check.record : null
  const shownCheckError = checkError !== null && checkError.key === checkKey ? checkError.error : null
  const checkState = !precheck ? 'none' : checking ? 'running' : shownCheck === null ? 'unchecked' : shownCheck.status === 'pass' ? 'pass' : shownCheck.status === 'fail' ? 'fail' : 'unchecked'
  const lastPass = shownCheck !== null && shownCheck.status !== 'pass' ? shownCheck.lastPass : null
  const runCheck = async (): Promise<void> => {
    if (provider === null || checking) return
    setRunningKeys((keys) => [...keys, checkKey])
    setCheckError(null)
    setCheck({ key: checkKey, record: null })
    try {
      const record = await invoke('providers:rigCheck', { provider, versionId: version.id, run: true })
      if (latestKey.current === checkKey) setCheck({ key: checkKey, record })
    } catch (thrown) {
      const stored = await invoke('providers:rigCheck', { provider, versionId: version.id, run: false }).catch(() => null)
      if (latestKey.current === checkKey) {
        setCheckError({ key: checkKey, error: asAppError(thrown) })
        setCheck({ key: checkKey, record: stored })
      }
    } finally {
      setRunningKeys((keys) => keys.filter((key) => key !== checkKey))
    }
  }
  const gate = checkState === 'fail' ? t('rig.precheck.blockedFail') : null
  const typeLabel = (type: string | null): string => (type === null ? t('rig.precheck.noType') : i18n.exists(`workspace:rig.type.${type}`) ? t(`rig.type.${type}`) : type)

  if (providers.unavailable === 'loading') return <NoModelPanel module="rig" shown={{ ...shown, loading: true }} />
  if (providers.unavailable !== null || caps === null || catalog === null || provider === null) {
    return (
      <PanelShell module="rig" shown={shown} target={version}>
        {steps}
        <UnavailableNotice reason={providers.unavailable ?? 'unsupported'} op="rig" />
      </PanelShell>
    )
  }

  const patch = (next: Partial<RigForm>): void => setForm((current) => (current === null ? current : { ...current, ...next }))
  const rigTypes: SelectOption<RigType | 'auto'>[] = [
    ...(caps.autoDetect ? [{ value: 'auto' as const, label: t('rig.type.auto'), description: t('rig.type.autoHint') }] : []),
    ...caps.rigTypes.map((type) => ({ value: type, label: t(`rig.type.${type}`) }))
  ]
  const skeletons: RadioCardOption<SkeletonSpec>[] = caps.skeletons.map((skeleton) => ({
    value: skeleton,
    title: t(`rig.skeleton.${skeleton}.name`),
    description: t(`rig.skeleton.${skeleton}.description`)
  }))
  const formats: SegmentedOption<'glb' | 'fbx'>[] = caps.outFormats.map((format) => ({ value: format, label: format.toUpperCase() }))
  const models: SelectOption[] = caps.models.map((option) => ({ value: option.id, label: text(option.label), description: option.note !== null ? text(option.note) : undefined }))

  return (
    <PanelShell
      module="rig"
      shown={shown}
      target={version}
      footer={<CloudFooter state={cloud} catalog={catalog} submitLabel={t('rig.submit')} incomplete={blocked ? t('cloud.source.blocked') : null} gate={gate} />}
    >
      {steps}
      {form !== null && (
        <div className="flex flex-col gap-4 px-4 pt-1 pb-4">
          <Callout compact tone="info" title={t('rig.order.title')}>
            {t('rig.order.description')}
          </Callout>
          <ProviderField providers={providers} version={version} />
          {problem !== null && <SourceProblemNotice problem={problem} provider={text(catalog.label)} />}
          {tooDense && caps.maxFaces !== null && (
            <Callout compact tone="warning">
              {t('rig.tooDense', { triangles: f.number(triangles), max: f.number(caps.maxFaces) })}
            </Callout>
          )}
          {needsTexture && (
            <Callout compact tone="warning">
              {t('rig.needsTexture')}
            </Callout>
          )}
          {version.flags.rigged && (
            <Callout compact tone="warning">
              {t('rig.alreadyRigged')}
            </Callout>
          )}
          {provider === 'hunyuan' && <HunyuanLimit />}
          {version.rigSkipped != null && !version.flags.rigged && (
            <Callout compact tone="warning" title={t('rig.lastFailed.title')}>
              {t('rig.lastFailed.description', { reason: errorMessage(version.rigSkipped.error, locale) })}
            </Callout>
          )}

          <Field label={t('rig.type.label')}>
            <Select options={rigTypes} value={form.rigType} onValueChange={(next) => patch({ rigType: next })} />
          </Field>

          {skeletons.length > 1 ? (
            <Field label={t('rig.skeleton.label')}>
              <RadioCards columns={1} size="sm" options={skeletons} value={form.skeleton} onValueChange={(next) => patch({ skeleton: next })} />
            </Field>
          ) : (
            <Field label={t('rig.skeleton.label')} hint={t(`rig.skeleton.${form.skeleton}.description`)}>
              <p className="text-base text-fg">{t(`rig.skeleton.${form.skeleton}.name`)}</p>
            </Field>
          )}

          {formats.length > 1 && (
            <Field label={t('rig.format.label')} hint={t(`rig.format.hint.${form.outFormat}`)}>
              <SegmentedControl fullWidth options={formats} value={form.outFormat} onValueChange={(next) => patch({ outFormat: next })} />
            </Field>
          )}

          {models.length > 0 && (
            <Field label={t('rig.model.label')}>
              <Select options={models} value={form.model ?? undefined} onValueChange={(next) => patch({ model: next })} />
            </Field>
          )}

          {precheck && (
            <Field label={t('rig.precheck.label')}>
              <div className="flex flex-col gap-2">
                {checkState === 'pass' && shownCheck !== null && (
                  <Callout compact tone="success">
                    {t('rig.precheck.pass', { type: typeLabel(shownCheck.rigType), at: f.dateTime(shownCheck.checkedAt as IsoDateTime) })}
                  </Callout>
                )}
                {checkState === 'fail' && shownCheck !== null && (
                  <Callout compact tone="warning">
                    {t('rig.precheck.fail', { type: typeLabel(shownCheck.rigType), at: f.dateTime(shownCheck.checkedAt as IsoDateTime) })}
                  </Callout>
                )}
                {checkState === 'unchecked' && <p className="text-sm text-muted">{shownCheck?.status === 'pending' ? t('rig.precheck.pending') : shownCheck?.status === 'error' ? t('rig.precheck.noVerdict') : t('rig.precheck.unchecked')}</p>}
                {lastPass !== null && (
                  <p className="text-xs text-subtle">
                    {t('rig.precheck.history', { at: f.dateTime(lastPass.checkedAt as IsoDateTime) })}
                  </p>
                )}
                {shownCheckError !== null && <ErrorCallout error={shownCheckError} title={t('rig.precheck.error')} />}
                <div>
                  <Button size="sm" variant="secondary" leadingIcon={<ShieldCheck aria-hidden />} loading={checking} aria-disabled={blocked || undefined} onClick={() => void runCheck()}>
                    {t(checkState === 'unchecked' || checkState === 'running' ? 'rig.precheck.run' : 'rig.precheck.again')}
                  </Button>
                </div>
              </div>
            </Field>
          )}
        </div>
      )}
      {form !== null && <ExtrasFields catalog={catalog} op="rig" value={form.extra} onChange={(extra) => patch({ extra })} />}
    </PanelShell>
  )
}

function HunyuanLimit() {
  const { t } = useTranslation('workspace')
  return (
    <Callout compact tone="warning" title={t('rig.hunyuanLimit.title')}>
      {t('rig.hunyuanLimit.description')}
    </Callout>
  )
}

// animate

interface AnimateForm {
  animations: string[]
  outFormat: 'glb' | 'fbx'
  inPlace: boolean
  extra: ExtraParams
  mode: 'presets' | 'text'
  textMotion: TextMotionSpec
}

function categoryLabel(category: string, t: (key: string) => string): string {
  return i18n.exists(`workspace:animate.category.${category}`) ? t(`animate.category.${category}`) : category
}

function PresetList({
  presets,
  selected,
  max,
  rigType,
  onToggle
}: {
  presets: readonly AnimationPreset[]
  selected: readonly string[]
  max: number
  rigType: RigType | null
  onToggle: (id: string) => void
}) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const [limit, setLimit] = useState(PRESET_PAGE)
  // Presets for another skeleton are hidden, except one already selected, which can then be removed.
  const fits = useMemo(() => (preset: AnimationPreset): boolean => preset.rigTypes === null || rigType === null || preset.rigTypes.includes(rigType), [rigType])
  const ordered = useMemo(() => {
    const stale = presets.filter((preset) => !fits(preset) && selected.includes(preset.id))
    return [...stale, ...presets.filter(fits)]
  }, [presets, fits, selected])
  const full = selected.length >= max
  return (
    <div className="flex flex-col">
      <ul className="flex max-h-64 flex-col overflow-y-auto rounded-md border border-line bg-raised p-1">
        {ordered.slice(0, limit).map((preset) => {
          const checked = selected.includes(preset.id)
          const wrongSkeleton = !fits(preset)
          return (
            <li key={preset.id} className={cn('flex items-center gap-2 rounded-sm px-1.5 py-1 hover:bg-hover', !checked && full && 'opacity-50')}>
              <Checkbox checked={checked} disabled={!checked && full} onCheckedChange={() => onToggle(preset.id)} label={<span className="text-sm">{text(preset.label)}</span>} wrapperClassName="min-w-0 flex-1 items-center" />
              {wrongSkeleton && <span className="shrink-0 text-xs text-warning">{t('animate.presets.wrongSkeleton')}</span>}
              {preset.category !== null && <span className="shrink-0 text-xs text-subtle">{categoryLabel(preset.category, t)}</span>}
            </li>
          )
        })}
        {ordered.length === 0 && <li className="px-2 py-3 text-center text-sm text-subtle">{t('animate.presets.none')}</li>}
      </ul>
      {ordered.length > limit && (
        <button type="button" className="mt-1.5 cursor-default self-start rounded-xs text-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg" onClick={() => setLimit((n) => n + PRESET_PAGE)}>
          {t('animate.presets.more', { count: ordered.length - limit })}
        </button>
      )}
    </div>
  )
}

function AnimateStep({ shown, version, steps, extra }: { shown: Shown; version: AssetVersion; steps: ReactNode; extra?: ReactNode }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const providers = useOpProviders('animate', version, shown)
  const { caps, catalog, provider } = providers
  // the rig's own record, else the provider's only family (Meshy: biped)
  const rigFamilies = catalog?.opCaps.rig?.rigTypes ?? []
  const animatedRigType = version.provenance?.rigType ?? (rigFamilies.length === 1 ? (rigFamilies[0] ?? null) : null)
  const [form, setForm] = useState<AnimateForm | null>(null)
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 300)

  const seedKey = `${version.id}|${provider ?? ''}`
  useEffect(() => setForm(null), [seedKey])
  useEffect(() => {
    if (form !== null || caps === null) return
    setForm({
      animations: [],
      outFormat: caps.outFormats.includes(version.modelFormat === 'fbx' ? 'fbx' : 'glb') ? (version.modelFormat === 'fbx' ? 'fbx' : 'glb') : (caps.outFormats[0] ?? 'glb'),
      inPlace: caps.inPlace,
      extra: {},
      mode: 'presets',
      textMotion: { prompt: '', durationSec: caps.textMotion?.duration.default ?? null }
    })
  }, [form, caps, version.modelFormat])

  const problem = caps !== null && provider !== null ? sourceProblem(caps.source, version, provider) : null
  const usable = caps !== null && provider !== null && problem === null
  const presets = useInvoke('providers:animations', { provider: provider ?? 'demo', search: query === '' ? null : query }, { enabled: usable })

  const textMode = form !== null && form.mode === 'text' && caps?.textMotion != null
  const spec = useMemo<SpecOf<'animate'> | null>(() => {
    if (form === null || !usable) return null
    if (textMode) {
      if (form.textMotion.prompt.trim().length === 0) return null
      return { op: 'animate', animations: [TEXT_MOTION_PRESET], textMotion: form.textMotion, outFormat: form.outFormat, inPlace: false, withGeometry: true, extra: form.extra }
    }
    const presets = form.animations.filter((id) => id !== TEXT_MOTION_PRESET)
    return presets.length === 0 ? null : { op: 'animate', animations: presets, outFormat: form.outFormat, inPlace: form.inPlace, withGeometry: true, extra: form.extra }
  }, [form, usable, textMode])
  const onFixed = useCallback((fixed: SpecOf<'animate'>) => {
    setForm((current) => {
      const base = current ?? { mode: 'presets' as const, textMotion: { prompt: '', durationSec: null } }
      if (fixed.textMotion != null) return { ...base, animations: [], outFormat: fixed.outFormat, inPlace: fixed.inPlace, extra: fixed.extra, mode: 'text', textMotion: fixed.textMotion }
      return { ...base, animations: fixed.animations, outFormat: fixed.outFormat, inPlace: fixed.inPlace, extra: fixed.extra, mode: 'presets' }
    })
  }, [])
  const cloud = useCloudOp({ op: 'animate', version, provider, spec, onFixed })

  if (providers.unavailable === 'loading') return <NoModelPanel module="rig" shown={{ ...shown, loading: true }} />
  if (providers.unavailable !== null || caps === null || catalog === null || provider === null) {
    return (
      <PanelShell module="rig" shown={shown} target={version}>
        {steps}
        {extra}
        <UnavailableNotice reason={providers.unavailable ?? 'unsupported'} op="animate" />
      </PanelShell>
    )
  }

  if (problem !== null) {
    const rigged = nearestSource(caps.source, version, shown.versions, provider)
    return (
      <PanelShell module="rig" shown={shown} target={version}>
        {steps}
        {extra}
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4">
          <ProviderField providers={providers} version={version} />
          {rigged !== null ? (
            <Callout
              tone="info"
              title={t('animate.riggedVersion.title')}
              action={
                <Button size="sm" variant="outline" onClick={() => shown.open({ versionId: rigged.id })}>
                  {t('animate.riggedVersion.open', { index: rigged.index })}
                </Button>
              }
            />
          ) : problem.kind === 'needsTask' ? (
            <Callout tone="info" title={t('animate.needsRig.title')}>
              {t('animate.needsRig.description', { provider: text(catalog.label) })}
            </Callout>
          ) : (
            <SourceProblemNotice problem={problem} provider={text(catalog.label)} />
          )}
        </div>
      </PanelShell>
    )
  }

  const patch = (next: Partial<AnimateForm>): void => setForm((current) => (current === null ? current : { ...current, ...next }))
  const toggle = (id: string): void =>
    setForm((current) => {
      if (current === null) return current
      const has = current.animations.includes(id)
      if (!has && current.animations.length >= caps.maxPerTask) return current
      return { ...current, animations: has ? current.animations.filter((other) => other !== id) : [...current.animations, id] }
    })
  const formats: SegmentedOption<'glb' | 'fbx'>[] = caps.outFormats.map((format) => ({ value: format, label: format.toUpperCase() }))

  return (
    <PanelShell
      module="rig"
      shown={shown}
      target={version}
      footer={
        <CloudFooter
          state={cloud}
          catalog={catalog}
          submitLabel={textMode ? t('animate.text.submit') : t('animate.submit')}
          incomplete={form === null ? null : textMode ? (form.textMotion.prompt.trim().length === 0 ? t('animate.text.incomplete') : null) : form.animations.length === 0 ? t('animate.incomplete') : null}
        />
      }
    >
      {steps}
        {extra}
      {form !== null && (
        <div className="flex flex-col gap-4 px-4 pt-1 pb-4">
          <ProviderField providers={providers} version={version} />
          {provider === 'hunyuan' && <HunyuanLimit />}
          {caps.textMotion != null && (
            <SegmentedControl
              fullWidth
              aria-label={t('animate.mode.label')}
              options={[
                { value: 'presets', label: t('animate.mode.presets') },
                { value: 'text', label: t('animate.mode.text') }
              ]}
              value={form.mode}
              onValueChange={(mode) => patch({ mode })}
            />
          )}
          {textMode && caps.textMotion != null ? (
            <>
              <Field label={t('animate.text.prompt')} hint={t('animate.text.promptHint', { max: caps.textMotion.promptMaxChars })}>
                <Textarea
                  minRows={2}
                  maxRows={5}
                  maxLength={caps.textMotion.promptMaxChars}
                  placeholder={t('animate.text.placeholder')}
                  value={form.textMotion.prompt}
                  onChange={(event) => patch({ textMotion: { ...form.textMotion, prompt: event.target.value } })}
                />
              </Field>
              <Field
                label={t('animate.text.duration')}
                hint={t('animate.text.durationHint', { min: caps.textMotion.duration.min, max: caps.textMotion.duration.max, step: caps.textMotion.duration.step })}
              >
                <NumberField
                  size="sm"
                  min={caps.textMotion.duration.min}
                  max={caps.textMotion.duration.max}
                  step={caps.textMotion.duration.step}
                  value={form.textMotion.durationSec}
                  onValueChange={(durationSec) => patch({ textMotion: { ...form.textMotion, durationSec } })}
                />
              </Field>
              <Callout tone="info">
                {text(caps.textMotion.note)}
              </Callout>
            </>
          ) : (
          <>
          <Field
            label={t('animate.presets.label')}
            hint={t('animate.presets.hint', { max: caps.maxPerTask })}
            extra={
              <span className="tabular-nums">
                {t('animate.presets.selected', { count: form.animations.length, max: caps.maxPerTask })}
              </span>
            }
          >
            <div className="flex flex-col gap-2">
              <Input size="sm" aria-label={t('animate.presets.search')} placeholder={t('animate.presets.search')} prefix={<Search aria-hidden />} value={search} onChange={(event) => setSearch(event.target.value)} />
              {presets.error !== null && presets.data === undefined ? (
                <ErrorCallout compact error={presets.error} title={t('animate.presets.loadFailed')} onRetry={presets.retry} />
              ) : presets.data === undefined ? (
                <Skeleton className="h-32" />
              ) : (
                <PresetList presets={presets.data.presets.filter((preset) => preset.id !== TEXT_MOTION_PRESET)} selected={form.animations} max={caps.maxPerTask} rigType={animatedRigType} onToggle={toggle} />
              )}
            </div>
          </Field>

          <Field layout="inline" label={t('animate.inPlace.label')} hint={caps.inPlace ? t('animate.inPlace.hint') : t('animate.inPlace.unsupported')} disabled={!caps.inPlace}>
            <Switch checked={form.inPlace} onCheckedChange={(checked) => patch({ inPlace: checked })} />
          </Field>
          </>
          )}

          {formats.length > 1 && (
            <Field label={t('rig.format.label')} hint={t(`rig.format.hint.${form.outFormat}`)}>
              <SegmentedControl fullWidth options={formats} value={form.outFormat} onValueChange={(next) => patch({ outFormat: next })} />
            </Field>
          )}
        </div>
      )}
      {form !== null && <ExtrasFields catalog={catalog} op="animate" value={form.extra} onChange={(extra) => patch({ extra })} />}
    </PanelShell>
  )
}

// panel

function LocalMotions({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const clipSources = useWorkspace((state) => state.clipSources)
  const saved = useInvoke('library:motionsSnapshot', { versionId: version.id })
  const fromFile = clipSources !== null && clipSources.versionId === version.id ? clipSources.fileClips : []
  const file = saved.data?.file ?? null
  const names = [...new Set([...fromFile, ...(file?.recipes ?? []).map((recipe) => recipe.name), ...(file?.imported ?? []).map((clip) => clip.name)])]
  return (
    <div className="px-4 pb-3">
      <Callout compact tone="info" title={t('animate.local.title')}>
        <div className="flex flex-col items-start gap-2">
          <span>{names.length > 0 ? t('animate.local.has', { count: names.length, names: names.join(' · ') }) : t('animate.local.none')}</span>
          <Button size="sm" variant="secondary" onClick={() => shown.setWhere({ module: 'motion' })}>
            {t('animate.local.open')}
          </Button>
        </div>
      </Callout>
    </div>
  )
}

function RigForVersion({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const rigged = version.provenance?.op === 'rig' || version.provenance?.op === 'animate' || version.flags.rigged
  const [step, setStep] = useState<{ versionId: string; step: Step } | null>(null)
  const [linked, setLinked] = useState<string | null>(null)
  const weightFixFocus = useWorkspace((state) => state.weightFixFocus)
  useEffect(() => {
    if (weightFixFocus !== version.id) return
    setStep({ versionId: version.id, step: 'animate' })
    setLinked(version.id)
  }, [weightFixFocus, version.id])
  // The simple view offers part rigs (神经元) for models without bones, and weight repair only when a link leads there.
  const advanced = useAdvanced()
  const active: Step = step !== null && step.versionId === version.id ? step.step : rigged ? 'animate' : 'rig'
  const steps = (
    <div className="px-4 pt-4 pb-3">
      <SegmentedControl
        fullWidth
        aria-label={t('modules.rig.name')}
        options={[
          { value: 'rig', label: t('rig.step') },
          { value: 'animate', label: t('animate.step') },
          ...(advanced || active === 'neuron' || !rigged ? [{ value: 'neuron' as const, label: t('neuron.step') }] : [])
        ]}
        value={active}
        onValueChange={(next) => setStep({ versionId: version.id, step: next })}
      />
    </div>
  )
  if (active === 'neuron') return <NeuronStep shown={shown} version={version} steps={steps} />
  if (active === 'rig') return <RigStep shown={shown} version={version} steps={steps} />
  // External clips need a rigged FBX version, 权重整理 a rigged GLB.
  const weights = version.flags.rigged && version.modelFormat === 'glb' && (advanced || linked === version.id)
  const clips = version.flags.rigged && version.modelFormat === 'fbx' && advanced
  const local = !advanced || Boolean(version.pipeline?.neuronRig)
  const extra =
    weights || clips || local ? (
      <>
        {weights && (
          <div className="px-4 pb-3">
            <WeightFixCard version={version} />
          </div>
        )}
        {clips && <ExternalClips version={version} />}
        {local && <p className="px-4 pb-3 text-sm font-semibold text-fg">{t('animate.local.cloud')}</p>}
      </>
    ) : null
  const lead = local ? (
    <>
      {steps}
      <LocalMotions shown={shown} version={version} />
    </>
  ) : (
    steps
  )
  return <AnimateStep shown={shown} version={version} steps={lead} extra={extra} />
}

export function RigPanel({ shown }: { shown: Shown }) {
  if (shown.asset === null || shown.version === null) return <NoModelPanel module="rig" shown={shown} />
  return <RigForVersion shown={shown} version={shown.version} />
}
