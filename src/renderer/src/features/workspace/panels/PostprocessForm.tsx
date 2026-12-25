// Post-processing settings, shared by the 后处理 panel (one model) and the bulk dialog of the 资产 page.
// Fields without an override show the preset's value ("跟随预设"), or "按各自预设" when several models differ.

import type { ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { PIVOT_RULE_LABELS } from '@shared/data/presets'
import type { AssetVersion } from '@shared/domain/asset'
import { LOD_MIN_TRIANGLES, SIMPLIFY_ERROR_DEFAULT, SIMPLIFY_ERROR_STEPS } from '@shared/domain/postprocess'
import type { ColliderMode, PostProcessOptions, PostProcessOverrides } from '@shared/domain/postprocess'
import type { AssetTypeId, PivotRule, PlatformId, ResolvedPreset, ScaleAxis, StyleId } from '@shared/domain/preset'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { usePresetTables } from '@/stores'
import { Button, Field, IconButton, NumberField, SegmentedControl, Section, Select, Switch } from '@/ui'
import type { SegmentedOption, SelectOption } from '@/ui'
import type { BudgetShortfall } from './postprocessOutcome'
import { plannedClamp, tolerancePercent } from './postprocessOutcome'

const COLLIDER_MODES: readonly ColliderMode[] = ['auto', 'box', 'sphere', 'capsule', 'convex', 'mesh', 'none']
const PIVOT_RULES: readonly PivotRule[] = ['bottom-center', 'center', 'grip', 'grid-corner', 'keep-origin']
const TEXTURE_SIZES = [256, 512, 1024, 2048, 4096] as const
const YAWS = [0, 90, 180, 270] as const
const FOLLOW = 'follow'
/** Each model's own preset (several models only). */
const OWN = 'own'
/** Names of `SIMPLIFY_ERROR_STEPS`, in order. */
const TOLERANCE_NAMES = ['strict', 'standard', 'loose', 'looser', 'widest'] as const

export interface PostprocessSettings {
  /** false = clean-up only, without budget or LODs */
  usePreset: boolean
  /** null = each model's own, several models only */
  preset: { assetType: AssetTypeId | null; platform: PlatformId | null; style: StyleId | null }
  /** null fields follow the preset */
  overrides: PostProcessOverrides
}

export type PostprocessSubject =
  | {
      kind: 'one'
      source: AssetVersion
      options: PostProcessOptions | null
      resolved: ResolvedPreset | undefined
      last: BudgetShortfall | null
      presetOwn: boolean
    }
  | {
      kind: 'many'
      /** `PostprocessPlanRow.options` per model, empty until the plan is loaded. */
      options: readonly PostProcessOptions[]
    }

export interface PostprocessFormProps {
  value: PostprocessSettings
  onChange: (next: PostprocessSettings) => void
  subject: PostprocessSubject
}

type Shared<T> = { mixed: false; value: T } | { mixed: true }

function shared<T>(values: readonly T[], fallback: T): Shared<T> {
  const [first] = values
  if (first === undefined) return { mixed: false, value: fallback }
  return values.every((value) => value === first) ? { mixed: false, value: first } : { mixed: true }
}

function ResetButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <IconButton label={label} size="xs" className="-my-1" onClick={onClick}>
      <RotateCcw aria-hidden />
    </IconButton>
  )
}

