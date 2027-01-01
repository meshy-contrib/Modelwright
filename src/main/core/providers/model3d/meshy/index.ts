// Meshy (docs.meshy.ai). Every family has POST (202 `{ result: id }`), GET `/{id}`, GET list and DELETE `/{id}`.
// DELETE refunds a PENDING task, answers 409 on a running one and erases the result of a finished one.

import { join } from 'node:path'
import { z } from 'zod'
import { AppFailure, abortError, sameText } from '@shared/common'
import type { AppError, IsoDateTime, JsonObject } from '@shared/common'
import type {
  AnimationPreset,
  Balance,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  KeptStageInfo,
  Model3dProviderCatalog,
  ParamValidation,
  ProviderInputRef,
  ResolvedCloudRequest,
  SubmitCandidate,
  TaskHandle,
  TaskSnapshot,
  TaskStatus,
  UpstreamFacts
} from '@shared/domain/provider'
import type { SecretSlot, SecretTestResult } from '@shared/domain/settings'
import { retryAfterMs } from '../../../../net/body'
import { urlExtension } from '../../../../net/download'
import type { TransferProgress } from '../../../../net/types'
import { brokenKeyTest, keyTestResult } from '../../keyTest'
import { collectOutputs } from '../shared/collect'
import { fail, indeterminateFailure, providerError, retryAfterMsFromHeaders } from '../shared/errors'
import { writeTaskRecord } from '../shared/files'
import { keyFingerprint } from '../shared/fingerprint'
import { creationStatusKind, excerpt, lostCreation, sendCreation, sendRead } from '../shared/http'
import type { HttpReply } from '../shared/http'
import { imageMime } from '../shared/localInput'
import { LOST_AFTER_STRIKES, blankSnapshot } from '../shared/polling'
import type { CancelOutcome, LocalInputFile, Model3dProvider, ProviderAccount, ProviderContext, ReconcileOutcome } from '../types'
import {
  INLINE_IMAGE_MAX_BYTES,
  INLINE_MODEL_MAX_BYTES,
  MESHY_BASE_URL,
  MESHY_CATALOG,
  MESHY_ID,
  MESHY_POOL
} from './catalog'
import { estimateMeshyCost } from './cost'
import { outputsOf } from './outputs'
import { MESHY_CONNECTED_RIG_TYPES, rememberListing } from './library'
import { judgeReconcile, reconcileHorizon, serverTimeOf, taskInput } from './reconcile'
import type { ReconcileEcho } from './reconcile'
import { validateMeshy } from './rules'
import { animationItemSchema, balanceSchema, createResponseSchema, errorBodySchema, handleDataSchema, taskListSchema, taskSchema } from './schema'
import type { MeshyHandleData, MeshyTask } from './schema'
import { FAMILY_PATH, FAMILY_TASK_TYPE, planApplyMotion, planFacts, planRefine, planSubmit } from './wire'
import type { PlanFacts, WirePlan } from './wire'

/** Meshy deletes text-to-3D results after 3 days (Enterprise accounts keep them). */
const MESHY_TEXT_TO_3D_RETENTION_MS = 3 * 24 * 3600 * 1000
const CLIP_LINK_READS = 3
const CLIP_LINK_WAIT_MS = 5_000
const EMPTY_OUTPUT_POLLS = 6
const EMPTY_OUTPUT_POLL_MS = 20_000
const READ_TIMEOUT_MS = 30_000
// base + 1 s per 64 KB of inlined model, at most 10 min
const CREATE_TIMEOUT_BASE_MS = 60_000
const CREATE_TIMEOUT_MAX_MS = 600_000
const RECONCILE_PAGE_SIZE = 50
const RECONCILE_MAX_PAGES = 20
const CLIP_NAME_ID_LENGTH = 8
const CLIP_NAME_ID_FALLBACK = 'clip'

function clipFileName(taskId: string, format: string): string {
  const id = taskId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, CLIP_NAME_ID_LENGTH) || CLIP_NAME_ID_FALLBACK
  return `meshy-motion-${id}.${format}`
}

function baseUrl(ctx: ProviderContext): string {
  return (ctx.settings.baseUrl ?? MESHY_BASE_URL).replace(/\/+$/, '')
}

async function authHeaders(ctx: ProviderContext, json: boolean): Promise<Record<string, string>> {
  const key = (await ctx.secrets.get('meshy'))?.trim()
  if (key === undefined || key.length === 0) {
    throw fail(MESHY_ID, 'auth', 'No Meshy API key is stored. Enter it in Settings → 3D providers.', { messageZh: '尚未填写 Meshy API 密钥，请在「设置 → 生成服务」中填写。', messageJa: 'Meshy の API キーが未入力です。「設定 → 生成サービス」で入力してください。' })
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    'User-Agent': `Modelwright/${ctx.appVersion}`
  }
  if (json) headers['Content-Type'] = 'application/json'
  return headers
}

