// Simple view of steps ② to ④ (高级 off), on the same draft as the full sections.

import type { PlatformId, PresetSelection, StyleId } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { useLocale, useText, useTranslation, pickText } from '@/i18n'
import { useWorkspaceLocation } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { setAdvanced, useAssetDetail } from '@/stores'
import { Callout, Chip, Field, Select } from '@/ui'
import { TextLink, usePlanContext } from '../context'
import { changePreset } from '../model'
import { keptRows } from '../simpleKept'
import type { KeptRow } from '../simpleKept'
import { useDraft } from '../store'
import { PreflightIssues } from './PreflightSection'
import { TYPE_ICON } from './PresetSection'

/** Settings from the full view that still apply here, one line each with a way back. */
function Kept() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const label = useText()
  const [where] = useWorkspaceLocation()
  const open = useAssetDetail(where.assetId)
  const profile = plan.tables.assetTypes.find((row) => row.id === plan.selection.assetType)
  const { defaultProvider } = plan.settings.model3d
  const rows = keptRows({
    otherProvider: plan.provider !== defaultProvider && plan.configured.includes(defaultProvider),
    chain: plan.chain,
    rigByDefault: profile?.rig.apply === true,
    overrides: plan.selection.overrides,
    postprocess: plan.postprocess,
    targetAssetId: plan.naming.targetAssetId,
    paramEdits: draft.paramEdits,
    extraEdits: draft.extraEdits,
    mode: draft.mode,
    negativePrompt: draft.negativePrompt,
    name: draft.name,
    slug: draft.slug
  })
  if (rows.length === 0) return null

  const restore = (row: KeptRow): void => {
    switch (row.id) {
      case 'provider':
        draft.setProvider(defaultProvider)
        return
      case 'noRig':
        draft.patch({ removedChain: draft.removedChain.filter((op) => op !== 'rig') })
        if (plan.selection.overrides.rig === false) draft.setOverrides({ rig: null }, plan.selection)
        return
      case 'steps':
        draft.patch({ removedChain: draft.removedChain.filter((op) => op === 'rig') })
        return
      case 'noPostprocess':
        draft.setOneClick({ postprocess: true }, plan.settings.defaults.oneClick)
        return
      case 'newVersion':
        draft.patch({ toCurrentAsset: false })
        return
      case 'name':
        draft.patch({ name: null, slug: null })
        return
      case 'custom':
        draft.patch({ paramEdits: {}, extraEdits: {}, negativePrompt: '' })
        draft.setOverrides({ tris: null, texturePx: null, sizeMeters: null, sizeSubtype: null, sizeSource: null, quad: null, parts: null }, plan.selection)
        return
    }
  }
  const text = (row: KeptRow): string => {
    switch (row.id) {
      case 'provider':
        return t('simple.kept.provider', { name: label(plan.catalog.label) })
      case 'steps':
      case 'custom':
        return t(`simple.kept.${row.id}`, { count: row.count })
      case 'newVersion':
        return t('simple.kept.newVersion', { name: open.asset?.name ?? '' })
      case 'name':
        return t('simple.kept.name', { name: row.name })
      default:
        return t(`simple.kept.${row.id}`)
    }
  }
  return (
    <Callout compact tone="info" title={t('simple.kept.title')}>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.id} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 text-sm">{text(row)}</span>
            <span className="flex shrink-0 gap-2 text-xs">
              {row.id === 'custom' && (
                <TextLink onClick={() => void setAdvanced(true).catch((thrown: unknown) => presentError(thrown))}>
                  {t('simple.kept.view')}
                </TextLink>
              )}
              <TextLink onClick={() => restore(row)}>
                {t(row.id === 'newVersion' ? 'simple.kept.newAsset' : 'simple.kept.restore')}
              </TextLink>
            </span>
          </li>
        ))}
      </ul>
    </Callout>
  )
}

export function SimpleSection() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const setSelection = useDraft((s) => s.setSelection)
  const locale = useLocale()
  const { selection, tables } = plan
  const label = (row: { zh: string; en: string }): string => pickText(row, locale)

  const pick = (patch: Partial<Omit<PresetSelection, 'overrides'>>): void => setSelection(changePreset(selection, patch, !useDraft.getState().selectionRemembered))

  return (
    <section className="flex flex-col gap-3.5 border-b border-line px-4 py-3.5">
      <Field label={t('simple.what')}>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('simple.what')}>
          {tables.assetTypes.map((row) => (
            <Chip key={row.id} size="sm" icon={TYPE_ICON[row.id]} selected={row.id === selection.assetType} onClick={() => pick({ assetType: row.id })}>
              {label(row)}
            </Chip>
          ))}
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('simple.platform')}>
          <Select<PlatformId>
            size="sm"
            aria-label={t('simple.platform')}
            value={selection.platform}
            onValueChange={(platform) => pick({ platform })}
            options={tables.platforms.map((row) => ({ value: row.id, label: label(row) }))}
          />
        </Field>
        <Field label={t('simple.style')}>
          <Select<StyleId>
            size="sm"
            aria-label={t('simple.style')}
            value={selection.style}
            onValueChange={(style) => pick({ style })}
            options={tables.styles.map((row) => ({ value: row.id, label: label(row) }))}
          />
        </Field>
      </div>
      {plan.mapError !== null && <ErrorCallout error={plan.mapError} compact />}
      <Kept />
      <PreflightIssues />
      <span className="self-start" title={t('simple.moreHint')}>
        <TextLink className="text-xs" onClick={() => void setAdvanced(true).catch((thrown: unknown) => presentError(thrown))}>
          {t('simple.more')}
        </TextLink>
      </span>
    </section>
  )
}
