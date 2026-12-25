// Tripo V3 image tasks.
// Flow: upload references (file tokens) -> one billed creation POST -> poll `GET /tasks/{id}` -> download.
// There is no cancel endpoint: a task that exists keeps running and is billed.

import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { appError, AppFailure, failure, toAppError } from '@shared/common'
import type { AppError, ErrorKind, JsonObject, LocalizedText, ProviderErrorInfo } from '@shared/common'
import type {
  ConceptImageRequest,
  ImageCost,
  ImageProviderCatalog,
  ViewSlot
} from '@shared/domain/image'
import { retryAfterMs } from '../../../../net/body'
import {
  cancelledFailure,
  clip,
  field,
  hostOf,
  jsonInit,
  parseJsonSafe,
  isAnswerTooLarge,
  readBodyText,
  requestIdOf,
  scrubSecrets,
  stringField,
  throwIfAborted,
  timedFetch,
  trimBaseUrl
} from '../../llm/shared/http'
import { provesRequestNotSent } from '../../model3d/shared/errors'
import { charCount } from '../../model3d/shared/issues'
import { creationUncertain } from '../../model3d/tripo/errors'
import type { ImageProvider, ImageProviderContext, ImageRunRequest, ImageRunResult, Progress, ResolvedImageRef } from '../types'
import { noImageFailure } from '../shared/errors'
import { saveEachResult, saveResultUrl } from '../shared/files'
import { encodeMultipart } from '../shared/multipart'
import { priceOf } from '../shared/price'
import { pixelSize, sizeString } from '../shared/size'
import { descriptorIssues } from '../shared/validate'
import {
  TRIPO_IMAGE_CATALOG,
  TRIPO_IMAGE_LIMITS,
  TRIPO_IMAGE_PATHS,
  TRIPO_IMAGE_TIMING,
  TRIPO_IMAGE_WIRE,
  TRIPO_MULTIVIEW_PRICE,
  TRIPO_NATIVE_TEMPLATES
} from './catalog'

const PROVIDER = 'tripo-image'
const SLOT = 'tripo'

interface Connection {
  base: string
  auth: Record<string, string>
  key: string
}

const taskSchema = z.looseObject({
  task_id: z.string().optional(),
  status: z.string(),
  progress: z.number().nullable().optional(),
  output: z.looseObject({}).nullable().optional(),
  error_code: z.union([z.number(), z.string()]).nullable().optional(),
  error_message: z.string().nullable().optional(),
  error_msg: z.string().nullable().optional(),
  /** Results are past Tripo's 7-day retention; `output` is null then. */
  files_expired: z.boolean().nullable().optional().catch(undefined)
})
type TripoTask = z.infer<typeof taskSchema>

const VIEW_KEYS: ReadonlyArray<{ key: string; view: ViewSlot }> = [
  { key: 'front_view_url', view: 'front' },
  { key: 'left_view_url', view: 'left' },
  { key: 'back_view_url', view: 'back' },
  { key: 'right_view_url', view: 'right' }
]

// errors

function tripoErrorKind(status: number, code: number | null): keyof typeof KIND_TEXT {
  if (status === 401 || code === 1002 || code === 2) return 'auth'
  if (code === 2010) return 'insufficient_credits'
  if (code === 2000) return 'concurrency_limited'
  if (code === 1007 || status === 429) return 'rate_limited'
  if (code === 2008) return 'content_policy'
  if (code === 2001 || code === 2019 || status === 404) return 'not_found'
  if (status === 403) return 'auth'
  if (status >= 500) return 'provider'
  return 'invalid_input'
}

