// Settles assembly imports into the plan.
import type { AssetId, JobId } from '@shared/common'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import type { PartsPlan } from '@shared/domain/parts'
import { invoke } from '@/ipc/client'
import { isErrorKind } from '@/lib/errors'
import { assembledAfterJob, jobsToSettle, pendingJobLost } from './assemble'
import { withPlan } from './planWrites'
import type { PlanTx } from './planWrites'

export interface PlanTarget {
  assetId: AssetId
  planId: string
}

const targetOf = (plan: PartsPlan): PlanTarget => ({ assetId: plan.assetId, planId: plan.id })

const settling = new Set<string>()

async function readTarget(tx: PlanTx, target: PlanTarget): Promise<PartsPlan | null> {
  const stored = await tx.read()
  return stored !== null && stored.id === target.planId ? stored : null
}

async function settleInTurn(job: Job, tx: PlanTx, target: PlanTarget): Promise<void> {
  if (!isJobSettled(job.status)) return
  const before = await readTarget(tx, target)
  if (before === null) return
  const next = assembledAfterJob(before, job)
  if (next !== before) await tx.write(next)
}

/** null = the queue does not know the job. */
export async function jobOf(jobId: string): Promise<Job | null> {
  try {
    return await invoke('jobs:get', { jobId: jobId as JobId })
  } catch (thrown) {
    if (isErrorKind(thrown, 'not_found')) return null
    throw thrown
  }
}

async function settleMissingInTurn(jobId: string, tx: PlanTx, target: PlanTarget): Promise<void> {
  const found = await jobOf(jobId)
  if (found !== null) return settleInTurn(found, tx, target)
  const now = await readTarget(tx, target)
  if (now === null) return
  const next = pendingJobLost(now, jobId)
  if (next !== now) await tx.write(next)
}

function settleAssemblyJob(job: Job, target: PlanTarget): Promise<void> {
  return withPlan(target.assetId, (tx) => settleInTurn(job, tx, target))
}

/** Marks the draft as failed (`job:lost`) if the queue does not know the job. */
function settleMissingJob(jobId: string, target: PlanTarget): Promise<void> {
  return withPlan(target.assetId, (tx) => settleMissingInTurn(jobId, tx, target))
}

export function settleOpenJobs(input: { plan: PartsPlan | null | undefined; jobs: Readonly<Record<string, Job>>; loaded: boolean; onError: (thrown: unknown) => void }): Promise<void>[] {
  const current = input.plan
  if (current === null || current === undefined) return []
  const target = targetOf(current)
  const started: Promise<void>[] = []
  for (const id of jobsToSettle(current)) {
    if (settling.has(id)) continue
    const job = input.jobs[id]
    let run: Promise<void> | null = null
    if (job === undefined) {
      // not in the queue: matters only for the pending layout
      if (input.loaded && current.pendingLayout?.jobId === id && current.pendingLayout.status === 'importing') run = settleMissingJob(id, target)
    } else if (isJobSettled(job.status)) {
      run = settleAssemblyJob(job, target)
    }
    if (run === null) continue
    settling.add(id)
    started.push(run.catch(input.onError).finally(() => settling.delete(id)))
  }
  return started
}
