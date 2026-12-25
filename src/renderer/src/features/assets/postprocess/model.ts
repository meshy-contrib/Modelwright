import type { AppError, AssetId, JobId, VersionId } from '@shared/common'
import { gradeOf } from '@shared/domain/asset'
import type { AssetVersion, PostprocessPlanRow } from '@shared/domain/asset'
import type { Job, PostprocessStage } from '@shared/domain/job'
import { shortfallOf } from '@/features/workspace/panels/postprocessOutcome'

export interface RunItem {
  row: PostprocessPlanRow
  /** With a wider 形变容差 on a repeat. */
  stage: PostprocessStage
  jobId: JobId | null
  job: Job | null
  error: AppError | null
}

export type RunState = 'creating' | 'not_created' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
/** `none` = step skipped, or version deleted since. */
export type RunResult = AssetVersion | 'none'

export interface TrackedRun {
  item: RunItem
  state: RunState
  /** null = not known yet */
  result: RunResult | null
}

/** Rows whose result exists (`row.same`) run only when ticked. */
export function runnableRows(rows: readonly PostprocessPlanRow[], included: ReadonlySet<AssetId>): PostprocessPlanRow[] {
  return rows.filter((row) => row.skip === null && (row.same === null || included.has(row.asset.id)))
}

export function stateOf(item: Pick<RunItem, 'error'>, job: Pick<Job, 'status'> | null): RunState {
  if (item.error !== null) return 'not_created'
  if (job === null) return 'creating'
  switch (job.status) {
    case 'queued':
      return 'queued'
    case 'succeeded':
    case 'failed':
    case 'cancelled':
      return job.status
    default:
      return 'running'
  }
}

function isOver(state: RunState): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'not_created'
}

/** null = none yet, or the step was skipped */
export function outputOf(job: Pick<Job, 'steps'> | null): VersionId | null {
  return job?.steps.find((step) => step.kind === 'postprocess')?.outputVersionId ?? null
}

export function isDone(runs: readonly TrackedRun[]): boolean {
  return runs.length > 0 && runs.every((entry) => isOver(entry.state) && (entry.state !== 'succeeded' || entry.result !== null))
}

export interface RunSummary {
  finished: number
  made: number
  /** Grade before the run → after. `fixed` is the part of `down` that became B through an automatic repair. */
  grades: { up: number; same: number; down: number; fixed: number }
  unsuccessful: number
  missed: number
  /** Missed ones a wider 形变容差 can still help. */
  widenable: Array<{ item: RunItem; widenTo: number }>
}

export function summarize(runs: readonly TrackedRun[]): RunSummary {
  const summary: RunSummary = { finished: 0, made: 0, grades: { up: 0, same: 0, down: 0, fixed: 0 }, unsuccessful: 0, missed: 0, widenable: [] }
  for (const entry of runs) {
    if (isOver(entry.state)) summary.finished++
    if (entry.state === 'failed' || entry.state === 'cancelled' || entry.state === 'not_created' || entry.result === 'none') summary.unsuccessful++
    if (entry.result === null || entry.result === 'none') continue
    summary.made++
    const before = entry.item.row.asset.grade
    const after = gradeOf(entry.result)
    if (before !== null && after !== null) {
      if (after < before) summary.grades.up++
      else if (after > before) {
        summary.grades.down++
        if (after === 'B') summary.grades.fixed++
      } else summary.grades.same++
    }
    const shortfall = shortfallOf(entry.result)
    if (shortfall === null) continue
    summary.missed++
    if (shortfall.widenTo !== null) summary.widenable.push({ item: entry.item, widenTo: shortfall.widenTo })
  }
  return summary
}

export function widened(item: RunItem, tolerance: number): Pick<RunItem, 'row' | 'stage'> {
  return { row: item.row, stage: { ...item.stage, overrides: { ...item.stage.overrides, simplifyError: tolerance } } }
}
