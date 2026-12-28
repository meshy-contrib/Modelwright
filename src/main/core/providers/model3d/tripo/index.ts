// Tripo adapter for OpenAPI V3 (V2 was shut down on 2026-11-01).

import { AppFailure, appError, failure, isRecord, messageOf } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'
import { RIG_TYPES } from '@shared/domain/provider'
import type {
  Balance,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  Model3dProviderCatalog,
  ParamValidation,
  ProviderInputRef,
  ProviderOutput,
  ResolvedCloudRequest,
  RigType,
  TaskHandle,
  TaskSnapshot,
  UpstreamFacts,
  RigCheckAnswer,
  ResolvedModelInput
} from '@shared/domain/provider'
import type { SecretSlot, SecretTestResult } from '@shared/domain/settings'
import { isAbortError } from '../../../../net/errors'
import type { TransferProgress } from '../../../../net/types'
import { keyTestResult, unreachableMessage } from '../../keyTest'
import type { CancelOutcome, LocalInputFile, Model3dProvider, ProviderAccount, ProviderContext, ReconcileOutcome } from '../types'
import { collectOutputs } from '../shared/collect'
import { throwIfAborted } from '../shared/errors'
import { withoutUrlQueries, writeTaskRecord } from '../shared/files'
import { RIG_PLAN, buildRigRequest, buildWireRequest, modelRef, rigModelOf } from './body'
import type { WireRequest } from './body'
import { POOL_ANIMATION, POOL_GEN_H, POOL_GEN_P, POOL_MESH, POOL_PROCESSING, findModel, tripoCatalog } from './catalog'
import { TRIPO_CUSTOM_ADDRESS, TRIPO_NAME, TRIPO_REGION_NAME, apiCreate, apiRead, isShapeFailure, overrideBase, probeRegions, rememberRegion, resolveEndpoint, slotRegion } from './client'
import type { TripoEndpoint } from './client'
import { estimateTripoCost } from './cost'
import { reconcileTripo } from './reconcile'
import { validateTripoRequest } from './rules'
import { STAGE_RIG, STAGE_RIG_CHECK, isoOrNull, newHandle, outputsOf, snapshotFromTask, unseenSnapshot } from './task'
import type { HandleState } from './task'
import { createUploadGate, forgetUploads, prepareTripoInput, replaceDeadTokens, withRecordedReplacements } from './upload'
import {
  PRESIGN_THRESHOLD_BYTES,
  TRIPO_ENDPOINTS,
  TRIPO_REGION_IDS,
  balanceSchema,
  isPSeries,
  isTripoRegionId,
  taskListSchema,
  taskSchema,
  tasksFromList
} from './wire'
import type { TripoTask } from './wire'

const RIG_CHECK_POLL_MS = 2_000
const RIG_CHECK_POLLS = 90
const RIG_CHECK_ENDED = new Set(['failed', 'cancelled', 'banned', 'expired', 'unknown'])

export interface TripoProviderOptions {
  createTimeoutMs?: number
  presignThresholdBytes?: number
}

const CREATE_TIMEOUT_MS = 60_000
const TYPICAL_RIG_SEC = 30
const TYPICAL_ANIMATION_SEC = 5

function referencedRegions(request: ResolvedCloudRequest): string[] {
  const regions: string[] = []
  const visit = (input: { kind: string; handle?: TaskHandle } | null | undefined): void => {
    if (input && input.kind === 'task' && input.handle?.region) regions.push(input.handle.region)
  }
  switch (request.op) {
    case 'text_to_3d':
      break
    case 'image_to_3d':
      visit(request.image)
      break
    case 'multiview_to_3d':
      Object.values(request.views).forEach(visit)
      break
    default:
      visit(request.source)
  }
  return regions
}

