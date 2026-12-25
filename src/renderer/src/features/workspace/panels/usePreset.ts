// The version's own preset, else one from the asset type and the default platform and style.

import { useMemo } from 'react'
import type { AssetVersion } from '@shared/domain/asset'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import { useAsync } from '@/hooks'
import { invoke } from '@/ipc/client'
import { useSetting } from '@/stores'
import type { Shown } from '../frame/useShown'

export function usePresetBase(shown: Shown, version: AssetVersion): { selection: PresetSelection; own: boolean } {
  const defaults = useSetting((s) => s.defaults.preset)
  const assetType = shown.asset?.assetType ?? null
  const own = version.preset?.selection ?? null
  return useMemo(() => {
    if (own !== null) return { selection: own, own: true }
    return { selection: { assetType: assetType ?? defaults.assetType, platform: defaults.platform, style: defaults.style, overrides: NO_PRESET_OVERRIDES }, own: false }
  }, [own, defaults, assetType])
}

export function useResolvedPreset(selection: PresetSelection | null): ResolvedPreset | undefined {
  const key = selection === null ? null : JSON.stringify(selection)
  const resolved = useAsync(
    async () => (selection === null ? null : invoke('presets:resolve', { selection })),
    // `key` stands for `selection`
    [key],
    { enabled: selection !== null }
  )
  return selection !== null ? (resolved.data ?? undefined) : undefined
}
