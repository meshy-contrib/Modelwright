// Job engine contract: planner, persistence, scheduler, step runners.
// A job is planned once and persisted before it runs. A cloud step that yields files is followed by a `download` step,
// which commits one AssetVersion. `held` jobs are not scheduled, jobs in `needs_attention` hold no slot.

import type { BatchId, Clock, ImageId, IsoDateTime, JobId, Logger, VersionId } from '@shared/common'
import type {
  BatchRequest,
  BatchSummary,
  Job,
  JobEvent,
  JobNotice,
  JobRequest,
  JobResolution,
  JobSnapshot,
  JobStep,
  JobStepKind
} from '@shared/domain/job'
import type { PreflightAcks } from '@shared/domain/preflight'
import type { CloudRequest, CostEstimate, ResolvedCloudRequest, ResolvedImageInput, ResolvedModelInput } from '@shared/domain/provider'
import type { ChargeRecord } from './ledger'
import type { EngineRunState } from './runState'

// planner

export interface StepPlan {
  kind: JobStepKind
  cloud: PlannedCloudRequest | null
  estimatedCredits: number | null
}

/** Validated request with unresolved inputs: library image ids, a `version` or `previous` source. */
export interface PlannedCloudRequest {
  request: CloudRequest
}

export interface PlannedJob {
  title: string
  steps: StepPlan[]
  cost: CostEstimate | null
}

export interface JobPlanner {
  /** Throws `validation`, or `auth` when the stored credentials do not reach an op. */
  plan(request: JobRequest): PlannedJob
}

// persistence

/** Written before each creation POST. Reconcile compares it with the provider's echo of the input. */
export interface StepJournal {
  request: ResolvedCloudRequest
  region: string | null
  submittedAt: IsoDateTime
  /** `ProviderAccount.id` (provider, region, key fingerprint); null or absent = unknown */
  account?: string | null
}

export interface JobStore {
  insert(job: Job, plans: StepPlan[]): void
  save(job: Job): void
  get(jobId: JobId): Job | null
  stepPlan(jobId: JobId, stepId: string): StepPlan | null
  /** Step ids continue the numbering ("s7", "s8"), `index` is renumbered. The caller saves the job. */
  insertSteps(jobId: JobId, beforeStepId: string, plans: StepPlan[]): JobStep[]
  saveRunState(jobId: JobId, state: JobRunState): void
  runState(jobId: JobId): JobRunState | null
  saveJournal(jobId: JobId, stepId: string, journal: StepJournal): void
  journal(jobId: JobId, stepId: string): StepJournal | null
  /** Unsettled jobs plus the newest `settledLimit` settled ones. */
  loadActive(settledLimit: number): Job[]
  batchJobIds(batchId: BatchId): JobId[]
  remove(jobIds: JobId[]): void
  insertBatch(batch: BatchSummary): void
  saveBatch(batch: BatchSummary): void
  batches(): BatchSummary[]
  ownedTaskIds(): string[]
  charges(scope: { jobId: JobId } | { batchId: BatchId }): ChargeRecord[]
  lastSeq(): number
  saveSeq(seq: number): void
}

// step runners

export type StepOutcome =
  | { status: 'succeeded'; outputVersionId: VersionId | null; notices?: JobNotice[] }
  | { status: 'skipped'; reason: string; notices?: JobNotice[] }
  | { status: 'needs_attention'; attention: NonNullable<Job['attention']> }
  /** stopped batch: the handle is kept until `resumeBatch` */
  | { status: 'held' }

export interface StepReporter {
  update(
    patch: Partial<
      Pick<
        JobStep,
        | 'progress'
        | 'progressEstimated'
        | 'stage'
        | 'queuePosition'
        | 'bytes'
        | 'retrying'
        | 'handle'
        | 'taskStatus'
        | 'submittedAt'
        | 'pendingSubmitAt'
        | 'cost'
        | 'deliveryId'
        | 'motions'
      >
    >
  ): void
  flush(): void
}

export interface StepContext {
  job: Job
  step: JobStep
  plan: StepPlan
  /** change it, then `saveState` */
  state: EngineRunState
  saveState(): void
  report: StepReporter
  /** Aborts on stop or quit. The cloud runner still lets a creation POST settle. */
  signal: AbortSignal
  log: Logger
  clock: Clock
}

export interface JobRunState {
  /** absolute; null outside download and postprocess steps */
  stagedDir: string | null
  lastVersionId: VersionId | null
  images: Record<string, ResolvedImageInput>
  /** by version id: chain handle or uploaded ref */
  models: Record<string, ResolvedModelInput>
}

export interface StepRunner {
  readonly kinds: readonly JobStepKind[]
  run(ctx: StepContext): Promise<StepOutcome>
}

// engine

export interface JobEngine {
  start(): Promise<void>
  stop(): Promise<void>
  create(request: JobRequest): Promise<Job>
  /** All or nothing. `details.batchItem` is the index of the refused item. */
  createBatch(request: BatchRequest): Promise<{ batchId: BatchId; jobIds: JobId[] }>
  snapshot(): JobSnapshot
  get(jobId: JobId): Job
  /** Cancels or stops waiting, per `Job.stopMode`. */
  stopJob(jobId: JobId): Promise<Job>
  resume(jobId: JobId): Promise<Job>
  /** for `waiting_stopped` and `needs_attention`, else throws `validation` */
  abandon(jobId: JobId): Promise<Job>
  /** From the failed step. Throws `validation` (PF-ACC-03) when a new bill needs `acks.costAmount`. */
  retry(jobId: JobId, acks?: PreflightAcks | null): Promise<Job>
  resolve(jobId: JobId, resolution: JobResolution): Promise<Job>
  /**
   * null = all settled jobs. `unsaved`: failed jobs whose downloaded result is not in the library, kept unless
   * `discardUnsaved`
   */
  removeJobs(jobIds: JobId[] | null, options?: { discardUnsaved?: boolean }): Promise<{ removed: JobId[]; unsaved: JobId[] }>
  /** Stops running items and holds the rest. In a postprocess or deliver run, work under way finishes. */
  stopBatch(batchId: BatchId): Promise<void>
  resumeBatch(batchId: BatchId, budgetCapCredits: number | null): Promise<void>
  /** a job is `running`, or `queued` and not `held` */
  busy(): boolean
  /** Jobs that can still deliver to the project at `from`, failed ones included (retry), deliver to `to`. */
  moveProject(from: string, to: string): void
  /** images of jobs that can still run, failed ones included (retry) */
  imagesInUse(): ImageId[]
  filesInUse(): string[]
  onEvent(listener: (event: JobEvent) => void): () => void
}
