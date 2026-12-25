import type { ReactNode } from 'react'
import { scaleSubtypeLabel } from '@shared/data/scale'
import type { PresetTables } from '@shared/domain/preset'
import { useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { cn } from '@/ui'
import { Note } from '../components/layout'
import { usePresetDescribers } from './describe'

export interface Column<T> {
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  /** CSS grid track, default `minmax(0,1fr)`. */
  width?: string
}

export interface DataTableProps<T> {
  rows: readonly T[]
  columns: ReadonlyArray<Column<T>>
  rowKey: (row: T) => string
  minWidth?: number
}

export function DataTable<T>({ rows, columns, rowKey, minWidth = 720 }: DataTableProps<T>) {
  const template = { gridTemplateColumns: columns.map((column) => column.width ?? 'minmax(0,1fr)').join(' ') }
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
      <div role="table" style={{ minWidth }}>
        <div role="row" className="grid gap-x-3 border-b border-line px-3 py-2 text-xs text-subtle" style={template}>
          {columns.map((column, index) => (
            <span key={index} role="columnheader" className={cn(column.align === 'right' && 'text-right')}>
              {column.header}
            </span>
          ))}
        </div>
        {rows.map((row) => (
          <div key={rowKey(row)} role="row" className="grid items-baseline gap-x-3 border-b border-line/60 px-3 py-2 text-sm text-muted last:border-b-0" style={template}>
            {columns.map((column, index) => (
              <span key={index} role="cell" className={cn('min-w-0 break-words', column.align === 'right' && 'text-right tabular-nums')}>
                {column.cell(row)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function AssetTypesTable({ tables }: { tables: PresetTables }) {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const d = usePresetDescribers()
  return (
    <div>
      <Note className="mb-3 px-0.5">{t('presets.assetTypes.intro')}</Note>
      <DataTable
        rows={tables.assetTypes}
        rowKey={(row) => row.id}
        minWidth={800}
        // minimum widths fit the longest word of the three languages
        columns={[
          { header: t('presets.assetTypes.name'), cell: (row) => <span className="text-fg">{d.name(row)}</span>, width: 'minmax(92px,1.4fr)' },
          { header: t('presets.assetTypes.size'), cell: (row) => t(`presets.enum.sizeClass.${row.sizeClass}`), width: 'minmax(56px,0.8fr)' },
          { header: t('presets.assetTypes.views'), cell: (row) => (row.input.views.length === 0 ? '—' : row.input.views.map((view) => t(`presets.enum.view.${view}`)).join(' ')), width: 'minmax(64px,0.9fr)' },
          { header: t('presets.assetTypes.rig'), cell: (row) => t(`presets.enum.rig.${row.rig.apply ? row.rig.kind : 'none'}`), width: 'minmax(64px,1fr)' },
          { header: t('presets.assetTypes.topology'), cell: (row) => t(`presets.enum.topology.${row.topology}`), width: 'minmax(64px,1fr)' },
          { header: t('presets.assetTypes.parts'), cell: (row) => t(`presets.enum.parts.${row.parts}`), width: 'minmax(84px,1.2fr)' },
          { header: t('presets.assetTypes.pivot'), cell: (row) => t(`presets.enum.pivot.${row.pivot}`), width: 'minmax(64px,1fr)' },
          { header: t('presets.assetTypes.collider'), cell: (row) => t(`presets.enum.collider.${row.collider}`), width: 'minmax(64px,1fr)' },
          { header: t('presets.assetTypes.lod'), cell: (row) => row.lod, align: 'right', width: '52px' },
          {
            header: t('presets.assetTypes.scale'),
            cell: (row) => (
              <>
                {f.meters(row.scale.default)} <span className="text-subtle">{t(`presets.enum.axis.${row.scale.axis}`)}</span>
              </>
            ),
            width: 'minmax(80px,1.1fr)'
          }
        ]}
      />
    </div>
  )
}

export function StylesTable({ tables }: { tables: PresetTables }) {
  const { t } = useTranslation('settings')
  const locale = useLocale()
  const d = usePresetDescribers()
  const yesNo = (value: boolean): string => (value ? t('presets.enum.yes') : t('presets.enum.no'))
  return (
    <div>
      <Note className="mb-3 px-0.5">{t('presets.styles.intro')}</Note>
      <DataTable
        rows={tables.styles}
        rowKey={(row) => row.id}
        columns={[
          { header: t('presets.styles.name'), cell: (row) => <span className="text-fg">{d.name(row)}</span>, width: 'minmax(112px,1.2fr)' },
          { header: t('presets.styles.triMul'), cell: (row) => `×${d.multiplier(row.triMul)}`, align: 'right', width: '56px' },
          { header: t('presets.styles.texMul'), cell: (row) => `×${d.multiplier(row.texMul)}`, align: 'right', width: '56px' },
          { header: t('presets.styles.pbr'), cell: (row) => yesNo(row.pbr), width: '48px' },
          {
            header: t('presets.styles.normal'),
            cell: (row) => t(`presets.enum.normalMap.${row.normalMap === 'pc-only' ? 'pcOnly' : row.normalMap ? 'yes' : 'no'}`),
            width: 'minmax(64px,0.7fr)'
          },
          { header: t('presets.styles.delight'), cell: (row) => yesNo(row.delight), width: '56px' },
          { header: t('presets.styles.shading'), cell: (row) => t(`presets.enum.shading.${row.shading}`), width: '56px' },
          { header: t('presets.styles.prompt'), cell: (row) => <span data-selectable>{locale === 'zh-CN' ? row.promptZh : row.promptEn}</span>, width: 'minmax(200px,3fr)' }
        ]}
      />
    </div>
  )
}

export function ScaleTable({ tables }: { tables: PresetTables }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const f = useFormat()
  const d = usePresetDescribers()
  return (
    <div>
      <Note className="mb-3 px-0.5">{t('presets.scale.intro')}</Note>
      <DataTable
        rows={tables.assetTypes}
        rowKey={(row) => row.id}
        columns={[
          { header: t('presets.scale.name'), cell: (row) => <span className="text-fg">{d.name(row)}</span>, width: 'minmax(112px,1.2fr)' },
          { header: t('presets.scale.axis'), cell: (row) => t(`presets.enum.axis.${row.scale.axis}`), width: '72px' },
          {
            header: t('presets.scale.default'),
            cell: (row) => {
              const entry = tables.scale[row.id]
              const size = entry.default.h ?? entry.default.longest ?? row.scale.default
              return f.meters(size)
            },
            align: 'right',
            width: '72px'
          },
          {
            header: t('presets.scale.subtypes'),
            cell: (row) => {
              const entry = tables.scale[row.id]
              const subtypes = Object.entries(entry.subtypes ?? {})
              return (
                <span className="tabular-nums">
                  {subtypes.length === 0 ? '—' : subtypes.map(([name, meters]) => `${text(scaleSubtypeLabel(name))} ${f.number(meters, 2)}`).join(' · ')}
                  {entry.grid !== undefined && <span className="text-subtle"> · {t('presets.scale.grid', { value: f.meters(entry.grid) })}</span>}
                </span>
              )
            },
            width: 'minmax(280px,4fr)'
          }
        ]}
      />
    </div>
  )
}
