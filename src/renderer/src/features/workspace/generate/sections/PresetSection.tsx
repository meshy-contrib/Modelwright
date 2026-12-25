import type { ReactNode } from 'react'
import {
  Apple,
  Armchair,
  Blocks,
  Building2,
  Car,
  Key,
  Package,
  PawPrint,
  PersonStanding,
  Shirt,
  Sparkles,
  Sword,
  TreePine,
  Warehouse
} from 'lucide-react'
import { COLLIDER_RULE_LABELS, FRAMING_LABELS, PARTS_HINT_LABELS, PIVOT_RULE_LABELS, PLATFORM_MAP_LABELS, SYMMETRY_LABELS, platformFrameText } from '@shared/data/presets'
import { scaleSubtypeLabel } from '@shared/data/scale'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { AssetTypeId, PresetOverrides, PresetSelection } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { Button, Callout, Chip, Field, NumberField, Section, Select, Skeleton, Switch, cn } from '@/ui'
import { TextLink, useAutoMarker, usePlanContext } from '../context'
import { changePreset, directorPreset } from '../model'
import { useDraft } from '../store'

export const TYPE_ICON: Record<AssetTypeId, ReactNode> = {
  character_humanoid: <PersonStanding aria-hidden />,
  creature_quadruped: <PawPrint aria-hidden />,
  prop_small: <Key aria-hidden />,
  prop_medium: <Package aria-hidden />,
  prop_large: <Warehouse aria-hidden />,
  weapon: <Sword aria-hidden />,
  vehicle: <Car aria-hidden />,
  building: <Building2 aria-hidden />,
  furniture: <Armchair aria-hidden />,
  env_modular: <Blocks aria-hidden />,
  foliage: <TreePine aria-hidden />,
  clothing_accessory: <Shirt aria-hidden />,
  food: <Apple aria-hidden />,
  vfx_mesh: <Sparkles aria-hidden />
}

const TEXTURE_SIZES = [256, 512, 1024, 2048, 4096, 8192] as const
const NO_SUBTYPE = '__type_default__'

