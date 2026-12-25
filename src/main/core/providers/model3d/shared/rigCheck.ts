// Stored answers of the free rig pre-check, by content of the input (task id or file digest), region and endpoint.

import type { RigCheckRecord } from '@shared/domain/provider'
import type { ProviderContext } from '../types'

const TTL_MS = 90 * 24 * 3600 * 1000

/** Part of the cache key. Bump when the meaning of a stored verdict changes. */
const CONTRACT = 2

type Store = Pick<ProviderContext, 'cache' | 'clock' | 'settings'>
export type CheckedInput = { kind: 'task'; handle: { taskId: string } } | { kind: 'provider'; ref: { sha256: string | null } }

function keyOf(ctx: Store, input: CheckedInput): string {
  const content = input.kind === 'task' ? `task:${input.handle.taskId}` : `file:${input.ref.sha256}`
  return `rig-check:${CONTRACT}:${ctx.settings.region}:${ctx.settings.baseUrl ?? ''}:${content}`
}

export function readRigCheck(ctx: Store, input: CheckedInput): Promise<RigCheckRecord | null> {
  return ctx.cache.get<RigCheckRecord>(keyOf(ctx, input))
}

export async function saveRigCheck(ctx: Store, input: CheckedInput, status: RigCheckRecord['status'], rigType: string | null = null): Promise<RigCheckRecord> {
  const previous = await readRigCheck(ctx, input)
  const lastPass = status === 'pass' ? null : previous?.status === 'pass' ? { checkedAt: previous.checkedAt } : (previous?.lastPass ?? null)
  const record: RigCheckRecord = { status, rigType, checkedAt: new Date(ctx.clock.now()).toISOString(), lastPass }
  await ctx.cache.set(keyOf(ctx, input), record, TTL_MS)
  return record
}
