import { appError } from '@shared/common'
import type { JsonObject } from '@shared/common'
import { RIG_TYPES } from '@shared/domain/provider'
import type { CloudOp, OutputRole, ProviderOutput, RigType, TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import { tripoTaskExpiry } from '@shared/domain/retention'
import { urlExtension } from '../../../../net/download'
import { addStrike, blankSnapshot, clearStrikes, estimatedProgress, pollIntervalForAge } from '../shared/polling'
import { tripoFilesExpiredError, tripoTaskError } from './errors'
import { taskCreatedMs } from './wire'
import type { TripoTask } from './wire'

export const STAGE_RIG_CHECK = 'rig_check'
export const STAGE_RIG = 'rig'

export interface HandleState {
  taskType: string
  /** Epoch ms on the local clock. */
  startedAt: number
  keyFp: string
  stage: string | null
  /** Median duration, null = unknown. */
  typicalSec: number | null
  /** Quad results arrive as FBX. */
  quad?: boolean
  rigModel?: string
  /** `RIG_PLAN`; absent = created before v3.0, bipeds use v1.0. */
  rigPlan?: number
  rigType?: string
  requestedRigType?: string
  /** `provider` | `mixamo`; only provider names can be retargeted. */
  skeleton?: string
  checkTaskId?: string
  animations?: string[]
}

export function newHandle(op: CloudOp, taskId: string, region: string, state: HandleState): TaskHandle {
  const data: JsonObject = { strikes: 0, lastStatus: 'queued' }
  for (const [key, value] of Object.entries(state)) {
    if (value !== undefined) data[key] = value as JsonObject[string]
  }
  // Tripo keeps results 7 days
  return { provider: 'tripo', op, taskId, region, expiresAt: tripoTaskExpiry(state.startedAt), data }
}

function stageOf(handle: TaskHandle): string | null {
  const stage = handle.data['stage']
  return typeof stage === 'string' ? stage : null
}

function startedAtOf(handle: TaskHandle, nowMs: number): number {
  const started = handle.data['startedAt']
  return typeof started === 'number' && Number.isFinite(started) ? started : nowMs
}

function lastStatusOf(handle: TaskHandle): 'queued' | 'running' {
  return handle.data['lastStatus'] === 'running' ? 'running' : 'queued'
}

function baseSnapshot(handle: TaskHandle, nowMs: number): TaskSnapshot {
  return { ...blankSnapshot(handle, 'running'), stage: stageOf(handle), nextPollMs: pollIntervalForAge(nowMs - startedAtOf(handle, nowMs)) }
}

/** Repeats the last known state; five polls in a row make the task `lost` (a new id can lag in the index). */
export function unseenSnapshot(handle: TaskHandle, reason: 'missed' | 'unknown', nowMs: number): TaskSnapshot {
  const struck = addStrike(handle)
  const snapshot = baseSnapshot(struck.handle, nowMs)
  if (struck.lost) return { ...snapshot, status: 'lost', lostReason: reason }
  return { ...snapshot, status: lastStatusOf(handle), progress: null }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function isHttps(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\//i.test(value)
}

function primaryRole(op: CloudOp): OutputRole {
  if (op === 'rig') return 'rig'
  if (op === 'animate') return 'animation'
  return 'model'
}

function animationsOf(handle: TaskHandle): string[] {
  const list = handle.data['animations']
  return Array.isArray(list) ? list.filter((a): a is string => typeof a === 'string') : []
}

/**
 * Scaling Tripo applied to an uploaded or linked model (Import Model docs):
 * normalized = original × `normalize_scale` + a translation. Absent for task-id input.
 */
export function importNormalizationOf(output: Record<string, unknown>): JsonObject | null {
  const scale = output['normalize_scale']
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return null
  return { scale }
}

/** V3 merges V2's model keys into `model_url` (= pbr_model > model > base_model); old spellings are accepted. */
export function outputsOf(handle: TaskHandle, output: Record<string, unknown>): ProviderOutput[] {
  const outputs: ProviderOutput[] = []
  const seen = new Set<string>()
  const add = (role: OutputRole, url: unknown, label: string | null, primary = false): boolean => {
    if (!isHttps(url) || seen.has(url)) return false
    seen.add(url)
    outputs.push({ role, primary, url, format: urlExtension(url), label })
    return true
  }

  const role = primaryRole(handle.op)
  const animations = animationsOf(handle)
  const multi = Array.isArray(output['model_urls']) ? output['model_urls'].filter(isHttps) : []
  const main =
    [output['model_url'], output['pbr_model_url'], output['pbr_model'], output['model'], output['base_model_url'], output['base_model'], multi[0]].find(isHttps) ?? null

  if (main !== null) {
    // a `model_url` outside `model_urls` is the combined file without a clip name
    const mainIndex = multi.indexOf(main)
    const clip = mainIndex >= 0 ? animations[mainIndex] : animations.length === 1 ? animations[0] : undefined
    add(role, main, handle.op === 'animate' ? (clip ?? null) : null, true)
  }
  multi.forEach((url, index) => {
    add(role, url, handle.op === 'animate' ? (animations[index] ?? `animation_${index + 1}`) : `model_${index + 1}`)
  })
  add('pbr_model', output['pbr_model_url'] ?? output['pbr_model'], null)
  add('base_model', output['base_model_url'] ?? output['base_model'], null)
  add('thumbnail', output['rendered_image_url'] ?? output['rendered_image'], 'rendered_image')
  add('preview', output['generated_image_url'] ?? output['generated_image'], 'generated_image')
  return outputs
}

function detectedRigType(output: Record<string, unknown>): RigType | null {
  const raw = str(output['rig_type']) ?? str(output['topology'])
  return raw !== null && (RIG_TYPES as readonly string[]).includes(raw) ? (raw as RigType) : null
}

export function snapshotFromTask(handle: TaskHandle, task: TripoTask, nowMs: number): TaskSnapshot {
  const status = (task.status ?? '').toLowerCase()
  const known = ['queued', 'running', 'success', 'failed', 'cancelled', 'banned', 'expired'].includes(status)
  if (!known) return unseenSnapshot(handle, 'unknown', nowMs)

  const stage = stageOf(handle)
  const output = task.output ?? {}
  const credits = typeof task.credits_consumed === 'number' ? task.credits_consumed : null
  const queued = typeof task.queuing_num === 'number' && task.queuing_num >= 0 ? task.queuing_num : null
  const createdMs = taskCreatedMs(task)

  let next = clearStrikes(handle)
  const setData = (patch: JsonObject): void => {
    next = { ...next, data: { ...next.data, ...patch } }
  }
  if (typeof task.type === 'string' && task.type !== '' && next.data['taskType'] !== task.type) setData({ taskType: task.type })
  if (status === 'queued' || status === 'running') {
    if (next.data['lastStatus'] !== status) setData({ lastStatus: status })
  }

  const snapshot = (patch: Partial<TaskSnapshot>): TaskSnapshot => ({ ...baseSnapshot(next, nowMs), creditsUsed: credits, ...patch, handle: next })
  // the pre-check is the first tenth of the bar
  const twoStage = stage === STAGE_RIG && typeof handle.data['checkTaskId'] === 'string'
  const scale = (p: number): number => {
    const clamped = Math.min(100, Math.max(0, p))
    if (stage === STAGE_RIG_CHECK) return Math.round(clamped * 0.1)
    return twoStage ? Math.round(10 + clamped * 0.9) : Math.round(clamped)
  }

  switch (status) {
    case 'queued':
      return snapshot({ status: 'queued', progress: scale(0), queuePosition: queued })

    case 'running': {
      if (typeof task.progress === 'number' && Number.isFinite(task.progress)) {
        return snapshot({ status: 'running', progress: scale(task.progress) })
      }
      const typical = handle.data['typicalSec']
      const estimate = estimatedProgress(nowMs - (createdMs ?? startedAtOf(handle, nowMs)), typeof typical === 'number' ? typical : null)
      return snapshot({ status: 'running', progress: estimate === null ? null : scale(estimate), progressEstimated: estimate !== null })
    }

    case 'success': {
      if (stage === STAGE_RIG_CHECK) {
        const verdict = output['riggable']
        const rigType = detectedRigType(output)
        if (typeof verdict !== 'boolean') {
          return snapshot({
            status: 'failed',
            progress: null,
            nextPollMs: null,
            error: {
              kind: 'provider',
              message: 'The rig pre-check finished without a verdict. Try again.',
              messageZh: '绑骨预检已结束但未给出结论。请重试。',
              messageJa: 'リギングの事前チェックは終了しましたが、判定が返されませんでした。もう一度お試しください。',
              retryable: true,
              provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: null }
            }
          })
        }
        const info: JsonObject = { riggable: verdict, rigType }
        if (!verdict) {
          return snapshot({
            status: 'failed',
            progress: null,
            nextPollMs: null,
            info,
            error: {
              kind: 'invalid_input',
              message: 'Tripo cannot rig this model (it did not pass the rig pre-check)',
              messageZh: 'Tripo 判定该模型无法绑骨（绑骨预检未通过）',
              messageJa: 'Tripo ではこのモデルをリギングできません（リギングの事前チェックで不可と判定されました）',
              retryable: false,
              provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: null }
            }
          })
        }
        const requested = RIG_TYPES.find((t) => t === handle.data['requestedRigType']) ?? null
        const chosen = requested ?? rigType
        if (chosen === null) {
          return snapshot({
            status: 'failed',
            progress: null,
            nextPollMs: null,
            info,
            error: {
              kind: 'invalid_input',
              message: 'The rig pre-check could not detect the rig type. Choose the rig type yourself and try again',
              messageZh: '绑骨预检未能识别骨架类型，请手动选择骨架类型后重试',
              messageJa: 'リギングの事前チェックでスケルトンの種類を判定できませんでした。種類を手動で選んで、もう一度お試しください',
              retryable: false,
              provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: str(output['rig_type']) }
            }
          })
        }
        setData({ rigType: chosen })
        return snapshot({ status: 'running', progress: 10, needsAdvance: true, info })
      }

      // past the 7-day retention: success with `files_expired`
      if (task.files_expired === true) {
        return snapshot({ status: 'failed', progress: null, nextPollMs: null, error: tripoFilesExpiredError(handle.taskId) })
      }
      const outputs = outputsOf(next, output)
      if (!outputs.some((o) => o.primary)) {
        const keys = Object.keys(output)
        return snapshot({
          status: 'failed',
          progress: null,
          nextPollMs: null,
          error: appError('provider', 'The Tripo task finished, but its result has no model file. Try again later. Check the Tripo console for charges.', {
            messageZh: 'Tripo 任务已完成，但结果中没有模型文件，请稍后重试。扣费情况请以 Tripo 控制台为准。',
            messageJa: 'Tripo のタスクは完了しましたが、結果にモデルファイルがありません。しばらくしてからもう一度お試しください。課金の状況は Tripo のコンソールで確認してください。',
            retryable: false,
            provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: null },
            details: { taskId: handle.taskId, outputKeys: keys }
          })
        })
      }
      const info: JsonObject = {}
      if (handle.op === 'rig') {
        info['rigType'] = str(handle.data['rigType'])
        info['rigModel'] = str(handle.data['rigModel'])
      }
      const normalization = importNormalizationOf(output)
      if (normalization !== null) info['importNormalization'] = normalization
      return snapshot({ status: 'succeeded', progress: 100, nextPollMs: null, outputs, info })
    }

    case 'cancelled':
      return snapshot({ status: 'cancelled', progress: null, nextPollMs: null })

    default: {
      const code = typeof task.error_code === 'number' ? task.error_code : typeof task.error_code === 'string' && task.error_code !== '' ? Number(task.error_code) : null
      const message = task.error_message ?? task.error_msg ?? null
      return snapshot({
        status: 'failed',
        progress: null,
        nextPollMs: null,
        error: tripoTaskError(status, code !== null && Number.isFinite(code) ? code : null, message)
      })
    }
  }
}

/** ISO-8601 or unix seconds. */
export function isoOrNull(value: string | number | null | undefined): string | null {
  const ms = taskCreatedMs({ created_at: value ?? null })
  return ms === null ? null : new Date(ms).toISOString()
}
