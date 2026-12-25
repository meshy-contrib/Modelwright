// TokenHub HTTP calls. Non-2xx answers carry `{ "error": { code, type, message, message_zh, request_id } }` (/131595).
// Failed jobs and unknown job ids come back as HTTP 200 with `status: "failed"` and an `error` object.

import { createHash } from 'node:crypto'
import { AppFailure, abortError, messageOf } from '@shared/common'
import type { AppError, JsonObject } from '@shared/common'
import { megabytes } from '@shared/data/checklists'
import type { Model3dProviderSettings } from '@shared/domain/settings'
import { retryAfterMs } from '../../../../net/body'
import { trimBaseUrl } from '../../llm/shared/http'
import { fail, indeterminateFailure, providerError } from '../shared/errors'
import { creationStatusKind, excerpt, lostCreation, sendCreation, sendRead } from '../shared/http'
import type { HttpReply } from '../shared/http'
import type { ProviderContext } from '../types'
import { HUNYUAN_ID, REQUEST_MAX_BYTES, TOKENHUB_CONSOLE, TOKENHUB_REGIONS, isHunyuanRegionId } from './catalog'
import type { HunyuanRegionId } from './catalog'
import { errorBodySchema, jobSchema } from './schema'
import type { HunyuanJob } from './schema'

export interface Endpoint {
  region: HunyuanRegionId | 'custom'
  baseUrl: string
  key: string
}

const PROBE_TIMEOUT_MS = 20_000

export function keyFingerprint(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

export async function readKey(ctx: Pick<ProviderContext, 'secrets'>): Promise<string | null> {
  const key = (await ctx.secrets.get('hunyuan'))?.trim()
  return key === undefined || key.length === 0 ? null : key
}

async function requireKey(ctx: Pick<ProviderContext, 'secrets'>): Promise<string> {
  const key = await readKey(ctx)
  if (key === null) {
    throw fail(HUNYUAN_ID, 'auth', 'No TokenHub API key is stored for Hunyuan3D. Enter it in Settings → 3D providers.', {
      messageZh: '尚未填写混元生3D 的 TokenHub 密钥，请在「设置 → 生成服务」中填写。',
      messageJa: 'Hunyuan3D 用の TokenHub の API キーが未入力です。「設定 → 生成サービス」で入力してください。'
    })
  }
  return key
}

export function overrideBase(settings: Model3dProviderSettings): string | null {
  return trimBaseUrl(settings.baseUrl ?? '') || null
}

function regionCacheKey(keyFp: string): string {
  return `hunyuan:region:${keyFp}`
}

function headersFor(ctx: Pick<ProviderContext, 'appVersion'>, key: string): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': `Modelwright/${ctx.appVersion}`
  }
}

// errors

interface ErrorClass {
  kind: AppError['kind']
  retryable: boolean
  zh: string
  en: string
  ja: string
}

const KEY_PAGE = `${TOKENHUB_CONSOLE}/apikey`

