// One-line descriptions of preset rows, composed from their numbers.

import { platformFrameText } from '@shared/data/presets'
import type { AssetProfile, PlatformProfile, StyleProfile } from '@shared/domain/preset'
import { useFormat, useLocale, useTranslation, pickText } from '@/i18n'

export interface PresetDescribers {
  name: (row: { zh: string; en: string }) => string
  /** 人形骨骼 · 轴心在底部中心 · 胶囊碰撞体 · 2 级 LOD · 默认高 1.75 m */
  asset: (row: AssetProfile) => string
  /** 每帧 200 万–1000 万三角面 · 贴图上限 1024 / 2048 / 4096 · PBR · 带法线贴图 */
  platform: (row: PlatformProfile) => string
  /** 面数 ×0.7 · 贴图 ×1 · PBR 材质 · 法线贴图仅 PC */
  style: (row: StyleProfile) => string
  /** `×0.7`, without trailing zeros. */
  multiplier: (value: number) => string
}

export function usePresetDescribers(): PresetDescribers {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const locale = useLocale()
  const word = (text: string): string => (locale === 'en' ? text.toLowerCase() : text)
  const multiplier = (value: number): string => f.number(value, 2)

  return {
    name: (row) => pickText(row, locale),
    multiplier,
    asset: (row) => {
      const parts: string[] = []
      if (row.rig.apply) parts.push(t(`presets.enum.rig.${row.rig.kind}`))
      parts.push(row.pivot === 'keep-origin' ? t('presets.describe.asset.pivotKept') : t('presets.describe.asset.pivot', { pivot: word(t(`presets.enum.pivot.${row.pivot}`)) }))
      parts.push(row.collider === 'none' ? t('presets.describe.asset.noCollider') : t('presets.describe.asset.collider', { collider: word(t(`presets.enum.collider.${row.collider}`)) }))
      // rigged models get no LODs
      if (!row.rig.apply) parts.push(row.lod === 0 ? t('presets.describe.asset.lodNone') : t('presets.describe.asset.lod', { count: row.lod }))
      parts.push(t(row.scale.axis === 'height' ? 'presets.describe.asset.height' : 'presets.describe.asset.longest', { size: f.meters(row.scale.default) }))
      return parts.join(' · ')
    },
    platform: (row) =>
      [
        t('presets.describe.platform.frame', { tris: platformFrameText(row, locale).tris }),
        t('presets.describe.platform.tex', { s: row.texPx.S, m: row.texPx.M, l: row.texPx.L }),
        row.pbr ? t('presets.describe.platform.pbr') : t('presets.describe.platform.noPbr'),
        row.normalMap ? t('presets.describe.platform.normal') : t('presets.describe.platform.noNormal')
      ].join(' · '),
    style: (row) => {
      const parts = [t('presets.describe.style.tri', { value: multiplier(row.triMul) }), t('presets.describe.style.tex', { value: multiplier(row.texMul) })]
      parts.push(row.pbr ? t('presets.describe.style.pbr') : t('presets.describe.style.noPbr'))
      if (row.normalMap === 'pc-only') parts.push(t('presets.describe.style.normalPc'))
      else if (row.normalMap) parts.push(t('presets.describe.style.normal'))
      if (row.shading === 'flat') parts.push(t('presets.describe.style.flat'))
      return parts.join(' · ')
    }
  }
}
