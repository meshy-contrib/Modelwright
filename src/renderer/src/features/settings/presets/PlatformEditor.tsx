// Texture caps and LOD screen heights per platform. An edit stores the whole row in `presetOverrides`.

import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { platformFrameText } from '@shared/data/presets'
import type { PlatformId, PlatformProfile, PresetTableOverrides, PresetTables, SizeClass } from '@shared/domain/preset'
import { useFormat, useLocale, useTranslation } from '@/i18n'
import { Badge, IconButton, NumberField, Select, cn } from '@/ui'
import { Note } from '../components/layout'
import { Disclosure } from '../components/misc'
import { usePresetDescribers } from './describe'
import { TEXTURE_SIZES, lodHeightFits, platformOf, withPlatform } from './overrides'
import { DataTable } from './ReadonlyTables'

const SIZE_CLASSES: readonly SizeClass[] = ['S', 'M', 'L']
/** Percent of the screen height. The last cell (剔除) also takes 0 = always drawn. */
const LOD_PERCENT = { min: 0.1, max: 100 } as const
const CULL_PERCENT = { min: 0, max: 100 } as const

type LodRefusal = { platform: PlatformId; index: number } & ({ reason: 'order' } | { reason: 'range'; typed: number; min: number; max: number })

export interface PlatformEditorProps {
  builtin: PresetTables
  overrides: PresetTableOverrides
  onChange: (next: PresetTableOverrides) => void
  onResetRow: (id: PlatformId, name: string) => void
}