const KIND_TEXT = {
  auth: { zh: 'Tripo 密钥无效，或密钥与所选区域不匹配', en: 'The Tripo key is not valid or belongs to another region', ja: 'Tripo の API キーが無効か、選択したリージョンのキーではありません' },
  insufficient_credits: { zh: 'Tripo 积分不足，请先充值', en: 'The Tripo account has too few credits. Top up first', ja: 'Tripo のクレジットが不足しています。先にチャージしてください' },
  concurrency_limited: {
    zh: 'Tripo 图像任务正在排队，同一账号同时只能运行一个图像任务',
    en: 'The Tripo image task is queued. An account runs one image task at a time',
    ja: 'Tripo の画像タスクは順番待ちです。1 つのアカウントで同時に実行できる画像タスクは 1 件だけです'
  },
  rate_limited: { zh: 'Tripo 请求过于频繁，请稍后再试', en: 'Too many Tripo requests. Try again shortly', ja: 'Tripo へのリクエストが多すぎます。しばらくしてからもう一度お試しください' },
  content_policy: {
    zh: '输入内容未通过 Tripo 的内容审核，请修改描述或参考图',
    en: "The input did not pass Tripo's content moderation. Change the description or the reference image",
    ja: '入力内容が Tripo のコンテンツ審査を通過しませんでした。説明文または参考画像を修正してください'
  },
  not_found: { zh: 'Tripo 找不到该任务或文件', en: 'Tripo cannot find this task or file', ja: 'Tripo でこのタスクまたはファイルが見つかりません' },
  invalid_input: { zh: 'Tripo 拒绝了本次请求', en: 'Tripo rejected the request', ja: 'Tripo がこのリクエストを拒否しました' },
  provider: { zh: 'Tripo 服务返回了错误', en: 'Tripo returned an error', ja: 'Tripo がエラーを返しました' }
} satisfies Partial<Record<ErrorKind, LocalizedText>>

/** Error envelope `{ code, message, suggestion, request_id }`. `key` is scrubbed out of the text. */
function tripoFailure(response: Response, bodyText: string, nowMs: number, key: string): AppFailure {
  const json = parseJsonSafe(bodyText)
  const rawCode = field(json, 'code')
  const code = typeof rawCode === 'number' ? rawCode : null
  const scrub = (text: string | null): string | null => (text === null ? null : scrubSecrets(text, [key]))
  const message = scrub(stringField(json, 'message'))
  const suggestion = scrub(stringField(json, 'suggestion'))
  const kind = tripoErrorKind(response.status, code)
  const text = KIND_TEXT[kind]
  const detail = [message, suggestion].filter((s): s is string => s !== null && s.length > 0).join('; ')
  const retry = retryAfterMs(response.headers, nowMs)
  return new AppFailure(
    appError(kind, `${text.en} (HTTP ${response.status}${code !== null ? `, code ${code}` : ''})${detail ? `: ${clip(detail)}` : ''}`, {
      messageZh: `${text.zh}（HTTP ${response.status}${code !== null ? `，代码 ${code}` : ''}）${detail ? `：${clip(detail)}` : ''}`,
      messageJa: `${text.ja}（HTTP ${response.status}${code !== null ? `、コード ${code}` : ''}）${detail ? `：${clip(detail)}` : ''}`,
      ...(retry === undefined ? {} : { retryAfterMs: retry }),
      provider: {
        provider: PROVIDER,
        code: code === null ? null : String(code),
        httpStatus: response.status,
        requestId: stringField(json, 'request_id') ?? requestIdOf(response.headers),
        message: message === null ? null : clip(message)
      }
    })
  )
}

function indeterminate(reason: LocalizedText, cause?: unknown, provider?: ProviderErrorInfo): AppFailure {
  return new AppFailure(
    appError(
      'submit_indeterminate',
      `The Tripo image task may or may not have been created (${reason.en}). It may have been billed. Check the Tripo console before generating again.`,
      {
        messageZh: `Tripo 图像任务的创建结果未知（${reason.zh}）。可能已计费。请先在 Tripo 控制台核对，再决定是否重新生成。`,
        messageJa: `Tripo の画像タスクが作成されたか確認できません（${reason.ja}）。課金されている可能性があります。Tripo のコンソールで確認してから、生成し直すかどうかを決めてください。`,
        ...(provider === undefined ? {} : { provider })
      }
    ),
    cause === undefined ? undefined : { cause }
  )
}

// Errors about a task that exists and is billed: not retryable, with the task id in `details`.

