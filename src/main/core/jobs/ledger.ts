// Charge ledger: one persisted record (`job_charges`) per attempt of a billed step, kept when the job is removed.
// An attempt is one creation chain: the first `submit` and the stages `advance` adds, or an adopted task. The credits
// of its latest stage include the earlier ones (Meshy adds the preview to the refine).

import type { BatchId, IsoDateTime, JobId } from '@shared/common'
import type { Job, JobStep } from '@shared/domain/job'

/**
 *  - `none`     nothing was created
 *  - `pending`  a creation request went out, task id unknown
 *  - `open`     the task has not ended
 *  - `billed`   the task succeeded
 *  - `refunded` the task failed or was cancelled, billed only what `credits` says
 */
export type ChargePhase = 'none' | 'pending' | 'open' | 'billed' | 'refunded'

export interface ChargeRecord {
  jobId: JobId | string
  stepId: string
  attempt: number
  batchId: BatchId | null
  provider: string | null
  /** latest figure of the provider; null = not reported */
  credits: number | null
  /** `credits` is a subtotal, a billed stage of the chain reported nothing */
  partial?: true
  estimated: number | null
  phase: ChargePhase
  taskId: string | null
  at: IsoDateTime
}

export function attemptOf(step: Pick<JobStep, 'attempt'>): number {
  return step.attempt ?? 0
}

export function phaseOf(step: Pick<JobStep, 'handle' | 'taskStatus' | 'status' | 'pendingSubmitAt'>): ChargePhase {
  if (step.handle !== null) {
    if (step.taskStatus === 'succeeded' || step.status === 'succeeded') return 'billed'
    if (step.taskStatus === 'failed' || step.taskStatus === 'cancelled') return 'refunded'
    return 'open'
  }
  return step.pendingSubmitAt !== null ? 'pending' : 'none'
}

export function chargeOf(job: Pick<Job, 'id' | 'batchId' | 'provider'>, step: JobStep, at: IsoDateTime): ChargeRecord | null {
  if (step.op === null) return null
  return {
    jobId: job.id,
    stepId: step.id,
    attempt: attemptOf(step),
    batchId: job.batchId,
    provider: step.handle?.provider ?? job.provider,
    credits: step.cost.actual,
    ...(step.cost.partial === true ? { partial: true as const } : {}),
    estimated: step.cost.estimated,
    phase: phaseOf(step),
    taskId: step.handle?.taskId ?? null,
    at
  }
}

function mayStillBill(record: Pick<ChargeRecord, 'phase'>): boolean {
  return record.phase === 'open' || record.phase === 'pending'
}

/** Reported credits, else the estimate; at least the estimate while open or partial. 0 when nothing was billed. */
export function budgetValue(record: Pick<ChargeRecord, 'phase' | 'credits' | 'estimated' | 'partial'>): number {
  if (record.partial === true) return Math.max(record.credits ?? 0, record.estimated ?? 0)
  if (record.credits !== null) return mayStillBill(record) ? Math.max(record.credits, record.estimated ?? 0) : record.credits
  if (record.phase === 'none' || record.phase === 'refunded') return 0
  return record.estimated ?? 0
}

export function knownCredits(records: Iterable<Pick<ChargeRecord, 'credits'>>): number | null {
  let sum: number | null = null
  for (const record of records) if (record.credits !== null) sum = (sum ?? 0) + record.credits
  return sum
}

/** Results without a (full) figure and creations of unknown outcome. Once `settled`, open tasks too. */
export function hasUnreported(records: Iterable<Pick<ChargeRecord, 'credits' | 'phase' | 'partial'>>, settled: boolean): boolean {
  for (const record of records) {
    const partial = record.partial === true
    if (record.credits !== null && !partial) continue
    if (record.phase === 'billed' || record.phase === 'pending') return true
    if (record.phase === 'refunded' && partial) return true
    if (record.phase === 'open' && settled) return true
  }
  return false
}