export function PlatformEditor({ builtin, overrides, onChange, onResetRow }: PlatformEditorProps) {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const d = usePresetDescribers()
  const locale = useLocale()
  const [refused, setRefused] = useState<LodRefusal | null>(null)

  const rows = builtin.platforms.flatMap((original) => {
    const row = platformOf(overrides, builtin, original.id)
    return row === undefined ? [] : [{ original, row }]
  })

  const replace = (row: PlatformProfile): void => {
    setRefused(null)
    onChange(withPlatform(overrides, builtin, row))
  }

  return (
    <div>
      <Note className="mb-3 px-0.5">{t('presets.platforms.intro')}</Note>
      <div className="rounded-lg border border-line bg-panel">
        {rows.map(({ original, row }) => {
          const edited = overrides.platforms[row.id] !== undefined
          const name = d.name(row)
          return (
            <div key={row.id} className="grid grid-cols-[minmax(120px,168px)_minmax(0,1fr)_24px] items-start gap-x-3 border-b border-line px-3 py-2.5 last:border-b-0">
              <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="min-w-0 text-base break-words text-fg">{name}</span>
                {edited && (
                  <Badge size="sm" tone="accent">
                    {t('presets.edited')}
                  </Badge>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
                  <span className="w-[108px] shrink-0 text-sm text-muted">{t('presets.platforms.tex')}</span>
                  {SIZE_CLASSES.map((size) => {
                    const value = row.texPx[size]
                    const changed = value !== original.texPx[size]
                    const sizes = TEXTURE_SIZES.includes(value) ? TEXTURE_SIZES : [...TEXTURE_SIZES, value].sort((a, b) => a - b)
                    return (
                      <Select
                        key={size}
                        size="sm"
                        prefix={size}
                        aria-label={t('presets.platforms.texCell', { platform: name, size })}
                        className={cn('w-[104px]', changed && 'border-accent/60 bg-accent/10 text-accent-text')}
                        value={String(value)}
                        options={sizes.map((px) => ({ value: String(px), label: String(px) }))}
                        onValueChange={(next) => replace({ ...row, texPx: { ...row.texPx, [size]: Number(next) } })}
                      />
                    )
                  })}
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
                  <span className="w-[108px] shrink-0 text-sm text-muted">{t('presets.platforms.lod')}</span>
                  {row.lodScreenHeights.map((height, index) => {
                    const last = index === row.lodScreenHeights.length - 1
                    const step = last ? t('presets.platforms.cull') : `LOD${index + 1}`
                    const changed = height !== original.lodScreenHeights[index]
                    const range = last ? CULL_PERCENT : LOD_PERCENT
                    return (
                      <NumberField
                        key={index}
                        size="sm"
                        hideStepper
                        prefix={step}
                        unit="%"
                        min={range.min}
                        max={range.max}
                        clamp={false}
                        step={1}
                        precision={1}
                        format={(value) => String(value)}
                        aria-label={t('presets.platforms.lodCell', { platform: name, step: last ? step : t('presets.platforms.lodStep', { from: index, to: index + 1 }) })}
                        className={cn('w-[104px]', changed && 'border-accent/60 bg-accent/10')}
                        inputClassName={cn('px-1 text-right', changed && 'text-accent-text')}
                        value={Number((height * 100).toFixed(1))}
                        invalid={(refused?.platform === row.id && refused.index === index) || undefined}
                        onOutOfRange={(typed) => setRefused({ platform: row.id, index, reason: 'range', typed, min: range.min, max: range.max })}
                        onInput={() => setRefused(null)}
                        onValueChange={(percent) => {
                          if (percent === null) return
                          const next = Number((percent / 100).toFixed(3))
                          if (!lodHeightFits(row.lodScreenHeights, index, next, last)) {
                            setRefused({ platform: row.id, index, reason: 'order' })
                            return
                          }
                          replace({ ...row, lodScreenHeights: row.lodScreenHeights.map((h, i) => (i === index ? next : h)) })
                        }}
                      />
                    )
                  })}
                </div>
                {refused?.platform === row.id && (
                  <p role="alert" className="text-sm text-danger">
                    {refused.reason === 'order'
                      ? t('presets.platforms.lodOrder')
                      : t('number.outOfRange', { typed: f.number(refused.typed, 1), min: refused.min, max: refused.max })}
                  </p>
                )}
              </div>
              <span className="flex min-h-7 items-center justify-end">
                {edited && (
                  <IconButton size="xs" label={t('presets.resetRow', { name })} tooltipSide="left" onClick={() => onResetRow(row.id, name)}>
                    <RotateCcw aria-hidden />
                  </IconButton>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <Note className="mt-2 px-0.5">{t('presets.platforms.lodRule')}</Note>

      <Disclosure label={t('presets.platforms.details')} summary={t('presets.readOnly')} className="mt-3">
        <DataTable
          rows={rows.map(({ row }) => row)}
          rowKey={(row) => row.id}
          minWidth={800}
          columns={[
            { header: t('presets.platforms.platform'), cell: (row) => <span className="text-fg">{d.name(row)}</span>, width: 'minmax(0,1.5fr)' },
            { header: t('presets.platforms.frame'), cell: (row) => platformFrameText(row, locale).tris, width: 'minmax(0,1.5fr)' },
            { header: t('presets.platforms.drawCalls'), cell: (row) => platformFrameText(row, locale).drawCalls, width: 'minmax(0,1.4fr)' },
            { header: t('presets.platforms.maps'), cell: (row) => f.list(row.maps.map((map) => t(`presets.enum.maps.${map}`))), width: 'minmax(0,1.6fr)' },
            { header: t('presets.platforms.texel'), cell: (row) => t('presets.platforms.texelValue', { value: f.number(row.texelDensityPxPerM) }), align: 'right', width: 'minmax(0,1.2fr)' },
            { header: t('presets.platforms.materials'), cell: (row) => row.materialsMax, align: 'right', width: '56px' },
            { header: t('presets.platforms.bones'), cell: (row) => row.bonesMax, align: 'right', width: '56px' },
            { header: t('presets.platforms.influences'), cell: (row) => row.influencesMax, align: 'right', width: '64px' },
            { header: t('presets.platforms.maxVerts'), cell: (row) => (row.maxVertsPerMesh === null ? t('presets.platforms.unlimited') : f.number(row.maxVertsPerMesh)), align: 'right', width: '72px' },
            // Unity's own values: Off / Low / Medium / High
            { header: t('presets.platforms.compression'), cell: (row) => row.meshCompression, width: '64px' }
          ]}
        />
      </Disclosure>
    </div>
  )
}