function stoppedWaiting(taskId: string): AppFailure {
  return new AppFailure(
    appError('cancelled', `Stopped waiting. Tripo can't cancel tasks: image task ${taskId} still finishes and is billed. The result is in the Tripo console.`, {
      messageZh: `已停止等待。Tripo 不支持取消，图像任务 ${taskId} 仍会完成并计费，结果可在 Tripo 控制台查看。`,
      messageJa: `待機をやめました。Tripo はキャンセルに対応していないため、画像タスク ${taskId} は最後まで実行され、課金されます。結果は Tripo のコンソールで確認できます。`,
      details: { taskId }
    })
  )
}

function stillRunning(taskId: string): AppFailure {
  return new AppFailure(
    appError('timeout', `Timed out waiting for Tripo image task ${taskId}. It is still running in the cloud and may be billed. Pick up the result later; generating again may be billed again.`, {
      messageZh: `Tripo 图像任务 ${taskId} 等待超时，仍在云端运行，可能已计费。请稍后找回结果，重新生成可能再次计费。`,
      messageJa: `Tripo の画像タスク ${taskId} が時間内に完了しませんでした。クラウドで実行中のため、課金されている可能性があります。しばらくしてから結果を取り戻してください。生成し直すと再度課金される可能性があります。`,
      retryable: false,
      details: { taskId }
    })
  )
}

function lostContact(taskId: string, cause: AppError): AppFailure {
  return new AppFailure(
    appError(cause.kind, `Could not query Tripo image task ${taskId}: ${cause.message}. It may still be running and may be billed. Pick up the result later; generating again may be billed again.`, {
      messageZh: `无法查询 Tripo 图像任务 ${taskId} 的状态（${cause.messageZh ?? cause.message}）。任务可能仍在运行，可能已计费。请稍后找回结果，重新生成可能再次计费。`,
      messageJa: `Tripo の画像タスク ${taskId} の状態を確認できませんでした（${cause.messageJa ?? cause.message}）。タスクは実行中の可能性があり、課金されている可能性があります。しばらくしてから結果を取り戻してください。生成し直すと再度課金される可能性があります。`,
      retryable: false,
      ...(cause.provider ? { provider: cause.provider } : {}),
      details: { taskId }
    })
  )
}

function resultNotSaved(taskId: string, cause: AppError): AppFailure {
  return new AppFailure(
    appError(cause.kind, `Tripo image task ${taskId} finished and was billed, but its result could not be downloaded: ${cause.message}. Pick up the result later; generating again is billed again.`, {
      messageZh: `Tripo 图像任务 ${taskId} 已完成并计费，但结果下载失败（${cause.messageZh ?? cause.message}）。请稍后找回结果，重新生成将再次计费。`,
      messageJa: `Tripo の画像タスク ${taskId} は完了し課金されましたが、結果をダウンロードできませんでした（${cause.messageJa ?? cause.message}）。しばらくしてから結果を取り戻してください。生成し直すと再度課金されます。`,
      retryable: false,
      ...(cause.provider ? { provider: cause.provider } : {}),
      details: { taskId }
    })
  )
}

// 429 handling

/** `Retry-After`, else `X-RateLimit-Reset` (unix seconds), else a doubling default. In ms. */
function busyDelayMs(headers: Headers, nowMs: number, attempt: number): number {
  const retryAfter = retryAfterMs(headers, nowMs)
  const reset = Number(headers.get('x-ratelimit-reset') ?? '')
  const untilReset = Number.isFinite(reset) && reset > 0 ? reset * 1000 - nowMs : 0
  const wanted = retryAfter ?? (untilReset > 0 ? untilReset : TRIPO_IMAGE_LIMITS.busyFirstDelayMs * 2 ** Math.min(attempt, 4))
  return Math.min(TRIPO_IMAGE_LIMITS.busyMaxDelayMs, Math.max(1_000, wanted))
}

async function sleepOrCancel(ctx: ImageProviderContext, ms: number): Promise<void> {
  try {
    await ctx.clock.sleep(ms, ctx.signal)
  } catch {
    throw cancelledFailure()
  }
}

