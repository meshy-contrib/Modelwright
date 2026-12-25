import { ChevronDown } from 'lucide-react'
import { NO_PRESET_OVERRIDES, sameSelection } from '@shared/domain/preset'
import type { AssetTypeId, PlatformId, StyleId } from '@shared/domain/preset'
import { usePresetLabel } from '@/features/common'
import { useFormat, useLocale, useTranslation, pickText } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { usePresetTables, useSetting, useSettingsStore } from '@/stores'
import { Button, Field, Popover, PopoverContent, PopoverTrigger, Select } from '@/ui'
import { setDropSelection } from './store'
import type { DropItem } from './store'

interface Row {
  id: string
  zh: string
  en: string
}

export function PresetPicker({ item, disabled = false }: { item: DropItem; disabled?: boolean }) {
  const { t } = useTranslation('home')
  const f = useFormat()
  const locale = useLocale()
  const tables = usePresetTables()
  const label = usePresetLabel()
  const defaults = useSetting((settings) => settings.defaults.preset)
  const resolved = item.check?.built?.resolved ?? null
  const options = <T extends string>(rows: ReadonlyArray<Row & { id: T }> | undefined): Array<{ value: T; label: string }> =>
    (rows ?? []).map((row) => ({ value: row.id, label: pickText(row, locale) }))

  const saveAsDefault = (): void => {
    useSettingsStore
      .getState()
      .patch({ defaults: { preset: item.selection } })
      .catch((thrown: unknown) => presentError(thrown, { title: t('preset.saveFailed') }))
  }

  return (
    <Popover>
      <PopoverTrigger asChild disabled={disabled}>
        <Button
          size="sm"
          variant="outline"
          className="w-full min-w-0 justify-between gap-2 px-2"
          trailingIcon={<ChevronDown aria-hidden className="size-3! text-subtle" />}
          title={label(item.selection)}
        >
          <span className="min-w-0 truncate">{label(item.selection)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        <Field label={t('preset.assetType')}>
          <Select<AssetTypeId>
            size="sm"
            value={item.selection.assetType}
            options={options(tables?.assetTypes)}
            onValueChange={(assetType) => setDropSelection(item.id, { ...item.selection, assetType, overrides: { ...NO_PRESET_OVERRIDES } })}
          />
        </Field>
        <Field label={t('preset.platform')}>
          <Select<PlatformId>
            size="sm"
            value={item.selection.platform}
            options={options(tables?.platforms)}
            onValueChange={(platform) => setDropSelection(item.id, { ...item.selection, platform })}
          />
        </Field>
        <Field label={t('preset.style')}>
          <Select<StyleId>
            size="sm"
            value={item.selection.style}
            options={options(tables?.styles)}
            onValueChange={(style) => setDropSelection(item.id, { ...item.selection, style })}
          />
        </Field>
        {resolved !== null && (
          <p className="text-sm text-subtle">
            {[
              t('preset.triangles', { amount: f.number(resolved.tris.target) }),
              t('preset.texture', { px: resolved.texture.px }),
              resolved.lod.levels > 0 ? t('preset.lods', { count: resolved.lod.levels }) : null
            ]
              .filter((part) => part !== null)
              .join(' · ')}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
          <span className="min-w-0 text-xs text-subtle">{t('preset.scope')}</span>
          <Button size="sm" variant="ghost" disabled={sameSelection(item.selection, defaults)} onClick={saveAsDefault}>
            {t('preset.saveDefault')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
