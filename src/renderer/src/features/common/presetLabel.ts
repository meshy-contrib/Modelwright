import type { AssetTypeId, PlatformId, StyleId } from '@shared/domain/preset'
import { pickText, useLocale } from '@/i18n'
import { usePresetTables } from '@/stores'

export interface PresetNames {
  assetType: AssetTypeId
  platform: PlatformId
  style: StyleId
}

/** "武器 · PC / 主机 · 风格化" */
export function usePresetLabel(): (selection: PresetNames) => string {
  const tables = usePresetTables()
  const locale = useLocale()
  const name = (rows: ReadonlyArray<{ id: string; zh: string; en: string }> | undefined, id: string): string => {
    const row = rows?.find((candidate) => candidate.id === id)
    return row === undefined ? id : pickText(row, locale)
  }
  return (selection) => [name(tables?.assetTypes, selection.assetType), name(tables?.platforms, selection.platform), name(tables?.styles, selection.style)].join(' · ')
}