export function PostprocessForm({ value, onChange, subject }: PostprocessFormProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const tables = usePresetTables()

  const many = subject.kind === 'many'
  const one = subject.kind === 'one' ? subject : null
  const overrides = value.overrides
  const patch = (next: Partial<PostProcessOverrides>): void => onChange({ ...value, overrides: { ...overrides, ...next } })
  const setPreset = (next: Partial<PostprocessSettings['preset']>): void => onChange({ ...value, preset: { ...value.preset, ...next } })
  const name = (row: { zh: string; en: string }): string => pickText(row, locale)
  const auto = value.usePreset
  const resetLabel = t(auto ? 'postprocess.reset.preset' : 'postprocess.reset.default')

  const resolvedOptions: readonly PostProcessOptions[] = subject.kind === 'one' ? (subject.options === null ? [] : [subject.options]) : subject.options
  const known = resolvedOptions.length > 0
  const data = one?.options ?? null
  const source = one?.source ?? null
  const sourceTriangles = source?.stats?.triangles ?? null

  // preset
  const ownOption = <T extends string>(key: 'assetType' | 'platform' | 'style'): SelectOption<T | typeof OWN>[] => (many ? [{ value: OWN, label: t(`postprocess.many.own.${key}`) }] : [])
  const assetTypes: SelectOption<AssetTypeId | typeof OWN>[] = [...ownOption<AssetTypeId>('assetType'), ...(tables?.assetTypes ?? []).map((row) => ({ value: row.id, label: name(row) }))]
  const platforms: SelectOption<PlatformId | typeof OWN>[] = [...ownOption<PlatformId>('platform'), ...(tables?.platforms ?? []).map((row) => ({ value: row.id, label: name(row) }))]
  const styles: SelectOption<StyleId | typeof OWN>[] = [...ownOption<StyleId>('style'), ...(tables?.styles ?? []).map((row) => ({ value: row.id, label: name(row) }))]
  const assetTypeRow = tables?.assetTypes.find((row) => row.id === value.preset.assetType)
  const platformRow = tables?.platforms.find((row) => row.id === value.preset.platform)
  const presetSummary = !value.usePreset
    ? t('postprocess.preset.off')
    : many && value.preset.assetType === null && value.preset.platform === null && value.preset.style === null
      ? t('postprocess.many.ownPreset')
      : [
          value.preset.assetType === null ? (many ? t('postprocess.many.own.assetType') : null) : assetTypeRow === undefined ? null : name(assetTypeRow),
          value.preset.platform === null ? (many ? t('postprocess.many.own.platform') : null) : platformRow === undefined ? null : name(platformRow)
        ]
          .flatMap((part) => (part === null ? [] : [part]))
          .join(' · ')

  // triangles and tolerance
  const budget = data?.triangleBudget ?? null
  const budgets = resolvedOptions.map((options) => options.triangleBudget)
  const anyBudget = budgets.some((entry) => entry !== null)
  const sharedTarget = shared(
    budgets.map((entry) => entry?.target ?? null),
    null
  )
  const sharedMax = shared(
    budgets.map((entry) => entry?.max ?? null),
    null
  )
  const triangleValue = overrides.triangleTarget ?? (sharedTarget.mixed ? null : sharedTarget.value)
  // repeating the run with the same or a tighter tolerance would stop at the same count (`wontReach`)
  const last = one?.last ?? null
  const { decimates, wontReach } = plannedClamp(data, overrides, sourceTriangles, last)
  // 形变容差: how far the surface may move during simplification
  const toleranceOverride = overrides.simplifyError ?? null
  const sharedTolerance = shared(
    resolvedOptions.map((options) => options.simplifyError),
    SIMPLIFY_ERROR_DEFAULT
  )
  const tolerance = toleranceOverride ?? (sharedTolerance.mixed ? null : sharedTolerance.value)
  const toleranceStep = tolerance === null ? -1 : SIMPLIFY_ERROR_STEPS.findIndex((step) => Math.abs(step - tolerance) < 1e-9)
  const toleranceName = TOLERANCE_NAMES[toleranceStep]
  const toleranceHint =
    tolerance === null
      ? t('postprocess.many.followOwnHint')
      : one !== null && !decimates
        ? t('postprocess.tolerance.idle')
        : toleranceName !== undefined
          ? t('postprocess.tolerance.hint', { name: t(`postprocess.tolerance.name.${toleranceName}`), percent: tolerancePercent(tolerance) })
          : t('postprocess.tolerance.custom', { percent: tolerancePercent(tolerance) })
  const current = sourceTriangles === null ? '—' : f.number(sourceTriangles)
  let triangleHint: ReactNode
  if (many) {
    const targets = budgets.flatMap((entry) => (entry === null ? [] : [entry.target]))
    triangleHint =
      overrides.triangleTarget !== null
        ? t('postprocess.many.triangles.explicit')
        : !known
          ? undefined
          : !anyBudget
            ? t('postprocess.many.triangles.none')
            : sharedTarget.mixed || sharedMax.mixed || sharedTarget.value === null || sharedMax.value === null
              ? t('postprocess.many.triangles.mixed', { min: f.number(Math.min(...targets)), max: f.number(Math.max(...targets)) })
              : t('postprocess.many.triangles.budget', { target: f.number(sharedTarget.value), max: f.number(sharedMax.value) })
  } else if (wontReach && last !== null) {
    triangleHint = (
      <span className="text-warning">
        {t(last.widenTo !== null ? 'postprocess.triangles.wontReach' : 'postprocess.triangles.wontReachWidest', { reached: f.number(last.budget.after), bound: tolerancePercent(last.budget.errorBound) })}
      </span>
    )
  } else if (overrides.triangleTarget !== null) {
    triangleHint = sourceTriangles !== null && sourceTriangles <= overrides.triangleTarget ? t('postprocess.triangles.alreadyBelow', { current }) : t('postprocess.triangles.explicit', { current })
  } else {
    triangleHint = budget !== null ? t('postprocess.triangles.budget', { current, max: f.number(budget.max) }) : t('postprocess.triangles.none', { current })
  }

  // LODs
  const sharedLods = shared(
    resolvedOptions.map((options) => options.lods.levels.length),
    0
  )
  const lodLevels = overrides.lodLevels ?? (sharedLods.mixed ? null : sharedLods.value)
  const lod0 = sourceTriangles === null ? null : decimates && budget !== null ? budget.target : sourceTriangles
  const lodTriangles = lod0 === null || data === null ? [] : data.lods.levels.map((level) => Math.round(lod0 * level.ratio)).filter((triangles) => triangles >= LOD_MIN_TRIANGLES)
  const lodPreview = lodTriangles.map((triangles, index) => t('postprocess.lods.preview', { level: index + 1, triangles: f.number(triangles) })).join(' · ')
  const lodOptions: SegmentedOption<string>[] = [
    { value: '0', label: t('postprocess.lods.off') },
    { value: '1', label: '1' },
    { value: '2', label: '2' },
    { value: '3', label: '3' }
  ]
  const lodHint = lodLevels === null ? t('postprocess.many.followOwnHint') : lodLevels === 0 ? undefined : lodPreview || undefined

  // collider, pivot, size, yaw, textures
  const followOwn = <T extends string>(mixed: boolean): SelectOption<T | typeof FOLLOW>[] => (mixed ? [{ value: FOLLOW, label: t('postprocess.many.followOwn') }] : [])
  const sharedCollider = shared<ColliderMode>(
    resolvedOptions.map((options) => options.collider.mode),
    'auto'
  )
  const colliderMode: ColliderMode | typeof FOLLOW = overrides.colliderMode ?? (sharedCollider.mixed ? FOLLOW : sharedCollider.value)
  const colliders: SelectOption<ColliderMode | typeof FOLLOW>[] = [
    ...followOwn<ColliderMode>(sharedCollider.mixed),
    ...COLLIDER_MODES.map((mode) => ({ value: mode, label: t(`postprocess.collider.${mode}.name`), description: t(`postprocess.collider.${mode}.hint`) }))
  ]
  const sharedPivot = shared<PivotRule>(
    resolvedOptions.map((options) => options.normalize.pivot),
    'bottom-center'
  )
  const pivot: PivotRule | typeof FOLLOW = overrides.pivot ?? (sharedPivot.mixed ? FOLLOW : sharedPivot.value)
  const pivots: SelectOption<PivotRule | typeof FOLLOW>[] = [
    ...followOwn<PivotRule>(sharedPivot.mixed),
    ...PIVOT_RULES.map((rule) => ({ value: rule, label: text(PIVOT_RULE_LABELS[rule]), description: t(`postprocess.pivot.hint.${rule}`) }))
  ]
  const sharedAxis = shared<ScaleAxis>(
    resolvedOptions.flatMap((options) => (options.normalize.scale === null ? [] : [options.normalize.scale.axis])),
    'longest'
  )
  const axis: ScaleAxis | 'mixed' = one !== null ? (one.resolved?.scale.axis ?? 'longest') : sharedAxis.mixed ? 'mixed' : sharedAxis.value
  const sharedSize = shared(
    resolvedOptions.map((options) => options.normalize.scale?.meters ?? null),
    null
  )
  const sizeValue = overrides.sizeMeters ?? (sharedSize.mixed ? null : sharedSize.value)
  const yaw = overrides.yawDegrees ?? 0
  const sharedCap = shared(
    resolvedOptions.map((options) => options.textures.maxSize),
    null
  )
  const textureCap = sharedCap.mixed ? null : sharedCap.value
  const textureOptions: SelectOption[] = [
    {
      value: FOLLOW,
      label: !auto ? t('postprocess.textures.keep') : sharedCap.mixed ? t('postprocess.many.followOwn') : overrides.textureMaxSize === null && textureCap !== null ? t('postprocess.textures.followValue', { size: textureCap }) : t('postprocess.textures.follow')
    },
    ...TEXTURE_SIZES.map((size) => ({ value: String(size), label: `${size} px` }))
  ]

  const autoProps = { autoLabel: t('postprocess.auto'), autoHint: t('postprocess.autoHint') }

  return (
    <>
      <Section title={t('postprocess.preset.title')} summary={presetSummary} defaultOpen={one === null || !one.presetOwn}>
        <div className="flex flex-col gap-3">
          <Field layout="inline" label={t('postprocess.preset.use')} hint={t(value.usePreset ? 'postprocess.preset.useHint' : 'postprocess.preset.offHint')}>
            <Switch checked={value.usePreset} onCheckedChange={(checked) => onChange({ ...value, usePreset: checked })} />
          </Field>
          {value.usePreset && (many || value.preset.assetType !== null) && (
            <>
              <Field layout="horizontal" label={t('postprocess.preset.assetType')}>
                <Select size="sm" options={assetTypes} value={value.preset.assetType ?? OWN} onValueChange={(next) => setPreset({ assetType: next === OWN ? null : next })} />
              </Field>
              <Field layout="horizontal" label={t('postprocess.preset.platform')}>
                <Select size="sm" options={platforms} value={value.preset.platform ?? OWN} onValueChange={(next) => setPreset({ platform: next === OWN ? null : next })} />
              </Field>
              <Field layout="horizontal" label={t('postprocess.preset.style')}>
                <Select size="sm" options={styles} value={value.preset.style ?? OWN} onValueChange={(next) => setPreset({ style: next === OWN ? null : next })} />
              </Field>
            </>
          )}
        </div>
      </Section>

      <Section title={t('postprocess.mesh.title')}>
        <div className="flex flex-col gap-3.5">
          <Field
            label={t('postprocess.triangles.label')}
            hint={triangleHint}
            auto={auto && overrides.triangleTarget === null && (many ? anyBudget : budget !== null)}
            {...autoProps}
            extra={overrides.triangleTarget !== null ? <ResetButton label={resetLabel} onClick={() => patch({ triangleTarget: null })} /> : undefined}
          >
            <div className="flex flex-col gap-1.5">
              <NumberField
                allowEmpty
                min={50}
                step={100}
                unit={t('common:unit.triangles')}
                placeholder={many && anyBudget ? t('postprocess.many.followOwn') : t('postprocess.triangles.placeholder')}
                value={triangleValue}
                format={(number) => f.number(number)}
                commitWhileTyping
                onValueChange={(next) => patch({ triangleTarget: next })}
              />
              {sourceTriangles !== null && sourceTriangles > 200 && (
                <div className="flex items-center gap-1">
                  {[0.5, 0.25, 0.1].map((ratio) => (
                    <Button key={ratio} size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => patch({ triangleTarget: Math.max(50, Math.round((sourceTriangles * ratio) / 10) * 10) })}>
                      {t('postprocess.triangles.ratio', { percent: Math.round(ratio * 100) })}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </Field>

          {(many ? anyBudget || overrides.triangleTarget !== null : budget !== null) && (
            <Field
              label={t('postprocess.tolerance.label')}
              hint={toleranceHint}
              auto={auto && toleranceOverride === null}
              {...autoProps}
              extra={toleranceOverride !== null ? <ResetButton label={resetLabel} onClick={() => patch({ simplifyError: null })} /> : undefined}
            >
              <SegmentedControl
                fullWidth
                options={SIMPLIFY_ERROR_STEPS.map((step) => ({ value: String(step), label: tolerancePercent(step) }))}
                value={tolerance === null ? '' : String(toleranceStep >= 0 ? SIMPLIFY_ERROR_STEPS[toleranceStep] : tolerance)}
                onValueChange={(next) => patch({ simplifyError: Number(next) })}
              />
            </Field>
          )}

          <Field
            label={t('postprocess.lods.label')}
            hint={lodHint}
            auto={auto && overrides.lodLevels === null}
            {...autoProps}
            extra={overrides.lodLevels !== null ? <ResetButton label={resetLabel} onClick={() => patch({ lodLevels: null })} /> : undefined}
          >
            <SegmentedControl fullWidth options={lodOptions} value={lodLevels === null ? '' : String(Math.min(3, lodLevels))} onValueChange={(next) => patch({ lodLevels: Number(next) })} />
          </Field>

          <Field
            label={t('postprocess.collider.label')}
            auto={auto && overrides.colliderMode === null}
            {...autoProps}
            extra={overrides.colliderMode !== null ? <ResetButton label={resetLabel} onClick={() => patch({ colliderMode: null })} /> : undefined}
          >
            <Select options={colliders} value={colliderMode} onValueChange={(next) => patch({ colliderMode: next === FOLLOW ? null : next })} />
          </Field>
        </div>
      </Section>

      <Section title={t('postprocess.transform.title')}>
        <div className="flex flex-col gap-3.5">
          <Field
            label={t('postprocess.pivot.label')}
            auto={auto && overrides.pivot === null}
            {...autoProps}
            extra={overrides.pivot !== null ? <ResetButton label={resetLabel} onClick={() => patch({ pivot: null })} /> : undefined}
          >
            <Select options={pivots} value={pivot} onValueChange={(next) => patch({ pivot: next === FOLLOW ? null : next })} />
          </Field>

          <Field
            label={t(axis === 'mixed' ? 'postprocess.many.size.label' : `postprocess.size.label.${axis}`)}
            hint={source !== null ? (source.stats !== null ? t('postprocess.size.current', { size: f.dimensions(source.stats.size) }) : undefined) : t('postprocess.many.size.hint')}
            auto={auto && overrides.sizeMeters === null && (sizeValue !== null || sharedSize.mixed)}
            {...autoProps}
            extra={overrides.sizeMeters !== null ? <ResetButton label={resetLabel} onClick={() => patch({ sizeMeters: null })} /> : undefined}
          >
            <NumberField
              allowEmpty
              min={0.01}
              max={1000}
              step={0.05}
              precision={2}
              unit="m"
              placeholder={sharedSize.mixed ? t('postprocess.many.followOwn') : t('postprocess.size.keep')}
              value={sizeValue}
              commitWhileTyping
              onValueChange={(next) => patch({ sizeMeters: next })}
            />
          </Field>

          <Field label={t('postprocess.yaw.label')} hint={t('postprocess.yaw.hint')}>
            <SegmentedControl
              fullWidth
              options={YAWS.map((degrees) => ({ value: String(degrees), label: `${degrees}°` }))}
              value={String(yaw)}
              onValueChange={(next) => patch({ yawDegrees: next === '0' ? null : (Number(next) as 90 | 180 | 270) })}
            />
          </Field>
        </div>
      </Section>

      <Section title={t('postprocess.textures.title')} defaultOpen={source === null || source.flags.textured}>
        <Field
          label={t('postprocess.textures.label')}
          auto={auto && overrides.textureMaxSize === null && (textureCap !== null || sharedCap.mixed)}
          {...autoProps}
        >
          <Select
            options={textureOptions}
            value={overrides.textureMaxSize === null ? FOLLOW : String(overrides.textureMaxSize)}
            onValueChange={(next) => patch({ textureMaxSize: next === FOLLOW ? null : Number(next) })}
          />
        </Field>
      </Section>
    </>
  )
}
