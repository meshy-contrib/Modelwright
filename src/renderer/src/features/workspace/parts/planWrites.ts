// Writes to parts plans, queued per asset. Each turn reads the stored plan and applies its own change.
import { AppFailure, appError } from '@shared/common'
import type { AssetId } from '@shared/common'
import type { PartsPlan } from '@shared/domain/parts'
import { invoke } from '@/ipc/client'
import { isErrorKind } from '@/lib/errors'
import { normalizePlan } from './sheets'

export interface PlanTx {
  read(): Promise<PartsPlan | null>
  write(plan: PartsPlan): Promise<PartsPlan>
  remove(): Promise<void>
}

export type ApplyChange = (change: (latest: PartsPlan) => PartsPlan | null) => Promise<PartsPlan | null>

export function applierOf(plan: Pick<PartsPlan, 'assetId' | 'id'>, onStored: (plan: PartsPlan) => void): ApplyChange {
  return async (change) => {
    const stored = await updatePlan(plan.assetId, plan.id, change)
    if (stored !== null) onStored(stored)
    return stored
  }
}

const queues = new Map<string, Promise<unknown>>()
const listeners = new Map<string, Set<(plan: PartsPlan | null) => void>>()

function told(assetId: string, plan: PartsPlan | null): void {
  for (const listener of listeners.get(assetId) ?? []) listener(plan)
}

function handle(assetId: AssetId): PlanTx {
  return {
    async read() {
      const stored = await invoke('library:partsPlan', { assetId })
      return stored === null ? null : normalizePlan(stored)
    },
    async write(plan) {
      const stored = await invoke('library:setPartsPlan', { plan })
      told(assetId, stored)
      return stored
    },
    async remove() {
      await invoke('library:deletePartsPlan', { assetId })
      told(assetId, null)
    }
  }
}

/** In the trash, where it keeps its plan, or removed for good. */
export async function characterDeleted(assetId: AssetId): Promise<boolean> {
  try {
    return (await invoke('library:get', { assetId })).asset.deletedAt !== null
  } catch (thrown) {
    if (isErrorKind(thrown, 'not_found')) return true
    throw thrown
  }
}

/** Runs `task` as one turn. Use `tx` inside, queueing another write of the same asset there would deadlock. */
export function withPlan<T>(assetId: AssetId, task: (tx: PlanTx) => Promise<T>): Promise<T> {
  // the stored tail does not reject
  const previous = queues.get(assetId) ?? Promise.resolve()
  const run = previous.then(() => task(handle(assetId)))
  const tail = run.then(
    () => undefined,
    () => undefined
  )
  queues.set(assetId, tail)
  void tail.then(() => {
    if (queues.get(assetId) === tail) queues.delete(assetId)
  })
  return run
}

/** Returning null or the same object writes nothing. Resolves to null when the plan is gone or was replaced. */
export function updatePlan(assetId: AssetId, expectedPlanId: string, change: (latest: PartsPlan) => PartsPlan | null): Promise<PartsPlan | null> {
  return withPlan(assetId, async (tx) => {
    const latest = await tx.read()
    if (latest === null || latest.id !== expectedPlanId) return null
    const next = change(latest)
    if (next === null || next === latest) return latest
    return tx.write(next)
  })
}

/** Rejects when the asset has a plan. */
export function createPlan(plan: PartsPlan): Promise<PartsPlan> {
  return withPlan(plan.assetId, async (tx) => {
    const latest = await tx.read()
    if (latest !== null) {
      throw new AppFailure(appError('validation', 'This asset already has another parts plan. Discard that one first, then save.', { messageZh: '此资产已有另一份拆件方案，请先放弃该方案再保存。', messageJa: 'このアセットには別のパーツ分けプランがあります。先にそのプランを破棄してから保存してください。' }))
    }
    return tx.write(plan)
  })
}

export function deletePlan(assetId: AssetId, expectedPlanId: string): Promise<boolean> {
  return withPlan(assetId, async (tx) => {
    const latest = await tx.read()
    if (latest === null || latest.id !== expectedPlanId) return false
    await tx.remove()
    return true
  })
}

/** The listener gets null on deletion. Returns the unsubscribe function. */
export function onPlanStored(assetId: AssetId, listener: (plan: PartsPlan | null) => void): () => void {
  const set = listeners.get(assetId) ?? new Set()
  set.add(listener)
  listeners.set(assetId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(assetId)
  }
}