export function PresetSection() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const locale = useLocale()
  const text = useText()
  const f = useFormat()
  const { selection, tables, resolved } = plan
  const label = (row: { zh: string; en: string } | undefined): string => (row === undefined ? '' : pickText(row, locale))

  const typeRow = tables.assetTypes.find((row) => row.id === selection.assetType)
  const platformRow = tables.platforms.find((row) => row.id === selection.platform)
  const styleRow = tables.styles.find((row) => row.id === selection.style)
  const overrides = selection.overrides
  const overridden = (Object.keys(overrides) as Array<keyof PresetOverrides>).some((key) => overrides[key] !== null)
  const setOverrides = (patch: Partial<PresetOverrides>): void => draft.setOverrides(patch, selection)
  const auto = useAutoMarker()

  const subtypes = Object.entries(tables.scale[selection.assetType]?.subtypes ?? {})
  const director = draft.mode === 'text' ? draft.director : null
  const suggestion = director !== null && (director.asset.assetType !== selection.assetType || director.asset.style !== selection.style) ? director.asset : null

  const pick = (patch: Partial<Omit<PresetSelection, 'overrides'>>): void => draft.setSelection(changePreset(selection, patch, !draft.selectionRemembered))

  return (
    <Section
      step={2}
      title={t('step.preset')}
      summary={t('summary.preset', { type: label(typeRow), platform: label(platformRow), style: label(styleRow) })}
      done
      open={draft.open.preset}
      onOpenChange={(open) => draft.setOpen('preset', open)}
      data-step="preset"
    >
      <div className="flex flex-col gap-3.5">
        {suggestion !== null && (
          <Callout
            tone="info"
            compact
            action={
              <Button size="sm" variant="secondary" onClick={() => draft.setSelection(directorPreset(selection, suggestion, !draft.selectionRemembered), false)}>
                {t('preset.applySuggestion')}
              </Button>
            }
          >
            <span className="text-sm">
              {t('preset.suggestion', {
                value: `${label(tables.assetTypes.find((row) => row.id === suggestion.assetType))} · ${label(tables.styles.find((row) => row.id === suggestion.style))}`
              })}
            </span>
          </Callout>
        )}

        <Field label={t('preset.assetType')}>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('preset.assetType')}>
            {tables.assetTypes.map((row) => (
              <Chip key={row.id} size="sm" icon={TYPE_ICON[row.id]} selected={row.id === selection.assetType} onClick={() => pick({ assetType: row.id })}>
                {label(row)}
              </Chip>
            ))}
          </div>
          {typeRow !== undefined && (
            <p className="mt-1.5 text-xs text-subtle">
              {[
                t('preset.typeFraming', { framing: text(FRAMING_LABELS[typeRow.input.framing]) }),
                text(PARTS_HINT_LABELS[typeRow.parts]),
                typeRow.symmetry !== 'unknown' ? text(SYMMETRY_LABELS[typeRow.symmetry]) : null
              ]
                .filter((part) => part !== null && part !== '')
                .join(' · ')}
            </p>
          )}
          {selection.assetType === 'env_modular' && <p className="mt-1 text-xs text-subtle">{t('preset.weakType')}</p>}
        </Field>

        <Field label={t('preset.platform')}>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('preset.platform')}>
            {tables.platforms.map((row) => (
              <Chip key={row.id} size="sm" selected={row.id === selection.platform} onClick={() => pick({ platform: row.id })}>
                {label(row)}
              </Chip>
            ))}
          </div>
          {platformRow !== undefined && typeRow !== undefined && (
            <p className="mt-1.5 text-xs text-subtle">
              {t('preset.platformMeaning', {
                tris: platformFrameText(platformRow, locale).tris,
                tex: platformRow.texPx[typeRow.sizeClass],
                maps: platformRow.pbr ? t('preset.pbrOn') : t('preset.pbrOff')
              })}
              {platformRow.geometry === 'detailed' ? ` · ${t('preset.sculptGeometry')}` : ''}
            </p>
          )}
        </Field>

        <Field label={t('preset.style')}>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('preset.style')}>
            {tables.styles.map((row) => (
              <Chip key={row.id} size="sm" selected={row.id === selection.style} onClick={() => pick({ style: row.id })}>
                {label(row)}
              </Chip>
            ))}
          </div>
          {styleRow !== undefined && (
            <p className="mt-1.5 text-xs text-subtle">
              {t('preset.styleMeaning', { tri: styleRow.triMul, tex: styleRow.texMul, shading: styleRow.shading === 'flat' ? t('preset.shadingFlat') : t('preset.shadingSmooth') })}
            </p>
          )}
        </Field>

        {plan.mapError !== null && <ErrorCallout error={plan.mapError} compact />}

        <div className="flex flex-col gap-2 rounded-md border border-line bg-raised p-2.5">
          <div className="flex items-center">
            <span className="text-sm font-semibold text-fg">{t('preset.numbers')}</span>
            {overridden && (
              <TextLink className="ml-auto text-xs" onClick={() => draft.setSelection({ ...selection, overrides: { ...NO_PRESET_OVERRIDES } }, false)}>
                {t('preset.resetOverrides')}
              </TextLink>
            )}
          </div>
          {resolved === null ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-7" />
              <Skeleton className="h-7" />
              <Skeleton className="h-7" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                <Field label={t('preset.tris')} {...auto(overrides.tris === null)} hint={overrides.tris === null ? t('preset.trisRange', { min: f.number(resolved.tris.min), max: f.number(resolved.tris.max) }) : undefined}>
                  <NumberField
                    size="sm"
                    value={resolved.tris.target}
                    min={50}
                    max={5_000_000}
                    step={500}
                    format={(value) => f.number(value)}
                    hideStepper
                    onValueChange={(value) => setOverrides({ tris: value })}
                  />
                </Field>
                <Field
                  label={t('preset.texture')}
                  {...auto(overrides.texturePx === null)}
                  hint={resolved.texture.maps.map((map) => text(PLATFORM_MAP_LABELS[map]).replace(/（.*）|\s*\(.*\)/, '')).join(' · ')}
                >
                  <Select<string>
                    size="sm"
                    value={String(resolved.texture.px)}
                    onValueChange={(value) => setOverrides({ texturePx: Number(value) })}
                    options={[...new Set<number>([...TEXTURE_SIZES, resolved.texture.px])].sort((a, b) => a - b).map((px) => ({ value: String(px), label: t('preset.px', { value: px }) }))}
                  />
                </Field>
              </div>
              <Field
                label={resolved.scale.axis === 'height' ? t('preset.sizeHeight') : t('preset.sizeLongest')}
                {...auto(overrides.sizeMeters === null && overrides.sizeSubtype === null)}
                hint={t('preset.sizeRange', { min: f.meters(resolved.scale.min), max: f.meters(resolved.scale.max) })}
              >
                <div className={cn('grid gap-3', subtypes.length > 0 ? 'grid-cols-2' : 'grid-cols-1')}>
                  <NumberField
                    size="sm"
                    aria-label={t('preset.size')}
                    value={resolved.scale.meters}
                    min={0.01}
                    max={500}
                    step={0.05}
                    precision={2}
                    unit="m"
                    hideStepper
                    onValueChange={(value) => {
                      if (value !== null) setOverrides({ sizeMeters: value, sizeSubtype: null, sizeSource: 'user' })
                    }}
                  />
                  {subtypes.length > 0 && (
                    <Select<string>
                      size="sm"
                      aria-label={t('preset.sizeSubtype')}
                      value={overrides.sizeSubtype ?? NO_SUBTYPE}
                      onValueChange={(value) => setOverrides(value === NO_SUBTYPE ? { sizeSubtype: null, sizeMeters: null, sizeSource: null } : { sizeSubtype: value, sizeMeters: null, sizeSource: null })}
                      options={[
                        { value: NO_SUBTYPE, label: t('preset.sizeSubtypeNone') },
                        ...subtypes.map(([key, meters]) => ({ value: key, label: text(scaleSubtypeLabel(key)), meta: f.meters(meters) }))
                      ]}
                    />
                  )}
                </div>
              </Field>
              <div className="flex items-start justify-between gap-2 border-t border-line pt-2">
                <Field label={t('preset.quad')} {...auto(overrides.quad === null)}>
                  <Switch size="sm" checked={resolved.topology === 'quad'} onCheckedChange={(on) => setOverrides({ quad: on })} />
                </Field>
                <Field label={t('preset.rig')} {...auto(overrides.rig === null)}>
                  <Switch size="sm" checked={resolved.rig.apply} onCheckedChange={(on) => setOverrides({ rig: on })} />
                </Field>
                <Field label={t('preset.parts')} {...auto(overrides.parts === null)}>
                  <Switch size="sm" checked={resolved.parts} onCheckedChange={(on) => setOverrides({ parts: on })} />
                </Field>
              </div>
              <dl className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-line pt-2 text-sm">
                <dt className="text-muted">{t('preset.lod')}</dt>
                <dd className="text-fg">
                  {resolved.lod.levels === 0 ? t('preset.lodNone') : t('preset.lodLevels', { count: resolved.lod.levels })}
                </dd>
                <dt className="text-muted">{t('preset.collider')}</dt>
                <dd className="text-fg">
                  {text(COLLIDER_RULE_LABELS[resolved.local.collider])}
                </dd>
                <dt className="text-muted">{t('preset.pivot')}</dt>
                <dd className="text-fg">
                  {text(PIVOT_RULE_LABELS[resolved.local.pivot])}
                </dd>
              </dl>
            </>
          )}
        </div>
      </div>
    </Section>
  )
}
