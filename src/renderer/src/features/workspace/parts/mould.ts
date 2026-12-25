// Mould library of 拆件建模: tags, tier (original / derived) and license of a part saved as a mould.
import { AppFailure, appError } from '@shared/common'
import type { AssetId } from '@shared/common'
import type { PartEntry, PartMould, PartRole, PartSpec, PartsPlan } from '@shared/domain/parts'
import { invoke } from '@/ipc/client'
import type { ApplyChange } from './planWrites'

const PART_TAG = 'part'

// Tags the app writes. Others such as mould-personal belong to the user.
const PART_ROLES: Record<PartRole, true> = { head: true, hair: true, body: true, outer: true, shoes: true, accessory: true, movable: true }
const ROLES = `(?:${Object.keys(PART_ROLES).join('|')})`
const OWN_PART_TAG = new RegExp(`^(?:part|part-role:${ROLES}|part-of:.+)$`)
const OWN_MOULD_TAG = new RegExp(`^(?:mould|mould-part:${ROLES}|mould-tier:(?:original|derived))$`)

function partTags(plan: PartsPlan, spec: PartSpec): string[] {
  return [PART_TAG, `part-role:${spec.role}`, `part-of:${plan.assetId}`]
}

function withPartTags(existing: readonly string[], plan: PartsPlan, spec: PartSpec): string[] {
  const kept = existing.filter((tag) => !OWN_PART_TAG.test(tag))
  return [...kept, ...partTags(plan, spec)]
}

export async function tagPartAsset(plan: PartsPlan, spec: PartSpec, assetId: AssetId): Promise<void> {
  const detail = await invoke('library:get', { assetId })
  await invoke('library:update', { assetId, patch: { tags: withPartTags(detail.asset.tags, plan, spec) } })
}

const MOULD_TAG = 'mould'

function mouldTags(spec: PartSpec, tier: PartMould['tier']): string[] {
  return [MOULD_TAG, `mould-part:${spec.role}`, `mould-tier:${tier}`]
}

function withMouldTags(existing: readonly string[], spec: PartSpec, tier: PartMould['tier']): string[] {
  const kept = existing.filter((tag) => !OWN_MOULD_TAG.test(tag))
  return [...kept, ...mouldTags(spec, tier)]
}

/** Derived moulds inherit CC BY-NC-SA from the source sheets, originals are CC0. */
export function defaultLicense(tier: PartMould['tier']): string {
  return tier === 'derived' ? 'CC BY-NC-SA 4.0' : 'CC0-1.0'
}

export interface SaveAsMouldInput {
  part: PartEntry
  /** The part's model. */
  assetId: AssetId
  tier: PartMould['tier']
  license: string
  apply: ApplyChange
}

export async function saveAsMould(input: SaveAsMouldInput): Promise<PartsPlan> {
  const { part, assetId } = input
  const detail = await invoke('library:get', { assetId })
  await invoke('library:update', { assetId, patch: { tags: withMouldTags(detail.asset.tags, part.spec, input.tier) } })
  const mould: PartMould = { tier: input.tier, license: input.license.trim() }
  const stored = await input.apply((latest) => ({
    ...latest,
    // only while the part still has the model that was saved
    parts: latest.parts.map((entry) => (entry.spec.id === part.spec.id && entry.model.assetId === assetId ? { ...entry, model: { ...entry.model, mould } } : entry))
  }))
  if (stored === null) throw new AppFailure(appError('validation', 'The parts plan was discarded or replaced. The asset has the tag “mould”, but the plan does not record it.', { messageZh: '拆件方案已被放弃或替换，模具标签已添加到资产，但未记入方案。', messageJa: 'パーツ分けプランが破棄または置き換えられました。アセットにはモールドのタグが付きましたが、プランには記録されていません。' }))
  return stored
}
