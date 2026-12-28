// Runner of the provider-task steps: submission journal, poll loop, multi-stage advance, reconciliation, lost tasks.
// The journal and `pendingSubmitAt` are written before a billed POST. Storing the handle clears `pendingSubmitAt`, a
// run that finds it set reconciles first.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, abortError, appError, failure, toAppError } from '@shared/common'
import type { AppError } from '@shared/common'
import type { JobNotice, JobStep } from '@shared/domain/job'
import { isGenerateRequest, keptStageOf } from '@shared/domain/provider'
import type { Model3dProviderCatalog, ResolvedCloudRequest, SubmitCandidate, TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import { saveRigCheck } from '../../providers/model3d/shared/rigCheck'
import type { Model3dProvider, ProviderAccount, ReconcileOutcome } from '../../providers/model3d/types'
import { isAbort, iso, msOf, stepKey, stopReasonOf, throwIfAborted } from '../model'
import type { StepContext, StepOutcome, StepRunner } from '../types'
import { jobProviderContext } from './shared'
import type { RunnerDeps } from './shared'
import { removeTree } from '@main/fsRemove'

const STAGE_FILES_TIMEOUT_MS = 90_000

/** the first plus re-sends after `not_created` */
const MAX_CREATIONS_PER_RUN = 3
const RECONCILE_ATTEMPTS = 3
const RECONCILE_RETRY_MS = 2_000
const POLL_ERROR_MAX_MS = 30_000
const LOST_POLL_MS = 15_000

type Creation = 'created' | 'pending' | StepOutcome

function chainedTaskOf(request: ResolvedCloudRequest): TaskHandle | null {
  if (isGenerateRequest(request)) return null
  return request.source.kind === 'task' ? request.source.handle : null
}

/**
 * The refusal says the source task is gone: not found, expired, or upstream did not succeed. Tripo 2006 is
 * documented as "invalid source task or expired task output", Tripo 1004 counts when it names the task.
 */
function sourceTaskRefused(error: AppError): boolean {
  if (error.kind === 'not_found' || error.kind === 'expired') return true
  const code = error.provider?.code ?? null
  if (code === '2001' || code === '2005' || code === '2006' || code === '2007') return true
  return code === '1004' && /task/i.test(error.provider?.message ?? '')
}

/** An uploaded input file is gone (Tripo 2019, or 1004 naming a file or token): the next submit uploads it again. */
function uploadRefused(error: AppError): boolean {
  const code = error.provider?.code ?? null
  const message = error.provider?.message ?? ''
  return code === '2019' || (code === '1004' && /file|token/i.test(message) && !/task/i.test(message))
}

/** Relaxes the provider's interval as the task gets older. */
function pollCadence(intervalMs: number, ageMs: number): number {
  if (ageMs < 60_000) return intervalMs
  if (ageMs < 300_000) return Math.round(intervalMs * 1.5)
  return Math.round(intervalMs * 2.5)
}

/**
 * `persist`: the handle, the task status or the credits changed. Credits of a running task are what it consumed so
 * far, those of an ended task are the settlement (null = unknown).
 */
export function snapshotPatch(step: JobStep, snapshot: TaskSnapshot): { patch: Partial<JobStep>; persist: boolean } {
  const ended = snapshot.status === 'succeeded' || snapshot.status === 'failed' || snapshot.status === 'cancelled'
  const reported = ended || snapshot.creditsUsed !== null || snapshot.creditsPartial === true
  const actual = reported ? snapshot.creditsUsed : step.cost.actual
  const partial = reported ? snapshot.creditsPartial === true : step.cost.partial === true
  const cost: JobStep['cost'] = partial ? { estimated: step.cost.estimated, actual, partial: true } : { estimated: step.cost.estimated, actual }
  const persist =
    step.taskStatus !== snapshot.status ||
    JSON.stringify(step.handle) !== JSON.stringify(snapshot.handle) ||
    actual !== step.cost.actual ||
    partial !== (step.cost.partial === true)
  return {
    persist,
    patch: {
      handle: snapshot.handle,
      taskStatus: snapshot.status,
      progress: snapshot.status === 'succeeded' ? 100 : snapshot.progress,
      progressEstimated: snapshot.progressEstimated,
      stage: snapshot.stage ?? (snapshot.status === 'queued' ? 'queued' : null),
      queuePosition: snapshot.queuePosition,
      cost
    }
  }
}

export function taskFailure(snapshot: TaskSnapshot): AppError {
  if (snapshot.error !== null) return snapshot.error
  return snapshot.status === 'cancelled'
    ? appError('provider', 'The provider canceled the task', { messageZh: '任务已被服务商取消', messageJa: 'タスクはプロバイダーによってキャンセルされました', retryable: false })
    : appError('provider', 'The provider reported the task as failed', { messageZh: '云端任务失败', messageJa: 'クラウドタスクが失敗しました', retryable: false })
}

export function createCloudRunner(deps: RunnerDeps): StepRunner {
  const waitBase = (ctx: StepContext): number => {
    const { job, step } = ctx
    const now = deps.clock.now()
    const created = msOf(deps.store.journal(job.id, step.id)?.submittedAt ?? step.submittedAt ?? step.startedAt, now)
    const keptWaiting = msOf(ctx.state.engine.waitFrom[step.id], 0)
    return Math.max(created, keptWaiting)
  }

  const clearPending = (ctx: StepContext): void => {
    ctx.report.update({ pendingSubmitAt: null })
    ctx.report.flush()
  }

  const indeterminate = (ctx: StepContext, candidates: SubmitCandidate[], accountChanged = false): StepOutcome => ({
    status: 'needs_attention',
    attention: { type: 'submit_indeterminate', stepId: ctx.step.id, candidates, ...(accountChanged ? { accountChanged: true } : {}) }
  })

  const accountNow = async (ctx: StepContext, adapter: Model3dProvider, request: ResolvedCloudRequest, current: TaskHandle | null): Promise<ProviderAccount | null> => {
    const accountOf = adapter.accountOf?.bind(adapter)
    if (accountOf === undefined) return null
    try {
      return await accountOf(request, current, jobProviderContext(deps.providers, ctx.job, adapter.id, deps.lifetime))
    } catch (thrown) {
      if (isAbort(thrown)) throw thrown
      return null
    }
  }

  const balanceOrNull = async (ctx: StepContext, adapter: Model3dProvider, region: string | null): Promise<number | null> => {
    try {
      const base = jobProviderContext(deps.providers, ctx.job, adapter.id, deps.lifetime)
      const pinned = region !== null && adapter.catalog().regions.some((r) => r.id === region) ? { ...base, settings: { ...base.settings, region } } : base
      const balance = await adapter.balance(pinned)
      return balance?.available ?? null
    } catch {
      return null
    }
  }

  const creationFailed = async (ctx: StepContext, adapter: Model3dProvider, thrown: unknown, account: ProviderAccount | null): Promise<Creation> => {
    const abort = isAbort(thrown)
    if (abort && ctx.signal.aborted) {
      // the adapter aborts only before it writes the request: nothing was created
      clearPending(ctx)
      throw thrown
    }
    // an abort without a stop (an internal timeout) may have come after the request left
    if (!abort && thrown instanceof AppFailure && thrown.error.kind !== 'submit_indeterminate') {
      clearPending(ctx)
      if (thrown.error.kind === 'insufficient_credits') {
        // each Tripo region is an account of its own
        const region = account?.region ?? null
        return {
          status: 'needs_attention',
          attention: {
            type: 'insufficient_credits',
            stepId: ctx.step.id,
            needed: ctx.step.cost.ahead ?? ctx.step.cost.estimated,
            available: await balanceOrNull(ctx, adapter, region),
            provider: adapter.id,
            region
          }
        }
      }
      throw thrown
    }
    ctx.log.warn('Task creation ended with an unknown outcome', toAppError(thrown))
    if (stopReasonOf(ctx.signal) === 'shutdown') throw abortError()
    return 'pending'
  }

  /** One billed creation request. `current`: the finished stage for an `advance`, null for `submit`. */
  const create = async (
    ctx: StepContext,
    adapter: Model3dProvider,
    request: ResolvedCloudRequest,
    current: TaskHandle | null
  ): Promise<Creation> => {
    const { job, step } = ctx
    const advance = adapter.advance?.bind(adapter)
    if (current !== null && advance === undefined) {
      throw failure('internal', 'This task cannot continue to its next stage', '该任务无法继续下一阶段', 'このタスクは次の段階に進めません')
    }
    // a rate limit pauses all submissions to the provider, later stages too
    const pause = deps.creationDelay(adapter.id)
    if (pause > 0) await deps.clock.sleep(pause, ctx.signal)
    // journaled with the request: reconciliation has to look at the same account
    const account = await accountNow(ctx, adapter, request, current)
    throwIfAborted(ctx.signal)
    // stopped batch: nothing new is ordered until 继续批量, except steps the user continued
    if (deps.billingHeld(job, step)) {
      ctx.log.info(`Batch stopped: the billed ${current === null ? 'creation' : `next stage of task ${current.taskId}`} waits for the user`)
      return { status: 'held' }
    }
    const at = iso(deps.clock.now())
    const accountId = account?.id ?? null
    deps.tx(() => {
      deps.store.saveJournal(job.id, step.id, { request, region: current?.region ?? account?.region ?? null, submittedAt: at, account: accountId })
      ctx.report.update(
        current === null
          ? { pendingSubmitAt: at, submittedAt: step.submittedAt ?? at, stage: 'submitting', progress: null }
          : { pendingSubmitAt: at }
      )
      ctx.report.flush()
    })

    let handle: TaskHandle
    try {
      const providerCtx = jobProviderContext(deps.providers, job, adapter.id, ctx.signal)
      handle = current === null || advance === undefined ? await adapter.submit(request, providerCtx) : await advance(current, request, providerCtx)
    } catch (thrown) {
      return creationFailed(ctx, adapter, thrown, account)
    }

    deps.tx(() => {
      ctx.report.update({ handle, pendingSubmitAt: null, taskStatus: null, cost: { estimated: step.cost.estimated, actual: null } })
      ctx.report.flush()
      deps.store.saveJournal(job.id, step.id, { request, region: handle.region, submittedAt: at, account: accountId })
    })
    deps.accepted(adapter.id)
    return 'created'
  }

  const reconcile = async (ctx: StepContext, adapter: Model3dProvider): Promise<'not_created' | StepOutcome> => {
    const { job, step } = ctx
    const pendingAt = step.pendingSubmitAt
    if (pendingAt === null) return 'not_created'
    if (stopReasonOf(ctx.signal) === 'shutdown') throw abortError()
    const journal = deps.store.journal(job.id, step.id)
    const reconcileFn = adapter.reconcile?.bind(adapter)
    if (journal === null || reconcileFn === undefined) return indeterminate(ctx, [])
    // another account does not list this task; older journals name no account
    const accountChanged = adapter.accountOf !== undefined && (journal.account == null || (await accountNow(ctx, adapter, journal.request, step.handle))?.id !== journal.account)
    ctx.report.update({ stage: 'reconciling' })

    let outcome: ReconcileOutcome
    let delay = RECONCILE_RETRY_MS
    for (let attempt = 1; ; attempt++) {
      try {
        outcome = await reconcileFn(journal.request, pendingAt, deps.store.ownedTaskIds(), step.handle, jobProviderContext(deps.providers, job, adapter.id, deps.lifetime))
        break
      } catch (thrown) {
        if (isAbort(thrown)) throw thrown
        if (attempt >= RECONCILE_ATTEMPTS || !toAppError(thrown).retryable) {
          ctx.log.warn('Reconciling a task creation failed, waiting for the user', toAppError(thrown))
          return indeterminate(ctx, [], accountChanged)
        }
        await deps.clock.sleep(delay, deps.lifetime)
        delay *= 2
      }
    }

    switch (outcome.result) {
      case 'not_created':
        if (accountChanged && outcome.free !== true) {
          ctx.log.warn('Reconcile found no task on another account, waiting for the user')
          return indeterminate(ctx, [], true)
        }
        clearPending(ctx)
        return 'not_created'
      case 'ambiguous':
        return indeterminate(ctx, outcome.candidates, accountChanged)
      case 'unsupported':
        return indeterminate(ctx, [], accountChanged)
    }
  }

  /** Keeps an earlier stage's files (a text motion's clip) in the job folder before the next stage is journaled. */
  const keepStageFiles = async (ctx: StepContext, adapter: Model3dProvider, handle: TaskHandle): Promise<void> => {
    const fetchFiles = adapter.stageFiles?.bind(adapter)
    if (fetchFiles === undefined) return
    const records = ctx.state.engine.stageFiles
    const known = records[ctx.step.id]
    if (known !== undefined && known.status === 'saved' && known.taskId === handle.taskId) return
    const at = iso(deps.clock.now())
    const dir = path.join(deps.jobFiles, ctx.job.id, ctx.step.id)
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(STAGE_FILES_TIMEOUT_MS)])
    try {
      await removeTree(dir)
      await mkdir(dir, { recursive: true })
      const kept = await fetchFiles(handle, dir, jobProviderContext(deps.providers, ctx.job, adapter.id, signal))
      if (kept === null) return
      records[ctx.step.id] = {
        taskId: kept.taskId,
        status: 'saved',
        files: kept.files.map((f) => ({ name: path.basename(f.path), bytes: f.bytes, sha256: f.sha256, format: f.format, label: f.label })),
        error: null,
        at
      }
      ctx.log.info('Saved the files of the finished stage', { taskId: kept.taskId, files: kept.files.length })
    } catch (thrown) {
      if (ctx.signal.aborted) throw thrown
      const error = toAppError(thrown)
      records[ctx.step.id] = { taskId: error.provider?.requestId ?? handle.taskId, status: 'pending', files: [], error: error.message, at }
      ctx.log.warn('Could not save the files of the finished stage', error)
    }
    ctx.saveState()
  }

  /** The rig panel reads the free pre-check of a rig job as well. */
  const keepRigCheck = async (ctx: StepContext, adapter: Model3dProvider, snapshot: TaskSnapshot): Promise<void> => {
    const { riggable, rigType } = snapshot.info
    if (typeof riggable !== 'boolean') return
    const request = deps.store.journal(ctx.job.id, ctx.step.id)?.request
    if (request?.op !== 'rig') return
    await saveRigCheck(jobProviderContext(deps.providers, ctx.job, adapter.id, ctx.signal), request.source, riggable ? 'pass' : 'fail', typeof rigType === 'string' ? rigType : null)
  }

  const lost = (ctx: StepContext, reason: 'missed' | 'unknown' | 'no_output' | 'timeout'): StepOutcome => ({
    status: 'needs_attention',
    attention: { type: 'task_lost', stepId: ctx.step.id, taskId: ctx.step.handle?.taskId ?? '', reason }
  })

  /** Next stage refused: a finished stage that is usable alone (Meshy's preview) becomes the step's result. */
  const keepFinishedStage = (ctx: StepContext, adapter: Model3dProvider, handle: TaskHandle, thrown: unknown): boolean => {
    if (isAbort(thrown) || !(thrown instanceof AppFailure)) return false
    const error = thrown.error
    // a rejected key or an empty balance is the user's to fix, and the next stage can follow
    if (error.retryable || error.kind === 'cancelled' || error.kind === 'submit_indeterminate' || error.kind === 'insufficient_credits' || error.kind === 'auth') return false
    const kept = adapter.keepStage?.(handle, error) ?? null
    if (kept === null) return false
    ctx.report.update({ handle: kept, stage: null })
    ctx.report.flush()
    ctx.log.warn(`Next stage of task ${handle.taskId} refused, keeping the finished stage`, error)
    return true
  }

  const keptNotice = (ctx: StepContext, snapshot: TaskSnapshot): JobNotice | null => {
    const kept = keptStageOf(snapshot.info)
    if (kept === null) return null
    return { type: 'stage_kept', stepId: ctx.step.id, taskId: kept.taskId, error: kept.reason as unknown as AppError, at: iso(deps.clock.now()) }
  }

  /** `again`: an `advance` ended indeterminate. `budget.left`: creation requests this run may still send. */
  const pollLoop = async (
    ctx: StepContext,
    adapter: Model3dProvider,
    catalog: Model3dProviderCatalog,
    firstDelayMs: number,
    budget: { left: number }
  ): Promise<StepOutcome | 'again'> => {
    const { job, step } = ctx
    let delay = firstDelayMs
    let errorDelay = 0
    let base = waitBase(ctx)
    for (;;) {
      throwIfAborted(ctx.signal)
      const handle = step.handle
      if (handle === null) throw failure('internal', 'The cloud task information is missing, so this step cannot continue. Check the provider console before generating again.', '缺少云端任务的信息，无法继续。请先在服务商控制台核对，再决定是否重新生成。', 'クラウドタスクの情報がないため、続行できません。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。')
      const deadline = base + catalog.taskTimeoutSec * 1000

      let snapshot: TaskSnapshot
      try {
        snapshot = await deps.poller.request(adapter.id, handle, delay, ctx.signal)
      } catch (thrown) {
        if (isAbort(thrown)) throw thrown
        const error = toAppError(thrown)
        // key removed or similar: the handle stays and `retry` polls again
        if (!error.retryable) throw thrown
        if (deps.clock.now() >= deadline) return lost(ctx, 'timeout')
        errorDelay = errorDelay === 0 ? catalog.pollIntervalMs : Math.min(POLL_ERROR_MAX_MS, errorDelay * 2)
        delay = error.retryAfterMs ?? errorDelay
        ctx.log.warn(`Polling ${adapter.id} failed, next attempt in ${delay} ms`, error)
        continue
      }
      errorDelay = 0

      const { patch, persist } = snapshotPatch(step, snapshot)
      ctx.report.update(patch)
      if (persist) ctx.report.flush()

      await keepRigCheck(ctx, adapter, snapshot)

      if (snapshot.needsAdvance) {
        throwIfAborted(ctx.signal)
        await keepStageFiles(ctx, adapter, snapshot.handle)
        throwIfAborted(ctx.signal)
        if (budget.left <= 0) {
          throw failure('provider', 'The provider did not confirm the task creation after several attempts. Try again later.', '服务商多次未确认任务创建结果，请稍后重试', 'タスクの作成結果をプロバイダーから確認できませんでした。しばらくしてから再試行してください。', {
            retryable: true
          })
        }
        budget.left -= 1
        const request = deps.store.journal(job.id, step.id)?.request
        if (request === undefined) throw failure('internal', 'The cloud task information is missing, so this step cannot continue. Check the provider console before generating again.', '缺少云端任务的信息，无法继续。请先在服务商控制台核对，再决定是否重新生成。', 'クラウドタスクの情報がないため、続行できません。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。')
        let created: Creation
        try {
          created = await create(ctx, adapter, request, snapshot.handle)
        } catch (thrown) {
          if (!keepFinishedStage(ctx, adapter, snapshot.handle, thrown)) throw thrown
          delay = 0
          continue
        }
        if (created === 'pending') return 'again'
        if (created !== 'created') return created
        base = waitBase(ctx)
        delay = catalog.pollIntervalMs
        continue
      }

      const now = deps.clock.now()
      switch (snapshot.status) {
        case 'succeeded':
          deps.snapshots.put(stepKey(job.id, step.id), snapshot)
          ctx.report.update({ stage: null, queuePosition: null })
          ctx.report.flush()
          {
            const notice = keptNotice(ctx, snapshot)
            return { status: 'succeeded', outputVersionId: null, ...(notice === null ? {} : { notices: [notice] }) }
          }
        case 'failed':
        case 'cancelled':
          throw new AppFailure(taskFailure(snapshot))
        case 'lost':
          // after "keep waiting": wait out the deadline
          if (ctx.state.engine.waitFrom[step.id] === undefined || now >= deadline) {
            return lost(ctx, now >= deadline ? 'timeout' : (snapshot.lostReason ?? 'missed'))
          }
          delay = LOST_POLL_MS
          continue
        case 'queued':
        case 'running':
          if (now >= deadline) return lost(ctx, 'timeout')
          delay = snapshot.nextPollMs ?? pollCadence(catalog.pollIntervalMs, now - base)
      }
    }
  }

  return {
    kinds: ['generate', 'texture', 'remesh', 'rig', 'animate', 'convert', 'segment'],

    async run(ctx) {
      const planned = ctx.plan.cloud?.request
      if (planned === undefined) throw failure('internal', 'The task data is incomplete. Create the task again.', '任务数据不完整，请重新创建任务', 'タスクのデータが不完全です。タスクを作成し直してください。')
      const adapter = deps.providers.model3d(planned.provider)
      const catalog = adapter.catalog()
      const budget = { left: MAX_CREATIONS_PER_RUN }
      let firstDelay = 0
      let uploadedAgain = false

      for (;;) {
        if (ctx.step.pendingSubmitAt !== null) {
          const reconciled = await reconcile(ctx, adapter)
          if (reconciled !== 'not_created') return reconciled
          firstDelay = 0
        }
        throwIfAborted(ctx.signal)

        if (ctx.step.handle === null) {
          if (budget.left <= 0) {
            throw failure('provider', 'The provider did not confirm the task creation after several attempts. Try again later.', '服务商多次未确认任务创建结果，请稍后重试', 'タスクの作成結果をプロバイダーから確認できませんでした。しばらくしてから再試行してください。', {
              retryable: true
            })
          }
          budget.left -= 1
          ctx.report.update({ stage: 'preparing' })
          const resolved = await deps.inputs.resolve(ctx, planned)
          const validation = adapter.validate(resolved, deps.inputs.upstreamFacts(ctx, planned))
          if (!validation.ok) {
            const issue = validation.issues.find((i) => i.severity === 'block')
            throw failure(
              'validation',
              issue?.message.en ?? 'The parameters do not meet the provider’s rules and cannot be submitted',
              issue?.message.zh ?? '参数不符合服务商规则，无法提交',
              issue?.message.ja ?? 'パラメーターがプロバイダーの規則に合っていないため、送信できません'
            )
          }
          throwIfAborted(ctx.signal)
          let created: Creation
          try {
            created = await create(ctx, adapter, validation.request, null)
          } catch (thrown) {
            if (!uploadedAgain && thrown instanceof AppFailure && uploadRefused(thrown.error)) {
              uploadedAgain = true
              ctx.log.warn(`${adapter.id} refused an uploaded file, uploading it again`, thrown.error)
              continue
            }
            // the source task is gone: upload the version's own file when the provider takes uploads
            const chained = chainedTaskOf(validation.request)
            const fromVersion = 'source' in planned && planned.source.kind === 'version'
            if (chained === null || !fromVersion || isAbort(thrown) || !(thrown instanceof AppFailure) || !sourceTaskRefused(thrown.error)) throw thrown
            if (await deps.inputs.uploadInstead(ctx, planned)) {
              ctx.log.warn(`${adapter.id} refused task ${chained.taskId} as the source, uploading the file of the version`, thrown.error)
              continue
            }
            throw failure(
              'expired',
              `${catalog.label.en} task ${chained.taskId} has expired, or belongs to another key or region. Run the previous step again first (rigging, for example), then this one.`,
              `${catalog.label.zh} 的任务 ${chained.taskId} 已失效，或不属于当前的密钥和区域。请先重新执行上一步（例如绑骨），再执行此步骤。`,
              `${catalog.label.ja} のタスク ${chained.taskId} は期限切れか、現在の API キーとリージョンのものではありません。先に前のステップ（リギングなど）をやり直してから、このステップを実行してください。`,
              { retryable: false, provider: thrown.error.provider, details: { taskId: chained.taskId } }
            )
          }
          if (created === 'pending') continue
          if (created !== 'created') return created
          firstDelay = catalog.pollIntervalMs
        }

        const outcome = await pollLoop(ctx, adapter, catalog, firstDelay, budget)
        if (outcome !== 'again') return outcome
      }
    }
  }
}