/** Codes from /131595: business codes have six digits, task errors are `FailedOperation.*` strings. */
export function classifyError(code: string | null, message: string | null, httpStatus: number | null): ErrorClass {
  const c = code ?? ''
  const m = message ?? ''
  const tail = m.length > 0 ? `：${m}` : ''
  const tailEn = m.length > 0 ? ` (${m})` : ''

  // credentials
  if (/^40100[1-5]$/.test(c)) {
    return {
      kind: 'auth',
      retryable: false,
      zh: `TokenHub 拒绝了此密钥${tail}。请在 TokenHub「API Key 管理」中确认密钥以 sk- 开头、已启用，且地域与应用中所选一致（${KEY_PAGE}）。`,
      en: `TokenHub rejected the API key${tailEn}. In TokenHub's API Key management, check that the key starts with sk-, is enabled and belongs to the region selected in the app (${KEY_PAGE}).`,
      ja: `TokenHub がこの API キーを拒否しました${tailEn}。TokenHub の「API Key 管理」で、キーが sk- で始まること、有効であること、リージョンがアプリの選択と同じであることを確認してください（${KEY_PAGE}）。`
    }
  }
  if (c === '403002') {
    return {
      kind: 'auth',
      retryable: false,
      zh: '此密钥的访问范围不包含该模型。请在 TokenHub「API Key 管理」中将访问范围改为「全部模型和服务」，或勾选 HY-3D 系列模型。',
      en: 'This key’s access scope does not include the model. In TokenHub’s API Key management, set the scope to all models and services, or select the HY-3D models.',
      ja: 'この API キーのアクセス範囲に、このモデルが含まれていません。TokenHub の「API Key 管理」でアクセス範囲を「すべてのモデルとサービス」に変更するか、HY-3D シリーズのモデルにチェックを入れてください。'
    }
  }
  if (c === '400004' || c === '401006') {
    return {
      kind: 'auth',
      retryable: false,
      zh: '该模型在 TokenHub 未开通，或不在此密钥的访问范围内。请在「开通管理」中领取免费额度或开通后付费，并检查密钥的访问范围。',
      en: 'The model is not enabled on TokenHub, or it is outside this key’s access scope. Claim its free quota or enable postpaid billing on the Activation Management page, and check the key’s scope.',
      ja: 'このモデルは TokenHub で有効になっていないか、API キーのアクセス範囲外です。「開通管理」で無料枠を受け取るか後払いを有効にし、API キーのアクセス範囲も確認してください。'
    }
  }
  if (/^40300[1356]$/.test(c)) {
    return { kind: 'auth', retryable: false, zh: `TokenHub 拒绝了调用${tail}。请检查套餐、账号状态和 IP 白名单。`, en: `TokenHub refused the call${tailEn}. Check the package, the account status and the IP allowlist.`, ja: `TokenHub が呼び出しを拒否しました${tailEn}。プラン、アカウントの状態、IP 許可リストを確認してください。` }
  }
  // billing
  if (c === '401007' || c === '401008') {
    return {
      kind: 'insufficient_credits',
      retryable: false,
      zh: '该模型的免费额度已用完，且未开通后付费。请在 TokenHub「开通管理」中开通后付费，然后点击「继续任务」。',
      en: 'The free quota of this model is used up and postpaid billing is off. Enable it on TokenHub’s Activation Management page, then click “Continue task”.',
      ja: 'このモデルの無料枠を使い切っており、後払いも有効になっていません。TokenHub の「開通管理」で後払いを有効にしてから、「タスクを続行」を押してください。'
    }
  }
  if (c === '403004') {
    return { kind: 'insufficient_credits', retryable: false, zh: '腾讯云账户欠费，服务已停止。请充值并在控制台恢复服务，然后点击「继续任务」。', en: 'The Tencent Cloud account is overdue and the service is suspended. Top up, resume the service in the console, then click “Continue task”.', ja: 'Tencent Cloud のアカウントが未払いのため、サービスが停止しています。チャージしてコンソールでサービスを再開してから、「タスクを続行」を押してください。' }
  }
  if (c === '429005') {
    return { kind: 'concurrency_limited', retryable: true, zh: '该模型的并发任务数已满，将在有任务完成后继续。', en: 'The model’s concurrent task limit is reached. It continues when a running task finishes.', ja: 'このモデルの同時実行タスク数が上限に達しています。実行中のタスクが完了したら続行します。' }
  }
  if (/^4290(0[1-4]|06)$/.test(c) || httpStatus === 429) {
    return { kind: 'rate_limited', retryable: true, zh: 'TokenHub 请求过于频繁或服务繁忙，稍后将自动重试。', en: 'TokenHub is busy or received too many requests; retrying shortly.', ja: 'TokenHub へのリクエストが多すぎるか、サービスが混み合っています。しばらくしてから自動で再試行します。' }
  }
  if (c === '451001' || /audit|illegal|sensitive|moderat|unsafe|violat/i.test(c) || /违规|敏感|审核|涉黄|涉政|不合规|风控|安全策略/.test(m)) {
    return { kind: 'content_policy', retryable: false, zh: '输入内容未通过腾讯云内容审核，请修改提示词或参考图。', en: 'Tencent Cloud’s content moderation rejected the input. Change the prompt or the reference image.', ja: '入力内容が Tencent Cloud のコンテンツ審査を通過しませんでした。プロンプトまたは参考画像を修正してください。' }
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return {
      kind: 'auth',
      retryable: false,
      zh: `密钥被拒绝${tail}。请在「设置 → 生成服务」中检查密钥和接口地址。`,
      en: `The API key was rejected${tailEn}. Check the key and the address in Settings → 3D providers.`,
      ja: `API キーが拒否されました${tailEn}。「設定 → 生成サービス」で API キーと接続先のアドレスを確認してください。`
    }
  }
  if (c === '413001') {
    return { kind: 'invalid_input', retryable: false, zh: '请求超过 TokenHub 的大小限制，请压缩或缩小图片后重试。', en: 'The request exceeds TokenHub’s size limit. Compress or shrink the images and retry.', ja: 'リクエストが TokenHub のサイズ上限を超えています。画像を圧縮または縮小してからもう一度お試しください。' }
  }
  if (/^40000[1-6]$/.test(c) || httpStatus === 400 || httpStatus === 422) {
    return { kind: 'invalid_input', retryable: false, zh: `TokenHub 拒绝了请求参数${tail}`, en: `TokenHub rejected the request parameters${tailEn}.`, ja: `TokenHub がリクエストのパラメーターを拒否しました${tailEn}。` }
  }
  // task failures
  if (/JobNotFound|JobNotExist|NoSuchJob|ResourceNotFound/i.test(c) || httpStatus === 404) {
    return { kind: 'not_found', retryable: false, zh: 'TokenHub 找不到该任务（任务 ID 有效期为 24 小时）。', en: 'TokenHub cannot find this task (task IDs are valid for 24 hours).', ja: 'TokenHub でこのタスクが見つかりません（タスク ID の有効期間は 24 時間です）。' }
  }
  if (/Download|Url|File/i.test(c) && /^FailedOperation/.test(c)) {
    return { kind: 'invalid_input', retryable: false, zh: `腾讯云无法读取文件链接${tail}。请确认链接可公网访问且未过期。`, en: `Tencent Cloud could not read the file link${tailEn}. Check that it is public and has not expired.`, ja: `Tencent Cloud がファイルのリンクを読み取れませんでした${tailEn}。リンクが公開されていて、有効期限内か確認してください。` }
  }
  if (/^(InternalError|ServiceUnavailable)/.test(c) || /^(500001|502001|503001|504001)$/.test(c) || (httpStatus !== null && httpStatus >= 500)) {
    return { kind: 'provider', retryable: true, zh: `混元生3D 服务暂时不可用${tail}。请稍后重试。`, en: `Hunyuan3D is temporarily unavailable${tailEn}. Retry later.`, ja: `Hunyuan3D のサービスは一時的に利用できません${tailEn}。しばらくしてからもう一度お試しください。` }
  }
  if (/^FailedOperation/.test(c)) {
    return { kind: 'provider', retryable: false, zh: `混元生3D 任务失败${tail}`, en: `The Hunyuan3D task failed${tailEn}.`, ja: `Hunyuan3D のタスクが失敗しました${tailEn}。` }
  }
  return { kind: 'provider', retryable: false, zh: `混元生3D 返回错误${tail || `：${c}`}`, en: `Hunyuan3D returned an error${tailEn || ` (${c})`}.`, ja: `Hunyuan3D がエラーを返しました${tailEn || `（${c}）`}。` }
}

