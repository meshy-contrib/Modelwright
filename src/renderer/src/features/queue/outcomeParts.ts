// Parts of the result card. Steps still `pending` when a job has ended read "not run".

import { isJobSettled } from '@shared/domain/job'
import type { JobStatus, JobStep } from '@shared/domain/job'

export type OutcomePart = 'done' | 'missing' | 'running' | 'pending' | 'failed' | 'cancelled' | 'notRun'

export function partOf(jobStatus: JobStatus, steps: readonly (JobStep | undefined)[]): OutcomePart {
  const present = steps.filter((s): s is JobStep => s !== undefined)
  const ended = isJobSettled(jobStatus)
  if (present.length === 0) return ended ? 'notRun' : 'pending'
  if (present.some((s) => s.status === 'failed')) return 'failed'
  if (present.some((s) => s.status === 'cancelled')) return 'cancelled'
  if (present.some((s) => s.status === 'running' || s.status === 'waiting_stopped')) return 'running'
  if (present.some((s) => s.status === 'pending')) return ended ? 'notRun' : 'pending'
  if (present.some((s) => s.status === 'skipped')) return 'missing'
  return 'done'
}

export function partTextKey(part: OutcomePart, jobStatus: JobStatus): string {
  if (part !== 'notRun') return `outcome.part.${part}`
  return jobStatus === 'cancelled' ? 'outcome.part.notRunCancelled' : jobStatus === 'failed' ? 'outcome.part.notRunFailed' : 'outcome.part.notRun'
}

export function deliverTextKey(part: OutcomePart, jobStatus: JobStatus, deliver: JobStep, animated: boolean): string {
  if (part === 'done') return animated ? 'outcome.deliveredAnimated' : 'outcome.deliveredStatic'
  if (part === 'cancelled') return 'outcome.deliverCancelled'
  if (part === 'notRun' && jobStatus === 'cancelled') return 'outcome.deliverNotRunCancelled'
  if (part === 'missing') return deliver.stage === 'not_requested' || deliver.stage === 'no_version' || deliver.stage === 'held_back' ? `outcome.deliverSkipped.${deliver.stage}` : 'outcome.deliverSkipped.other'
  return partTextKey(part, jobStatus)
}

export function cancelledKeepsResults(jobStatus: JobStatus, model: OutcomePart): boolean {
  return jobStatus === 'cancelled' && model === 'done'
}
