// A confirmation names the assets it removes. On confirm they are compared with the current selection or drawer, and
// the request is dropped when they differ.

import type { AssetId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'

export type AskedFrom = 'selection' | 'drawer'

export interface AskedTargets {
  assets: Asset[]
  from: AskedFrom
  list: string
}

export interface TargetsNow {
  selected: ReadonlySet<AssetId>
  settled: boolean
  list: string
  drawerId: AssetId | null
}

export function stillIntended(asked: AskedTargets, now: TargetsNow): boolean {
  if (asked.from === 'drawer') return asked.assets[0]?.id === now.drawerId
  return now.settled && now.list === asked.list && now.selected.size === asked.assets.length && asked.assets.every((asset) => now.selected.has(asset.id))
}

/** `more` = number of names left out. */
export function namesToList(assets: readonly Asset[], max = 5): { names: string[]; more: number } {
  const names = assets.slice(0, max).map((asset) => asset.name)
  return { names, more: Math.max(0, assets.length - names.length) }
}