function hunyuanError(code: string | null, message: string | null, facts: { requestId: string | null; httpStatus: number | null; retryAfterMs?: number | null }): AppError {
  const cls = classifyError(code, message, facts.httpStatus)
  return providerError(HUNYUAN_ID, cls.kind, cls.en, {
    messageZh: cls.zh,
    messageJa: cls.ja,
    code,
    providerMessage: message,
    requestId: facts.requestId,
    httpStatus: facts.httpStatus,
    retryable: cls.retryable,
    retryAfterMs: facts.retryAfterMs ?? null
  })
}

function codeOf(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function parseErrorBody(json: unknown): { code: string | null; message: string | null; requestId: string | null } | null {
  const parsed = errorBodySchema.safeParse(json)
  if (!parsed.success) return null
  const e = parsed.data.error
  return { code: codeOf(e.code), message: e.message_zh ?? e.message ?? null, requestId: e.request_id ?? null }
}

export function jobError(job: HunyuanJob): AppError {
  const e = job.error
  return hunyuanError(codeOf(e?.code), e?.message_zh ?? e?.message ?? null, { requestId: job.request_id ?? null, httpStatus: null })
}

function httpFailure(reply: HttpReply, nowMs: number): AppFailure {
  const body = parseErrorBody(reply.json)
  const retryAfter = reply.status === 429 ? (retryAfterMs(reply.headers, nowMs) ?? null) : null
  return new AppFailure(hunyuanError(body?.code ?? null, body?.message ?? excerpt(reply.text), { requestId: body?.requestId ?? null, httpStatus: reply.status, retryAfterMs: retryAfter }))
}

// region

export interface RegionProbe {
  region: HunyuanRegionId | null
  reason: 'auth' | 'network' | 'other' | null
  error: AppError | null
}

/** Rejects when the key or the address does not work. */
export async function listModels(ctx: Pick<ProviderContext, 'fetch' | 'signal' | 'appVersion' | 'clock'>, baseUrl: string, key: string): Promise<void> {
  const reply = await sendRead(ctx, { provider: HUNYUAN_ID, url: `${baseUrl}/models`, headers: headersFor(ctx, key), timeoutMs: PROBE_TIMEOUT_MS })
  if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
}

export async function probeRegions(ctx: Pick<ProviderContext, 'fetch' | 'signal' | 'appVersion' | 'clock' | 'log'>, key: string): Promise<RegionProbe> {
  let lastAuth: AppError | null = null
  let firstOther: AppError | null = null
  for (const region of ['cn', 'global'] as const) {
    try {
      await listModels(ctx, TOKENHUB_REGIONS[region].baseUrl, key)
      return { region, reason: null, error: null }
    } catch (thrown) {
      if (ctx.signal.aborted) throw abortError()
      if (!(thrown instanceof AppFailure)) throw thrown
      const error = thrown.error
      if (error.kind === 'auth') lastAuth = error
      else firstOther ??= error
      ctx.log.debug(`hunyuan: region ${region} answered ${error.kind}${error.provider?.code ? ` ${error.provider.code}` : ''}`)
    }
  }
  if (lastAuth !== null && firstOther === null) return { region: null, reason: 'auth', error: lastAuth }
  if (firstOther !== null && (firstOther.kind === 'network' || firstOther.kind === 'timeout')) return { region: null, reason: 'network', error: firstOther }
  return { region: null, reason: 'other', error: firstOther ?? lastAuth }
}

export async function rememberRegion(ctx: Pick<ProviderContext, 'cache' | 'rememberRegion' | 'log'>, keyFp: string, region: HunyuanRegionId): Promise<void> {
  await ctx.cache.set(regionCacheKey(keyFp), region)
  try {
    await ctx.rememberRegion(region)
  } catch (thrown) {
    ctx.log.warn(`hunyuan: the region could not be saved to the settings: ${messageOf(thrown)}`)
  }
}

export function probeFailure(probe: RegionProbe): AppFailure {
  if (probe.reason !== 'auth' && probe.error !== null) return new AppFailure(probe.error)
  return fail(HUNYUAN_ID, 'auth', `Neither TokenHub region (Guangzhou, Singapore) accepted the API key. Check its status and region in TokenHub’s API Key management (${KEY_PAGE}). Keys of the Tencent Cloud international site (tencentcloud.com) are not supported.`, {
    messageZh: `TokenHub 的广州和新加坡接入点均未接受此密钥。请在「API Key 管理」中检查密钥的状态与地域（${KEY_PAGE}）。不支持腾讯云国际站（tencentcloud.com）的密钥。`,
    messageJa: `TokenHub の広州とシンガポールのどちらでも、この API キーは受け付けられませんでした。「API Key 管理」でキーの状態とリージョンを確認してください（${KEY_PAGE}）。Tencent Cloud 国際サイト（tencentcloud.com）のキーには対応していません。`,
    cause: probe.error ?? undefined
  })
}

/** Explicit region, custom address, or on `auto` the region probed for this key (cached by fingerprint). */
export async function resolveEndpoint(ctx: ProviderContext, region?: string | null): Promise<Endpoint> {
  const key = await requireKey(ctx)
  const keyFp = keyFingerprint(key)
  const override = overrideBase(ctx.settings)
  const wanted = isHunyuanRegionId(region) ? region : isHunyuanRegionId(ctx.settings.region) ? ctx.settings.region : null
  if (override !== null) return { region: wanted ?? 'custom', baseUrl: override, key }
  if (wanted !== null) return { region: wanted, baseUrl: TOKENHUB_REGIONS[wanted].baseUrl, key }

  const cached = await ctx.cache.get<string>(regionCacheKey(keyFp))
  if (isHunyuanRegionId(cached)) return { region: cached, baseUrl: TOKENHUB_REGIONS[cached].baseUrl, key }

  const probe = await probeRegions(ctx, key)
  if (ctx.signal.aborted) throw abortError()
  if (probe.region === null) throw probeFailure(probe)
  await rememberRegion(ctx, keyFp, probe.region)
  return { region: probe.region, baseUrl: TOKENHUB_REGIONS[probe.region].baseUrl, key }
}

// submit / query

const CREATE_TIMEOUT_MS = 120_000
const CREATE_TIMEOUT_MAX_MS = 600_000
const QUERY_TIMEOUT_MS = 30_000

/** Returns the job id. 5xx, timeouts and a 2xx without an id are indeterminate; a 503 with code 429xxx is a refusal. */
export async function submitJob(ctx: ProviderContext, ep: Endpoint, body: JsonObject): Promise<string> {
  const text = JSON.stringify(body)
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > REQUEST_MAX_BYTES) {
    // above its limit TokenHub answers 413001 or cuts the upload
    const mb = megabytes(bytes)
    const limit = megabytes(REQUEST_MAX_BYTES)
    throw fail(HUNYUAN_ID, 'invalid_input', `The request is ${mb} MB, above the limit of ${limit} MB. Reduce the image resolution or use JPEG.`, {
      messageZh: `本次请求共 ${mb} MB，超过 ${limit} MB 的上限。请降低图片分辨率或改用 JPEG。`,
      messageJa: `リクエストが ${mb} MB あり、上限の ${limit} MB を超えています。画像の解像度を下げるか、JPEG を使ってください。`,
      details: { requestBytes: bytes, limitBytes: REQUEST_MAX_BYTES }
    })
  }
  const noJob = 'the provider answered without a readable job'
  const reply = await sendCreation(ctx, {
    provider: HUNYUAN_ID,
    url: `${ep.baseUrl}/api/3d/submit`,
    headers: headersFor(ctx, ep.key),
    body: text,
    timeoutMs: Math.min(CREATE_TIMEOUT_MAX_MS, CREATE_TIMEOUT_MS + Math.ceil(bytes / 64)),
    lost: (answer) => lostCreation(HUNYUAN_ID, answer, noJob)
  })
  const status = reply.status
  const kind = creationStatusKind(status)
  if (kind === 'not_processed' || status === 503) {
    const parsed = parseErrorBody(reply.json)
    const cls = classifyError(parsed?.code ?? null, parsed?.message ?? null, status)
    const busy = cls.kind === 'rate_limited' || cls.kind === 'concurrency_limited'
    if (kind === 'not_processed' || busy) {
      throw new AppFailure(
        providerError(HUNYUAN_ID, busy ? cls.kind : 'provider', cls.en, {
          messageZh: cls.zh,
          messageJa: cls.ja,
          code: parsed?.code ?? null,
          providerMessage: parsed?.message ?? null,
          requestId: parsed?.requestId ?? null,
          httpStatus: status,
          retryable: true,
          retryAfterMs: retryAfterMs(reply.headers, ctx.clock.now()) ?? null
        })
      )
    }
  }
  if (kind === 'indeterminate') throw indeterminateFailure(HUNYUAN_ID, `HTTP ${status}`, { httpStatus: status })
  if (kind === 'rejected') throw httpFailure(reply, ctx.clock.now())
  const job = jobSchema.safeParse(reply.json)
  if (!job.success) throw indeterminateFailure(HUNYUAN_ID, noJob, { httpStatus: status })
  const id = codeOf(job.data.id)
  if (id === null) {
    if (job.data.status === 'failed' && job.data.error) throw new AppFailure(jobError(job.data))
    throw indeterminateFailure(HUNYUAN_ID, 'the provider answered without a job id', { httpStatus: status })
  }
  return id
}

export async function queryJob(ctx: ProviderContext, ep: Endpoint, model: string, id: string): Promise<HunyuanJob> {
  const reply = await sendRead(ctx, {
    provider: HUNYUAN_ID,
    method: 'POST',
    url: `${ep.baseUrl}/api/3d/query`,
    headers: headersFor(ctx, ep.key),
    body: JSON.stringify({ model, id }),
    timeoutMs: QUERY_TIMEOUT_MS
  })
  if (!reply.ok) throw httpFailure(reply, ctx.clock.now())
  const job = jobSchema.safeParse(reply.json)
  if (!job.success) {
    throw fail(HUNYUAN_ID, 'provider', 'TokenHub returned unreadable task data. Retry later.', { messageZh: '无法读取 TokenHub 返回的任务内容，请稍后重试。', messageJa: 'TokenHub から返されたタスクの内容を読み取れませんでした。しばらくしてからもう一度お試しください。', httpStatus: reply.status, retryable: true })
  }
  return job.data
}
