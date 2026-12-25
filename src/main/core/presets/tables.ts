// Built-in tables with the user's overrides applied row by row.

import { builtinPresetTables } from '@shared/data/presets'
import { scaleRowDefault } from '@shared/data/scale'
import { PLATFORM_IDS } from '@shared/domain/preset'
import type { AssetProfile, PlatformProfile, PresetTableOverrides, PresetTables } from '@shared/domain/preset'

type TriCell = readonly [min: number, target: number, max: number]

/** Strictly descending heights in [0, 1]; null = nothing usable. 0 is Unity's "never cull" and sorts last. */
function cleanScreenHeights(values: readonly number[]): number[] | null {
  const sorted = values.filter((v) => Number.isFinite(v) && v >= 0 && v <= 1).sort((a, b) => b - a)
  const unique = sorted.filter((v, i) => i === 0 || v < (sorted[i - 1] ?? Infinity))
  return unique.length > 0 ? unique : null
}

function cleanAssetProfile(row: AssetProfile, builtin: AssetProfile): AssetProfile {
  const lo = Math.min(row.scale.min, row.scale.max)
  const hi = Math.max(row.scale.min, row.scale.max)
  return { ...row, id: builtin.id, scale: { ...row.scale, min: lo, max: hi } }
}

/** The default size and grid step exist in both the asset row and the size table. An edited size row wins. */
function reconcileScale(profile: AssetProfile, scale: PresetTables['scale'], scaleEdited: boolean): void {
  const row = scale[profile.id]
  const axis = profile.scale.axis
  if (scaleEdited) {
    const meters = scaleRowDefault(row, axis)
    if (meters !== null) profile.scale.default = meters
    if (row.grid !== undefined) profile.scale.snapToGrid = row.grid
    else delete profile.scale.snapToGrid
    return
  }
  row.default = axis === 'height' ? { ...row.default, h: profile.scale.default } : { ...row.default, longest: profile.scale.default }
  if (profile.scale.snapToGrid !== undefined) row.grid = profile.scale.snapToGrid
  else delete row.grid
}

function frameZhOf(row: PlatformProfile, builtin: PlatformProfile): PlatformProfile['frameZh'] {
  if (row.frameZh !== undefined || builtin.frameZh === undefined) return row.frameZh
  return {
    tris: row.frame.tris === builtin.frame.tris ? builtin.frameZh.tris : row.frame.tris,
    drawCalls: row.frame.drawCalls === builtin.frame.drawCalls ? builtin.frameZh.drawCalls : row.frame.drawCalls
  }
}

function cleanPlatformProfile(row: PlatformProfile, builtin: PlatformProfile): PlatformProfile {
  const frameZh = frameZhOf(row, builtin)
  return {
    ...row,
    id: builtin.id,
    ...(frameZh !== undefined ? { frameZh } : {}),
    lodScreenHeights: cleanScreenHeights(row.lodScreenHeights) ?? [...builtin.lodScreenHeights]
  }
}

function cleanTriCell(cell: TriCell): [number, number, number] {
  const [a, b, c] = [...cell].sort((x, y) => x - y)
  return [a ?? 1, b ?? 1, c ?? 1]
}

export function effectivePresetTables(overrides: PresetTableOverrides): PresetTables {
  const tables = builtinPresetTables()
  for (const [index, builtin] of tables.assetTypes.entries()) {
    const { id } = builtin
    const assetRow = overrides.assetTypes[id]
    const scaleRow = overrides.scale[id]
    if (assetRow !== undefined) tables.assetTypes[index] = cleanAssetProfile(assetRow, builtin)
    if (scaleRow !== undefined) tables.scale[id] = scaleRow
    if (assetRow !== undefined || scaleRow !== undefined) reconcileScale(tables.assetTypes[index]!, tables.scale, scaleRow !== undefined)
    for (const platform of PLATFORM_IDS) {
      const cell = overrides.triMatrix[id]?.[platform]
      if (cell !== undefined) tables.triMatrix[id][platform] = cleanTriCell(cell)
    }
  }
  for (const [index, builtin] of tables.platforms.entries()) {
    const row = overrides.platforms[builtin.id]
    if (row !== undefined) tables.platforms[index] = cleanPlatformProfile(row, builtin)
  }
  for (const [index, { id }] of tables.styles.entries()) {
    const row = overrides.styles[id]
    if (row !== undefined) tables.styles[index] = { ...row, id }
  }
  return tables
}