function httpFailure(reply: HttpReply, nowMs: number): AppFailure {
  const status = reply.status
  const parsed = errorBodySchema.safeParse(reply.json)
  const message = (parsed.success ? parsed.data.message : null) ?? excerpt(reply.text)
  const code = (parsed.success ? parsed.data.code : null) ?? null
  const facts = { httpStatus: status, providerMessage: message, code }
  const detail = message === null ? '' : ` (${message})`

  if (status === 401) {
    return fail(MESHY_ID, 'auth', `The Meshy API key is invalid or has expired${detail}. Enter it again.`, { ...facts, messageZh: 'Meshy 密钥无效或已过期，请重新填写。', messageJa: 'Meshy の API キーが無効か、期限が切れています。入力し直してください。' })
  }
  if (status === 402) {
    return fail(MESHY_ID, 'insufficient_credits', `The Meshy account has too few credits or is on the Free plan${detail}. Top up or upgrade the plan, then retry.`, {
      ...facts,
      messageZh: 'Meshy 积分不足，或当前为免费套餐。请充值或升级套餐后重试。',
      messageJa: 'Meshy のクレジットが不足しているか、無料プランを使用中です。チャージまたはプランのアップグレード後に、もう一度お試しください。'
    })
  }
  if (status === 403) {
    return fail(MESHY_ID, 'auth', `Meshy refused the request${detail}. Check the key's IP allowlist, the plan and the account status.`, {
      ...facts,
      messageZh: 'Meshy 拒绝了此请求，请检查密钥的 IP 白名单、套餐权限和账号状态。',
      messageJa: 'Meshy がこのリクエストを拒否しました。API キーの IP 許可リスト、プラン、アカウントの状態を確認してください。'
    })
  }
  if (status === 404) {
    return fail(MESHY_ID, 'not_found', `Meshy could not find the task${detail}. It may have expired or belong to another account.`, { ...facts, messageZh: 'Meshy 找不到该任务（可能已过期或属于另一个账号）。', messageJa: 'Meshy でこのタスクが見つかりません（期限切れか、別のアカウントのタスクの可能性があります）。' })
  }
  if (status === 429) {
    const legacyCode = message?.match(/NoMorePendingTasks|NoMoreConcurrentTasks/i)?.[0].toLowerCase()
    const concurrent = code === 'concurrent_task_limit_reached' || code === 'NoMoreConcurrentTasks' || legacyCode === 'nomoreconcurrenttasks'
    if (concurrent || code === 'pending_task_limit_reached' || code === 'NoMorePendingTasks' || legacyCode === 'nomorependingtasks') {
      return fail(MESHY_ID, 'concurrency_limited', 'The Meshy task queue of this account is full. The task continues when another one finishes.', {
        ...facts,
        code: code ?? (concurrent ? 'NoMoreConcurrentTasks' : 'NoMorePendingTasks'),
        messageZh: 'Meshy 账号的任务队列已满，将在有任务完成后继续。',
        messageJa: 'Meshy アカウントのタスクキューがいっぱいです。実行中のタスクが完了したら続行します。'
      })
    }
    return fail(MESHY_ID, 'rate_limited', 'Meshy rate limit reached; retrying shortly.', { ...facts, retryAfterMs: retryAfterMsFromHeaders(reply.headers, nowMs) ?? null, messageZh: 'Meshy 请求过于频繁，稍后将自动重试。', messageJa: 'Meshy へのリクエストが多すぎます。しばらくしてから自動で再試行します。' })
  }
  if (status >= 500) {
    return fail(MESHY_ID, 'provider', `Meshy is temporarily unavailable (HTTP ${status}). Retry later.`, { ...facts, retryable: true, messageZh: `Meshy 服务暂时不可用（HTTP ${status}），请稍后重试。`, messageJa: `Meshy のサービスは一時的に利用できません（HTTP ${status}）。しばらくしてからもう一度お試しください。` })
  }
  return fail(MESHY_ID, 'invalid_input', `Meshy rejected the request${detail}.`, {
    ...facts,
    messageZh: status === 422 ? 'Meshy 无法处理该模型，可能未识别出人形。' : `Meshy 拒绝了请求${message === null ? '' : `：${message}`}`,
    messageJa: status === 422 ? 'Meshy がこのモデルを処理できませんでした。人型として認識できない可能性があります。' : `Meshy がリクエストを拒否しました${message === null ? '' : `：${message}`}`
  })
}

/** Failed tasks are refunded (`consumed_credits` 0). */
function taskError(task: MeshyTask): AppError {
  const type = task.task_error?.type ?? null
  const code = task.task_error?.code ?? null
  const message = task.task_error?.message?.trim() || null
  const facts = { code: code ?? type, requestId: task.id, providerMessage: message }
  const tail = message === null ? '' : ` ${message}`
  if (code === 'moderation_blocked') {
    return providerError(MESHY_ID, 'content_policy', `The input did not pass Meshy's content moderation. Change the prompt or the reference image.${tail}`, { ...facts, messageZh: '输入内容未通过 Meshy 的内容审核，请修改提示词或参考图。', messageJa: '入力内容が Meshy のコンテンツ審査を通過しませんでした。プロンプトまたは参考画像を修正してください。' })
  }
  if (code === 'image_too_complex') {
    return providerError(MESHY_ID, 'invalid_input', `The input is too complex. Use a single object.${tail}`, { ...facts, messageZh: '输入内容过于复杂，请改为单个物体。', messageJa: '入力内容が複雑すぎます。単体のオブジェクトにしてください。' })
  }
  if (code === 'model_missing_uv' || code === 'model_insufficient_uv') {
    return providerError(MESHY_ID, 'invalid_input', `The model has no usable UVs. Turn off “Keep the original UVs” and let Meshy unwrap it.${tail}`, { ...facts, messageZh: '模型没有可用的 UV，请关闭「保留原有 UV」，由 Meshy 重新展开。', messageJa: 'モデルに使える UV がありません。「元の UV を維持」をオフにすると、Meshy が UV を展開し直します。' })
  }
  if (code === 'format_conversion_failed') {
    return providerError(MESHY_ID, 'provider', `The model was generated, but Meshy could not convert it to the requested format. Retry or pick another format.${tail}`, { ...facts, retryable: true, messageZh: '模型已生成，但转换为所需格式失败，请重试或更换格式。', messageJa: 'モデルは生成されましたが、指定した形式に変換できませんでした。もう一度試すか、別の形式を選んでください。' })
  }
  if (code === 'timeout' || type === 'timeout') {
    return providerError(MESHY_ID, 'provider', `Meshy timed out processing the task. Retry, and simplify the input if it keeps failing.${tail}`, { ...facts, retryable: true, messageZh: 'Meshy 处理超时，请重试。多次失败时，请简化输入内容。', messageJa: 'Meshy の処理がタイムアウトしました。もう一度お試しください。何度も失敗する場合は、入力内容を簡単にしてください。' })
  }
  if (type === 'service_unavailable' || type === 'server_error') {
    return providerError(MESHY_ID, 'provider', `Meshy failed to process the task. Retry later.${tail}`, { ...facts, retryable: true, messageZh: 'Meshy 服务端处理失败，请稍后重试。', messageJa: 'Meshy のサーバーで処理に失敗しました。しばらくしてからもう一度お試しください。' })
  }
  if (type === 'invalid_input' || code === 'invalid_input' || code === 'model_missing_texture') {
    return providerError(MESHY_ID, 'invalid_input', `Meshy could not use the input.${tail}`, { ...facts, messageZh: `Meshy 无法处理该输入${message === null ? '' : `：${message}`}`, messageJa: `Meshy がこの入力を処理できませんでした${message === null ? '' : `：${message}`}` })
  }
  return providerError(MESHY_ID, 'provider', `The Meshy task failed.${tail}`, { ...facts, retryable: false, messageZh: `Meshy 任务失败${message === null ? '' : `：${message}`}`, messageJa: `Meshy のタスクが失敗しました${message === null ? '' : `：${message}`}` })
}