function stateFor(request: ResolvedCloudRequest, wire: WireRequest, ep: TripoEndpoint, nowMs: number): HandleState {
  const state: HandleState = { taskType: wire.taskType, startedAt: nowMs, keyFp: ep.keyFp, stage: null, typicalSec: null }
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d': {
      const model = findModel(request.params.model)
      const textured = wire.body['texture'] === true
      state.typicalSec = model ? (textured ? model.typicalSeconds.textured : model.typicalSeconds.untextured) : null
      if (wire.body['quad'] === true) state.quad = true
      break
    }
    case 'remesh':
      if (request.topology === 'quad') state.quad = true
      break
    case 'convert':
      if (request.quad) state.quad = true
      break
    case 'rig':
      state.rigModel = rigModelOf(request, request.rigType === 'auto' ? null : request.rigType)
      state.rigPlan = RIG_PLAN
      state.skeleton = request.skeleton
      state.stage = STAGE_RIG_CHECK
      if (request.rigType !== 'auto') state.requestedRigType = request.rigType
      break
    case 'animate': {
      const animations = [...new Set(request.animations)]
      state.animations = animations
      state.typicalSec = TYPICAL_ANIMATION_SEC * Math.max(1, animations.length)
      break
    }
    default:
      break
  }
  return state
}

