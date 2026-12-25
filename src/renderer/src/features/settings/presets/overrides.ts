// Edits of the preset tables (`AppSettings.presetOverrides`). An entry replaces the built-in row or cell whole and is
// dropped when it equals the built-in value.

import type { AssetTypeId, PlatformId, PlatformProfile, PresetTableOverrides, PresetTables } from '@shared/domain/preset'

export type Tri = readonly [min: number, target: number, max: number]

export type TriLayer = 'min' | 'target' | 'max'
export const TRI_LAYERS: readonly TriLayer[] = ['target', 'min', 'max']
const LAYER_INDEX: Record<TriLayer, 0 | 1 | 2> = { min: 0, target: 1, max: 2 }

export function triValue(tri: Tri, layer: TriLayer): number {
  return tri[LAYER_INDEX[layer]]
}

export function sameTri(a: Tri, b: Tri): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
}

export const TRI_BOUNDS = { min: 10, max: 5_000_000 } as const

/** Changes one number and moves the neighbours it crosses, so `min ≤ target ≤ max` holds. */
function editTri(tri: Tri, layer: TriLayer, value: number): Tri {
  const v = Math.max(TRI_BOUNDS.min, Math.round(value))
  let [min, target, max] = tri
  if (layer === 'min') {
    min = v
    target = Math.max(target, min)
    max = Math.max(max, target)
  } else if (layer === 'target') {
    target = v
    min = Math.min(min, target)
    max = Math.max(max, target)
  } else {
    max = v
    target = Math.min(target, max)
    min = Math.min(min, target)
  }
  return [min, target, max]
}

export interface TriEdit {
  next: Tri
  /** Other numbers that had to move, nearest first. */
  moved: TriLayer[]
  crossed: 'above' | 'below' | null
}

export function triEdit(tri: Tri, layer: TriLayer, value: number): TriEdit {
  const next = editTri(tri, layer, value)
  const order: readonly TriLayer[] = layer === 'min' ? ['target', 'max'] : layer === 'max' ? ['target', 'min'] : value > tri[2] ? ['max', 'min'] : ['min', 'max']
  const moved = order.filter((other) => triValue(next, other) !== triValue(tri, other))
  const nearest = moved[0]
  return { next, moved, crossed: nearest === undefined ? null : value > triValue(tri, nearest) ? 'above' : 'below' }
}

export function triStep(value: number): number {
  return value < 1000 ? 10 : value < 5000 ? 100 : 500
}

export function triOf(overrides: PresetTableOverrides, builtin: PresetTables, assetType: AssetTypeId, platform: PlatformId): Tri {
  return overrides.triMatrix[assetType]?.[platform] ?? builtin.triMatrix[assetType][platform]
}

/** Sets a cell, or clears it when `value` is the built-in one. */
export function withTri(overrides: PresetTableOverrides, builtin: PresetTables, assetType: AssetTypeId, platform: PlatformId, value: Tri): PresetTableOverrides {
  const row = { ...(overrides.triMatrix[assetType] ?? {}) }
  if (sameTri(value, builtin.triMatrix[assetType][platform])) delete row[platform]
  else row[platform] = [value[0], value[1], value[2]]
  const triMatrix = { ...overrides.triMatrix }
  if (Object.keys(row).length === 0) delete triMatrix[assetType]
  else triMatrix[assetType] = row
  return { ...overrides, triMatrix }
}

export function withoutTriRow(overrides: PresetTableOverrides, assetType: AssetTypeId): PresetTableOverrides {
  const triMatrix = { ...overrides.triMatrix }
  delete triMatrix[assetType]
  return { ...overrides, triMatrix }
}

export function triRowEdits(overrides: PresetTableOverrides, assetType: AssetTypeId): number {
  return Object.keys(overrides.triMatrix[assetType] ?? {}).length
}

export function platformOf(overrides: PresetTableOverrides, builtin: PresetTables, id: PlatformId): PlatformProfile | undefined {
  return overrides.platforms[id] ?? builtin.platforms.find((row) => row.id === id)
}

export function withPlatform(overrides: PresetTableOverrides, builtin: PresetTables, row: PlatformProfile): PresetTableOverrides {
  const platforms = { ...overrides.platforms }
  const original = builtin.platforms.find((p) => p.id === row.id)
  if (original !== undefined && JSON.stringify(original) === JSON.stringify(row)) delete platforms[row.id]
  else platforms[row.id] = row
  return { ...overrides, platforms }
}

export function withoutPlatform(overrides: PresetTableOverrides, id: PlatformId): PresetTableOverrides {
  const platforms = { ...overrides.platforms }
  delete platforms[id]
  return { ...overrides, platforms }
}

export interface EditCounts {
  tris: number
  platforms: number
  total: number
}

export function countEdits(overrides: PresetTableOverrides): EditCounts {
  const tris = Object.values(overrides.triMatrix).reduce((sum, row) => sum + Object.keys(row ?? {}).length, 0)
  const platforms = Object.keys(overrides.platforms).length
  const others = [overrides.assetTypes, overrides.styles, overrides.scale].reduce((sum, rows) => sum + Object.keys(rows).length, 0)
  return { tris, platforms, total: tris + platforms + others }
}

export const TEXTURE_SIZES: readonly number[] = [128, 256, 512, 1024, 2048, 4096, 8192]

/** Fractions of the screen height in (0, 1], strictly descending; `cull` may be 0, Unity's "never cull". */
export function lodHeightFits(heights: readonly number[], index: number, next: number, cull = false): boolean {
  if (!((next > 0 || (cull && next === 0)) && next <= 1)) return false
  const left = heights[index - 1]
  const right = heights[index + 1]
  return (left === undefined || next < left) && (right === undefined || next > right)
}
