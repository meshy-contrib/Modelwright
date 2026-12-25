import { useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Info, RotateCcw, TriangleAlert, Undo2, X } from 'lucide-react'
import { shortLabel } from '@shared/common'
import type { JsonValue } from '@shared/common'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { AssetCategory } from '@shared/domain/asset'
import type { ChainOpSpec, ExtraParamSpec, GenerationParams, Model3dProviderId, ModelFileFormat, ParamIssue, TextureQuality } from '@shared/domain/provider'
import { ErrorCallout, ProviderBadge } from '@/features/common'
import { useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { useAssetDetail } from '@/stores'
import { useWorkspaceLocation } from '@/lib/paths'
import { Badge, Button, Callout, Checkbox, Chip, Field, IconButton, Input, NumberField, Section, SegmentedControl, Select, Skeleton, Spinner, Switch, cn } from '@/ui'
import type { FieldProps } from '@/ui'
import { SettingsLink, useAutoMarker, usePlanContext } from '../context'
import { NAME_MAX, cleanSlugInput, extrasFor, faceRange, notesFor, textureQualities } from '../model'
import { useDraft } from '../store'
import type { ChainEntry } from '../usePlan'

type ParamKey = keyof Omit<GenerationParams, 'extra'>
type TriState = 'default' | 'on' | 'off'

function Notes({ issues }: { issues: readonly ParamIssue[] }) {
  const text = useText()
  if (issues.length === 0) return null
  return (
    <span className="flex flex-col gap-0.5">
      {issues.map((issue, index) => (
        <span key={`${issue.code}-${index}`} className={cn('flex items-start gap-1', issue.severity === 'info' ? 'text-subtle' : issue.severity === 'warn' ? 'text-warning' : 'text-danger')}>
          {issue.severity === 'info' ? <Info aria-hidden className="mt-0.5 size-3 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />}
          <span>{text(issue.message)}</span>
        </span>
      ))}
    </span>
  )
}

function ParamField({ name, label, hint, children, ...props }: { name: ParamKey; label: string; hint?: ReactNode; children: ReactNode } & Omit<FieldProps, 'label' | 'hint' | 'children' | 'auto' | 'extra'>) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const auto = useAutoMarker()
  const edited = useDraft((s) => name in s.paramEdits)
  const notes = plan.issues.filter((issue) => issue.path === `params.${name}`)
  return (
    <Field
      label={label}
      {...auto(!edited)}
      extra={
        edited ? (
          <IconButton size="xs" label={t('params.resetField')} onClick={() => useDraft.getState().resetParam(name)}>
            <Undo2 aria-hidden />
          </IconButton>
        ) : undefined
      }
      hint={
        notes.length > 0 || hint ? (
          <span className="flex flex-col gap-0.5">
            {hint}
            <Notes issues={notes} />
          </span>
        ) : undefined
      }
      {...props}
    >
      {children}
    </Field>
  )
}

function chainSummary(spec: ChainOpSpec, t: (key: string, options?: Record<string, unknown>) => string, number: (value: number) => string): string {
  switch (spec.op) {
    case 'texture':
      return [spec.pbr ? t('summary.pbr') : null, t(`params.quality.${spec.textureQuality}`)].filter((part) => part !== null).join(' · ')
    case 'remesh':
      return [spec.topology === 'quad' ? t('params.quad') : t('params.triangle'), spec.targetFaces !== null ? t('summary.faces', { count: number(spec.targetFaces) }) : null].filter((part) => part !== null).join(' · ')
    case 'rig':
      return [t(`params.rigType.${spec.rigType}`), t(`params.skeleton.${spec.skeleton}`), spec.outFormat.toUpperCase()].join(' · ')
    case 'animate':
      return t('params.animations', { count: spec.animations.length })
    case 'convert':
      return [spec.format.toUpperCase(), spec.quad ? t('params.quad') : null].filter((part) => part !== null).join(' · ')
    case 'segment':
      return spec.granularity !== null ? t(`params.granularity.${spec.granularity}`) : ''
  }
}

function ChainList({ chain }: { chain: ChainEntry[] }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const f = useFormat()
  if (chain.length === 0) return null
  return (
    <Field label={t('params.chain')} hint={t('params.chainHint')}>
      <ul className="flex flex-col gap-1">
        {chain.map((entry) => {
          const lines = plan.cost?.lines.filter((line) => line.op === entry.spec.op) ?? []
          const amount = lines.reduce((sum, line) => sum + line.amount, 0)
          return (
            <li key={entry.spec.op} className={cn('flex flex-col gap-0.5 rounded-sm border border-line bg-raised px-2 py-1.5', entry.removed && 'opacity-60')}>
              <div className="flex items-center gap-2">
                <span className={cn('text-sm text-fg', entry.removed && 'line-through')}>{t(`common:op.${entry.spec.op}`)}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-subtle">
                  {entry.removed ? t('params.chainRemoved') : chainSummary(entry.spec, t, (value) => f.number(value))}
                  {!entry.removed && entry.kept ? ` · ${t('params.chainKept')}` : ''}
                </span>
                {!entry.removed && lines.length > 0 && plan.cost !== null && <span className="shrink-0 text-xs text-muted tabular-nums">{t('params.chainCost', { amount: f.credits(amount, plan.cost.unit) })}</span>}
                <IconButton size="xs" label={entry.removed ? t('params.chainRestore') : t('params.chainRemove')} onClick={() => useDraft.getState().toggleChain(entry.spec.op)}>
                  {entry.removed ? <RotateCcw aria-hidden /> : <X aria-hidden />}
                </IconButton>
              </div>
              {entry.issues.length > 0 && (
                <span className="text-xs">
                  <Notes issues={entry.issues} />
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </Field>
  )
}

function ExtraControl({ spec }: { spec: ExtraParamSpec }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const text = useText()
  const edited = useDraft((s) => spec.key in s.extraEdits)
  const value: JsonValue | undefined = plan.params?.extra[spec.key]
  const set = (next: JsonValue | undefined): void => useDraft.getState().setExtra(spec.key, next)
  const notes = plan.issues.filter((issue) => issue.path === `params.extra.${spec.key}`)
  const hint = spec.note !== null || notes.length > 0 ? (
    <span className="flex flex-col gap-0.5">
      {spec.note !== null && <span>{text(spec.note)}</span>}
      <Notes issues={notes} />
    </span>
  ) : undefined
  const reset = edited ? (
    <IconButton size="xs" label={t('params.resetField')} onClick={() => set(undefined)}>
      <Undo2 aria-hidden />
    </IconButton>
  ) : undefined
  if (spec.type === 'boolean') {
    const on = typeof value === 'boolean' ? value : spec.default === true
    return (
      <Field layout="inline" label={text(spec.label)} hint={hint} extra={reset}>
        <Switch size="sm" checked={on} onCheckedChange={(next) => set(next)} />
      </Field>
    )
  }
  if (spec.type === 'number') {
    return (
      <Field label={text(spec.label)} hint={hint} extra={reset}>
        <NumberField
          size="sm"
          allowEmpty
          hideStepper
          step={typeof spec.default === 'number' && !Number.isInteger(spec.default) ? 0.01 : 1}
          value={typeof value === 'number' ? value : null}
          placeholder={typeof spec.default === 'number' ? String(spec.default) : t('params.triState.default')}
          onValueChange={(next) => set(next === null ? undefined : next)}
        />
      </Field>
    )
  }
  const DEFAULT = '__default__'
  return (
    <Field label={text(spec.label)} hint={hint} extra={reset}>
      <Select<string>
        size="sm"
        value={typeof value === 'string' ? value : DEFAULT}
        onValueChange={(next) => set(next === DEFAULT ? undefined : next)}
        options={[{ value: DEFAULT, label: typeof spec.default === 'string' ? t('params.defaultIs', { value: spec.default }) : t('params.triState.default') }, ...(spec.values ?? []).map((option) => ({ value: option, label: option }))]}
      />
    </Field>
  )
}

function TagsInput({ tags }: { tags: string[] }) {
  const { t } = useTranslation('generate')
  const [draftTag, setDraftTag] = useState('')
  const commit = (raw: string): void => {
    const parts = raw
      .split(/[,，\n]/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
    if (parts.length > 0) useDraft.getState().patch({ tags: [...new Set([...tags, ...parts])] })
    setDraftTag('')
  }
  return (
    <div className="flex flex-col gap-1.5">
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <Badge key={tag} tone="neutral" className="gap-1 pr-0.5">
              {tag}
              <button
                type="button"
                aria-label={`${t('common:action.remove')} ${tag}`}
                onClick={() => useDraft.getState().patch({ tags: tags.filter((item) => item !== tag) })}
                className="flex size-3.5 cursor-default items-center justify-center rounded-xs hover:bg-active hover:text-fg"
              >
                <X aria-hidden className="size-2.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        size="sm"
        value={draftTag}
        placeholder={t('params.tagsPlaceholder')}
        onChange={(event) => {
          const value = event.target.value
          if (/[,，]$/.test(value)) commit(value)
          else setDraftTag(value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            commit(draftTag)
          }
        }}
        onBlur={() => commit(draftTag)}
      />
    </div>
  )
}

function Naming() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const text = useText()
  const [where] = useWorkspaceLocation()
  const open = useAssetDetail(where.assetId)
  const auto = useAutoMarker()
  const naming = plan.naming
  const AUTO = '__auto__'
  const intoAsset = naming.targetAssetId !== null && open.asset !== null
  // An emptied name stays empty while focused, with the automatic name as placeholder.
  const [slugEmptied, setSlugEmptied] = useState(false)
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-3">
      <span className="text-sm font-semibold text-fg">{t('params.naming')}</span>
      {where.assetId !== null && open.asset !== null && (
        <Checkbox
          checked={draft.toCurrentAsset}
          onCheckedChange={(value) => draft.patch({ toCurrentAsset: value === true })}
          label={t('params.newVersion', { name: open.asset.name })}
          description={t('params.newVersionHint')}
        />
      )}
      {naming.targetGone && (
        <Callout tone="warning" compact>
          <div className="flex flex-col items-start gap-1.5">
            <span className="text-sm">{t('params.targetGone')}</span>
            <Button size="sm" variant="secondary" onClick={() => draft.patch({ toCurrentAsset: false })}>
              {t('preflight.newAsset')}
            </Button>
          </div>
        </Callout>
      )}
      {!intoAsset && (
        <>
          <Field
            label={t('params.name')}
            {...auto(naming.nameAuto, 'input')}
            extra={
              !naming.nameAuto ? (
                <IconButton size="xs" label={t('params.resetField')} onClick={() => draft.patch({ name: null })}>
                  <Undo2 aria-hidden />
                </IconButton>
              ) : undefined
            }
          >
            <Input size="sm" value={naming.name} maxLength={NAME_MAX} placeholder={t('params.namePlaceholder')} onChange={(event) => draft.patch({ name: event.target.value })} />
          </Field>
          <Field
            label={t('params.slug')}
            {...auto(naming.slugAuto, 'input')}
            hint={
              <span className="flex flex-col gap-0.5">
                {naming.slugStoredAs !== null && naming.slugHeldBy !== null ? (
                  <span className="flex items-start gap-1 text-warning">
                    <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
                    <span>{t(`params.slugTaken.${naming.slugHeldBy}`, { slug: naming.slugStoredAs })}</span>
                  </span>
                ) : naming.slugAuto && naming.slugHeldBy !== null ? (
                  <span>{t(`params.slugNumbered.${naming.slugHeldBy}`, { base: naming.slugWished })}</span>
                ) : null}
                {naming.slugPinyin ? <span>{t('params.slugPinyin')}</span> : naming.slugHeldBy === null ? <span>{t('params.slugHint')}</span> : null}
              </span>
            }
            error={!naming.slugValid ? t('params.slugInvalid') : undefined}
            extra={
              !naming.slugAuto ? (
                <IconButton size="xs" label={t('params.resetField')} onClick={() => draft.patch({ slug: null })}>
                  <Undo2 aria-hidden />
                </IconButton>
              ) : undefined
            }
          >
            <Input
              size="sm"
              value={slugEmptied && naming.slugAuto ? '' : naming.slug}
              placeholder={naming.slug}
              maxLength={48}
              inputClassName="font-mono"
              onChange={(event) => {
                const cleaned = cleanSlugInput(event.target.value)
                setSlugEmptied(cleaned.length === 0)
                draft.patch({ slug: cleaned })
              }}
              onBlur={() => setSlugEmptied(false)}
            />
          </Field>
          <Field label={t('params.category')}>
            <Select<string>
              size="sm"
              value={draft.category ?? AUTO}
              onValueChange={(value) => draft.patch({ category: value === AUTO ? null : (value as AssetCategory) })}
              options={[
                { value: AUTO, label: t('params.categoryAuto', { category: text(ASSET_CATEGORIES.find((entry) => entry.id === naming.category)?.label ?? null) }) },
                ...ASSET_CATEGORIES.map((entry) => ({ value: entry.id as string, label: text(entry.label) }))
              ]}
            />
          </Field>
          <Field label={t('params.tags')}>
            <TagsInput tags={naming.tags} />
          </Field>
        </>
      )}
    </div>
  )
}

export function ParamsSection() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const [advanced, setAdvanced] = useState(false)
  const { params, model, catalog } = plan
  const set = <K extends ParamKey>(key: K, value: GenerationParams[K]): void => draft.setParam(key, value)

  const missing = plan.catalogs.filter((entry) => !plan.configured.includes(entry.id))
  const models = catalog.models.filter((entry) => entry.ops.includes(plan.op) && (plan.status?.models == null || plan.status.models.includes(entry.id)))
  const range = model !== null && params !== null ? faceRange(model, params) : null
  const has = (feature: (typeof catalog.models)[number]['features'][number]): boolean => model?.features.includes(feature) === true
  const extras = extrasFor(catalog, plan.op, params?.model ?? null)
  const orphanIssues = plan.issues.filter((issue) => !/^params\.[A-Za-z]+$/.test(issue.path) && !(issue.path.startsWith('params.extra.') && extras.some((spec) => `params.extra.${spec.key}` === issue.path)))
  const notes = plan.mapping !== null && params !== null ? notesFor(plan.mapping, params.model, params.topology) : []
  const tri = (value: boolean | null): TriState => (value === null ? 'default' : value ? 'on' : 'off')
  const fromTri = (value: TriState): boolean | null => (value === 'default' ? null : value === 'on')
  const triOptions = (['default', 'on', 'off'] as const).map((value) => ({ value, label: t(`params.triState.${value}`) }))

  const summary =
    params === null
      ? null
      : [
          text(catalog.label),
          model !== null ? text(shortLabel(model.label)) : null,
          params.targetFaces !== null ? t('summary.faces', { count: f.compact(params.targetFaces) }) : null,
          params.pbr ? t('summary.pbr') : params.texture ? t('summary.textured') : t('summary.untextured')
        ]
          .filter((part) => part !== null && part !== '')
          .join(' · ')

  return (
    <Section
      step={3}
      title={t('step.params')}
      summary={summary}
      done={plan.mapping !== null && plan.mapping.supported && !plan.issues.some((issue) => issue.severity === 'block')}
      open={draft.open.params}
      onOpenChange={(open) => draft.setOpen('params', open)}
      actions={plan.validating && draft.open.params ? <Spinner size="sm" className="mr-1.5 text-subtle" aria-label={t('params.validating')} /> : undefined}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('params.provider')}>
          <Select<Model3dProviderId>
            size="sm"
            value={plan.provider}
            onValueChange={(value) => draft.setProvider(value)}
            options={plan.catalogs.map((entry) => ({
              value: entry.id,
              label: text(entry.label),
              disabled: !plan.configured.includes(entry.id),
              meta: !plan.configured.includes(entry.id) ? t('common:provider.notConfigured') : undefined
            }))}
          />
          {missing.length > 0 && (
            <p className="mt-1.5 text-xs text-subtle">
              {t('params.providerMissing', { names: missing.map((entry) => text(entry.label)).join(locale === 'en' ? ', ' : '、') })} · <SettingsLink section="providers">{t('params.providerSetup')}</SettingsLink>
            </p>
          )}
          {plan.provider === 'demo' && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-subtle">
              <ProviderBadge provider="demo" />
              <span>{t('params.demoNote')}</span>
            </p>
          )}
        </Field>

        {plan.mapError !== null && <ErrorCallout error={plan.mapError} compact />}
        {plan.mapping !== null && !plan.mapping.supported && (
          <Callout tone="warning" compact>
            {t('params.unsupported', { provider: text(catalog.label) })}
          </Callout>
        )}

        {params === null || model === null ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-7" />
            <Skeleton className="h-7" />
            <Skeleton className="h-7" />
          </div>
        ) : (
          <>
            <ParamField name="model" label={t('params.model')}>
              <Select<string>
                size="sm"
                value={params.model}
                onValueChange={(value) => set('model', value)}
                // the provider's rules replaced the chosen model by this one
                onReselect={(same) => {
                  if (draft.paramEdits.model !== undefined) set('model', same)
                }}
                options={models.map((entry) => ({
                  value: entry.id,
                  label: text(entry.label),
                  meta: entry.status !== 'stable' ? t(`params.modelStatus.${entry.status}`) : undefined
                }))}
              />
            </ParamField>

            {range !== null ? (
              <ParamField name="targetFaces" label={t('params.faces')} hint={t('params.facesRange', { min: f.number(range.min), max: f.number(range.max) })}>
                <NumberField
                  size="sm"
                  allowEmpty
                  hideStepper
                  value={params.targetFaces}
                  min={1}
                  step={500}
                  format={(value) => f.number(value)}
                  placeholder={t('params.facesAdaptive')}
                  unit={t('common:unit.faces')}
                  onValueChange={(value) => set('targetFaces', value)}
                />
              </ParamField>
            ) : (
              <Field label={t('params.faces')}>
                <p className="text-sm text-subtle">
                  {t('params.facesFixed')}
                </p>
              </Field>
            )}

            {has('quad') && (
              <ParamField name="topology" label={t('params.topology')}>
                <SegmentedControl<GenerationParams['topology']>
                  size="sm"
                  fullWidth
                  value={params.topology}
                  onValueChange={(value) => set('topology', value)}
                  options={[
                    { value: 'triangle', label: t('params.triangle') },
                    { value: 'quad', label: t('params.quad') }
                  ]}
                />
              </ParamField>
            )}

            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              {has('texture') && (
                <ParamField name="texture" label={t('params.texture')}>
                  <Switch size="sm" checked={params.texture} onCheckedChange={(on) => set('texture', on)} />
                </ParamField>
              )}
              {has('pbr') && (
                <ParamField name="pbr" label={t('params.pbr')}>
                  <Switch size="sm" checked={params.pbr} onCheckedChange={(on) => set('pbr', on)} />
                </ParamField>
              )}
              {has('low_poly') && (
                <ParamField name="lowPoly" label={t('params.lowPoly')}>
                  <Switch size="sm" checked={params.lowPoly} onCheckedChange={(on) => set('lowPoly', on)} />
                </ParamField>
              )}
              {has('parts') && (
                <ParamField name="parts" label={t('params.parts')}>
                  <Switch size="sm" checked={params.parts} onCheckedChange={(on) => set('parts', on)} />
                </ParamField>
              )}
              {has('auto_size') && (
                <ParamField name="autoSize" label={t('params.autoSize')}>
                  <Switch size="sm" checked={params.autoSize} onCheckedChange={(on) => set('autoSize', on)} />
                </ParamField>
              )}
            </div>

            {textureQualities(model).length > 1 && (
              <ParamField name="textureQuality" label={t('params.textureQuality')}>
                <SegmentedControl<TextureQuality>
                  size="sm"
                  fullWidth
                  value={params.textureQuality}
                  onValueChange={(value) => set('textureQuality', value)}
                  options={textureQualities(model).map((quality) => ({ value: quality, label: t(`params.quality.${quality}`) }))}
                />
              </ParamField>
            )}
            {has('geometry_detailed') && (
              <ParamField name="geometryQuality" label={t('params.geometryQuality')}>
                <SegmentedControl<GenerationParams['geometryQuality']>
                  size="sm"
                  fullWidth
                  value={params.geometryQuality}
                  onValueChange={(value) => set('geometryQuality', value)}
                  options={[
                    { value: 'standard', label: t('params.geometry.standard') },
                    { value: 'detailed', label: t('params.geometry.detailed') }
                  ]}
                />
              </ParamField>
            )}
            {has('pose') && (
              <ParamField name="pose" label={t('params.pose')}>
                <SegmentedControl<'none' | 'a-pose' | 't-pose'>
                  size="sm"
                  fullWidth
                  value={params.pose ?? 'none'}
                  onValueChange={(value) => set('pose', value === 'none' ? null : value)}
                  options={[
                    { value: 'none', label: t('params.poseNone') },
                    { value: 'a-pose', label: t('params.poseA') },
                    { value: 't-pose', label: t('params.poseT') }
                  ]}
                />
              </ParamField>
            )}

            {notes.length + orphanIssues.length > 0 && (
              <ul className="flex flex-col gap-1 rounded-md border border-line bg-raised px-2.5 py-2 text-xs">
                {notes.map((note, index) => (
                  <li key={`${note.code}-${index}`} className={cn('flex items-start gap-1.5', note.severity === 'warn' ? 'text-warning' : 'text-muted')}>
                    {note.severity === 'warn' ? <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" /> : <Info aria-hidden className="mt-0.5 size-3 shrink-0 text-info" />}
                    <span>{text(note.message)}</span>
                  </li>
                ))}
                {orphanIssues.length > 0 && (
                  <li>
                    <Notes issues={orphanIssues} />
                  </li>
                )}
              </ul>
            )}

            <ChainList chain={plan.chain} />

            <div className="flex flex-col gap-3">
              <button
                type="button"
                aria-expanded={advanced}
                onClick={() => setAdvanced(!advanced)}
                className="flex cursor-default items-center gap-1 self-start rounded-xs text-sm text-muted hover:text-fg"
              >
                <ChevronDown aria-hidden className={cn('size-3.5 transition-transform', !advanced && '-rotate-90')} />
                {t('params.advanced')}
              </button>
              {advanced && (
                <div className="flex flex-col gap-3">
                  {has('delight') && (
                    <ParamField name="delight" label={t('params.delight')}>
                      <SegmentedControl<TriState> size="sm" fullWidth value={tri(params.delight)} onValueChange={(value) => set('delight', fromTri(value))} options={triOptions} />
                    </ParamField>
                  )}
                  {has('enhance_input') && plan.op === 'image_to_3d' && (
                    <ParamField name="enhanceInput" label={t('params.enhanceInput')}>
                      <SegmentedControl<TriState> size="sm" fullWidth value={tri(params.enhanceInput)} onValueChange={(value) => set('enhanceInput', fromTri(value))} options={triOptions} />
                    </ParamField>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    {has('seed') && (
                      <ParamField name="seed" label={t('params.seed')}>
                        <NumberField size="sm" allowEmpty hideStepper value={params.seed} min={0} placeholder={t('params.seedRandom')} onValueChange={(value) => set('seed', value)} />
                      </ParamField>
                    )}
                    {has('texture_seed') && (
                      <ParamField name="textureSeed" label={t('params.textureSeed')}>
                        <NumberField size="sm" allowEmpty hideStepper value={params.textureSeed} min={0} placeholder={t('params.seedRandom')} onValueChange={(value) => set('textureSeed', value)} />
                      </ParamField>
                    )}
                  </div>
                  {model.extraFormats !== null && (
                    <ParamField name="alsoFormats" label={t('params.alsoFormats')}>
                      <div className="flex flex-wrap gap-1">
                        {model.extraFormats.formats.map((format: ModelFileFormat) => {
                          const on = params.alsoFormats.includes(format)
                          const full = !on && params.alsoFormats.length >= (model.extraFormats?.max ?? 0)
                          return (
                            <Chip key={format} size="sm" selected={on} disabled={full} onClick={() => set('alsoFormats', on ? params.alsoFormats.filter((item) => item !== format) : [...params.alsoFormats, format])}>
                              {format.toUpperCase()}
                            </Chip>
                          )
                        })}
                      </div>
                    </ParamField>
                  )}
                  {extras.map((spec) => (
                    <ExtraControl key={spec.key} spec={spec} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <Naming />
      </div>
    </Section>
  )
}
