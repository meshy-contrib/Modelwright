// Job engine: scheduling, job and step state machines, control operations, restart recovery.
// A loaded job is one mutable object: `touch` persists and publishes a change, `pump` starts every step that can start.
// A step runs as an `Execution`. Cloud tasks nobody waits for are followed by a `Background` watcher.

import { access } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, appError, detailsOf, failure, toAppError } from '@shared/common'
import type { AppError, BatchId, ImageId, JobId, LocalizedText } from '@shared/common'
import { STEP_STAGE_RIG_FAILED, batchKindOf, batchRefOf, hasBilledStepAhead, isJobSettled, retryNeedsConfirmation, retrySpend, spendAhead } from '@shared/domain/job'
import type {
  BatchItemRequest,
  BatchRequest,
  BatchSummary,
  Job,
  JobAttention,
  JobEvent,
  JobRequest,
  JobResolution,
  JobSnapshot,
  JobStatus,
  JobStep,
  JobWait,
  JobWaitPool
} from '@shared/domain/job'
import type { PreflightAcks } from '@shared/domain/preflight'
import type { CostEstimate, CostUnit, Model3dProviderId, ProviderConfigStatus, TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import { ioFailure } from '../library/errors'
import { amountText } from '../preflight/rows'
import type { CancelOutcome, Model3dProvider } from '../providers/model3d/types'
import { sameProject } from '../unity/paths'
import type { JobEngineDeps } from './deps'
import { createEventHub } from './events'
import { createInputResolver, imageIdsOfJobRequest } from './inputs'
import { attemptOf, budgetValue, chargeOf, hasUnreported, knownCredits } from './ledger'
import type { ChargeRecord } from './ledger'
import { createKeyedLock } from './lock'
import {
  StopRequest,
  isAbort,
  isCloudKind,
  isProviderVerdict,
  isUnsubmitted,
  iso,
  newStep,
  overallProgress,
  stepKey,
  stopReasonOf
} from './model'
import type { StopReason } from './model'
import { createJobPlanner } from './planner'
import { createSharedPoller } from './poller'
import { LOCAL_POOL, cloudPool, createPools, enginePool } from './pools'
import { createCloudRunner, snapshotPatch, taskFailure } from './runners/cloud'
import { createDownloadRunner, keptResultRecord } from './runners/download'
import {
  createDeliverRunner,
  createImportRunner,
  createPostprocessRunner,
  createThumbnailRunner,
  createUploadRunner,
  deliverStageOf
} from './runners/local'
import { createBakeRunner, createMotionsRunner } from './runners/motions'
import { createPrepareRunner } from './runners/prepare'
import { freezeCompletion } from './completion'
import { createSnapshotCache, freezePresets, storeAcceptance } from './runners/shared'
import type { RunnerDeps } from './runners/shared'
import { newRunState, toEngineState } from './runState'
import type { EngineRunState } from './runState'
import { createJobStore } from './store'
import type { JobEngine, PlannedJob, StepContext, StepOutcome, StepPlan, StepRunner } from './types'
import { removeTree } from '@main/fsRemove'

const SETTLED_LIMIT = 200
const BACKGROUND_POLL_MS = 15_000
const BACKGROUND_MAX_MS = 24 * 60 * 60 * 1000
const BACKGROUND_ERROR_MAX_MS = 10 * 60 * 1000
export const SHUTDOWN_WAIT_MS = 15_000

interface Execution {
  job: Job
  step: JobStep
  controller: AbortController
  done: Promise<void>
}

interface Background {
  controller: AbortController
  phase: 'watch' | 'download'
  done: Promise<void>
}

interface Candidate {
  job: Job
  step: JobStep
  position: number
}

const ZERO_COUNTS: Record<JobStatus, number> = {
  queued: 0,
  running: 0,
  waiting_stopped: 0,
  needs_attention: 0,
  succeeded: 0,
  failed: 0,
  cancelled: 0
}

function mergeCost(a: CostEstimate | null, b: CostEstimate | null): CostEstimate | null {
  if (b === null) return a
  if (a === null) return b
  if (a.unit !== b.unit) return a
  const money =
    a.money !== null && b.money !== null && a.money.currency === b.money.currency
      ? { amount: a.money.amount + b.money.amount, currency: a.money.currency }
      : a.money
  return {
    ...a,
    amount: a.amount + b.amount,
    min: a.min + b.min,
    max: a.max + b.max,
    money,
    lines: [...a.lines, ...b.lines],
    basis: a.basis === b.basis ? a.basis : 'partial'
  }
}

function stepError(thrown: unknown): AppError {
  return toAppError(ioFailure(thrown, 'Running the task'))
}

function refusalOfItem(thrown: unknown, index: number): AppFailure {
  const error = toAppError(thrown)
  return new AppFailure({ ...error, details: { ...detailsOf(error), batchItem: index } }, { cause: thrown })
}

export function createJobEngine(deps: JobEngineDeps): JobEngine {
  const log = deps.log.child('jobs')
  const clock = deps.clock
  const store = createJobStore(deps.db)
  const lifetime = new AbortController()

  const jobs = new Map<JobId, Job>()
  let order: JobId[] = []
  const runStates = new Map<JobId, EngineRunState>()
  const plans = new Map<string, StepPlan>()
  const batches = new Map<BatchId, BatchSummary>()
  const executions = new Map<JobId, Execution>()
  const background = new Map<JobId, Background>()
  const dirty = new Set<JobId>()
  const signatures = new Map<JobId, string>()
  const notBefore = new Map<JobId, number>()
  const stopRequested = new Set<JobId>()
  const batchStopping = new Set<JobId>()
  /** Steps the user continued in a stopped batch, by a button with their price. */
  const agreed = new Map<JobId, readonly string[]>()
  /** when a batch (or all single jobs) last got a slot of a pool */
  const served = new Map<string, number>()
  let serveCounter = 0

  let providerStatus: ProviderConfigStatus[] | null = null
  let loaded = false
  let started = false
  let stopping = false
  let pumping = false
  let pumpAgain = false
  let wakeAt = Number.POSITIVE_INFINITY
  let wakeTimer: AbortController | null = null

  const hub = createEventHub({
    clock,
    log,
    store,
    prepare(jobId) {
      const job = jobs.get(jobId)
      if (job === undefined) return null
      if (dirty.delete(jobId)) store.save(job)
      return job
    }
  })

  const catalogPool = (provider: Model3dProviderId, poolId: string) => deps.providers.model3d(provider).catalog().pools.find((p) => p.id === poolId)

  const configuredLimit = (provider: Model3dProviderId, poolId: string): number =>
    deps.settings.get().model3d.providers[provider].poolLimits[poolId] ?? catalogPool(provider, poolId)?.defaultLimit ?? 1
  const pools = createPools(configuredLimit)

  const planner = createJobPlanner({
    library: deps.library,
    providers: deps.providers,
    providerStatus: () => providerStatus,
    defaultProvider: () => deps.settings.get().model3d.defaultProvider ?? null
  })
  const poller = createSharedPoller({ providers: deps.providers, clock, log, lifetime: lifetime.signal })
  const snapshots = createSnapshotCache(clock)
  const control = createKeyedLock()

  const runnerDeps: RunnerDeps = {
    log,
    clock,
    ids: deps.ids,
    library: deps.library,
    providers: deps.providers,
    net: deps.net,
    jobFiles: deps.jobFiles,
    presets: deps.presets,
    mesh: deps.mesh,
    unity: deps.unity,
    preflight: deps.preflight,
    appInfo: deps.appInfo,
    settings: deps.settings,
    store,
    poller,
    inputs: createInputResolver({ library: deps.library, providers: deps.providers, store, clock, lifetime: lifetime.signal }),
    snapshots,
    lifetime: lifetime.signal,
    tx: (fn) => deps.db.transaction(fn),
    accepted: (provider) => pools.accepted(provider),
    creationDelay: (provider) => pools.providerWait(provider, clock.now()),
    billingHeld: (job, step) => billingHeld(job, step),
    converter: deps.converter
  }
  const downloadRunner = createDownloadRunner(runnerDeps)
  const runners: StepRunner[] = [
    createUploadRunner(runnerDeps),
    createCloudRunner(runnerDeps),
    downloadRunner,
    createPostprocessRunner(runnerDeps),
    createThumbnailRunner(runnerDeps),
    createDeliverRunner(runnerDeps),
    createImportRunner(runnerDeps),
    createMotionsRunner(runnerDeps),
    createBakeRunner(runnerDeps),
    createPrepareRunner(runnerDeps)
  ]
  const runnerOf = (step: JobStep): StepRunner => {
    const runner = runners.find((r) => r.kinds.includes(step.kind))
    if (runner === undefined) throw failure('internal', `Unknown kind of task step: ${step.kind}`, '未知的任务步骤类型', '不明な種類のステップです')
    return runner
  }

  // lookups

  const now = (): string => iso(clock.now())

  const load = (): void => {
    if (loaded) return
    loaded = true
    for (const job of store.loadActive(SETTLED_LIMIT)) {
      job.wait = job.status === 'queued' && job.held ? { reason: 'held' } : null
      // absent in older records
      job.notices ??= []
      applyCost(job)
      jobs.set(job.id, job)
      order.push(job.id)
      signatures.set(job.id, signatureOf(job))
    }
    for (const batch of store.batches()) batches.set(batch.id, batch.kind === undefined ? { ...batch, kind: 'generate' } : batch)
  }

  const requireJob = (jobId: JobId): Job => {
    load()
    const job = jobs.get(jobId)
    if (job === undefined) throw failure('not_found', 'This task was not found', '找不到该任务', 'このタスクが見つかりません')
    return job
  }

  const planOf = (job: Job, step: JobStep): StepPlan => {
    const key = stepKey(job.id, step.id)
    let plan = plans.get(key)
    if (plan === undefined) {
      plan = store.stepPlan(job.id, step.id) ?? undefined
      if (plan === undefined) throw failure('internal', 'The task data is incomplete. Create the task again.', '任务数据不完整，请重新创建任务', 'タスクのデータが不完全です。タスクを作成し直してください。')
      plans.set(key, plan)
    }
    return plan
  }

  const initialVersionOf = (request: JobRequest) =>
    request.kind === 'modelOp' || request.kind === 'postprocess' || request.kind === 'deliver' ? request.versionId : null

  const stateOf = (job: Job): EngineRunState => {
    let state = runStates.get(job.id)
    if (state === undefined) {
      state = toEngineState(store.runState(job.id), initialVersionOf(job.request))
      runStates.set(job.id, state)
    }
    return state
  }

  const adapterOfStep = (job: Job, step: JobStep): Model3dProvider | null => {
    const provider = planOf(job, step).cloud?.request.provider
    return provider === undefined ? null : deps.providers.model3d(provider)
  }

  const cloudPoolOf = (job: Job, step: JobStep): string => {
    const request = planOf(job, step).cloud?.request
    if (request === undefined) throw failure('internal', 'The task data is incomplete. Create the task again.', '任务数据不完整，请重新创建任务', 'タスクのデータが不完全です。タスクを作成し直してください。')
    return cloudPool(request.provider, deps.providers.model3d(request.provider).poolOf(request))
  }

  const localPoolOf = (job: Job, step: JobStep): string | null => {
    switch (step.kind) {
      case 'postprocess':
      case 'motions':
      case 'bake':
        return LOCAL_POOL.mesh
      case 'deliver':
        return enginePool(deliverStageOf(job)?.projectPath ?? '')
      case 'thumbnail':
        return null
      default:
        return LOCAL_POOL.io
    }
  }

  const groupOf = (job: Job): string => job.batchId ?? 'single'

  // derived fields, persistence, events

  const stopModeOf = (job: Job): Job['stopMode'] => {
    if (job.status === 'queued') return 'cancel'
    if (job.status !== 'running') return 'none'
    const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
    if (step === undefined) return 'none'
    if (!isCloudKind(step.kind) || (step.handle === null && step.pendingSubmitAt === null)) return 'cancel'
    let cancel: 'none' | 'pending_only' | 'any' = 'none'
    try {
      cancel = adapterOfStep(job, step)?.catalog().cancel ?? 'none'
    } catch {
      cancel = 'none'
    }
    if (cancel === 'any') return 'cancel'
    if (cancel === 'pending_only' && step.handle !== null && (step.taskStatus === null || step.taskStatus === 'queued')) return 'cancel'
    return 'stop_waiting'
  }

  function signatureOf(job: Job): string {
    return [
      job.status,
      job.held ? 'h' : '',
      job.currentStep ?? '',
      job.attention?.type ?? '',
      job.stopMode,
      job.steps.map((s) => s.status).join(',')
    ].join('|')
  }

  // charge ledger

  function chargesOfJob(job: Job): ChargeRecord[] {
    const at = now()
    const current = new Map<string, number>()
    const out: ChargeRecord[] = []
    for (const step of job.steps) {
      const record = chargeOf(job, step, at)
      if (record === null) continue
      out.push(record)
      current.set(step.id, record.attempt)
    }
    for (const record of store.charges({ jobId: job.id })) {
      if (current.get(record.stepId) !== record.attempt) out.push(record)
    }
    return out
  }

  const creditsAhead = (job: Job, step: JobStep): number => {
    if (step.handle === null || step.status === 'succeeded' || step.status === 'skipped' || step.status === 'cancelled') return 0
    try {
      const request = planOf(job, step).cloud?.request
      if (request === undefined) return 0
      const adapter = deps.providers.model3d(request.provider)
      const failed = step.taskStatus === 'failed' || step.taskStatus === 'cancelled'
      const handle = failed ? (adapter.earlierStage?.(step.handle, clock.now()) ?? null) : step.handle
      return handle === null ? 0 : (adapter.creditsAhead?.(handle, request) ?? 0)
    } catch {
      return 0
    }
  }

  function applyCost(job: Job): void {
    for (const step of job.steps) {
      const ahead = creditsAhead(job, step)
      if (ahead > 0) step.cost.ahead = ahead
      else delete step.cost.ahead
    }
    const records = chargesOfJob(job)
    job.cost.actualCredits = knownCredits(records)
    if (isJobSettled(job.status) && hasUnreported(records, true)) job.cost.unreported = true
    else delete job.cost.unreported
  }

  const refresh = (job: Job): void => {
    job.progress = job.status === 'succeeded' ? 100 : overallProgress(job.steps)
    applyCost(job)
    job.stopMode = stopModeOf(job)
    if (job.status === 'queued') {
      if (job.held) job.wait = { reason: 'held' }
      else if (job.wait === undefined || job.wait?.reason === 'held') job.wait = null
    } else if (job.status !== 'running' || executions.has(job.id)) {
      job.wait = null
    }
  }

  /** Persists at once when `persist` is set or the state signature changed, else with the coalesced event. */
  const touch = (job: Job, persist: boolean): void => {
    if (!jobs.has(job.id)) return
    refresh(job)
    const signature = signatureOf(job)
    const changed = signatures.get(job.id) !== signature
    if (changed) signatures.set(job.id, signature)
    if (persist || changed) {
      store.save(job)
      dirty.delete(job.id)
    } else {
      dirty.add(job.id)
    }
    hub.job(job.id, changed)
    if (job.batchId !== null && (persist || changed)) syncBatch(job.batchId)
  }

  // batches

  const jobsOfBatch = (batchId: BatchId): Job[] => {
    const members: Job[] = []
    for (const id of order) {
      const job = jobs.get(id)
      if (job !== undefined && job.batchId === batchId) members.push(job)
    }
    return members
  }

  const summaryIsOver = (batch: BatchSummary): boolean =>
    batch.counts.queued + batch.counts.running + batch.counts.waiting_stopped + batch.counts.needs_attention === 0

  /** Counts the jobs in memory. A finished batch keeps its counts: some of its jobs may be unloaded. */
  function syncBatch(batchId: BatchId, patch: Partial<Pick<BatchSummary, 'budgetStopped' | 'budgetCapCredits' | 'stopped'>> = {}): void {
    const batch = batches.get(batchId)
    if (batch === undefined) return
    const members = jobsOfBatch(batchId)
    let next: BatchSummary
    if (summaryIsOver(batch) && members.every((job) => isJobSettled(job.status))) {
      next = { ...batch, ...patch }
    } else {
      const counts = { ...ZERO_COUNTS }
      let held = 0
      for (const job of members) {
        counts[job.status] += 1
        if (job.held && job.status === 'queued') held += 1
      }
      next = { ...batch, ...patch, counts, held }
    }
    next = withLedgerCost(next)
    if (next.stopped !== true) delete next.stopped
    if (JSON.stringify(next) === JSON.stringify(batch)) return
    batches.set(batchId, next)
    store.saveBatch(next)
    hub.batch(next)
  }

  function withLedgerCost(batch: BatchSummary): BatchSummary {
    const members = jobsOfBatch(batch.id)
    const inMemory = new Set<string>(members.map((job) => job.id))
    const removed = store.charges({ batchId: batch.id }).filter((record) => !inMemory.has(record.jobId))
    let known = knownCredits(removed)
    let unreported = hasUnreported(removed, true)
    for (const job of members) {
      const records = chargesOfJob(job)
      const sum = knownCredits(records)
      if (sum !== null) known = (known ?? 0) + sum
      if (isJobSettled(job.status) && hasUnreported(records, true)) unreported = true
    }
    const { unreported: _unreported, ...rest } = batch
    return { ...rest, actualCredits: known, ...(unreported ? { unreported: true } : {}) }
  }

  const stepOver = (step: JobStep): boolean => step.status === 'succeeded' || step.status === 'skipped' || step.status === 'failed' || step.status === 'cancelled'

  /**
   * Batch budget from the ledger. `spent` adds up `budgetValue` of the attempts, `reserved` the estimates of the
   * unfinished billed steps of items under way, without `except`.
   */
  const budgetOf = (batchId: BatchId, except: Job | null): { spent: number; reserved: number } => {
    let spent = 0
    let reserved = 0
    const members = jobsOfBatch(batchId)
    const inMemory = new Set<string>(members.map((job) => job.id))
    for (const record of store.charges({ batchId })) if (!inMemory.has(record.jobId)) spent += budgetValue(record)
    for (const job of members) {
      const underWay = job !== except && holdsReservation(job)
      const steps = new Map(job.steps.map((step) => [step.id, step]))
      for (const record of chargesOfJob(job)) {
        const step = steps.get(record.stepId)
        if (underWay && step !== undefined && attemptOf(step) === record.attempt && !stepOver(step)) {
          reserved += Math.max(record.credits ?? 0, record.estimated ?? 0)
        } else {
          spent += budgetValue(record)
        }
      }
    }
    return { spent, reserved }
  }

  const spentOf = (batchId: BatchId): number => budgetOf(batchId, null).spent

  const holdIfUnsubmitted = (job: Job): boolean => {
    if (job.held || !isUnsubmitted(job)) return false
    if (job.status === 'queued') {
      job.held = true
      touch(job, true)
      return true
    }
    if (job.status !== 'running') return false
    const execution = executions.get(job.id)
    if (execution !== undefined) {
      execution.controller.abort(new StopRequest('hold'))
      return true
    }
    const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
    if (step !== undefined) pools.release(stepKey(job.id, step.id), false)
    job.status = 'queued'
    job.held = true
    touch(job, true)
    return true
  }

  /** Holds every item without a task once the spent credits pass the cap. */
  const enforceBudget = (batchId: BatchId): void => {
    const batch = batches.get(batchId)
    if (batch === undefined || batch.budgetCapCredits === null) return
    if (spentOf(batchId) <= batch.budgetCapCredits) return
    // flag first: `heldByBudget` reads it after a restart
    syncBatch(batchId, { budgetStopped: true })
    for (const job of jobsOfBatch(batchId)) holdIfUnsubmitted(job)
  }

  const openEstimate = (job: Job): number => {
    let credits = 0
    for (const step of job.steps) {
      if (step.op !== null && step.status !== 'succeeded') credits += step.cost.estimated ?? 0
    }
    return credits
  }

  /** From the start of an item until it settles or is held: a started item runs its whole chain. */
  const holdsReservation = (job: Job): boolean => !isJobSettled(job.status) && (job.status !== 'queued' || !isUnsubmitted(job))

  /**
   * Asked before the first step and before the first billed step of an item without a task. Holds it when
   * spent + reserved + its own estimate exceeds the cap. Items without price data count as 0.
   */
  const heldByBudget = (job: Job): boolean => {
    if (job.batchId === null || !isUnsubmitted(job)) return false
    const batchId = job.batchId
    const cap = batches.get(batchId)?.budgetCapCredits ?? null
    if (cap === null) return false
    const { spent, reserved } = budgetOf(batchId, job)
    if (spent + reserved + openEstimate(job) <= cap) return false
    syncBatch(batchId, { budgetStopped: true })
    holdIfUnsubmitted(job)
    return true
  }

  // state transitions

  /** Stop during a download: the result is saved, then the job is cancelled, also after a restart. */
  const requestStop = (job: Job): void => {
    stopRequested.add(job.id)
    const state = stateOf(job)
    state.engine.stopRequested = true
    store.saveRunState(job.id, state)
  }

  const clearStop = (job: Job): void => {
    if (!stopRequested.delete(job.id)) return
    const state = stateOf(job)
    state.engine.stopRequested = false
    store.saveRunState(job.id, state)
  }

  const completeJob = (job: Job): void => {
    job.status = 'succeeded'
    job.currentStep = null
    job.finishedAt = now()
    job.attention = null
    clearStop(job)
    touch(job, true)
  }

  const closeAttempt = (job: Job, step: JobStep): void => {
    store.save(job)
    step.attempt = attemptOf(step) + 1
    step.cost = { estimated: step.cost.estimated, actual: null }
  }

  const cancelJob = (job: Job): void => {
    const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
    if (step !== undefined) {
      if (step.status === 'running' || step.status === 'waiting_stopped' || step.handle !== null) {
        step.status = 'cancelled'
        step.finishedAt = now()
      }
      if (step.handle === null && step.pendingSubmitAt !== null) closeAttempt(job, step)
      if (step.handle === null) step.pendingSubmitAt = null
      pools.release(stepKey(job.id, step.id), false)
    }
    job.status = 'cancelled'
    job.held = false
    job.attention = null
    job.currentStep = null
    job.finishedAt = now()
    notBefore.delete(job.id)
    clearStop(job)
    touch(job, true)
    releaseDeliveries(job)
  }

  const releaseDeliveries = (job: Job): void => {
    for (const step of job.steps) {
      if (step.kind !== 'deliver' || step.deliveryId === null) continue
      try {
        deps.unity.cancelDelivery(step.deliveryId)
      } catch (error) {
        log.warn('Could not mark the delivery of a canceled job as canceled', { jobId: job.id, deliveryId: step.deliveryId, error: toAppError(error) })
      }
    }
  }

  const retireAnsweredDelivery = (job: Job, step: JobStep): void => {
    if (step.deliveryId === null) return
    try {
      deps.unity.cancelDelivery(step.deliveryId, 'answered')
    } catch (error) {
      log.warn('Could not close the delivery after its format was chosen', { jobId: job.id, deliveryId: step.deliveryId, error: toAppError(error) })
    }
  }

  const failStep = (job: Job, step: JobStep, error: AppError): void => {
    step.status = 'failed'
    step.error = error
    step.finishedAt = now()
    pools.release(stepKey(job.id, step.id), step.taskStatus === 'failed' || step.taskStatus === 'cancelled')
    job.status = 'failed'
    job.error = error
    job.attention = null
    job.currentStep = null
    job.finishedAt = step.finishedAt
    clearStop(job)
    touch(job, true)
  }

  /** A generate job goes on unrigged when its rig step fails at the provider (`isProviderVerdict`). */
  const rigFallbackApplies = (job: Job, step: JobStep, error: AppError, reason: StopReason | null): boolean =>
    step.kind === 'rig' && job.request.kind === 'generate' && reason === null && isProviderVerdict(step, error)

  const markRigSkipped = async (job: Job, step: JobStep, error: AppError): Promise<void> => {
    const versionId = stateOf(job).lastVersionId
    if (versionId === null) return
    try {
      const version = await deps.library.setAnalysis(versionId, { rigSkipped: { error } })
      await storeAcceptance(runnerDeps, version, version.preset?.resolved ?? null, version.acceptance?.gates ?? ['A'])
    } catch (thrown) {
      log.warn(`Could not mark version ${versionId} as unrigged after step ${stepKey(job.id, step.id)}`, toAppError(thrown))
    }
  }

  const skipRig = async (job: Job, step: JobStep, error: AppError, reason: StopReason | null): Promise<void> => {
    const key = stepKey(job.id, step.id)
    const at = now()
    log.warn(`Step ${key} (rig) failed, continuing without a rig`, error)
    const skip = (s: JobStep, kept: AppError | null): void => {
      s.status = 'skipped'
      s.stage = STEP_STAGE_RIG_FAILED
      s.error = kept
      s.finishedAt = at
    }
    skip(step, error)
    pools.release(key, step.taskStatus === 'failed' || step.taskStatus === 'cancelled')
    let afterSkipped = true
    for (let i = step.index + 1; i < job.steps.length; i++) {
      const later = job.steps[i]
      if (later === undefined || later.status !== 'pending') break
      const dependent: boolean = (later.kind === 'download' && afterSkipped) || later.kind === 'animate'
      if (dependent) skip(later, null)
      afterSkipped = dependent
    }
    job.notices = [...(job.notices ?? []), { type: 'rig_skipped', stepId: step.id, error, at }]
    stepDone(job, step, reason)
    await markRigSkipped(job, step, error)
  }

  const currentStepOf = (job: Job): JobStep | null => {
    let index = job.currentStep ?? 0
    for (;;) {
      const step = job.steps[index]
      if (step === undefined) {
        completeJob(job)
        return null
      }
      if (step.status !== 'succeeded' && step.status !== 'skipped') {
        job.currentStep = index
        return step
      }
      index += 1
    }
  }

  const stepDone = (job: Job, step: JobStep, reason: ReturnType<typeof stopReasonOf>): void => {
    job.currentStep = step.index + 1
    const next = job.steps[job.currentStep]
    if (reason === 'user' || stopRequested.has(job.id)) {
      // a billed result is still downloaded before the job is cancelled
      const mustSave = isCloudKind(step.kind) && step.status === 'succeeded' && next?.kind === 'download'
      if (!mustSave) {
        cancelJob(job)
        return
      }
      requestStop(job)
    }
    if (next === undefined) {
      completeJob(job)
    } else if (reason === 'hold' && isUnsubmitted(job)) {
      job.status = 'queued'
      job.held = true
      touch(job, true)
    } else {
      touch(job, true)
    }
    if (job.batchId !== null && isCloudKind(step.kind)) enforceBudget(job.batchId)
  }

  const raiseAttention = (job: Job, step: JobStep, attention: JobAttention): void => {
    const key = stepKey(job.id, step.id)
    job.status = 'needs_attention'
    job.attention = attention
    // a job waiting for the user holds no slot
    switch (attention.type) {
      case 'task_lost':
        pools.release(key, false)
        touch(job, true)
        startBackground(job, step, 'task_lost')
        return
      case 'submit_indeterminate':
        pools.release(key, false)
        touch(job, true)
        return
      case 'insufficient_credits':
      case 'format_choice':
        step.status = 'pending'
        pools.release(key, false)
        touch(job, true)
        return
    }
  }

  const requeue = (job: Job, step: JobStep, error: AppError): void => {
    const key = stepKey(job.id, step.id)
    const provider = planOf(job, step).cloud?.request.provider
    const pool = pools.poolOf(key) ?? cloudPoolOf(job, step)
    const until =
      error.kind === 'rate_limited' && provider !== undefined
        ? pools.pauseProvider(provider, error.retryAfterMs, clock.now())
        : pools.penalise(pool, error.retryAfterMs, clock.now())
    if (step.handle === null) {
      pools.release(key, false)
      step.status = 'pending'
      step.progress = null
      step.stage = 'queued'
    }
    notBefore.set(job.id, until)
    log.info(`Provider answered ${error.kind}; step ${key} waits until ${iso(until)}`)
    touch(job, true)
    armWake(until)
  }

  const applyStop = async (job: Job, step: JobStep): Promise<void> => {
    const adapter = adapterOfStep(job, step)
    // saved before the cancel request, the app may close meanwhile
    step.status = 'waiting_stopped'
    job.status = 'waiting_stopped'
    // the scheduler skips held jobs, also after they are resumed
    job.held = false
    touch(job, true)
    let outcome: CancelOutcome = 'not_supported'
    let earlier: TaskHandle | null = null
    if (adapter !== null && step.handle !== null && adapter.catalog().cancel !== 'none') {
      try {
        outcome = await adapter.cancel(step.handle, deps.providers.context(adapter.id, lifetime.signal))
        earlier = adapter.earlierStage?.(step.handle, clock.now()) ?? null
      } catch (error) {
        log.warn(`Cancelling task ${step.handle.taskId} failed, stopped waiting`, toAppError(error))
      }
    }
    if (outcome === 'cancelled') {
      if (earlier === null) {
        step.taskStatus = 'cancelled'
        pools.release(stepKey(job.id, step.id), true)
        cancelJob(job)
        return
      }
      // the watcher reads the finished stage and pauses the step
      step.handle = earlier
      step.taskStatus = 'running'
      touch(job, true)
    }
    startBackground(job, step, 'waiting_stopped')
  }

  // executing a step

  /** Saves the step and the new current version in one transaction and clears the staging marker. */
  const succeedStep = (job: Job, step: JobStep, outputVersionId: JobStep['outputVersionId'], then: () => void): void => {
    deps.db.transaction(() => {
      const state = stateOf(job)
      if (outputVersionId !== null || state.stagedDir !== null) {
        if (outputVersionId !== null) state.lastVersionId = outputVersionId
        state.stagedDir = null
        store.saveRunState(job.id, state)
      }
      if (outputVersionId !== null) step.outputVersionId = outputVersionId
      step.status = 'succeeded'
      step.progress = 100
      step.finishedAt = now()
      then()
    })
  }

  const contextOf = (job: Job, step: JobStep, signal: AbortSignal): StepContext => {
    const state = stateOf(job)
    return {
      job,
      step,
      plan: planOf(job, step),
      state,
      saveState: () => store.saveRunState(job.id, state),
      report: {
        update: (patch) => {
          Object.assign(step, patch)
          touch(job, false)
        },
        flush: () => touch(job, true)
      },
      signal,
      log: log.child(stepKey(job.id, step.id)),
      clock
    }
  }

  const settleOutcome = (execution: Execution, outcome: StepOutcome): void => {
    const { job, step } = execution
    const key = stepKey(job.id, step.id)
    const reason = stopReasonOf(execution.controller.signal)
    switch (outcome.status) {
      case 'succeeded':
        pools.release(key, isCloudKind(step.kind))
        if (outcome.notices !== undefined && outcome.notices.length > 0) job.notices = [...(job.notices ?? []), ...outcome.notices]
        succeedStep(job, step, outcome.outputVersionId, () => stepDone(job, step, reason))
        return
      case 'skipped':
        if (outcome.notices !== undefined && outcome.notices.length > 0) job.notices = [...(job.notices ?? []), ...outcome.notices]
        step.status = 'skipped'
        step.stage = outcome.reason
        step.finishedAt = now()
        pools.release(key, false)
        stepDone(job, step, reason)
        return
      case 'needs_attention':
        raiseAttention(job, step, outcome.attention)
        return
      case 'held':
        step.status = 'pending'
        step.stage = null
        pools.release(key, false)
        job.status = 'queued'
        job.held = true
        touch(job, true)
    }
  }

  const billingHeld = (job: Job, step: JobStep): boolean =>
    job.batchId !== null && batches.get(job.batchId)?.stopped === true && agreed.get(job.id)?.includes(step.id) !== true

  /** Called before the task is read or saved: a batch stopped meanwhile takes it back. */
  const agree = (job: Job, stepIds: readonly string[]): void => {
    agreed.set(job.id, [...(agreed.get(job.id) ?? []), ...stepIds])
  }

  const holdForStop = (job: Job): void => {
    log.info(`Job ${job.id} waits: batch stopped before a billed step`)
    job.status = 'queued'
    job.held = true
    touch(job, true)
  }

  const settleThrown = async (execution: Execution, thrown: unknown): Promise<void> => {
    const { job, step } = execution
    const key = stepKey(job.id, step.id)
    const cloud = isCloudKind(step.kind)
    const reason = stopReasonOf(execution.controller.signal)
    // quitting: resumes from the persisted state at the next start
    if (stopping || reason === 'shutdown') return

    const backToHeld = (): void => {
      step.status = 'pending'
      step.progress = null
      step.stage = null
      pools.release(key, false)
      job.status = 'queued'
      job.held = true
      touch(job, true)
    }
    if (isAbort(thrown) && reason === 'hold') {
      if (cloud && (step.handle !== null || step.pendingSubmitAt !== null)) return
      backToHeld()
      return
    }
    if (isAbort(thrown) && reason === 'user') {
      if (cloud && step.handle !== null) {
        await applyStop(job, step)
        return
      }
      if (batchStopping.has(job.id) && isUnsubmitted(job)) backToHeld()
      else cancelJob(job)
      return
    }
    if (reason === 'user' && !cloud) {
      cancelJob(job)
      return
    }

    const error = stepError(thrown)
    if (cloud && step.pendingSubmitAt === null && (error.kind === 'concurrency_limited' || error.kind === 'rate_limited')) {
      requeue(job, step, error)
      if (reason === 'user') {
        if (step.handle !== null) await applyStop(job, step)
        else if (!(batchStopping.has(job.id) && holdIfUnsubmitted(job))) cancelJob(job)
      }
      return
    }
    if (rigFallbackApplies(job, step, error, reason)) {
      await skipRig(job, step, error, reason)
      return
    }
    log.warn(`Step ${key} (${step.kind}) failed`, thrown instanceof AppFailure ? error : thrown)
    failStep(job, step, error)
  }

  const execute = async (execution: Execution): Promise<void> => {
    const { job, step } = execution
    let outcome: StepOutcome | null = null
    let thrown: unknown
    let failed = false
    try {
      const at = now()
      step.status = 'running'
      step.startedAt ??= at
      step.finishedAt = null
      step.error = null
      job.status = 'running'
      job.startedAt ??= at
      touch(job, true)
      outcome = await runnerOf(step).run(contextOf(job, step, execution.controller.signal))
    } catch (error) {
      failed = true
      thrown = error
    }
    if (executions.get(job.id) === execution) executions.delete(job.id)
    try {
      if (failed) await settleThrown(execution, thrown)
      else if (outcome !== null) settleOutcome(execution, outcome)
    } catch (error) {
      log.error(`Could not record the result of step ${stepKey(job.id, step.id)}`, error)
    }
    pump()
  }

  /** On return the job is `running` and holds its slot. */
  const startStep = (job: Job, step: JobStep, pool: string | null): void => {
    if (pool !== null) {
      pools.acquire(stepKey(job.id, step.id), pool)
      served.set(`${pool}|${groupOf(job)}`, ++serveCounter)
    }
    notBefore.delete(job.id)
    const execution: Execution = { job, step, controller: new AbortController(), done: Promise.resolve() }
    executions.set(job.id, execution)
    execution.done = execute(execution).catch((error: unknown) => log.error('A step execution crashed', error))
  }

  // background watching

  const backgroundDownload = async (job: Job): Promise<void> => {
    const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
    if (step === undefined || step.kind !== 'download') return
    step.status = 'running'
    step.startedAt ??= now()
    step.error = null
    touch(job, true)
    try {
      const outcome = await downloadRunner.run(contextOf(job, step, lifetime.signal))
      if (outcome.status === 'needs_attention' || outcome.status === 'held') return
      const moveOn = (): void => {
        job.currentStep = step.index + 1
        if (job.steps[job.currentStep] === undefined) completeJob(job)
        else touch(job, true)
      }
      if (outcome.status === 'succeeded') {
        if (outcome.notices !== undefined && outcome.notices.length > 0) job.notices = [...(job.notices ?? []), ...outcome.notices]
        succeedStep(job, step, outcome.outputVersionId, moveOn)
      } else {
        step.status = 'skipped'
        step.stage = outcome.reason
        step.finishedAt = now()
        moveOn()
      }
    } catch (error) {
      if (stopping || lifetime.signal.aborted) {
        step.status = 'pending'
        return
      }
      log.warn(`Step ${stepKey(job.id, step.id)} (${step.kind}) failed`, error instanceof AppFailure ? error.error : error)
      failStep(job, step, stepError(error))
    }
  }

  const watch = async (job: Job, step: JobStep, mode: 'waiting_stopped' | 'task_lost', bg: Background): Promise<void> => {
    const adapter = adapterOfStep(job, step)
    if (adapter === null) return
    const key = stepKey(job.id, step.id)
    const signal = AbortSignal.any([bg.controller.signal, lifetime.signal])
    const since = clock.now()
    const lostReason = job.attention?.type === 'task_lost' ? job.attention.reason : null
    const detach = (): void => {
      if (background.get(job.id) === bg) background.delete(job.id)
    }
    const backToRunning = (): void => {
      detach()
      job.attention = null
      job.status = 'running'
      touch(job, true)
    }
    let delay = 0
    let errorDelay = 0
    for (;;) {
      const handle = step.handle
      if (handle === null) return
      if (clock.now() - since > BACKGROUND_MAX_MS) {
        log.info(`Stopped polling task ${handle.taskId} of step ${key} after a day`)
        return
      }
      let snapshot
      try {
        snapshot = await poller.request(adapter.id, handle, delay, signal)
      } catch (thrown) {
        if (signal.aborted || isAbort(thrown)) return
        const error = toAppError(thrown)
        if (!error.retryable) {
          log.warn(`Stopped polling task ${handle.taskId} of step ${key}: status not readable`, error)
          return
        }
        errorDelay = errorDelay === 0 ? BACKGROUND_POLL_MS : Math.min(BACKGROUND_ERROR_MAX_MS, errorDelay * 2)
        delay = Math.max(errorDelay, error.retryAfterMs ?? 0)
        continue
      }
      errorDelay = 0
      delay = Math.max(BACKGROUND_POLL_MS, snapshot.nextPollMs ?? 0)
      const { patch, persist } = snapshotPatch(step, snapshot)
      Object.assign(step, patch)
      touch(job, persist)

      if (snapshot.needsAdvance) {
        if (mode === 'task_lost') {
          backToRunning()
          return
        }
        // the next stage is a billed creation: `resume` orders it
        step.status = 'pending'
        step.stage = null
        pools.release(key, true)
        touch(job, true)
        return
      }
      switch (snapshot.status) {
        case 'succeeded': {
          snapshots.put(key, snapshot)
          step.status = 'succeeded'
          step.stage = null
          step.finishedAt = now()
          pools.release(key, true)
          job.currentStep = step.index + 1
          if (mode === 'task_lost') {
            backToRunning()
          } else {
            touch(job, true)
            bg.phase = 'download'
            await backgroundDownload(job)
          }
          if (job.batchId !== null) enforceBudget(job.batchId)
          return
        }
        case 'failed':
        case 'cancelled': {
          detach()
          const error = taskFailure(snapshot)
          if (mode === 'task_lost' && rigFallbackApplies(job, step, error, null)) {
            job.attention = null
            job.status = 'running'
            await skipRig(job, step, error, null)
          } else {
            failStep(job, step, error)
          }
          return
        }
        case 'queued':
        case 'running':
          if (mode === 'task_lost' && lostReason !== 'timeout') {
            backToRunning()
            return
          }
          break
        case 'lost':
          break
      }
    }
  }

  function startBackground(job: Job, step: JobStep, mode: 'waiting_stopped' | 'task_lost' | 'download'): void {
    if (stopping || background.has(job.id)) return
    const bg: Background = { controller: new AbortController(), phase: mode === 'download' ? 'download' : 'watch', done: Promise.resolve() }
    background.set(job.id, bg)
    const work = mode === 'download' ? backgroundDownload(job) : watch(job, step, mode, bg)
    bg.done = work
      .catch((error: unknown) => log.error(`Background work for job ${job.id} failed`, error))
      .finally(() => {
        if (background.get(job.id) === bg) background.delete(job.id)
        pump()
      })
  }

  const stopBackground = async (jobId: JobId): Promise<void> => {
    const bg = background.get(jobId)
    if (bg === undefined) return
    if (bg.phase === 'watch') bg.controller.abort()
    await bg.done
  }

  // scheduler

  function armWake(at: number): void {
    if (stopping || !started) return
    if (wakeTimer !== null && wakeAt <= at) return
    wakeTimer?.abort()
    const timer = new AbortController()
    wakeTimer = timer
    wakeAt = at
    clock.sleep(Math.max(0, at - clock.now()), timer.signal).then(
      () => {
        if (wakeTimer === timer) {
          wakeTimer = null
          wakeAt = Number.POSITIVE_INFINITY
        }
        pump()
      },
      () => undefined
    )
  }

  /** Results waiting to be saved first, then the group served longest ago, then FIFO. */
  const pickCandidate = (pool: string, candidates: Candidate[], servedAt?: (group: string) => number | undefined): number => {
    let best = 0
    const rank = (c: Candidate): [number, number, number] => [
      c.step.kind === 'download' ? 0 : 1,
      servedAt?.(groupOf(c.job)) ?? served.get(`${pool}|${groupOf(c.job)}`) ?? 0,
      c.position
    ]
    for (let i = 1; i < candidates.length; i++) {
      const a = candidates[i]
      const b = candidates[best]
      if (a === undefined || b === undefined) continue
      const ra = rank(a)
      const rb = rank(b)
      if (ra[0] < rb[0] || (ra[0] === rb[0] && (ra[1] < rb[1] || (ra[1] === rb[1] && ra[2] < rb[2])))) best = i
    }
    return best
  }

  // why a queued job waits

  const lineOf = (pool: string, candidates: readonly Candidate[]): Candidate[] => {
    const rest = [...candidates]
    const line: Candidate[] = []
    const ahead = new Map<string, number>()
    let counter = serveCounter
    while (rest.length > 0) {
      const [next] = rest.splice(pickCandidate(pool, rest, (group) => ahead.get(group)), 1)
      if (next === undefined) break
      line.push(next)
      ahead.set(groupOf(next.job), ++counter)
    }
    return line
  }

  const describePool = (pool: string): { pool: JobWaitPool; poolLabel: LocalizedText | null } => {
    if (pool === LOCAL_POOL.mesh) return { pool: 'mesh', poolLabel: null }
    if (pool === LOCAL_POOL.io) return { pool: 'io', poolLabel: null }
    if (pool.startsWith(`${LOCAL_POOL.engine}:`)) return { pool: 'engine', poolLabel: null }
    const colon = pool.indexOf(':')
    return { pool: 'provider', poolLabel: catalogPool(pool.slice(0, colon) as Model3dProviderId, pool.slice(colon + 1))?.label ?? null }
  }

  const stoppedHolder = (pool: string): { jobId: JobId; title: string } | null => {
    // slot keys are `<jobId>/<stepId>`
    const holding = new Set(pools.holders(pool).map((key) => key.slice(0, key.indexOf('/'))))
    let oldest: Job | null = null
    let found = 0
    for (const id of order) {
      if (!holding.has(id)) continue
      const holder = jobs.get(id)
      if (holder === undefined || holder.status !== 'waiting_stopped') return null
      found += 1
      oldest ??= holder
    }
    return oldest !== null && found === holding.size ? { jobId: oldest.id, title: oldest.title } : null
  }

  const setWait = (job: Job, wait: JobWait | null): void => {
    if (job.status === 'queued' ? job.held : job.status !== 'running' || executions.has(job.id)) return
    if (JSON.stringify(job.wait ?? null) === JSON.stringify(wait)) return
    job.wait = wait
    touch(job, false)
  }

  const pumpOnce = (): void => {
    const at = clock.now()
    const waiting = new Map<string, Candidate[]>()
    const waits = new Map<JobId, JobWait>()
    let position = 0
    for (const id of order) {
      const job = jobs.get(id)
      position += 1
      if (job === undefined || job.held) continue
      if (job.status !== 'queued' && job.status !== 'running') continue
      if (executions.has(id) || background.has(id)) continue
      const step = currentStepOf(job)
      if (step === null) continue
      const wait = notBefore.get(id)
      if (wait !== undefined && wait > at) {
        armWake(wait)
        let pause: ReturnType<typeof pools.pause> = null
        try {
          pause = isCloudKind(step.kind) ? pools.pause(cloudPoolOf(job, step), at) : null
        } catch {
          pause = null
        }
        waits.set(id, pause !== null ? { reason: pause.reason, until: iso(Math.max(pause.until, wait)) } : { reason: 'concurrency_limited', until: iso(wait) })
        continue
      }
      let pool: string | null
      try {
        if (isCloudKind(step.kind)) {
          pool = cloudPoolOf(job, step)
          const key = stepKey(id, step.id)
          if (pools.poolOf(key) !== null || step.handle !== null || step.pendingSubmitAt !== null) {
            startStep(job, step, pool)
            continue
          }
          if (billingHeld(job, step)) {
            holdForStop(job)
            continue
          }
        } else {
          pool = localPoolOf(job, step)
          if (pool === null) {
            startStep(job, step, null)
            continue
          }
        }
      } catch (error) {
        failStep(job, step, toAppError(error))
        continue
      }
      const list = waiting.get(pool)
      if (list === undefined) waiting.set(pool, [{ job, step, position }])
      else list.push({ job, step, position })
    }
    for (const [pool, candidates] of waiting) {
      while (candidates.length > 0 && pools.canStart(pool, at)) {
        const [picked] = candidates.splice(pickCandidate(pool, candidates), 1)
        if (picked === undefined || picked.job.held) continue
        if (heldByBudget(picked.job)) continue
        startStep(picked.job, picked.step, pool)
      }
      if (candidates.length === 0) continue
      const pause = pools.pause(pool, at)
      if (pause !== null) {
        for (const c of candidates) waits.set(c.job.id, { reason: pause.reason, until: iso(pause.until) })
        continue
      }
      const described = describePool(pool)
      const limit = pools.limit(pool)
      const blockedBy = stoppedHolder(pool)
      lineOf(pool, candidates).forEach((c, index) => waits.set(c.job.id, { reason: 'slot', ...described, position: index + 1, limit, blockedBy }))
    }
    for (const id of order) {
      const job = jobs.get(id)
      if (job !== undefined) setWait(job, waits.get(id) ?? null)
    }
    const wake = pools.nextWake(at)
    if (wake !== null) armWake(wake)
  }

  function pump(): void {
    if (!started || stopping) return
    if (pumping) {
      pumpAgain = true
      return
    }
    pumping = true
    try {
      do {
        pumpAgain = false
        pumpOnce()
      } while (pumpAgain)
    } catch (error) {
      log.error('The scheduler pass failed', error)
    } finally {
      pumping = false
    }
  }

  // creating jobs

  const refreshStatus = async (): Promise<void> => {
    try {
      providerStatus = await deps.providers.status()
    } catch (error) {
      log.warn('Could not read the provider configuration status', toAppError(error))
    }
  }

  const regionsInEffect = (steps: readonly StepPlan[], regions: Partial<Record<Model3dProviderId, string>>): Partial<Record<Model3dProviderId, string>> => {
    const out = { ...regions }
    for (const plan of steps) {
      const id = plan.cloud?.request.provider
      if (id === undefined || out[id] !== undefined) continue
      const region = providerStatus?.find((s) => s.ref.family === 'model3d' && s.ref.id === id)?.region ?? null
      if (region !== null && deps.providers.model3d(id).catalog().regions.some((r) => r.id === region)) out[id] = region
    }
    return out
  }

  const buildJob = (request: JobRequest, planned: PlannedJob): Job => {
    const steps = planned.steps.map((plan, i) => newStep(`s${i}`, i, plan))
    let assetId: Job['assetId'] = null
    let thumbnailUrl: string | null = null
    let provider: Model3dProviderId | null = planned.steps.find((s) => s.cloud !== null)?.cloud?.request.provider ?? null
    switch (request.kind) {
      case 'generate': {
        provider = request.provider
        assetId = request.targetAssetId
        const imageId = request.input.mode === 'image' ? request.input.imageId : request.input.mode === 'multiview' ? request.input.views.front : undefined
        if (imageId !== undefined) thumbnailUrl = deps.library.getImage(imageId)?.url ?? null
        break
      }
      case 'modelOp':
      case 'postprocess':
      case 'deliver': {
        if (request.kind === 'modelOp') provider = request.provider
        const version = deps.library.getVersion(request.versionId)
        assetId = version?.assetId ?? null
        thumbnailUrl = version?.thumbnailUrl ?? null
        break
      }
      case 'import':
        break
    }
    const regions = regionsInEffect(planned.steps, {})
    return {
      id: deps.ids.next('job'),
      kind: request.kind,
      request,
      status: 'queued',
      held: false,
      title: planned.title,
      thumbnailUrl,
      provider,
      ...(Object.keys(regions).length > 0 ? { regions } : {}),
      batchId: batchRefOf(request)?.batchId ?? null,
      assetId,
      versionIds: [],
      steps,
      currentStep: 0,
      progress: 0,
      stopMode: 'cancel',
      cost: { estimate: planned.cost, actualCredits: null },
      attention: null,
      error: null,
      notices: [],
      createdAt: now(),
      startedAt: null,
      finishedAt: null
    }
  }

  const register = (job: Job, planned: PlannedJob, state: EngineRunState): void => {
    jobs.set(job.id, job)
    order.push(job.id)
    runStates.set(job.id, state)
    job.steps.forEach((step, i) => {
      const plan = planned.steps[i]
      if (plan !== undefined) plans.set(stepKey(job.id, step.id), plan)
    })
    signatures.set(job.id, signatureOf(job))
  }

  const forget = (jobId: JobId): void => {
    jobs.delete(jobId)
    order = order.filter((id) => id !== jobId)
    runStates.delete(jobId)
    signatures.delete(jobId)
    dirty.delete(jobId)
    notBefore.delete(jobId)
    agreed.delete(jobId)
    const prefix = `${jobId}/`
    for (const key of [...plans.keys()]) if (key.startsWith(prefix)) plans.delete(key)
  }

  const trimSettled = (): void => {
    const settled = order.filter((id) => {
      const job = jobs.get(id)
      return job !== undefined && isJobSettled(job.status)
    })
    const excess = settled.length - SETTLED_LIMIT * 2
    if (excess <= 0) return
    // siblings of a working batch are needed for its summary and budget
    const working = new Set<BatchId>()
    for (const job of jobs.values()) {
      if (job.batchId !== null && !isJobSettled(job.status)) working.add(job.batchId)
    }
    for (const batch of batches.values()) {
      if (!summaryIsOver(batch)) working.add(batch.id)
    }
    for (const id of settled.slice(0, excess)) {
      const job = jobs.get(id)
      if (job?.batchId != null && working.has(job.batchId)) continue
      forget(id)
    }
  }

  const recall = (jobId: JobId): void => {
    const job = jobs.get(jobId) ?? store.get(jobId)
    if (job === null) return
    const absent: Job[] = []
    for (const id of job.batchId === null ? [job.id] : store.batchJobIds(job.batchId)) {
      if (jobs.has(id)) continue
      const stored = id === job.id ? job : store.get(id)
      if (stored !== null) absent.push(stored)
    }
    if (absent.length === 0) return
    for (const stored of absent) {
      stored.wait = null
      stored.notices ??= []
      jobs.set(stored.id, stored)
      signatures.set(stored.id, signatureOf(stored))
    }
    order = [...absent.map((stored) => stored.id), ...order]
  }

  const assertNotStopping = (): void => {
    if (stopping) throw failure('cancelled', 'The app is shutting down', '应用正在退出', 'アプリを終了しています')
  }

  // control helpers

  const clone = (job: Job): Job => structuredClone(job)

  const wrongStatus = (): AppFailure =>
    failure('validation', 'The task cannot do this in its current state', '任务当前的状态不支持该操作', 'タスクの現在の状態では、この操作はできません')

  const stopOne = async (job: Job): Promise<void> => {
    if (isJobSettled(job.status)) throw wrongStatus()
    if (job.status === 'waiting_stopped' || job.status === 'needs_attention') throw wrongStatus()
    let execution = executions.get(job.id)
    if (execution === undefined) {
      const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
      if (step !== undefined && isCloudKind(step.kind) && step.handle !== null) {
        await applyStop(job, step)
      } else if (step !== undefined && step.kind === 'download' && job.steps[step.index - 1]?.status === 'succeeded') {
        // save the billed result first, the cancel follows
        job.held = false
        requestStop(job)
        touch(job, true)
      } else {
        cancelJob(job)
      }
      pump()
      execution = executions.get(job.id)
      if (execution === undefined || !stopRequested.has(job.id)) return
    }
    if (execution.step.kind === 'download') {
      requestStop(job)
    } else {
      execution.controller.abort(new StopRequest('user'))
    }
    await execution.done
  }

  /** `unread`: the read itself failed (timeout, 429, server error) */
  const lookAgain = async (job: Job, step: JobStep): Promise<{ snapshot: TaskSnapshot } | { unread: AppError }> => {
    const adapter = adapterOfStep(job, step)
    if (adapter === null || step.handle === null) return { unread: appError('internal', 'The lost task has no handle or provider to ask') }
    try {
      return { snapshot: await poller.request(adapter.id, step.handle, 0, lifetime.signal) }
    } catch (error) {
      log.warn('Could not read the lost task again', { jobId: job.id, error: toAppError(error) })
      return { unread: toAppError(error) }
    }
  }

  const resolveAttention = async (job: Job, resolution: JobResolution): Promise<void> => {
    const attention = job.attention
    if (job.status !== 'needs_attention' || attention === null) throw wrongStatus()
    if (attention.type !== resolution.type) {
      throw failure('validation', 'The task is waiting for a different choice now. Open it again and choose.', '任务等待确认的内容已变化，请重新打开任务后选择', 'タスクの確認内容が変わりました。タスクを開き直して選択してください。')
    }
    const step = job.steps.find((s) => s.id === attention.stepId)
    if (step === undefined) throw failure('internal', 'The task data is incomplete. Create the task again.', '任务数据不完整，请重新创建任务', 'タスクのデータが不完全です。タスクを作成し直してください。')
    const state = stateOf(job)

    const resume = (): void => {
      job.attention = null
      job.status = 'running'
      job.currentStep = step.index
      touch(job, true)
    }

    switch (resolution.type) {
      case 'submit_indeterminate': {
        if (attention.type !== 'submit_indeterminate') return
        if (resolution.action === 'abandon') {
          cancelJob(job)
          return
        }
        if (resolution.action === 'look_again') {
          step.status = 'running'
          resume()
          return
        }
        if (resolution.action === 'adopt') {
          const candidate = attention.candidates.find((c) => c.handle.taskId === resolution.taskId)
          if (candidate === undefined) throw failure('validation', `Task ${resolution.taskId} is not one of the candidates`, '所选任务不在候选列表中', '選択したタスクは候補の中にありません')
          if (store.ownedTaskIds().includes(candidate.handle.taskId)) {
            throw failure('validation', `Task ${resolution.taskId} already belongs to another step`, '所选任务已被其他步骤使用', '選択したタスクは、すでに別のステップで使われています')
          }
          step.handle = candidate.handle
          step.taskStatus = candidate.status
          step.cost = { estimated: step.cost.estimated, actual: candidate.creditsUsed }
        } else {
          // the next attempt's figure includes the finished first stage
          if (step.handle !== null) step.cost = { estimated: step.cost.estimated, actual: null }
          closeAttempt(job, step)
          agree(job, [step.id])
        }
        step.pendingSubmitAt = null
        step.status = 'running'
        resume()
        return
      }
      case 'task_lost': {
        await stopBackground(job.id)
        if (job.status !== 'needs_attention') return
        if (attention.type !== 'task_lost') return
        if (resolution.action === 'abandon') {
          cancelJob(job)
          return
        }
        if (resolution.action === 'resubmit') {
          agree(job, [step.id])
          const looked = await lookAgain(job, step)
          if ('unread' in looked) {
            startBackground(job, step, 'task_lost')
            throw new AppFailure(
              appError(looked.unread.kind === 'cancelled' ? 'cancelled' : 'network', `The status of the original task ${attention.taskId} cannot be read right now, so nothing was submitted again. Retry later, or choose “Abandon”.`, {
                messageZh: `暂时无法查询原任务（${attention.taskId}）的状态，未重新提交。请稍后重试，或选择「放弃」。`,
                messageJa: `元のタスク（${attention.taskId}）の状態を確認できないため、再送信していません。しばらくしてから再試行するか、「中止」を選んでください。`,
                retryable: true,
                details: { reason: 'lost_task_unread' }
              })
            )
          }
          const again = looked.snapshot
          const earlier = adapterOfStep(job, step)?.earlierStage?.(again.handle, clock.now()) ?? null
          if (again.status === 'lost' && again.lostReason === 'unknown') {
            // unreadable answer: keep following the task
            startBackground(job, step, 'task_lost')
            throw new AppFailure(
              appError('provider', `The status of the original task ${attention.taskId} is still unknown, so nothing was submitted again. Retry later, or choose “Abandon”.`, {
                messageZh: `原任务（${attention.taskId}）的状态仍无法识别，未重新提交。请稍后重试，或选择「放弃」。`,
                messageJa: `元のタスク（${attention.taskId}）の状態をまだ判別できないため、再送信していません。しばらくしてから再試行するか、「中止」を選んでください。`,
                retryable: true,
                details: { reason: 'lost_task_unknown' }
              })
            )
          }
          if (again.status === 'succeeded' || again.status === 'running' || again.status === 'queued') {
            step.taskStatus = again.status
          } else if (earlier !== null) {
            step.handle = earlier
            step.taskStatus = 'running'
            step.progress = null
          } else {
            const blocked = again.info['notResumable']
            const expired = again.info['expiredTaskId']
            ;(job.notices ??= []).push({
              type: 'resubmitted',
              stepId: step.id,
              taskId: attention.taskId,
              reason: typeof blocked === 'string' ? blocked : (again.lostReason ?? again.status),
              ...(typeof expired === 'string' ? { expiredTaskId: expired } : {}),
              at: now()
            })
            closeAttempt(job, step)
            step.handle = null
            step.taskStatus = null
            step.submittedAt = null
            step.progress = null
          }
          step.pendingSubmitAt = null
          delete state.engine.waitFrom[step.id]
        } else {
          state.engine.waitFrom[step.id] = now()
        }
        store.saveRunState(job.id, state)
        step.status = 'running'
        resume()
        return
      }
      case 'insufficient_credits': {
        if (resolution.action === 'abandon') {
          cancelJob(job)
          return
        }
        step.status = 'pending'
        agree(job, [step.id])
        resume()
        return
      }
      case 'format_choice': {
        if (resolution.choice !== 'cloud-fbx') {
          state.engine.deliverChoice = resolution.choice
          store.saveRunState(job.id, state)
          step.status = 'pending'
          resume()
          return
        }
        const versionId = state.lastVersionId
        if (versionId === null) throw failure('validation', 'There is no model version to convert', '没有可转换的模型版本', '変換できるモデルバージョンがありません')
        await refreshStatus()
        const fbx = planner.planCloudFbx(versionId)
        try {
          deps.db.transaction(() => {
            const created = store.insertSteps(job.id, step.id, fbx.steps)
            job.steps.splice(step.index, 0, ...created)
            job.steps.forEach((s, i) => {
              s.index = i
            })
            created.forEach((s, i) => {
              const plan = fbx.steps[i]
              if (plan !== undefined) plans.set(stepKey(job.id, s.id), plan)
            })
            state.engine.deliverFormat = 'fbx'
            state.engine.deliverChoice = null
            store.saveRunState(job.id, state)
            job.cost.estimate = mergeCost(job.cost.estimate, fbx.cost)
            job.provider ??= fbx.steps[0]?.cloud?.request.provider ?? null
            const regions = regionsInEffect(fbx.steps, job.regions ?? {})
            if (Object.keys(regions).length > 0) job.regions = regions
            step.status = 'pending'
            job.attention = null
            job.status = 'running'
            job.currentStep = created[0]?.index ?? step.index
            agree(job, created.map((s) => s.id))
            refresh(job)
            store.save(job)
          })
        } catch (error) {
          const persisted = store.get(job.id)
          if (persisted !== null) {
            jobs.set(job.id, persisted)
            runStates.delete(job.id)
            signatures.set(job.id, signatureOf(persisted))
          }
          throw error
        }
        signatures.set(job.id, signatureOf(job))
        hub.job(job.id, true)
        retireAnsweredDelivery(job, step)
        return
      }
    }
  }

  const unitTextOf = (job: Job, unit: CostUnit): LocalizedText => {
    try {
      const pricing = job.provider === null ? null : deps.providers.model3d(job.provider).catalog().pricing
      if (pricing !== null && pricing.unit === unit) return pricing.unitLabel
    } catch {
      // unknown provider
    }
    return unit === 'credits' ? { zh: '积分', en: 'credits', ja: 'クレジット' } : unit === 'CNY' ? { zh: '元', en: 'CNY', ja: '元' } : { zh: '美元', en: 'USD', ja: '米ドル' }
  }

  /** PF-ACC-03 above the user's limit or the `shown` amount. Throws `validation` with `details.checks = ['PF-ACC-03']`. */
  const assertRetryConfirmed = (job: Job, acks: PreflightAcks | null, shown: number): void => {
    const spend = retrySpend(job)
    const unit = job.cost.estimate?.unit ?? 'credits'
    if (spend.amount <= shown && !retryNeedsConfirmation(spend, unit, deps.settings.get().defaults.confirmCostAboveCredits)) return
    const confirmed = acks?.costAmount ?? null
    if (confirmed !== null && confirmed + 1e-9 >= spend.amount) return
    const word = unitTextOf(job, unit)
    throw failure(
      'validation',
      `This retry will cost about ${amountText(spend.amount)} ${word.en}; confirm before submitting`,
      `本次重试预计消耗 ${amountText(spend.amount)} ${word.zh}，确认后才能提交`,
      `この再試行には約 ${amountText(spend.amount)} ${word.ja}かかる見込みです。確認すると送信できます。`,
      { details: { checks: ['PF-ACC-03'], retry: { amount: spend.amount, unit } } }
    )
  }

  const retryOne = async (job: Job, acks: PreflightAcks | null): Promise<void> => {
    if (job.status !== 'failed') throw wrongStatus()
    const step = job.steps.find((s) => s.status === 'failed') ?? job.steps.find((s) => s.status !== 'succeeded' && s.status !== 'skipped')
    if (step === undefined) throw failure('validation', 'The task has no step to retry', '该任务没有可重试的步骤', 'このタスクに再試行できるステップはありません')

    const reopen = (status: JobStatus): void => {
      step.error = null
      step.finishedAt = null
      job.error = null
      job.finishedAt = null
      job.currentStep = step.index
      job.status = status
    }

    const { stepIds, amount: shown } = retrySpend(job)
    agree(job, stepIds)
    let resend = false
    if (isCloudKind(step.kind) && step.handle !== null && step.pendingSubmitAt === null) {
      // a failed or cancelled task is sent again, any other is picked up
      const adapter = adapterOfStep(job, step)
      if (adapter === null) throw failure('internal', 'The task data is incomplete. Create the task again.', '任务数据不完整，请重新创建任务', 'タスクのデータが不完全です。タスクを作成し直してください。')
      const snapshot = await poller.request(adapter.id, step.handle, 0, lifetime.signal)
      Object.assign(step, snapshotPatch(step, snapshot).patch)
      switch (snapshot.status) {
        case 'failed':
        case 'cancelled': {
          const earlier = adapter.earlierStage?.(snapshot.handle, clock.now()) ?? null
          if (earlier === null) {
            resend = true
          } else {
            step.handle = earlier
            step.taskStatus = 'running'
          }
          break
        }
        case 'lost':
          reopen('needs_attention')
          step.status = 'running'
          raiseAttention(job, step, { type: 'task_lost', stepId: step.id, taskId: snapshot.handle.taskId, reason: snapshot.lostReason ?? 'missed' })
          return
      }
      applyCost(job)
    }
    try {
      assertRetryConfirmed(job, acks, shown)
    } catch (refusal) {
      touch(job, true)
      throw refusal
    }
    if (resend) {
      closeAttempt(job, step)
      step.handle = null
      step.taskStatus = null
      step.submittedAt = null
      step.progress = null
      step.stage = null
    }
    step.status = 'pending'
    step.startedAt = null
    job.startedAt = null
    reopen('queued')
    touch(job, true)
  }

  // the engine

  /** Failed job with a kept download (`.kept-result`, runners/download.ts) that the library lacks. */
  const holdsUnsavedResult = async (job: Job): Promise<boolean> => {
    if (job.status !== 'failed') return false
    for (const step of job.steps) {
      if (step.kind !== 'download' || step.outputVersionId !== null) continue
      const cloud = job.steps[step.index - 1]
      if (cloud === undefined || cloud.handle === null) continue
      if (await access(keptResultRecord(deps.jobFiles, job.id, cloud.id)).then(() => true, () => false)) return true
    }
    return false
  }

  const engine: JobEngine = {
    async start() {
      load()
      if (started || stopping) return
      started = true
      await refreshStatus()
      for (const id of [...order]) {
        const job = jobs.get(id)
        if (job === undefined) continue
        try {
          if ((job.status === 'running' || job.status === 'queued') && stateOf(job).engine.stopRequested) stopRequested.add(id)
          if (job.status === 'running') {
            const step = currentStepOf(job)
            if (step === null) continue
            if (isCloudKind(step.kind) && (step.handle !== null || step.pendingSubmitAt !== null)) {
              pools.acquire(stepKey(id, step.id), cloudPoolOf(job, step))
            } else if (step.status === 'running') {
              step.status = 'pending'
              step.progress = null
              step.stage = null
              step.bytes = null
            }
          } else if (job.status === 'waiting_stopped') {
            const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
            if (step === undefined) continue
            if (step.status === 'waiting_stopped') {
              pools.acquire(stepKey(id, step.id), cloudPoolOf(job, step))
              startBackground(job, step, 'waiting_stopped')
            } else if (step.kind === 'download' && job.steps[step.index - 1]?.status === 'succeeded') {
              startBackground(job, step, 'download')
            }
          } else if (job.status === 'needs_attention' && job.attention !== null) {
            const attention = job.attention
            const step = job.steps.find((s) => s.id === attention.stepId)
            if (step === undefined || !isCloudKind(step.kind)) continue
            if (attention.type === 'task_lost' && step.handle !== null) startBackground(job, step, 'task_lost')
          } else if (job.status === 'cancelled') {
            releaseDeliveries(job)
          }
        } catch (error) {
          log.error(`Could not resume job ${id}`, error)
        }
      }
      for (const batchId of batches.keys()) {
        if (jobsOfBatch(batchId).some((j) => !isJobSettled(j.status))) syncBatch(batchId)
      }
      pump()
    },

    async stop() {
      if (stopping) return
      stopping = true
      wakeTimer?.abort()
      for (const execution of executions.values()) execution.controller.abort(new StopRequest('shutdown'))
      for (const bg of background.values()) bg.controller.abort()
      lifetime.abort()
      poller.dispose()
      // in-flight creation requests finish so that their handles are persisted
      const pending = [...executions.values()].map((e) => e.done).concat([...background.values()].map((b) => b.done))
      if (pending.length > 0) {
        const cap = new AbortController()
        await Promise.race([Promise.allSettled(pending), clock.sleep(SHUTDOWN_WAIT_MS, cap.signal).catch(() => undefined)])
        cap.abort()
      }
      for (const id of [...dirty]) {
        const job = jobs.get(id)
        dirty.delete(id)
        if (job === undefined) continue
        try {
          store.save(job)
        } catch (error) {
          log.error(`Could not persist job ${id} at shutdown`, error)
        }
      }
      hub.dispose()
    },

    async create(input) {
      load()
      assertNotStopping()
      const request: JobRequest = (input.kind === 'postprocess' || input.kind === 'deliver') && input.batch != null ? { ...input, batch: null } : input
      if (request.kind === 'generate' || request.kind === 'modelOp') await deps.preflight.assertSubmittable(request)
      await refreshStatus()
      const planned = planner.plan(request)
      const job = buildJob(request, planned)
      const state = newRunState(initialVersionOf(request))
      state.engine.presets = freezePresets(deps, request, iso(clock.now()))
      if (request.kind === 'postprocess' && request.complete != null) state.engine.completion = await freezeCompletion(deps.library, request.versionId, iso(clock.now()))
      deps.db.transaction(() => {
        store.insert(job, planned.steps)
        store.saveRunState(job.id, state)
      })
      register(job, planned, state)
      hub.job(job.id, true)
      pump()
      return clone(job)
    },

    async createBatch(request: BatchRequest) {
      load()
      assertNotStopping()
      const kind = request.items[0]?.kind
      if (kind === undefined) throw failure('validation', 'A batch needs at least one item', '批量任务至少需要一个条目', 'バッチには少なくとも 1 件の項目が必要です')
      if (request.items.some((item) => item.kind !== kind)) {
        throw failure('validation', 'A batch can only hold tasks of one kind', '同一批量中只能包含同一种任务', '1 つのバッチに入れられるのは、同じ種類のタスクだけです')
      }
      const batchId = deps.ids.next('bat')
      const items: BatchItemRequest[] = request.items.map((item, index) =>
        item.kind === 'generate' ? { ...item, batch: { batchId, index, styleLock: request.styleLock } } : { ...item, batch: { batchId, index } }
      )
      // all or nothing: one bad item rejects the batch before anything is created
      const each = async <T>(work: (item: BatchItemRequest) => T | Promise<T>): Promise<T[]> => {
        const results: T[] = []
        for (const [index, item] of items.entries()) {
          try {
            results.push(await work(item))
          } catch (thrown) {
            throw refusalOfItem(thrown, index)
          }
        }
        return results
      }
      await each((item) => (item.kind === 'generate' ? deps.preflight.assertSubmittable(item) : undefined))
      await refreshStatus()
      const planned = await each((item) => planner.plan(item))
      const created = items.map((item, i) => {
        const plan = planned[i]
        if (plan === undefined) throw failure('internal', 'The batch data is incomplete. Create the task again.', '批量任务数据不完整，请重新创建任务', 'バッチのデータが不完全です。タスクを作成し直してください。')
        const state = newRunState(initialVersionOf(item))
        state.engine.presets = freezePresets(deps, item, iso(clock.now()))
        return { job: buildJob(item, plan), plan, state }
      })
      for (const [index, entry] of created.entries()) {
        const item = items[index]
        if (item?.kind !== 'postprocess' || item.complete == null) continue
        try {
          entry.state.engine.completion = await freezeCompletion(deps.library, item.versionId, iso(clock.now()))
        } catch (thrown) {
          throw refusalOfItem(thrown, index)
        }
      }
      let estimated: number | null = null
      for (const { plan } of created) {
        if (plan.cost !== null) estimated = (estimated ?? 0) + plan.cost.amount
      }
      const summary: BatchSummary = {
        id: batchId,
        kind,
        name: request.name,
        styleLock: request.styleLock,
        total: created.length,
        counts: { ...ZERO_COUNTS, queued: created.length },
        estimatedCredits: estimated,
        actualCredits: null,
        budgetCapCredits: request.budgetCapCredits,
        held: 0,
        budgetStopped: false,
        createdAt: now()
      }
      deps.db.transaction(() => {
        store.insertBatch(summary)
        for (const { job, plan, state } of created) {
          store.insert(job, plan.steps)
          store.saveRunState(job.id, state)
        }
      })
      batches.set(batchId, summary)
      for (const { job, plan, state } of created) register(job, plan, state)
      hub.batch(summary)
      for (const { job } of created) hub.job(job.id, true)
      pump()
      return { batchId, jobIds: created.map((c) => c.job.id) }
    },

    snapshot(): JobSnapshot {
      load()
      const all = order.map((id) => jobs.get(id)).filter((j): j is Job => j !== undefined)
      const settled = all.filter((j) => isJobSettled(j.status))
      const dropped = new Set(settled.slice(0, Math.max(0, settled.length - SETTLED_LIMIT)).map((j) => j.id))
      const listed = all.filter((j) => !dropped.has(j.id)).reverse()
      return { seq: hub.seq(), jobs: listed.map(clone), batches: [...batches.values()].map((b) => structuredClone(b)) }
    },

    get(jobId) {
      load()
      const job = jobs.get(jobId) ?? store.get(jobId)
      if (job === null) throw failure('not_found', 'This task was not found', '找不到该任务', 'このタスクが見つかりません')
      return clone(job)
    },

    stopJob(jobId) {
      return control.run(jobId, async () => {
        const job = requireJob(jobId)
        await stopOne(job)
        return clone(jobs.get(jobId) ?? job)
      })
    },

    resume(jobId) {
      return control.run(jobId, async () => {
        const job = requireJob(jobId)
        assertNotStopping()
        if (job.status !== 'waiting_stopped') throw wrongStatus()
        agree(job, spendAhead(job).stepIds)
        await stopBackground(jobId)
        if (job.status === 'waiting_stopped') {
          const step = job.currentStep === null ? undefined : job.steps[job.currentStep]
          if (step !== undefined && step.status === 'waiting_stopped') step.status = 'running'
          job.status = 'running'
          touch(job, true)
          pump()
        }
        return clone(job)
      })
    },

    abandon(jobId) {
      return control.run(jobId, async () => {
        const job = requireJob(jobId)
        if (job.status !== 'waiting_stopped' && job.status !== 'needs_attention') {
          throw wrongStatus()
        }
        await stopBackground(jobId)
        if (job.status === 'waiting_stopped' || job.status === 'needs_attention') cancelJob(job)
        pump()
        return clone(job)
      })
    },

    retry(jobId, acks = null) {
      return control.run(jobId, async () => {
        load()
        recall(jobId)
        const job = requireJob(jobId)
        assertNotStopping()
        await retryOne(job, acks)
        pump()
        return clone(job)
      })
    },

    resolve(jobId, resolution) {
      return control.run(jobId, async () => {
        const job = requireJob(jobId)
        assertNotStopping()
        await resolveAttention(job, resolution)
        pump()
        return clone(jobs.get(jobId) ?? job)
      })
    },

    async removeJobs(jobIds, options = {}) {
      load()
      // null = every settled job, loaded or not
      const candidates = jobIds === null ? store.loadActive(Number.MAX_SAFE_INTEGER) : jobIds.map((id) => jobs.get(id) ?? store.get(id))
      // a working batch computes its budget and summary from its finished items
      const batchNeeds = (job: Job): boolean => job.batchId !== null && jobsOfBatch(job.batchId).some((j) => !isJobSettled(j.status))
      const current = (candidate: Job): Job | null => jobs.get(candidate.id) ?? store.get(candidate.id) ?? null
      // a failed job with an unsaved result stays unless the user confirmed its removal
      const unsaved = new Set<JobId>()
      const looked = new Map<JobId, Job['status']>()
      if (options.discardUnsaved !== true) {
        for (const candidate of candidates) {
          if (candidate === null || candidate === undefined || looked.has(candidate.id)) continue
          const live = current(candidate)
          if (live === null) continue
          looked.set(live.id, live.status)
          if (await holdsUnsavedResult(live)) unsaved.add(live.id)
        }
      }
      const removable: Job[] = []
      for (const candidate of candidates) {
        if (candidate === null || candidate === undefined) continue
        const live = current(candidate)
        if (live === null || (unsaved.has(live.id) && live.status === 'failed')) continue
        if (options.discardUnsaved !== true && live.status === 'failed' && looked.get(live.id) !== 'failed') continue
        if (isJobSettled(live.status) && !batchNeeds(live) && !removable.some((j) => j.id === live.id)) removable.push(live)
      }
      const kept = [...unsaved].filter((id) => !removable.some((j) => j.id === id))
      const ids = removable.map((j) => j.id)
      if (ids.length === 0) return { removed: [], unsaved: kept }
      store.remove(ids)
      const touched = new Set<BatchId>()
      for (const job of removable) {
        void removeTree(path.join(deps.jobFiles, job.id)).catch((e: unknown) => log.warn(`Could not remove the files of job ${job.id}`, e))
        forget(job.id)
        hub.removed(job.id)
        if (job.batchId !== null) touched.add(job.batchId)
      }
      const remaining = new Set(store.batches().map((b) => b.id))
      for (const batchId of touched) {
        if (!remaining.has(batchId)) {
          batches.delete(batchId)
          continue
        }
        const batch = batches.get(batchId)
        if (batch === undefined) continue
        // delta: settled siblings may be unloaded
        const counts = { ...batch.counts }
        for (const job of removable) {
          if (job.batchId === batchId) counts[job.status] = Math.max(0, counts[job.status] - 1)
        }
        const next = withLedgerCost({ ...batch, counts })
        batches.set(batchId, next)
        store.saveBatch(next)
        hub.batch(next)
      }
      return { removed: ids, unsaved: kept }
    },

    async stopBatch(batchId) {
      load()
      const batch = batches.get(batchId)
      if (batch === undefined) throw failure('not_found', 'This batch was not found', '找不到该批量任务', 'このバッチが見つかりません')
      // in a local run, work under way (a delivery the editor is importing) is left to finish
      const localRun = batchKindOf(batch) !== 'generate'
      syncBatch(batchId, { stopped: true })
      const waits: Array<Promise<unknown>> = []
      for (const job of jobsOfBatch(batchId)) {
        agreed.delete(job.id)
        if (job.status === 'queued') {
          if (!job.held) {
            job.held = true
            touch(job, true)
          }
          continue
        }
        if (job.status !== 'running') continue
        if (localRun && !hasBilledStepAhead(job)) continue
        if (holdIfUnsubmitted(job)) {
          const execution = executions.get(job.id)
          if (execution !== undefined) waits.push(execution.done)
          continue
        }
        waits.push(
          control.run(job.id, async () => {
            if (job.status !== 'running') return
            if (holdIfUnsubmitted(job)) {
              await executions.get(job.id)?.done
              return
            }
            batchStopping.add(job.id)
            try {
              await stopOne(job)
            } finally {
              batchStopping.delete(job.id)
            }
          })
        )
      }
      await Promise.allSettled(waits)
      syncBatch(batchId)
      pump()
    },

    async resumeBatch(batchId, budgetCapCredits) {
      load()
      assertNotStopping()
      if (!batches.has(batchId)) throw failure('not_found', 'This batch was not found', '找不到该批量任务', 'このバッチが見つかりません')
      syncBatch(batchId, { budgetCapCredits, budgetStopped: false, stopped: false })
      for (const job of jobsOfBatch(batchId)) {
        if (job.status === 'queued' && job.held) {
          job.held = false
          touch(job, true)
        }
      }
      enforceBudget(batchId)
      syncBatch(batchId)
      pump()
    },

    busy() {
      load()
      for (const job of jobs.values()) {
        if (job.status === 'running' || (job.status === 'queued' && !job.held)) return true
      }
      return false
    },

    moveProject(from, to) {
      load()
      for (const stored of store.loadActive(Number.MAX_SAFE_INTEGER)) {
        const job = jobs.get(stored.id) ?? stored
        const stage = deliverStageOf(job)
        if (stage === null || job.status === 'succeeded' || job.status === 'cancelled' || !sameProject(stage.projectPath, from)) continue
        stage.projectPath = to
        store.save(job)
        touch(job, false)
      }
    },

    imagesInUse() {
      load()
      const ids = new Set<ImageId>()
      for (const job of jobs.values()) {
        // failed jobs can be retried and still need their images
        if (job.status === 'succeeded' || job.status === 'cancelled') continue
        for (const imageId of imageIdsOfJobRequest(job.request)) ids.add(imageId)
      }
      return [...ids]
    },

    filesInUse() {
      load()
      const files = new Set<string>()
      for (const job of jobs.values()) {
        if (job.status === 'succeeded' || job.status === 'cancelled') continue
        if (job.request.kind === 'import' && job.request.filePath !== '') files.add(job.request.filePath)
      }
      return [...files]
    },

    onEvent(listener: (event: JobEvent) => void) {
      return hub.onEvent(listener)
    }
  }

  hub.onEvent((event) => {
    if (event.type === 'job' && isJobSettled(event.job.status)) trimSettled()
  })

  return engine
}