export function createTripoProvider(options: TripoProviderOptions = {}): Model3dProvider {
  const createTimeoutMs = options.createTimeoutMs ?? CREATE_TIMEOUT_MS
  const presignThresholdBytes = options.presignThresholdBytes ?? PRESIGN_THRESHOLD_BYTES
  const uploadGate = createUploadGate()

  /** A dead upload token (2019, or 1004 naming a file) is dropped from the cache, the next submit uploads again. */
  async function createTask(ctx: ProviderContext, ep: TripoEndpoint, wire: WireRequest, request: ResolvedCloudRequest): Promise<string> {
    try {
      return await apiCreate(ctx, ep, wire.path, wire.body, createTimeoutMs)
    } catch (thrown) {
      if (thrown instanceof AppFailure) {
        const code = thrown.error.provider?.code
        const namesFile = /file|token/i.test(thrown.error.provider?.message ?? '')
        if (code === '2019' || (code === '1004' && namesFile)) {
          await forgetUploads(ctx, ep, request).catch(() => undefined)
        }
      }
      throw thrown
    }
  }

  function checked(request: ResolvedCloudRequest): ResolvedCloudRequest {
    const validation = validateTripoRequest(request)
    const blocker = validation.issues.find((i) => i.severity === 'block')
    if (blocker) {
      throw new AppFailure(
        appError('validation', blocker.message.en, { messageZh: blocker.message.zh, messageJa: blocker.message.ja, details: { code: blocker.code, path: blocker.path } })
      )
    }
    return validation.request
  }

  async function readTask(ctx: ProviderContext, ep: TripoEndpoint, taskId: string): Promise<TripoTask> {
    const { data } = await apiRead(ctx, ep, { method: 'GET', path: `/tasks/${encodeURIComponent(taskId)}`, schema: taskSchema, attempts: 3 })
    return data
  }

  const provider: Model3dProvider = {
    id: 'tripo',

    catalog(): Model3dProviderCatalog {
      return tripoCatalog()
    },

    validate<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
      return validateTripoRequest(request, upstream)
    },

    estimateCost(requests: readonly CloudRequest[]): CostEstimate {
      return estimateTripoCost(requests)
    },

    poolOf(request: CloudRequest): string {
      switch (request.op) {
        case 'text_to_3d':
        case 'image_to_3d':
        case 'multiview_to_3d':
          return isPSeries(request.params.model) ? POOL_GEN_P : POOL_GEN_H
        case 'texture':
        case 'convert':
          return POOL_PROCESSING
        case 'remesh':
        case 'segment':
          return POOL_MESH
        case 'rig':
        case 'animate':
          return POOL_ANIMATION
      }
    },

    async prepareInput(file: LocalInputFile, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef> {
      throwIfAborted(ctx.signal)
      const ep = await resolveEndpoint(ctx)
      return prepareTripoInput(file, ctx, ep, uploadGate, presignThresholdBytes, onProgress)
    },

    async submit(request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      throwIfAborted(ctx.signal)
      let wire = buildWireRequest(request)
      const ep = await resolveEndpoint(ctx, referencedRegions(request)[0] ?? null, true)
      const ready = await replaceDeadTokens(request, ctx, ep, (file) => prepareTripoInput(file, ctx, ep, uploadGate, presignThresholdBytes))
      if (ready !== request) wire = buildWireRequest(ready)
      for (const region of referencedRegions(ready)) {
        if (isTripoRegionId(region) && isTripoRegionId(ep.region) && region !== ep.region) {
          throw failure('validation', 'The source task belongs to the other Tripo region, so this key cannot use it', '源任务属于另一个 Tripo 区域，当前密钥无法使用', '元のタスクは Tripo の別のリージョンのものです。現在の API キーでは使えません')
        }
      }
      const taskId = await createTask(ctx, ep, wire, ready)
      ctx.log.info('tripo task created', { op: ready.op, type: wire.taskType, taskId, region: ep.region })
      return newHandle(ready.op, taskId, ep.region, stateFor(ready, wire, ep, ctx.clock.now()))
    },

    async advance(handle: TaskHandle, request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      throwIfAborted(ctx.signal)
      if (request.op !== 'rig' || handle.op !== 'rig' || handle.data['stage'] !== STAGE_RIG_CHECK) {
        throw failure('validation', 'Only a finished Tripo rig pre-check can be advanced', '只有已完成的 Tripo 绑骨预检可以进入下一阶段', '次の段階に進めるのは、完了した Tripo のリギング事前チェックだけです')
      }
      const ep = await resolveEndpoint(ctx, handle.region)
      // set by the poll that finished the pre-check
      const detected = handle.data['rigType'] as RigType
      const type = request.rigType === 'auto' ? detected : request.rigType
      // pre-checks from before v3.0 keep v1.0 for bipeds
      const legacy = handle.data['rigPlan'] !== RIG_PLAN
      const model = rigModelOf(request, type, legacy)
      if (request.model !== null && request.model !== model) {
        ctx.log.info('tripo rig model follows the rig type', { requested: request.model, model, rigType: type })
      }
      const ready = (await replaceDeadTokens(request, ctx, ep, (file) => prepareTripoInput(file, ctx, ep, uploadGate, presignThresholdBytes))) as typeof request
      const wire = buildRigRequest(ready, type, model)
      const taskId = await createTask(ctx, ep, wire, ready)
      ctx.log.info('tripo rig task created', { taskId, checkTaskId: handle.taskId, rigType: type, region: ep.region })
      return newHandle('rig', taskId, ep.region, {
        taskType: wire.taskType,
        startedAt: ctx.clock.now(),
        keyFp: ep.keyFp,
        stage: STAGE_RIG,
        typicalSec: TYPICAL_RIG_SEC,
        rigModel: model,
        rigPlan: legacy ? undefined : RIG_PLAN,
        rigType: type,
        skeleton: request.skeleton,
        checkTaskId: handle.taskId
      })
    },

    // the pre-check is free
    creditsAhead(handle: TaskHandle, request: CloudRequest): number {
      return handle.data['stage'] === STAGE_RIG_CHECK ? estimateTripoCost([request]).amount : 0
    },

    async poll(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot> {
      const [snapshot] = await pollMany([handle], ctx)
      return snapshot as TaskSnapshot
    },

    pollMany,

    async collect(snapshot: TaskSnapshot, destDir: string, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<CollectedFile[]> {
      const handle = snapshot.handle
      const ep = await resolveEndpoint(ctx, handle.region)

      // signed URLs can expire after 60 s, reading the task again gives fresh ones
      const fresh = async (): Promise<{ task: TripoTask; outputs: ProviderOutput[] }> => {
        const task = await readTask(ctx, ep, handle.taskId)
        return { task, outputs: outputsOf(handle, task.output ?? {}) }
      }
      let task: TripoTask | null = null
      let outputs = snapshot.outputs
      try {
        const latest = await fresh()
        task = latest.task
        if (latest.outputs.length > 0) outputs = latest.outputs
      } catch (thrown) {
        if (isAbortError(thrown)) throw thrown
        ctx.log.warn('tripo re-read before download failed, using the snapshot URLs', { taskId: handle.taskId, error: messageOf(thrown) })
      }

      const collected = await collectOutputs({
        snapshot: { ...snapshot, outputs },
        destDir,
        ctx,
        refresh: async () => (await fresh()).outputs,
        names: 'role',
        spareModels: ['pbr_model', 'base_model'],
        progress: 'main',
        onProgress
      })

      const echo = withoutUrlQueries(JSON.parse(JSON.stringify(task?.input ?? null)) as JsonValue)
      await writeTaskRecord(
        destDir,
        snapshot,
        collected,
        {
          taskType: task?.type ?? (typeof handle.data['taskType'] === 'string' ? handle.data['taskType'] : null),
          creditsUsed: (typeof task?.credits_consumed === 'number' ? task.credits_consumed : null) ?? snapshot.creditsUsed,
          createdAt: isoOrNull(task?.created_at ?? task?.create_time),
          completedAt: isoOrNull(task?.completed_at),
          input: isRecord(echo) ? (echo as JsonObject) : null
        },
        ctx.clock.now()
      )
      return collected.files
    },

    async cancel(): Promise<CancelOutcome> {
      // V3 has no cancel endpoint: the task keeps running and is billed if it succeeds
      return 'not_supported'
    },

    async reconcile(
      request: ResolvedCloudRequest,
      submittedAt: string,
      excludeTaskIds: readonly string[],
      current: TaskHandle | null,
      ctx: ProviderContext
    ): Promise<ReconcileOutcome> {
      const ready = checked(request)
      const ep = await resolveEndpoint(ctx, current?.region ?? referencedRegions(ready)[0] ?? null, current === null)
      const owned = current ? [...excludeTaskIds, current.taskId] : [...excludeTaskIds]

      if (current) {
        if (ready.op !== 'rig' || current.data['stage'] !== STAGE_RIG_CHECK) return { result: 'unsupported' }
        let rigType = RIG_TYPES.find((t) => t === current.data['rigType'])
        if (!rigType) {
          const snapshot = snapshotFromTask(current, await readTask(ctx, ep, current.taskId), ctx.clock.now())
          rigType = RIG_TYPES.find((t) => t === snapshot.handle.data['rigType'])
        }
        if (!rigType) return { result: 'ambiguous', candidates: [] }
        const type = ready.rigType === 'auto' ? rigType : ready.rigType
        const legacy = current.data['rigPlan'] !== RIG_PLAN
        const model = rigModelOf(ready, type, legacy)
        const wire = buildRigRequest(ready, type, model)
        return reconcileTripo(
          ctx,
          ep,
          wire,
          submittedAt,
          owned,
          (taskId, startedAt) =>
            newHandle('rig', taskId, ep.region, {
              taskType: wire.taskType,
              startedAt,
              keyFp: ep.keyFp,
              stage: STAGE_RIG,
              typicalSec: TYPICAL_RIG_SEC,
              rigModel: model,
              rigPlan: legacy ? undefined : RIG_PLAN,
              rigType: type,
              skeleton: ready.skeleton,
              checkTaskId: current.taskId
            }),
          [],
          createTimeoutMs
        )
      }

      const wire = buildWireRequest(ready)
      // the pre-check is free, it can be sent again
      if (wire.kind === 'rig_check') return { result: 'not_created', free: true }
      const swapped = await withRecordedReplacements(ready, ctx, ep)
      const alternatives = swapped === ready ? [] : [buildWireRequest(swapped).body]
      return reconcileTripo(
        ctx,
        ep,
        wire,
        submittedAt,
        owned,
        (taskId, startedAt) => newHandle(ready.op, taskId, ep.region, stateFor(ready, wire, ep, startedAt)),
        alternatives,
        createTimeoutMs
      )
    },

    async accountOf(request: ResolvedCloudRequest, current: TaskHandle | null, ctx: ProviderContext): Promise<ProviderAccount | null> {
      try {
        let ep: TripoEndpoint
        if (current !== null) ep = await resolveEndpoint(ctx, current.region)
        else ep = await resolveEndpoint(ctx, referencedRegions(request)[0] ?? null, true)
        return { id: `tripo|${ep.region}|${ep.baseUrl}|${ep.keyFp}`, region: ep.region }
      } catch (thrown) {
        if (isAbortError(thrown)) throw thrown
        return null
      }
    },

    async rigCheck(source: ResolvedModelInput, ctx: ProviderContext): Promise<RigCheckAnswer> {
      throwIfAborted(ctx.signal)
      const region = source.kind === 'task' ? source.handle.region : (source.ref.region ?? null)
      const ep = await resolveEndpoint(ctx, region, true)
      let taskId: string
      try {
        taskId = await apiCreate(ctx, ep, TRIPO_ENDPOINTS.rig_check.path, { input: modelRef(source) }, createTimeoutMs)
      } catch (thrown) {
        if (thrown instanceof AppFailure && thrown.error.kind === 'submit_indeterminate') {
          throw new AppFailure(appError('timeout', 'The rig pre-check got no answer. Check again (free of charge).', { messageZh: '绑骨预检未得到响应，请重新检查（免费）。', messageJa: 'リギングの事前チェックに応答がありませんでした。もう一度チェックしてください（無料）。', retryable: true }))
        }
        throw thrown
      }
      ctx.log.info('tripo rig pre-check created', { taskId, region: ep.region })
      for (let poll = 0; poll < RIG_CHECK_POLLS; poll++) {
        await ctx.clock.sleep(RIG_CHECK_POLL_MS, ctx.signal)
        const task = await readTask(ctx, ep, taskId)
        const status = task.status ?? ''
        if (status === 'success') {
          const output = task.output ?? {}
          if (typeof output['riggable'] !== 'boolean') {
            throw new AppFailure(appError('provider', 'The rig pre-check finished without a verdict. Check again.', { messageZh: '绑骨预检已结束但未给出结论。请重新检查。', messageJa: 'リギングの事前チェックは終了しましたが、判定が返されませんでした。もう一度チェックしてください。', retryable: true, provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: JSON.stringify(output).slice(0, 200) } }))
          }
          const answer: RigCheckAnswer = { riggable: output['riggable'], rigType: typeof output['rig_type'] === 'string' ? output['rig_type'] : null }
          ctx.log.info('tripo rig pre-check answered', { taskId, ...answer })
          return answer
        }
        if (RIG_CHECK_ENDED.has(status)) {
          throw new AppFailure(
            appError('provider', `The rig pre-check did not finish (${status})`, {
              messageZh: `绑骨预检未完成（${status}）`,
              messageJa: `リギングの事前チェックが完了しませんでした（${status}）`,
              retryable: true,
              provider: { provider: 'tripo', code: task.error_code == null ? null : String(task.error_code), httpStatus: null, requestId: null, message: task.error_message ?? task.error_msg ?? null }
            })
          )
        }
      }
      throw new AppFailure(appError('timeout', 'The rig pre-check timed out. Try again later', { messageZh: '绑骨预检超时，请稍后重试', messageJa: 'リギングの事前チェックがタイムアウトしました。しばらくしてからもう一度お試しください', retryable: true }))
    },

    async balance(ctx: ProviderContext): Promise<Balance | null> {
      const ep = await resolveEndpoint(ctx)
      const { data } = await apiRead(ctx, ep, { method: 'GET', path: '/account/balance', schema: balanceSchema, attempts: 2 })
      return {
        provider: 'tripo',
        unit: 'credits',
        available: data.balance,
        frozen: data.frozen ?? null,
        fetchedAt: new Date(ctx.clock.now()).toISOString()
      }
    },

    async testKey(ctx: ProviderContext, slot: SecretSlot): Promise<SecretTestResult> {
      const failed = (reason: NonNullable<SecretTestResult['failure']>, zh: string, en: string, ja: string): SecretTestResult => keyTestResult(slot, reason, { zh, en, ja }, null)
      try {
        const key = (await ctx.secrets.get(slot))?.trim()
        if (!key) return failed('other', '尚未填写 Tripo API 密钥', 'No Tripo API key has been entered', 'Tripo API キーが未入力です')
        if (key.startsWith('tcli_')) {
          return failed('auth', '这是 Client ID（以 tcli_ 开头），不是 API 密钥；API 密钥以 tsk_ 开头', 'This is a Client ID (tcli_…), not an API key; API keys start with tsk_', 'これは Client ID（tcli_ で始まる）で、API キーではありません。API キーは tsk_ で始まります')
        }
        let custom: boolean
        try {
          custom = overrideBase(ctx.settings) !== ''
        } catch {
          return failed('other', 'Tripo 自定义接口地址无效，请填写以 https:// 或 http:// 开头的完整地址', 'The custom Tripo address is not valid. Enter a full address starting with https:// or http://', 'Tripo のカスタムアドレスが無効です。https:// または http:// で始まる完全なアドレスを入力してください')
        }
        const probe = await probeRegions(ctx, key)
        if (probe.region !== null && probe.balance !== null) {
          const bound = slotRegion(slot)
          if (bound !== null && isTripoRegionId(probe.region) && probe.region !== bound) {
            const other = TRIPO_REGION_NAME[probe.region]
            return failed('auth', `此密钥属于 Tripo ${other.zh}，请填写到「${other.zh}密钥」一栏`, `This key belongs to ${other.en} of Tripo. Paste it into the field for that region`, `この API キーは Tripo の${other.ja}のものです。該当するリージョンの欄に貼り付けてください`)
          }
          if (isTripoRegionId(probe.region)) await rememberRegion(ctx, probe.region, slot)
          const name = probe.region === 'cn' ? { zh: '中国区', en: 'China region', ja: '中国リージョン' } : probe.region === 'global' ? { zh: '国际区', en: 'global region', ja: 'グローバルリージョン' } : { zh: '自定义地址', en: 'custom address', ja: 'カスタムアドレス' }
          const message = { zh: `密钥有效（${name.zh}），可用积分 ${probe.balance.available}`, en: `Key accepted (${name.en}); ${probe.balance.available} credits available`, ja: `API キーは有効です（${name.ja}）。利用可能なクレジットは ${probe.balance.available} です` }
          return { ...keyTestResult(slot, null, message, probe.latencyMs), region: probe.region, balance: { available: probe.balance.available, frozen: probe.balance.frozen, unit: 'credits' } }
        }
        const verdicts = [...TRIPO_REGION_IDS, 'custom'].flatMap((region) => probe.verdicts[region] ?? [])
        const unreachable = verdicts.filter((v) => v.outcome === 'unreachable')
        const [first] = unreachable
        if (first === undefined) {
          const hint = key.startsWith('tsk_') ? { zh: '', en: '', ja: '' } : { zh: '（API 密钥应以 tsk_ 开头）', en: ' (API keys start with tsk_)', ja: '（API キーは tsk_ で始まります）' }
          return custom
            ? failed('auth', `设置的自定义接口地址拒绝了该密钥${hint.zh}`, `The custom address rejected the key${hint.en}`, `カスタムアドレスがこの API キーを拒否しました${hint.ja}`)
            : failed('auth', `Tripo 中国区和国际区都拒绝了该密钥${hint.zh}`, `Both Tripo regions rejected the key${hint.en}`, `Tripo の中国リージョンとグローバルリージョンの両方がこの API キーを拒否しました${hint.ja}`)
        }
        const rejectedSomewhere = verdicts.length > unreachable.length
        const why = unreachableMessage(first.failure.error, custom ? TRIPO_CUSTOM_ADDRESS : TRIPO_NAME)
        if (!rejectedSomewhere) return failed('network', why.zh, why.en, why.ja)
        return failed(
          'network',
          `Tripo 的一个区域拒绝了该密钥，另一个区域无法连接，无法确认密钥是否有效。${why.zh}`,
          `One Tripo region rejected the key and the other could not be reached, so the key could not be confirmed. ${why.en}`,
          `Tripo の一方のリージョンがこの API キーを拒否し、もう一方には接続できなかったため、有効かどうかを確認できません。${why.ja}`
        )
      } catch (thrown) {
        ctx.log.warn('tripo key test failed', { error: messageOf(thrown) })
        return failed('other', '密钥测试未完成，请重试', 'The key test could not be completed. Try again', 'API キーのテストが完了しませんでした。もう一度お試しください')
      }
    }
  }

  /** Returns the ids whose answer was unreadable; unknown ids are absent from `tasks`. */
  async function readOneByOne(ctx: ProviderContext, ep: TripoEndpoint, ids: readonly string[], tasks: Map<string, TripoTask>): Promise<Set<string>> {
    const unreadable = new Set<string>()
    for (const id of ids) {
      try {
        const { data } = await apiRead(ctx, ep, { method: 'GET', path: `/tasks/${encodeURIComponent(id)}`, schema: taskSchema })
        tasks.set(id, data)
      } catch (thrown) {
        if (isShapeFailure(thrown)) unreadable.add(id)
        else if (!(thrown instanceof AppFailure) || thrown.error.kind !== 'not_found') throw thrown
      }
    }
    return unreadable
  }

  /** `POST /tasks/list`. The poller sends handles of one region, at most 100. */
  async function pollMany(handles: readonly TaskHandle[], ctx: ProviderContext): Promise<TaskSnapshot[]> {
    const ep = await resolveEndpoint(ctx, handles[0]?.region ?? null)
    const ids = [...new Set(handles.map((handle) => handle.taskId))]
    let tasks = new Map<string, TripoTask>()
    let unreadable = new Set<string>()
    try {
      const { data } = await apiRead(ctx, ep, { method: 'POST', path: '/tasks/list', schema: taskListSchema, json: { task_ids: ids } })
      // documented as { tasks: { id: task } }, { tasks: [task] } and a bare array
      const listed = tasksFromList(data)
      if (listed !== null) tasks = listed
      else {
        ctx.log.warn('tripo /tasks/list answered in an unknown shape, reading the tasks one by one', { tasks: ids.length })
        unreadable = await readOneByOne(ctx, ep, ids, tasks)
      }
    } catch (thrown) {
      if (!(thrown instanceof AppFailure) || thrown.error.kind !== 'not_found') throw thrown
    }
    const now = ctx.clock.now()
    return handles.map((handle) => {
      const task = tasks.get(handle.taskId)
      if (!task) return unseenSnapshot(handle, unreadable.has(handle.taskId) ? 'unknown' : 'missed', now)
      const snapshot = snapshotFromTask(handle, task, now)
      // the error text is often generic ("Invalid input parameter"), the raw answer has more
      if (snapshot.status === 'failed') ctx.log.warn('tripo task failed (raw answer)', { taskId: handle.taskId, task })
      return snapshot
    })
  }

  return provider
}