async function sendPastBusy(send: () => Promise<Response>, ctx: ImageProviderContext, onWait: () => void): Promise<Response> {
  const started = ctx.clock.now()
  for (let attempt = 0; ; attempt++) {
    const response = await send()
    if (response.status !== 429) return response
    const delay = busyDelayMs(response.headers, ctx.clock.now(), attempt)
    if (ctx.clock.now() - started + delay > TRIPO_IMAGE_LIMITS.busyWaitMs) return response
    void response.body?.cancel().catch(() => undefined)
    onWait()
    await sleepOrCancel(ctx, delay)
  }
}

// request planning

function isMultiview(request: ConceptImageRequest): boolean {
  return request.task === 'edit' && request.template === 'multiview_native'
}

function nativeTemplate(request: ConceptImageRequest): string | null {
  if (request.task !== 'edit') return null
  if (request.template === 'clean_up') return TRIPO_NATIVE_TEMPLATES.clean_up
  if (request.template === 'repose' && request.pose !== null) return TRIPO_NATIVE_TEMPLATES.repose[request.pose] ?? null
  return null
}

function renderFields(run: ImageRunRequest): JsonObject {
  const { request } = run
  const wire = TRIPO_IMAGE_WIRE[request.model]
  const out: JsonObject = { model: request.model, output_format: 'png' }
  if (!wire) return out
  if (wire.size.mode === 'pixels') {
    out['size'] = sizeString(pixelSize(request.resolutionTier, request.aspectRatio, wire.size.rule))
  } else {
    out['aspect_ratio'] = request.aspectRatio
    const tierName = wire.size.tierNames?.[request.resolutionTier]
    if (tierName !== undefined) out['size'] = tierName
  }
  const quality = wire.quality?.[request.quality]
  if (quality !== undefined) out['quality'] = quality
  if (wire.background) out['background'] = request.background
  if (wire.watermark) out['watermark'] = false
  return out
}

