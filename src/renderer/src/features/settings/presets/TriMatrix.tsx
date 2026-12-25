// LOD0 triangle matrix (asset type × platform), one of min / target / max per cell. A value out of range or across
// its neighbour is not saved; the line above the grid explains it and offers to move the neighbour.

import { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { AssetTypeId, PlatformId, PresetTableOverrides, PresetTables } from '@shared/domain/preset'
import { useFormat, useTranslation } from '@/i18n'
import { Button, IconButton, NumberField, SegmentedControl, cn } from '@/ui'
import { Note } from '../components/layout'
import { usePresetDescribers } from './describe'
import { TRI_BOUNDS, TRI_LAYERS, sameTri, triEdit, triOf, triRowEdits, triStep, triValue, withTri } from './overrides'
import type { Tri, TriLayer } from './overrides'

export interface TriMatrixProps {
  builtin: PresetTables
  overrides: PresetTableOverrides
  onChange: (next: PresetTableOverrides) => void
  onResetRow: (assetType: AssetTypeId, name: string) => void
}

interface CellRef {
  assetType: AssetTypeId
  platform: PlatformId
}

type Refusal = CellRef & { layer: TriLayer; typed: number } & (
    | { reason: 'range' }
    /** Crosses `moved[0]`; `next` = the cell with the neighbours moved too. */
    | { reason: 'order'; crossed: 'above' | 'below'; moved: TriLayer[]; next: Tri }
  )

export function TriMatrix({ builtin, overrides, onChange, onResetRow }: TriMatrixProps) {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const d = usePresetDescribers()
  const [layer, setLayer] = useState<TriLayer>('target')
  const [focused, setFocused] = useState<CellRef | null>(null)
  const [hovered, setHovered] = useState<CellRef | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const active = focused ?? hovered
  const matrixKey = JSON.stringify(overrides.triMatrix)
  useEffect(() => setRefusal(null), [matrixKey])

  const columns = { gridTemplateColumns: `minmax(128px, 1.4fr) repeat(${builtin.platforms.length}, minmax(0, 1fr)) 24px` }
  const nameOf = (cell: CellRef): string => {
    const asset = builtin.assetTypes.find((row) => row.id === cell.assetType)
    const platform = builtin.platforms.find((row) => row.id === cell.platform)
    return asset !== undefined && platform !== undefined ? `${d.name(asset)} · ${d.name(platform)}` : ''
  }
  const layerName = (which: TriLayer): string => t(`presets.tris.name.${which}`)

  const edit = (cell: CellRef, tri: Tri, value: number): void => {
    const result = triEdit(tri, layer, value)
    if (result.moved.length > 0 && result.crossed !== null) {
      setRefusal({ ...cell, layer, typed: value, reason: 'order', crossed: result.crossed, moved: result.moved, next: result.next })
      return
    }
    setRefusal(null)
    onChange(withTri(overrides, builtin, cell.assetType, cell.platform, result.next))
  }

  const refusedTri = refusal !== null ? triOf(overrides, builtin, refusal.assetType, refusal.platform) : null

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl<TriLayer>
          size="sm"
          aria-label={t('presets.tris.layer.label')}
          value={layer}
          options={TRI_LAYERS.map((value) => ({ value, label: t(`presets.tris.layer.${value}`) }))}
          onValueChange={(next) => {
            setLayer(next)
            setRefusal(null)
          }}
        />
        <Note className="min-w-0 flex-1">{t('presets.tris.rule')}</Note>
      </div>

      {refusal !== null && refusedTri !== null ? (
        <div role="alert" className="mb-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 px-0.5 text-sm">
          <p className="min-w-0 text-danger">
            <span className="text-fg">{nameOf(refusal)}</span>
            <span className="mx-2 text-subtle">·</span>
            <span className="tabular-nums">
              {refusal.reason === 'range'
                ? t('presets.tris.refused.range', { typed: f.number(refusal.typed), min: f.number(TRI_BOUNDS.min), max: f.number(TRI_BOUNDS.max) })
                : t(`presets.tris.refused.${refusal.crossed}`, {
                    layer: layerName(refusal.layer),
                    typed: f.number(refusal.typed),
                    bound: layerName(refusal.moved[0] ?? refusal.layer),
                    limit: f.number(triValue(refusedTri, refusal.moved[0] ?? refusal.layer))
                  })}
            </span>
          </p>
          {refusal.reason === 'order' && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                onChange(withTri(overrides, builtin, refusal.assetType, refusal.platform, refusal.next))
                setRefusal(null)
              }}
            >
              {t('presets.tris.refused.fix', { bounds: refusal.moved.map(layerName).join(t('presets.tris.refused.and')), typed: f.number(refusal.typed) })}
            </Button>
          )}
        </div>
      ) : (
        <p className="mb-2 flex min-h-7 items-center px-0.5 text-sm text-muted" aria-live="polite">
          {active !== null ? (
            (() => {
              const tri = triOf(overrides, builtin, active.assetType, active.platform)
              const original = builtin.triMatrix[active.assetType][active.platform]
              return (
                <span className="min-w-0 truncate">
                  <span className="text-fg">{nameOf(active)}</span>
                  <span className="mx-2 text-subtle">·</span>
                  <span className="tabular-nums">{t('presets.tris.cellTip', { min: f.number(tri[0]), target: f.number(tri[1]), max: f.number(tri[2]) })}</span>
                  {!sameTri(tri, original) && (
                    <span className="ml-3 text-accent-text tabular-nums">{t('presets.builtin', { value: `${f.number(original[0])} / ${f.number(original[1])} / ${f.number(original[2])}` })}</span>
                  )}
                </span>
              )
            })()
          ) : (
            <span className="text-subtle">{t('presets.tris.intro')}</span>
          )}
        </p>
      )}
      <div role="table" aria-label={t('presets.tabs.tris')} className="rounded-lg border border-line bg-panel">
        <div role="row" className="grid items-end gap-x-1.5 border-b border-line px-2.5 pt-2 pb-1.5" style={columns}>
          <span role="columnheader" className="pl-1 text-xs text-subtle">
            {t('presets.tris.assetType')}
          </span>
          {builtin.platforms.map((platform) => (
            <span
              key={platform.id}
              role="columnheader"
              title={d.name(platform)}
              className={cn('line-clamp-3 pr-1.5 text-right text-xs leading-4 text-muted', active?.platform === platform.id && 'text-fg')}
            >
              {d.name(platform)}
            </span>
          ))}
          <span />
        </div>
        <div onMouseLeave={() => setHovered(null)}>
          {builtin.assetTypes.map((asset) => {
            const edits = triRowEdits(overrides, asset.id)
            return (
              <div key={asset.id} role="row" className="grid items-center gap-x-1.5 border-b border-line/60 px-2.5 py-[3px] last:border-b-0 hover:bg-raised/60" style={columns}>
                <span role="rowheader" title={d.name(asset)} className={cn('line-clamp-2 pl-1 text-sm leading-4 break-words', active?.assetType === asset.id ? 'text-fg' : 'text-muted')}>
                  {d.name(asset)}
                </span>
                {builtin.platforms.map((platform) => {
                  const cell: CellRef = { assetType: asset.id, platform: platform.id }
                  const original = builtin.triMatrix[asset.id][platform.id]
                  const tri = triOf(overrides, builtin, asset.id, platform.id)
                  const value = triValue(tri, layer)
                  const edited = !sameTri(tri, original)
                  // another of the three numbers is edited
                  const elsewhere = edited && value === triValue(original, layer)
                  const refused = refusal !== null && refusal.assetType === asset.id && refusal.platform === platform.id
                  return (
                    <div key={platform.id} role="cell" onMouseEnter={() => setHovered(cell)}>
                      <NumberField
                        size="sm"
                        hideStepper
                        min={TRI_BOUNDS.min}
                        max={TRI_BOUNDS.max}
                        clamp={false}
                        step={triStep(value)}
                        value={value}
                        invalid={refused || undefined}
                        format={(shown) => f.number(shown)}
                        aria-label={t('presets.tris.cell', { asset: d.name(asset), platform: d.name(platform), layer: t(`presets.tris.layer.${layer}`) })}
                        title={elsewhere ? t('presets.tris.elsewhere', { min: f.number(tri[0]), target: f.number(tri[1]), max: f.number(tri[2]) }) : undefined}
                        className={cn(edited && !elsewhere && 'border-accent/60 bg-accent/10 hover:border-accent/80', elsewhere && 'border-dashed border-accent/70 hover:border-accent')}
                        inputClassName={cn('px-1.5 text-right', edited && !elsewhere && 'text-accent-text')}
                        onFocus={() => setFocused(cell)}
                        onBlur={() => setFocused(null)}
                        onKeyDown={(event) => {
                          // one step per press of the key
                          if (event.repeat && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'PageUp' || event.key === 'PageDown')) event.preventDefault()
                        }}
                        onOutOfRange={(typed) => setRefusal({ ...cell, layer, typed, reason: 'range' })}
                        onInput={() => setRefusal(null)}
                        onValueChange={(next) => {
                          if (next !== null) edit(cell, tri, next)
                        }}
                      />
                    </div>
                  )
                })}
                <span className="flex justify-end">
                  {edits > 0 && (
                    <IconButton size="xs" label={t('presets.resetRow', { name: d.name(asset) })} tooltipSide="left" onClick={() => onResetRow(asset.id, d.name(asset))}>
                      <RotateCcw aria-hidden />
                    </IconButton>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
