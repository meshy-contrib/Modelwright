// Lists what the draft does differently from the simple view's defaults.

import type { PresetOverrides } from '@shared/domain/preset'

export type KeptRow =
  | { id: 'provider' }
  | { id: 'noRig' }
  | { id: 'steps'; count: number }
  | { id: 'noPostprocess' }
  | { id: 'newVersion' }
  | { id: 'name'; name: string }
  /** parameters, overrides, negative prompt */
  | { id: 'custom'; count: number }

export interface KeptInput {
  /** A service other than the default one, while the default is configured too. */
  otherProvider: boolean
  chain: ReadonlyArray<{ removed: boolean; spec: { op: string } }>
  rigByDefault: boolean
  overrides: PresetOverrides
  postprocess: boolean
  targetAssetId: string | null
  paramEdits: object
  extraEdits: object
  mode: string
  negativePrompt: string
  name: string | null
  slug: string | null
}

/** One custom setting each. `rig` has its own row, the size companions follow `sizeMeters`. */
const COUNTED_OVERRIDES = ['tris', 'texturePx', 'sizeMeters', 'quad', 'parts'] as const

export function keptRows(input: KeptInput): KeptRow[] {
  const rows: KeptRow[] = []
  if (input.otherProvider) rows.push({ id: 'provider' })
  const removed = input.chain.filter((entry) => entry.removed)
  const rigRemoved = removed.some((entry) => entry.spec.op === 'rig') || (input.rigByDefault && input.overrides.rig === false)
  if (rigRemoved) rows.push({ id: 'noRig' })
  const others = removed.filter((entry) => entry.spec.op !== 'rig').length
  if (others > 0) rows.push({ id: 'steps', count: others })
  if (!input.postprocess) rows.push({ id: 'noPostprocess' })
  if (input.targetAssetId !== null) rows.push({ id: 'newVersion' })
  const name = input.name?.trim() || input.slug
  if (name) rows.push({ id: 'name', name })
  const custom =
    Object.keys(input.paramEdits).length +
    Object.keys(input.extraEdits).length +
    COUNTED_OVERRIDES.filter((key) => input.overrides[key] !== null).length +
    (input.mode === 'text' && input.negativePrompt.trim() !== '' ? 1 : 0)
  if (custom > 0) rows.push({ id: 'custom', count: custom })
  return rows
}