function listItems(list: string | null): string[] {
  return (list ?? '')
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** Adds `--no a, b, c`; drops items from the end until the prompt fits `maxChars`. */
function withNegativeSuffix(prompt: string, negative: string | null, maxChars: number | null): string {
  if (prompt.trim().length === 0) return prompt
  const items = listItems(negative)
  while (items.length > 0) {
    const text = `${prompt} --no ${items.join(', ')}`
    if (maxChars === null || charCount(text) <= maxChars) return text
    items.pop()
  }
  return prompt
}

function withAvoidSentence(prompt: string, userNegative: string | null, lang: 'zh' | 'en', maxChars: number | null): string {
  const items = listItems(userNegative)
  const body = prompt.trimEnd()
  if (items.length === 0 || body.length === 0) return prompt
  const closed = /[.。!！?？]$/u.test(body) ? body : body + (lang === 'zh' ? '。' : '.')
  const text = lang === 'zh' ? `${closed}不要出现：${items.join('、')}。` : `${closed} Do not include: ${items.join(', ')}.`
  return maxChars === null || charCount(text) <= maxChars ? text : prompt
}

// adapter

export function createTripoImageProvider(): ImageProvider {
  function catalog(): ImageProviderCatalog {
    return TRIPO_IMAGE_CATALOG
  }

  function validate(run: ImageRunRequest): Array<{ code: string; message: LocalizedText }> {
    if (isMultiview(run.request)) {
      // the multiview endpoint takes one image and no model, size or prompt
      return descriptorIssues(run).filter((issue) => issue.code.startsWith('ref') || issue.code === 'too_many_refs')
    }
    return descriptorIssues(run)
  }

  function estimateCost(request: ConceptImageRequest): ImageCost | null {
    if (isMultiview(request)) return priceOf(TRIPO_MULTIVIEW_PRICE, { ...request, count: 1 })
    const wire = TRIPO_IMAGE_WIRE[request.model]
    return wire ? priceOf(wire.price, request) : null
  }

  async function connection(ctx: ImageProviderContext): Promise<Connection> {
    const key = await ctx.secrets.get(ctx.tripo?.slot ?? SLOT)
    if (!key) throw failure('auth', 'No Tripo API key is stored. Enter it in Settings → 3D providers.', '尚未填写 Tripo API 密钥，请在「设置 → 生成服务」中填写', 'Tripo の API キーが未入力です。「設定 → 生成サービス」で入力してください。')
    if (!ctx.tripo) {
      throw new AppFailure(
        appError('validation', 'The Tripo region is not set. Test the Tripo key in Settings → 3D providers first.', { messageZh: 'Tripo 区域尚未确定，请先在「设置 → 生成服务」中测试 Tripo 密钥', messageJa: 'Tripo のリージョンが未確定です。先に「設定 → 生成サービス」で Tripo の API キーをテストしてください。' })
      )
    }
    return { base: trimBaseUrl(ctx.tripo.baseUrl), auth: { authorization: `Bearer ${key}` }, key }
  }

  async function uploadRef(ref: ResolvedImageRef, conn: Connection, ctx: ImageProviderContext): Promise<string> {
    const multipart = encodeMultipart(
      [{ name: 'file', filename: basename(ref.path), contentType: ref.mime, data: new Uint8Array(await readFile(ref.path)) }],
      `${ctx.clock.now()}${ref.imageId}`
    )
    const response = await sendPastBusy(
      () =>
        timedFetch(
          ctx,
          conn.base + TRIPO_IMAGE_PATHS.upload,
          { method: 'POST', headers: { ...conn.auth, 'content-type': multipart.contentType }, body: multipart.body },
          TRIPO_IMAGE_TIMING.uploadTimeoutMs
        ),
      ctx,
      () => ctx.log.info('tripo-image: upload rate limit reached, waiting')
    )
    const text = await readBodyText(response, ctx.signal)
    if (!response.ok) throw tripoFailure(response, text, ctx.clock.now(), conn.key)
    const token = stringField(field(parseJsonSafe(text), 'data'), 'file_token')
    if (!token) {
      throw new AppFailure(
        appError('provider', 'The reference image could not be uploaded. Try again.', {
          messageZh: '参考图上传失败，请重试',
          messageJa: '参考画像をアップロードできませんでした。もう一度お試しください。',
          retryable: true,
          provider: { provider: PROVIDER, code: 'no_file_token', httpStatus: response.status, requestId: requestIdOf(response.headers), message: null }
        })
      )
    }
    return token
  }

  async function createTask(path: string, body: JsonObject, conn: Connection, ctx: ImageProviderContext, onProgress?: Progress): Promise<string> {
    const response = await sendPastBusy(
      async () => {
        throwIfAborted(ctx.signal)
        try {
          return await ctx.fetch(conn.base + path, { ...jsonInit(body, conn.auth), signal: AbortSignal.timeout(TRIPO_IMAGE_TIMING.createTimeoutMs) })
        } catch (thrown) {
          if (provesRequestNotSent(thrown)) {
            throw thrown instanceof AppFailure
              ? thrown
              : new AppFailure(appError('network', `Could not reach ${hostOf(conn.base)}. Check the network or the proxy settings.`, { messageZh: `无法连接 ${hostOf(conn.base)}，请检查网络或代理设置`, messageJa: `${hostOf(conn.base)} に接続できません。ネットワークまたはプロキシの設定を確認してください。` }), {
                  cause: thrown
                })
          }
          throw indeterminate({ en: 'the request was interrupted', zh: '请求中断', ja: 'リクエストの中断' }, thrown)
        }
      },
      ctx,
      () => onProgress?.({ stage: 'queued', progress: null })
    )
    let text: string
    try {
      text = await readBodyText(response, ctx.signal)
    } catch (thrown) {
      throw indeterminate(
        isAnswerTooLarge(thrown)
          ? { en: `HTTP ${response.status}, the answer was too large to read`, zh: `HTTP ${response.status}，响应内容过大`, ja: `HTTP ${response.status}、応答が大きすぎます` }
          : { en: `HTTP ${response.status}, the answer was cut off`, zh: `HTTP ${response.status}，响应内容不完整`, ja: `HTTP ${response.status}、応答が途中で切れました` },
        thrown
      )
    }
    const json = parseJsonSafe(text)
    const rawCode = field(json, 'code')
    const code = typeof rawCode === 'number' ? rawCode : null
    if (!response.ok || (code !== null && code !== 0)) {
      const answer = tripoFailure(response, text, ctx.clock.now(), conn.key)
      if (creationUncertain(response.status, code)) {
        const reason = { en: `HTTP ${response.status}${code === null ? '' : `, code ${code}`}`, ja: `HTTP ${response.status}${code === null ? '' : `、コード ${code}`}`, zh: `HTTP ${response.status}${code === null ? '' : `，代码 ${code}`}` }
        throw indeterminate(reason, undefined, answer.error.provider)
      }
      throw answer
    }
    const taskId = stringField(field(json, 'data'), 'task_id')
    if (!taskId) throw indeterminate({ en: 'the answer carried no task id', zh: '响应中没有任务 ID', ja: '応答にタスク ID がありません' })
    return taskId
  }

  async function readTask(taskId: string, conn: Connection, ctx: ImageProviderContext): Promise<TripoTask> {
    const response = await timedFetch(ctx, `${conn.base}${TRIPO_IMAGE_PATHS.task}/${encodeURIComponent(taskId)}`, { method: 'GET', headers: conn.auth }, 30_000)
    const text = await readBodyText(response, ctx.signal)
    if (!response.ok) throw tripoFailure(response, text, ctx.clock.now(), conn.key)
    const parsed = taskSchema.safeParse(field(parseJsonSafe(text), 'data'))
    if (!parsed.success) {
      throw new AppFailure(
        appError('provider', 'Tripo answered the task query with unreadable data', {
          messageZh: 'Tripo 返回的任务信息无法识别',
          messageJa: 'Tripo から返されたタスク情報を読み取れませんでした',
          provider: { provider: PROVIDER, code: 'bad_response', httpStatus: response.status, requestId: requestIdOf(response.headers), message: null }
        })
      )
    }
    return parsed.data
  }

  /** Polls until the task ends and throws unless it succeeded. Network errors, 5xx and 429 are polled through. */
  async function waitForTask(taskId: string, conn: Connection, ctx: ImageProviderContext, onProgress?: Progress): Promise<TripoTask> {
    const started = ctx.clock.now()
    let failures = 0
    let lastFailure: AppError | null = null
    for (;;) {
      const elapsed = ctx.clock.now() - started
      if (elapsed > TRIPO_IMAGE_TIMING.taskTimeoutMs) throw lastFailure === null ? stillRunning(taskId) : lostContact(taskId, lastFailure)
      const interval = elapsed < 60_000 ? TRIPO_IMAGE_TIMING.firstPollMs : TRIPO_IMAGE_TIMING.laterPollMs
      await sleepOrCancel(ctx, Math.min(TRIPO_IMAGE_TIMING.pollBackoffMaxMs, interval * 2 ** Math.min(failures, 5)))

      let task: TripoTask
      try {
        task = await readTask(taskId, conn, ctx)
        failures = 0
        lastFailure = null
      } catch (thrown) {
        const error = toAppError(thrown)
        if (error.kind === 'cancelled') throw thrown
        if (!error.retryable) throw lostContact(taskId, error)
        failures++
        lastFailure = error
        if (failures === 1) ctx.log.warn('tripo-image: polling failed, trying again', { taskId, kind: error.kind })
        continue
      }

      switch (task.status) {
        case 'queued':
          onProgress?.({ stage: 'queued', progress: null })
          break
        case 'running':
          onProgress?.({ stage: 'generating', progress: typeof task.progress === 'number' ? Math.min(100, Math.max(0, task.progress)) : null })
          break
        case 'success':
          return task
        case 'failed':
        case 'cancelled':
        case 'banned':
        case 'expired': {
          const code = task.error_code === null || task.error_code === undefined ? null : String(task.error_code)
          const said = task.error_message ?? task.error_msg ?? null
          const message = said === null ? null : clip(scrubSecrets(said, [conn.key]))
          const policy = code === '2008' || task.status === 'banned'
          throw new AppFailure(
            appError(policy ? 'content_policy' : 'provider', policy ? 'The input did not pass Tripo’s content moderation. Change the description or the reference image. Check the Tripo console for charges.' : `The Tripo image task ${task.status === 'expired' ? 'expired' : task.status === 'cancelled' ? 'was canceled' : 'failed'}${message ? `: ${message}` : ''}. Check the Tripo console for charges.`, {
              messageZh: policy ? '输入内容未通过 Tripo 的内容审核，请修改描述或参考图。扣费情况请以 Tripo 控制台为准。' : `Tripo 图像任务${task.status === 'expired' ? '已过期' : task.status === 'cancelled' ? '已被取消' : '失败'}${message ? `：${message}` : ''}。扣费情况请以 Tripo 控制台为准。`,
              messageJa: policy ? '入力内容が Tripo のコンテンツ審査を通過しませんでした。説明文または参考画像を修正してください。課金の状況は Tripo のコンソールで確認してください。' : `Tripo の画像タスク${task.status === 'expired' ? 'が期限切れになりました' : task.status === 'cancelled' ? 'がキャンセルされました' : 'が失敗しました'}${message ? `：${message}` : ''}。課金の状況は Tripo のコンソールで確認してください。`,
              retryable: !policy,
              provider: { provider: PROVIDER, code, httpStatus: 200, requestId: taskId, message },
              details: { taskId, taskFinal: true }
            })
          )
        }
        default:
          throw new AppFailure(
            appError('provider', `Tripo image task ${taskId} answered with an unknown status "${String(task.status)}". Pick it up again later.`, {
              messageZh: `Tripo 图像任务 ${taskId} 返回了未知状态「${String(task.status)}」，请稍后再次找回`,
              messageJa: `Tripo の画像タスク ${taskId} から不明な状態「${String(task.status)}」が返されました。しばらくしてから、もう一度結果を取り戻してください。`,
              retryable: false,
              provider: { provider: PROVIDER, code: null, httpStatus: 200, requestId: taskId, message: String(task.status) },
              details: { taskId, status: String(task.status) }
            })
          )
      }
    }
  }

  /** One image, or four labelled views, flat or nested (both are documented). */
  function outputUrls(task: TripoTask): Array<{ url: string; view: ViewSlot | null; key: string }> {
    const output = task.output ?? {}
    const nested = field(output, 'generate_multiview_image')
    const views = VIEW_KEYS.flatMap(({ key, view }) => {
      const url = stringField(output, key) ?? stringField(nested, key)
      return url ? [{ url, view, key }] : []
    })
    if (views.length > 0) return views
    const single = stringField(output, 'generated_image_url')
    return single ? [{ url: single, view: null, key: 'generated_image_url' }] : []
  }

  async function collect(task: TripoTask, taskId: string, conn: Connection, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    if (task.files_expired === true) {
      throw new AppFailure(
        appError('expired', 'Tripo deletes task images after 7 days, so they can no longer be downloaded. Check the Tripo console for charges.', {
          messageZh: 'Tripo 仅保留图片 7 天，此任务的图片已无法下载。扣费情况请以 Tripo 控制台为准。',
          messageJa: 'Tripo の 7 日間の保存期間が過ぎたため、このタスクの画像はダウンロードできません。課金の状況は Tripo のコンソールで確認してください。',
          retryable: false,
          provider: { provider: PROVIDER, code: null, httpStatus: null, requestId: null, message: 'files_expired' },
          details: { taskId }
        })
      )
    }
    const outputs = outputUrls(task)
    if (outputs.length === 0) throw noImageFailure(PROVIDER, `task ${taskId} succeeded without an image URL`)
    const listedViews = outputs.flatMap((o) => (o.view === null ? [] : [o.view]))
    const multiview = listedViews.length > 0
    if (multiview) ctx.onResultsListed?.({ expected: VIEW_KEYS.map((v) => v.view), listed: listedViews })
    const held = multiview ? outputs.filter((o) => o.view !== null && ctx.haveResult?.(o.view) === true) : []
    const wanted = outputs.filter((o) => !held.includes(o))
    if (wanted.length === 0) return { files: [], lost: 0 }
    try {
      return await saveEachResult(
        wanted,
        (output, index) => {
          const refresh = async (): Promise<string> => {
            // every task query signs the URLs anew
            const fresh = outputUrls(await readTask(taskId, conn, ctx)).find((o) => o.key === output.key)
            if (!fresh) throw noImageFailure(PROVIDER, `task ${taskId} no longer lists ${output.key}`)
            return fresh.url
          }
          return saveResultUrl(output.url, outDir, output.view ?? `image-${index + 1}`, output.view, PROVIDER, ctx, refresh)
        },
        PROVIDER,
        ctx,
        onProgress
      )
    } catch (thrown) {
      const error = toAppError(thrown)
      if (error.kind === 'cancelled') throw thrown
      if (held.length > 0) {
        ctx.log.warn('tripo-image: the missing views could not be saved', { taskId, kind: error.kind, message: error.message })
        return { files: [], lost: 0 }
      }
      throw resultNotSaved(taskId, error)
    }
  }

  async function run(runRequest: ImageRunRequest, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    const conn = await connection(ctx)
    const { request, refs, model } = runRequest
    const multiview = isMultiview(request)
    const maxChars = model.maxPromptChars

    const tokens: string[] = []
    const subject = refs.find((ref) => ref.role === 'subject') ?? refs[0]
    const toUpload = multiview ? (subject ? [subject] : []) : refs
    const uploadedAt: number[] = []
    for (const [index, ref] of toUpload.entries()) {
      onProgress?.({ stage: 'uploading', progress: Math.round((index / toUpload.length) * 100) })
      const windowStart = uploadedAt[uploadedAt.length - TRIPO_IMAGE_LIMITS.uploadsPerMinute]
      if (windowStart !== undefined) {
        const wait = windowStart + 60_000 - ctx.clock.now()
        if (wait > 0) await sleepOrCancel(ctx, wait)
      }
      uploadedAt.push(ctx.clock.now())
      tokens.push(await uploadRef(ref, conn, ctx))
    }

    let path: string
    let body: JsonObject
    if (multiview) {
      path = TRIPO_IMAGE_PATHS.imageToMultiview
      body = { input: tokens[0] as string }
    } else if (request.task === 'edit') {
      path = TRIPO_IMAGE_PATHS.imageToImage
      body = renderFields(runRequest)
      if (tokens.length === 1) body['input'] = tokens[0] as string
      else body['inputs'] = tokens
      const template = nativeTemplate(request)
      if (template !== null) {
        body['template'] = template
        const note = request.prompt.trim()
        if (note.length > 0) body['prompt'] = note
      } else {
        body['prompt'] = withAvoidSentence(runRequest.prompt, request.negativePrompt, model.promptLang === 'zh' ? 'zh' : 'en', maxChars)
      }
    } else {
      path = TRIPO_IMAGE_PATHS.textToImage
      const suffix = TRIPO_IMAGE_WIRE[request.model]?.negativeSuffix === true
      body = { ...renderFields(runRequest), prompt: suffix ? withNegativeSuffix(runRequest.prompt, runRequest.negativePrompt, maxChars) : runRequest.prompt }
    }

    onProgress?.({ stage: 'queued', progress: null })
    const taskId = await createTask(path, body, conn, ctx, onProgress)
    ctx.onTaskCreated?.(taskId, ctx.tripo?.region ?? null)
    ctx.log.info('tripo-image: task created', { taskId, path })

    return await settle(taskId, conn, outDir, ctx, onProgress)
  }

  async function settle(taskId: string, conn: Connection, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    try {
      const task = await waitForTask(taskId, conn, ctx, onProgress)
      ctx.onTaskSettled?.(taskId)
      const saved = await collect(task, taskId, conn, outDir, ctx, onProgress)
      onProgress?.({ stage: 'downloading', progress: 100 })
      return saved
    } catch (thrown) {
      if (toAppError(thrown).kind === 'cancelled') throw stoppedWaiting(taskId)
      throw thrown
    }
  }

  async function resume(taskId: string, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    const conn = await connection(ctx)
    onProgress?.({ stage: 'queued', progress: null })
    return await settle(taskId, conn, outDir, ctx, onProgress)
  }

  return { id: 'tripo-image', catalog, validate, estimateCost, run, resume }
}