function dataOf(handle: TaskHandle): MeshyHandleData {
  const parsed = handle.provider === MESHY_ID ? handleDataSchema.safeParse(handle.data) : null
  if (parsed === null || !parsed.success) {
    throw fail(MESHY_ID, 'internal', 'This is not a Meshy task and cannot be continued.', { messageZh: '该任务不是 Meshy 的任务，无法继续。', messageJa: 'Meshy のタスクではないため、続行できません。' })
  }
  return parsed.data
}

function handleWith(handle: TaskHandle, data: MeshyHandleData, patch: Partial<TaskHandle> = {}): TaskHandle {
  return { ...handle, ...patch, data: { ...data } }
}

function isoFromMs(ms: number | null | undefined): IsoDateTime | null {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null
}

function msFromIso(iso: IsoDateTime | null): number | null {
  const ms = iso === null ? Number.NaN : Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

/** Preview / refine and clip / apply fill 0–50 and 50–100. */
function scaledProgress(data: MeshyHandleData, raw: number | null): number | null {
  if (raw === null) return null
  const value = Math.min(100, Math.max(0, raw))
  if (data.stage === 'motion') return value / 2
  if (data.stage === 'apply') return 50 + value / 2
  if (data.family !== 'text-to-3d' || !data.refine) return value
  return data.stage === 'refine' ? 50 + value / 2 : value / 2
}

/** Handle of the preview or clip, null when there is none or its result is about to expire. */
function earlierHandle(handle: TaskHandle, data: MeshyHandleData, nowMs: number): TaskHandle | null {
  const usable = (expiresAtMs: number | null | undefined): boolean => expiresAtMs == null || expiresAtMs > nowMs + 60_000
  if (data.stage === 'refine' && data.previewTaskId !== null) {
    if (!usable(data.previewExpiresAtMs)) return null
    const preview: MeshyHandleData = { ...data, stage: 'preview', strikes: 0, emptyPolls: null, previewTaskId: null, previewExpiresAtMs: null }
    return { provider: MESHY_ID, op: handle.op, taskId: data.previewTaskId, region: null, expiresAt: isoFromMs(data.previewExpiresAtMs), data: { ...preview } }
  }
  if (data.stage !== 'apply' || data.motionTaskId == null) return null
  if (!usable(data.motionExpiresAtMs)) return null
  const clip: MeshyHandleData = {
    ...data,
    family: 'text-to-motion',
    stage: 'motion',
    strikes: 0,
    emptyPolls: null,
    motionTaskId: null,
    previewCredits: data.motionCredits ?? null
  }
  return { provider: MESHY_ID, op: handle.op, taskId: data.motionTaskId, region: null, expiresAt: isoFromMs(data.motionExpiresAtMs), data: { ...clip } }
}

/** Refine follows a preview, apply follows a clip. */
function continuesChain(data: Pick<MeshyHandleData, 'stage'>): boolean {
  return data.stage === 'refine' || data.stage === 'apply'
}

function earlierCredits(data: MeshyHandleData): number | null {
  return data.stage === 'refine' ? data.previewCredits : data.stage === 'apply' ? (data.motionCredits ?? null) : null
}

/** Older versions stored a chain's cost without the `partial` flag: true if a stage may be missing from it. */
export function storedChainFigurePartial(handle: TaskHandle, credits: number | null): boolean {
  if (handle.provider !== MESHY_ID) return false
  const parsed = handleDataSchema.safeParse(handle.data)
  if (!parsed.success) return continuesChain({ stage: handle.data['stage'] as MeshyHandleData['stage'] })
  if (!continuesChain(parsed.data)) return false
  const earlier = earlierCredits(parsed.data)
  return earlier === null || credits === null || credits <= earlier
}

function baseSnapshot(handle: TaskHandle, data: MeshyHandleData, status: TaskStatus): TaskSnapshot {
  return {
    ...blankSnapshot(handle, status),
    stage: data.stage,
    creditsUsed: earlierCredits(data),
    ...(continuesChain(data) ? { creditsPartial: true } : {}),
    info: data.rigType === null ? {} : { rigType: data.rigType }
  }
}

function strike(handle: TaskHandle, data: MeshyHandleData, reason: 'missed' | 'unknown', nowMs: number): TaskSnapshot {
  const next: MeshyHandleData = { ...data, strikes: data.strikes + 1 }
  const lost = next.strikes >= LOST_AFTER_STRIKES
  const snapshot = baseSnapshot(handleWith(handle, next), next, lost ? 'lost' : 'running')
  if (lost) {
    snapshot.lostReason = reason
    if (reason === 'missed' && next.stage === 'apply' && next.motionTaskId != null && earlierHandle(handle, next, nowMs) === null) {
      snapshot.info = { ...snapshot.info, notResumable: 'clip_expired', expiredTaskId: next.motionTaskId }
    }
  }
  return snapshot
}

function statusOf(raw: string): TaskStatus | null {
  switch (raw.toUpperCase()) {
    case 'PENDING':
      return 'queued'
    case 'IN_PROGRESS':
      return 'running'
    case 'SUCCEEDED':
      return 'succeeded'
    case 'FAILED':
      return 'failed'
    case 'CANCELED':
    case 'CANCELLED':
      return 'cancelled'
    default:
      return null
  }
}

function snapshotOf(handle: TaskHandle, data: MeshyHandleData, task: MeshyTask, nextPollMs: number | null, nowMs: number): TaskSnapshot {
  const status = statusOf(task.status)
  if (status === null) return strike(handle, data, 'unknown', nowMs)

  const fresh: MeshyHandleData = { ...data, strikes: 0 }
  const consumed = typeof task.consumed_credits === 'number' ? task.consumed_credits : null
  const earlier = earlierCredits(fresh)
  const credits = consumed === null ? earlier : consumed + (earlier ?? 0)
  const partial = continuesChain(fresh) && (earlier === null || consumed === null)
  // text-to-3D tasks carry no `expires_at`
  const textDeleted = fresh.family === 'text-to-3d' && status === 'succeeded' && typeof task.finished_at === 'number' && task.finished_at > 0 ? task.finished_at + MESHY_TEXT_TO_3D_RETENTION_MS : null
  const expiresAt = isoFromMs(task.expires_at) ?? isoFromMs(textDeleted) ?? handle.expiresAt
  const snapshot = baseSnapshot(handleWith(handle, fresh, { expiresAt }), fresh, status)
  snapshot.creditsUsed = credits
  if (partial) snapshot.creditsPartial = true
  else delete snapshot.creditsPartial
  snapshot.nextPollMs = nextPollMs

  if (status === 'queued') {
    snapshot.progress = scaledProgress(fresh, 0)
    snapshot.queuePosition = typeof task.preceding_tasks === 'number' ? task.preceding_tasks : null
  } else if (status === 'running') {
    snapshot.progress = scaledProgress(fresh, typeof task.progress === 'number' ? task.progress : 0)
  } else if (status === 'failed') {
    snapshot.error = taskError(task)
  } else if (status === 'succeeded') {
    if (fresh.family === 'text-to-motion' && fresh.stage === 'motion') {
      const waiting: MeshyHandleData = { ...fresh, previewCredits: consumed, motionExpiresAtMs: typeof task.expires_at === 'number' ? task.expires_at : null }
      const paused = baseSnapshot(handleWith(handle, waiting, { expiresAt }), waiting, 'running')
      paused.progress = 50
      paused.creditsUsed = consumed
      paused.needsAdvance = true
      return paused
    }
    if (fresh.family === 'text-to-3d' && fresh.stage === 'preview' && fresh.refine) {
      const waiting: MeshyHandleData = { ...fresh, previewCredits: consumed }
      const paused = baseSnapshot(handleWith(handle, waiting, { expiresAt }), waiting, 'running')
      paused.progress = 50
      paused.creditsUsed = consumed
      paused.needsAdvance = true
      return paused
    }
    const { outputs, delivered } = outputsOf(task, fresh)
    if (delivered === null) {
      // succeeded without a file: poll a few more times, then `no_output`
      const empty = (fresh.emptyPolls ?? 0) + 1
      const next: MeshyHandleData = { ...fresh, emptyPolls: empty }
      const lost = empty >= EMPTY_OUTPUT_POLLS
      const waiting = baseSnapshot(handleWith(handle, next, { expiresAt }), next, lost ? 'lost' : 'running')
      waiting.creditsUsed = credits
      if (partial) waiting.creditsPartial = true
      else delete waiting.creditsPartial
      waiting.progress = scaledProgress(next, 99)
      waiting.nextPollMs = Math.max(nextPollMs ?? 0, EMPTY_OUTPUT_POLL_MS)
      if (lost) waiting.lostReason = 'no_output'
      return waiting
    }
    if (handle.op === 'convert' && delivered !== fresh.primaryFormat) {
      snapshot.status = 'failed'
      snapshot.error = providerError(MESHY_ID, 'provider', 'The Meshy task finished but did not return the expected model file. Retry or pick another format.', {
        messageZh: 'Meshy 任务已完成，但未返回所需的模型文件，请重试或更换格式。',
        messageJa: 'Meshy のタスクは完了しましたが、必要なモデルファイルが返されませんでした。もう一度試すか、別の形式を選んでください。',
        requestId: task.id,
        code: 'missing_output',
        retryable: true
      })
      return snapshot
    }
    snapshot.progress = 100
    snapshot.outputs = outputs
    if (delivered !== fresh.primaryFormat) {
      // Meshy omits a format it could not produce
      snapshot.info = { ...snapshot.info, primaryFallback: { wanted: fresh.primaryFormat, got: delivered } }
    }
    if (fresh.keptBecause) {
      const kept: KeptStageInfo = { taskId: task.id, textured: false, pbr: false, reason: fresh.keptBecause }
      snapshot.info = { ...snapshot.info, stageKept: kept as unknown as JsonObject }
    }
  }
  return snapshot
}

function newHandle(request: ResolvedCloudRequest, facts: PlanFacts, taskId: string, nowMs: number, wire: JsonObject): TaskHandle {
  const data: MeshyHandleData = {
    v: 1,
    family: facts.family,
    stage: facts.stage,
    motionTaskId: null,
    motionCredits: null,
    motionExpiresAtMs: null,
    refine: facts.refinePlanned,
    previewTaskId: null,
    previewCredits: null,
    primaryFormat: facts.primaryFormat,
    rigType: facts.rigType,
    strikes: 0,
    createdAtMs: nowMs,
    wire
  }
  // `expires_at` arrives with the first poll
  return { provider: MESHY_ID, op: request.op, taskId, region: null, expiresAt: null, data: { ...data } }
}

async function fetchBalance(ctx: ProviderContext): Promise<number> {
  const reply = await sendRead(ctx, {
    provider: MESHY_ID,
    url: `${baseUrl(ctx)}/v2/balance`,
    headers: await authHeaders(ctx, false),
    timeoutMs: READ_TIMEOUT_MS
  })
  if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
  const parsed = balanceSchema.safeParse(reply.json)
  if (!parsed.success) {
    throw fail(MESHY_ID, 'provider', 'Meshy returned an unreadable balance.', { messageZh: '无法读取 Meshy 返回的余额。', messageJa: 'Meshy から返された残高を読み取れませんでした。', httpStatus: reply.status, retryable: true })
  }
  return parsed.data.balance
}

async function create(ctx: ProviderContext, plan: WirePlan): Promise<string> {
  const headers = await authHeaders(ctx, true)
  const payload = JSON.stringify(plan.body)
  const noTaskId = 'the provider answered without a task id'
  const reply = await sendCreation(ctx, {
    provider: MESHY_ID,
    url: `${baseUrl(ctx)}${FAMILY_PATH[plan.family]}`,
    headers,
    body: payload,
    timeoutMs: Math.min(CREATE_TIMEOUT_MAX_MS, CREATE_TIMEOUT_BASE_MS + Math.ceil(payload.length / 64)),
    lost: (answer) => lostCreation(MESHY_ID, answer, noTaskId)
  })
  const kind = creationStatusKind(reply.status)
  if (kind === 'ok') {
    const parsed = createResponseSchema.safeParse(reply.json)
    if (!parsed.success) throw indeterminateFailure(MESHY_ID, noTaskId, { httpStatus: reply.status })
    return parsed.data
  }
  if (kind === 'indeterminate') throw indeterminateFailure(MESHY_ID, `HTTP ${reply.status}`, { httpStatus: reply.status })

  const failure = httpFailure(reply, ctx.clock.now())
  const code = failure.error.provider?.code
  if (code === 'NoMoreConcurrentTasks' || code === 'concurrent_task_limit_reached') {
    // an empty balance can answer as a full queue
    try {
      if ((await fetchBalance(ctx)) <= 0) {
        throw fail(MESHY_ID, 'insufficient_credits', 'Not enough Meshy credits. Top up and retry.', {
          messageZh: 'Meshy 积分不足，请充值后重试。',
          messageJa: 'Meshy のクレジットが不足しています。チャージしてからもう一度お試しください。',
          httpStatus: reply.status,
          code,
          providerMessage: failure.error.provider?.message ?? null
        })
      }
    } catch (thrown) {
      if (thrown instanceof AppFailure && thrown.error.kind === 'insufficient_credits') throw thrown
    }
  }
  throw failure
}

function taskUrl(ctx: ProviderContext, taskId: string): string {
  return `${baseUrl(ctx)}/v2/tasks/${encodeURIComponent(taskId)}`
}

async function getTask(ctx: ProviderContext, taskId: string): Promise<HttpReply> {
  return sendRead(ctx, {
    provider: MESHY_ID,
    url: taskUrl(ctx, taskId),
    headers: await authHeaders(ctx, false),
    timeoutMs: READ_TIMEOUT_MS
  })
}

function echoOf(request: ResolvedCloudRequest): ReconcileEcho | null {
  if (request.op === 'text_to_3d') return { field: 'prompt', value: request.prompt }
  if (request.op === 'animate' && request.textMotion != null) return { field: 'prompt', value: request.textMotion.prompt.trim() }
  if (request.op === 'texture' && request.prompt.kind === 'text') return { field: 'texture_prompt', value: request.prompt.text }
  return null
}

export interface MeshyProviderOptions {
  baseUrl?: () => string | null
}

export function createMeshyProvider(options: MeshyProviderOptions = {}): Model3dProvider {
  const currentEndpoint = (): string => (options.baseUrl?.() ?? MESHY_BASE_URL).replace(/\/+$/, '')
  const provider: Model3dProvider = {
    id: MESHY_ID,

    catalog(): Model3dProviderCatalog {
      return MESHY_CATALOG
    },

    validate<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
      return validateMeshy(request, upstream, currentEndpoint())
    },

    estimateCost(requests: readonly CloudRequest[]): CostEstimate {
      return estimateMeshyCost(requests)
    },

    poolOf(): string {
      return MESHY_POOL
    },

    async prepareInput(file: LocalInputFile, _ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef> {
      if (file.purpose === 'image') {
        const mime = imageMime(file.mime)
        if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
          throw fail(MESHY_ID, 'invalid_input', 'Meshy accepts PNG, JPEG and WebP reference images only. Convert the image first.', { messageZh: 'Meshy 只接受 PNG、JPEG 或 WebP 参考图，请先转换格式。', messageJa: 'Meshy が受け付ける参考画像は PNG、JPEG、WebP のみです。先に形式を変換してください。' })
        }
        if (file.bytes > INLINE_IMAGE_MAX_BYTES) {
          throw fail(MESHY_ID, 'invalid_input', `The reference image is over ${Math.round(INLINE_IMAGE_MAX_BYTES / 1048576)} MB. Compress it and retry.`, {
            messageZh: `参考图超过 ${Math.round(INLINE_IMAGE_MAX_BYTES / 1048576)} MB，请压缩后重试。`,
            messageJa: `参考画像が ${Math.round(INLINE_IMAGE_MAX_BYTES / 1048576)} MB を超えています。圧縮してからもう一度お試しください。`
          })
        }
      } else if (file.bytes > INLINE_MODEL_MAX_BYTES) {
        throw fail(MESHY_ID, 'invalid_input', `The source model is over ${Math.round(INLINE_MODEL_MAX_BYTES / 1048576)} MB and cannot be sent. Continue from the Meshy task that produced it, or reduce it locally first.`, {
          messageZh: `源模型超过 ${Math.round(INLINE_MODEL_MAX_BYTES / 1048576)} MB，无法发送。请基于生成它的 Meshy 任务继续，或先在本地减面、压缩贴图。`,
          messageJa: `元のモデルが ${Math.round(INLINE_MODEL_MAX_BYTES / 1048576)} MB を超えているため、送信できません。生成元の Meshy タスクから続けるか、先にローカルでポリゴン削減やテクスチャの圧縮をしてください。`
        })
      }
      onProgress?.({ done: file.bytes, total: file.bytes })
      return { provider: MESHY_ID, kind: 'local', value: file.path, mime: file.mime, bytes: file.bytes, sha256: file.sha256, expiresAt: null }
    },

    async submit(request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      if (ctx.signal.aborted) throw abortError()
      if (request.op === 'animate' && request.textMotion == null) await confirmClipSkeletons(request.animations, ctx)
      const plan = await planSubmit(request, ctx.localInputRoots)
      const taskId = await create(ctx, plan)
      const wire: JsonObject = plan.stage === null ? { request: plan.redacted } : { [plan.stage]: plan.redacted }
      return newHandle(request, plan, taskId, ctx.clock.now(), wire)
    },

    async advance(handle: TaskHandle, request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      if (ctx.signal.aborted) throw abortError()
      const data = dataOf(handle)
      if (data.family === 'text-to-motion' && data.stage === 'motion') {
        const plan = planApplyMotion(request, handle.taskId)
        const taskId = await create(ctx, plan)
        const next: MeshyHandleData = {
          ...data,
          family: 'animations',
          stage: 'apply',
          motionTaskId: handle.taskId,
          motionCredits: data.previewCredits,
          previewCredits: null,
          strikes: 0,
          emptyPolls: null,
          createdAtMs: ctx.clock.now(),
          wire: { ...data.wire, apply: plan.redacted }
        }
        return { provider: MESHY_ID, op: handle.op, taskId, region: null, expiresAt: null, data: { ...next } }
      }
      if (data.family !== 'text-to-3d' || data.stage !== 'preview' || !data.refine) {
        throw fail(MESHY_ID, 'internal', 'This Meshy task has no further stage.', { messageZh: '该 Meshy 任务没有下一阶段。', messageJa: 'この Meshy タスクに次の段階はありません。' })
      }
      const plan = planRefine(request, handle.taskId)
      const taskId = await create(ctx, plan)
      const next: MeshyHandleData = {
        ...data,
        stage: 'refine',
        previewTaskId: handle.taskId,
        previewExpiresAtMs: msFromIso(handle.expiresAt),
        strikes: 0,
        emptyPolls: null,
        createdAtMs: ctx.clock.now(),
        wire: { ...data.wire, refine: plan.redacted }
      }
      return { provider: MESHY_ID, op: handle.op, taskId, region: null, expiresAt: null, data: { ...next } }
    },

    creditsAhead(handle: TaskHandle, request: CloudRequest): number {
      const data = dataOf(handle)
      const followed = data.stage === 'motion' || (data.family === 'text-to-3d' && data.stage === 'preview' && data.refine)
      // the second line is the refine or the apply
      return followed ? (estimateMeshyCost([request]).lines[1]?.amount ?? 0) : 0
    },

    earlierStage(handle: TaskHandle, nowMs: number): TaskHandle | null {
      return earlierHandle(handle, dataOf(handle), nowMs)
    },

    keepStage(handle: TaskHandle, reason: AppError): TaskHandle | null {
      const data = dataOf(handle)
      if (data.family !== 'text-to-3d' || data.stage !== 'preview' || !data.refine) return null
      const because = JSON.parse(JSON.stringify(reason)) as JsonObject
      return handleWith(handle, { ...data, refine: false, previewCredits: null, keptBecause: because })
    },

    async poll(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot> {
      const data = dataOf(handle)
      const reply = await getTask(ctx, handle.taskId)
      if (reply.status === 404) return strike(handle, data, 'missed', ctx.clock.now())
      if (!reply.ok) {
        const failure = httpFailure(reply, ctx.clock.now())
        if (failure.error.retryable || failure.error.kind === 'auth' || failure.error.kind === 'insufficient_credits') throw failure
        ctx.log.warn(`meshy: task query answered HTTP ${reply.status}`)
        return strike(handle, data, 'unknown', ctx.clock.now())
      }
      const parsed = taskSchema.safeParse(reply.json)
      if (!parsed.success) return strike(handle, data, 'unknown', ctx.clock.now())
      return snapshotOf(handle, data, parsed.data, retryAfterMs(reply.headers, ctx.clock.now()) ?? null, ctx.clock.now())
    },

    async collect(snapshot: TaskSnapshot, destDir: string, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<CollectedFile[]> {
      const data = dataOf(snapshot.handle)
      const collected = await collectOutputs({
        snapshot,
        destDir,
        ctx,
        refresh: async () => (await provider.poll(snapshot.handle, ctx)).outputs,
        names: 'link',
        spareModels: ['model_alt'],
        progress: 'all',
        onProgress
      })
      await writeTaskRecord(
        destDir,
        snapshot,
        collected,
        {
          taskType: data.stage === null ? data.family : `${data.family}:${data.stage}`,
          stage: snapshot.stage,
          creditsUsed: snapshot.creditsUsed,
          createdAt: isoFromMs(data.createdAtMs),
          completedAt: null,
          expiresAt: snapshot.handle.expiresAt,
          input: {
            ...data.wire,
            ...(data.previewTaskId === null ? {} : { previewTaskId: data.previewTaskId }),
            ...(data.motionTaskId == null ? {} : { motionTaskId: data.motionTaskId, motionCredits: data.motionCredits ?? null })
          }
        },
        ctx.clock.now()
      )
      return collected.files
    },

    async stageFiles(handle: TaskHandle, destDir: string, ctx: ProviderContext): Promise<{ taskId: string; files: CollectedFile[] } | null> {
      const data = dataOf(handle)
      const clipTaskId = data.family === 'text-to-motion' && data.stage === 'motion' ? handle.taskId : data.stage === 'apply' ? (data.motionTaskId ?? null) : null
      if (clipTaskId === null) return null
      const gone = (): AppFailure =>
        fail(MESHY_ID, 'not_found', `Meshy no longer has the clip task ${clipTaskId}`, {
          messageZh: `Meshy 中已不存在此动作片段任务（${clipTaskId}）`,
          messageJa: `このモーションクリップのタスクは Meshy に存在しません（${clipTaskId}）`,
          requestId: clipTaskId,
          code: 'clip_gone'
        })
      const expired = (): AppFailure =>
        fail(MESHY_ID, 'not_found', `The clip of task ${clipTaskId} is past Meshy's 3-day retention`, {
          messageZh: `动作片段已超过 Meshy 的 3 天保留期（任务 ${clipTaskId}）`,
          messageJa: `モーションクリップが Meshy の 3 日間の保存期間を過ぎています（タスク ${clipTaskId}）`,
          requestId: clipTaskId,
          code: 'clip_expired'
        })
      const noLink = (): AppFailure =>
        fail(MESHY_ID, 'provider', `Meshy returned no link to the clip of task ${clipTaskId}. Retry later`, {
          messageZh: `Meshy 未返回动作片段的链接（任务 ${clipTaskId}），请稍后重试`,
          messageJa: `Meshy からモーションクリップのリンクが返されませんでした（タスク ${clipTaskId}）。しばらくしてからもう一度お試しください`,
          requestId: clipTaskId,
          code: 'clip_link_missing',
          retryable: true
        })
      const read = async (): Promise<{ url: string; format: string }> => {
        const reply = await getTask(ctx, clipTaskId)
        if (reply.status === 404) throw gone()
        if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
        const parsed = taskSchema.safeParse(reply.json)
        if (!parsed.success) throw fail(MESHY_ID, 'provider', 'Meshy returned an unreadable clip task.', { messageZh: '无法读取 Meshy 返回的动作片段任务。', messageJa: 'Meshy から返されたモーションクリップのタスクを読み取れませんでした。', requestId: clipTaskId, retryable: true })
        const result = parsed.data.output ?? parsed.data.result ?? {}
        const url = typeof result['motion_url'] === 'string' && result['motion_url'].length > 0 ? result['motion_url'] : null
        if (url === null) {
          const until = typeof parsed.data.expires_at === 'number' ? parsed.data.expires_at : null
          throw until !== null && until <= ctx.clock.now() ? expired() : noLink()
        }
        const named = typeof result['motion_format'] === 'string' ? result['motion_format'].toLowerCase() : null
        const format = named !== null && /^[a-z0-9]{1,8}$/.test(named) ? named : (urlExtension(url) ?? 'fbx')
        return { url, format }
      }
      const readPatiently = async (): Promise<{ url: string; format: string }> => {
        for (let attempt = 1; ; attempt++) {
          try {
            return await read()
          } catch (thrown) {
            const code = thrown instanceof AppFailure ? thrown.error.provider?.code : undefined
            if (code !== 'clip_link_missing' || attempt >= CLIP_LINK_READS) throw thrown
            await ctx.clock.sleep(CLIP_LINK_WAIT_MS, ctx.signal)
          }
        }
      }
      const first = await readPatiently()
      const done = await ctx.download({
        url: first.url,
        dest: join(destDir, clipFileName(clipTaskId, first.format)),
        signal: ctx.signal,
        refreshUrl: async () => (await read()).url
      })
      return { taskId: clipTaskId, files: [{ role: 'animation', primary: false, path: done.path, format: first.format, bytes: done.bytes, sha256: done.sha256, label: 'meshy-motion' }] }
    },

    async cancel(handle: TaskHandle, ctx: ProviderContext): Promise<CancelOutcome> {
      dataOf(handle)
      const reply = await getTask(ctx, handle.taskId)
      if (reply.status === 404) return 'too_late'
      if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
      const parsed = taskSchema.safeParse(reply.json)
      if (!parsed.success || statusOf(parsed.data.status) !== 'queued') return 'too_late'
      const deleted = await sendRead(ctx, {
        provider: MESHY_ID,
        method: 'DELETE',
        url: taskUrl(ctx, handle.taskId),
        headers: await authHeaders(ctx, false),
        timeoutMs: READ_TIMEOUT_MS
      })
      if (deleted.ok) return 'cancelled'
      // 409 = it started running, 404 = already gone
      if (deleted.status === 409 || deleted.status === 404) return 'too_late'
      throw httpFailure(deleted, ctx.clock.now())
    },

    async reconcile(
      request: ResolvedCloudRequest,
      submittedAt: string,
      excludeTaskIds: readonly string[],
      current: TaskHandle | null,
      ctx: ProviderContext
    ): Promise<ReconcileOutcome> {
      const advancing = current !== null
      const planned = planFacts(request)
      const facts: PlanFacts = advancing && planned.family === 'text-to-motion' ? { ...planned, family: 'animations', stage: 'apply', refinePlanned: false } : planned
      const submittedMs = Date.parse(submittedAt)
      if (Number.isNaN(submittedMs)) return { result: 'unsupported' }

      const headers = await authHeaders(ctx, false)
      const tasks: MeshyTask[] = []
      const seen = new Set<string>()
      let localNowMs = ctx.clock.now()
      let serverNowMs: number | null = null
      let horizon = reconcileHorizon(submittedMs, localNowMs, serverNowMs)
      let ended = false
      let unreadable = false
      let newestFirst = true
      let previous = Number.POSITIVE_INFINITY
      for (let page = 1; page <= RECONCILE_MAX_PAGES && !ended; page++) {
        const reply = await sendRead(ctx, {
          provider: MESHY_ID,
          url: `${baseUrl(ctx)}/v2/tasks?type=${FAMILY_TASK_TYPE[facts.family]}&page_num=${page}&page_size=${RECONCILE_PAGE_SIZE}&sort_by=-created_at`,
          headers,
          timeoutMs: READ_TIMEOUT_MS
        })
        if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
        const list = taskListSchema.safeParse(reply.json)
        if (!list.success) return { result: 'unsupported' }
        if (page === 1) {
          // `created_at` is on Meshy's clock
          localNowMs = ctx.clock.now()
          serverNowMs = serverTimeOf(reply.headers)
          horizon = reconcileHorizon(submittedMs, localNowMs, serverNowMs)
        }
        // a short page can be a smaller server-side page size
        if (list.data.data.length === 0 && list.data.has_more !== true) {
          ended = true
          break
        }
        let added = 0
        let oldest = Number.POSITIVE_INFINITY
        for (const row of list.data.data) {
          const parsed = taskSchema.safeParse(row)
          if (!parsed.success) {
            unreadable = true
            continue
          }
          if (seen.has(parsed.data.id)) continue
          seen.add(parsed.data.id)
          tasks.push(parsed.data)
          added += 1
          const createdAt = parsed.data.created_at
          if (typeof createdAt === 'number') {
            if (createdAt > previous) newestFirst = false
            previous = createdAt
            oldest = Math.min(oldest, createdAt)
          }
        }
        if (list.data.has_more === false || (oldest < horizon && newestFirst)) ended = true
        else if (added === 0 && list.data.has_more !== true) break
      }

      const refs: Array<[string, string]> = []
      if (current !== null) refs.push([facts.stage === 'apply' ? 'motion_task_id' : 'preview_task_id', current.taskId])
      else if ('source' in request && request.source.kind === 'task') refs.push([request.op === 'animate' ? 'rig_task_id' : 'input_task_id', request.source.handle.taskId])
      const verdict = judgeReconcile({
        tasks,
        covered: ended && !unreadable,
        submittedMs,
        localNowMs,
        serverNowMs,
        excluded: new Set(excludeTaskIds),
        wantedStage: facts.family === 'text-to-3d' ? (advancing ? 'refine' : 'preview') : null,
        echo: echoOf(request),
        ...(refs.length === 0 ? {} : { grounds: (task: MeshyTask) => refs.some(([field, id]) => taskInput(task, field) === id) })
      })
      if (verdict.result === 'not_created') return { result: 'not_created' }

      const handleFor = (task: MeshyTask): TaskHandle => {
        const stageFacts: PlanFacts = advancing && facts.family === 'text-to-3d' ? { ...facts, stage: 'refine' } : facts
        const handle = newHandle(request, stageFacts, task.id, task.created_at ?? ctx.clock.now(), { reconciled: true })
        if (!advancing || current === null) return handle
        const before = dataOf(current)
        if (facts.stage === 'apply') {
          const data: MeshyHandleData = { ...dataOf(handle), motionTaskId: current.taskId, motionCredits: before.previewCredits, motionExpiresAtMs: before.motionExpiresAtMs ?? null, wire: { ...before.wire, reconciled: true } }
          return { ...handle, data: { ...data } }
        }
        const data: MeshyHandleData = { ...dataOf(handle), previewTaskId: current.taskId, previewCredits: before.previewCredits, previewExpiresAtMs: msFromIso(current.expiresAt), wire: { ...before.wire, reconciled: true } }
        return { ...handle, data: { ...data } }
      }

      const echo = echoOf(request)
      const candidates: SubmitCandidate[] = verdict.tasks.map((task) => ({
        handle: handleFor(task),
        createdAt: isoFromMs(task.created_at),
        status: statusOf(task.status) ?? 'running',
        creditsUsed: typeof task.consumed_credits === 'number' ? task.consumed_credits : null,
        summary: (echo === null ? null : taskInput(task, echo.field)) || task.type || null
      }))
      return { result: 'ambiguous', candidates }
    },

    async accountOf(_request: ResolvedCloudRequest, _current: TaskHandle | null, ctx: ProviderContext): Promise<ProviderAccount | null> {
      const key = (await ctx.secrets.get('meshy'))?.trim()
      if (key === undefined || key.length === 0) return null
      return { id: `meshy|${baseUrl(ctx)}|${keyFingerprint(key)}`, region: null }
    },

    async balance(ctx: ProviderContext): Promise<Balance | null> {
      const available = await fetchBalance(ctx)
      return { provider: MESHY_ID, unit: 'credits', available, frozen: null, fetchedAt: new Date(ctx.clock.now()).toISOString() }
    },

    async testKey(ctx: ProviderContext, slot: SecretSlot): Promise<SecretTestResult> {
      const started = ctx.clock.now()
      if (slot !== 'meshy') return keyTestResult(slot, 'other', { zh: '该密钥不属于 Meshy。', en: 'This key does not belong to Meshy.', ja: 'この API キーは Meshy のものではありません。' }, null)
      try {
        const available = await fetchBalance(ctx)
        const message = { zh: `密钥有效，余额 ${available} 积分。`, en: `The key works; balance ${available} credits.`, ja: `API キーは有効です。残高は ${available} クレジットです。` }
        return { ...keyTestResult(slot, null, message, ctx.clock.now() - started), balance: { available, frozen: null, unit: 'credits' } }
      } catch (thrown) {
        return brokenKeyTest(slot, thrown, { zh: 'Meshy', en: 'Meshy', ja: 'Meshy' }, ctx.clock.now() - started)
      }
    },

    async listAnimations(ctx: ProviderContext, search: string | null): Promise<AnimationPreset[]> {
      const presets: AnimationPreset[] = []
      for (const row of await readLibrary(ctx, search)) {
        if (row.rigType !== 'biped' && row.rigType !== 'quadruped') continue
        presets.push({ id: row.id, label: sameText(row.name), category: row.category, rigModels: null, rigTypes: [row.rigType] })
      }
      return presets
    }
  }

  async function readLibrary(ctx: ProviderContext, search: string | null): Promise<Array<{ id: string; name: string; category: string | null; rigType: string }>> {
    const query = search !== null && search.trim().length > 0 ? `?search=${encodeURIComponent(search.trim())}` : ''
    const reply = await sendRead(ctx, {
      provider: MESHY_ID,
      url: `${baseUrl(ctx)}/v2/animations/library${query}`,
      headers: await authHeaders(ctx, false),
      timeoutMs: READ_TIMEOUT_MS
    })
    if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
    const rows = z.array(z.unknown()).safeParse(reply.json)
    if (!rows.success) {
      throw fail(MESHY_ID, 'provider', 'Meshy returned an unreadable animation library.', { messageZh: '无法读取 Meshy 返回的动作库。', messageJa: 'Meshy から返されたモーションライブラリを読み取れませんでした。', httpStatus: reply.status, retryable: true })
    }
    const out: Array<{ id: string; name: string; category: string | null; rigType: string }> = []
    for (const row of rows.data) {
      const item = animationItemSchema.safeParse(row)
      if (!item.success) continue
      // rows without `rig_type` predate the quadruped clips: biped
      out.push({ id: String(item.data.action_id), name: item.data.name ?? `#${item.data.action_id}`, category: item.data.category ?? null, rigType: item.data.rig_type ?? 'biped' })
    }
    rememberListing(baseUrl(ctx), out, query.length === 0)
    return out
  }

  async function confirmClipSkeletons(ids: readonly string[], ctx: ProviderContext): Promise<void> {
    const now = new Map((await readLibrary(ctx, null)).map((row) => [row.id, row.rigType]))
    const missing = ids.filter((id) => !now.has(id))
    if (missing.length > 0) {
      throw fail(MESHY_ID, 'validation', `Meshy's animation library has no action ${missing.join(', ')}. Pick the motions again.`, {
        messageZh: `Meshy 动作库中没有以下动作：${missing.join('、')}。请重新选择。`,
        messageJa: `Meshy のモーションライブラリに次のモーションがありません：${missing.join('、')}。選び直してください。`
      })
    }
    const wrong = ids.flatMap((id) => {
      const rigType = now.get(id)
      return rigType !== undefined && !MESHY_CONNECTED_RIG_TYPES.includes(rigType) ? [{ id, rigType }] : []
    })
    if (wrong.length > 0) {
      const list = wrong.map((entry) => `${entry.id}（${entry.rigType === 'quadruped' ? '四足' : entry.rigType}）`).join('、')
      const listEn = wrong.map((entry) => `${entry.id} (${entry.rigType})`).join(', ')
      throw fail(MESHY_ID, 'validation', `These motions are not made for a biped skeleton: ${listEn}. Remove them and submit again.`, {
        messageZh: `以下动作不适用于双足骨架：${list}。请移除后重新提交。`,
        messageJa: `次のモーションは二足のスケルトンに対応していません：${listEn}。取り除いてからもう一度送信してください。`
      })
    }
  }
  return provider
}

export { MESHY_BASE_URL, MESHY_CATALOG } from './catalog'
export { validateMeshy } from './rules'
export { estimateMeshyCost } from './cost'
