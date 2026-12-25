import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import { AppFailure, appError, detailsOf, messageOf } from '@shared/common'
import type { JsonObject, LocalizedText } from '@shared/common'
import type { SecretSlot } from '@shared/domain/settings'
import { AnswerTooLarge } from '../../../../net/body'
import { isAbortError } from '../../../../net/errors'
import { trimBaseUrl } from '../../llm/shared/http'
import type { ProviderContext } from '../types'
import { fail, indeterminateFailure, retryAfterMsFromHeaders, scrubSecrets } from '../shared/errors'
import { keyFingerprint } from '../shared/fingerprint'
import { sendCreation, sendRead } from '../shared/http'
import type { HttpReply, LostAnswer } from '../shared/http'
import { backoffDelayMs } from '../shared/polling'
import { creationDeclined, creationUncertain, tripoApiError, tripoApiFailure } from './errors'
import { TRIPO_REGIONS, TRIPO_REGION_IDS, balanceSchema, createTaskSchema, envelopeSchema, isTripoRegionId } from './wire'
import type { TripoRegionId } from './wire'

export interface TripoEndpoint {
  /** `cn`, `global`, or `custom` with a base-URL override. */
  region: string
  /** Includes `/v3`, no trailing slash. */
  baseUrl: string
  key: string
  keyFp: string
  slot: SecretSlot
}

const READ_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 12_000

export function overrideBase(settings: Pick<ProviderContext['settings'], 'baseUrl'>): string {
  const override = trimBaseUrl(settings.baseUrl ?? '')
  if (override === '') return ''
  let protocol = ''
  try {
    protocol = new URL(override).protocol
  } catch {
    // reported below
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw fail('tripo', 'validation', 'The custom Tripo address is not valid. Enter a full address starting with https:// or http://', {
      messageZh: 'Tripo 自定义接口地址无效，请填写以 https:// 或 http:// 开头的完整地址',
      messageJa: 'Tripo のカスタムアドレスが無効です。https:// または http:// で始まる完全なアドレスを入力してください。'
    })
  }
  return override
}

/** The regions are two accounts with separate credits. */
const TRIPO_REGION_SLOTS: Record<TripoRegionId, SecretSlot> = { cn: 'tripo', global: 'tripo_global' }

export function slotRegion(slot: SecretSlot): TripoRegionId | null {
  for (const region of TRIPO_REGION_IDS) if (TRIPO_REGION_SLOTS[region] === slot) return region
  return null
}

interface StoredKey {
  slot: SecretSlot
  key: string
  keyFp: string
  region: TripoRegionId
}

async function storedKeys(ctx: Pick<ProviderContext, 'secrets'>): Promise<StoredKey[]> {
  const out: StoredKey[] = []
  for (const region of TRIPO_REGION_IDS) {
    const slot = TRIPO_REGION_SLOTS[region]
    const key = (await ctx.secrets.get(slot))?.trim()
    if (key) out.push({ slot, key, keyFp: keyFingerprint(key), region })
  }
  return out
}

export const TRIPO_REGION_NAME: Record<TripoRegionId, LocalizedText> = {
  cn: { zh: '中国区', en: 'the China region', ja: '中国リージョン' },
  global: { zh: '国际区', en: 'the global region', ja: 'グローバルリージョン' }
}

function noKey(): AppFailure {
  return fail('tripo', 'auth', 'No Tripo API key is stored. Enter it in Settings → 3D providers.', {
    messageZh: '尚未填写 Tripo API 密钥，请在「设置 → 生成服务」中填写',
    messageJa: 'Tripo の API キーが未入力です。「設定 → 生成サービス」で入力してください。'
  })
}

/**
 * Key for a call that has to reach region `wanted`; null = the only key, or the China key when both are stored.
 * `why`: region of an existing task, of the source task of a new request, or from the settings.
 */
async function pickKey(ctx: ProviderContext, wanted: TripoRegionId | null, why: 'task' | 'source' | 'settings' = 'settings'): Promise<StoredKey> {
  const keys = await storedKeys(ctx)
  if (keys.length === 0) throw noKey()
  if (wanted === null) return keys[0]!
  const match = keys.find((k) => k.region === wanted)
  if (match) return match
  const name = TRIPO_REGION_NAME[wanted]
  if (why === 'settings') {
    throw fail('tripo', 'auth', `Tripo is pinned to ${name.en}, but no key for that region is stored. Enter it in Settings → 3D providers, or choose another region.`, {
      messageZh: `Tripo 已固定为${name.zh}，但尚未填写该区域的密钥。请在「设置 → 生成服务」中填写，或改选其他区域。`,
      messageJa: `Tripo は${name.ja}に固定されていますが、このリージョンの API キーが未入力です。「設定 → 生成サービス」で入力するか、別のリージョンを選んでください。`
    })
  }
  if (why === 'source') {
    throw fail('tripo', 'validation', `The source task belongs to ${name.en} of Tripo, and no key for that region is stored. Enter it in Settings → 3D providers.`, {
      messageZh: `源任务属于 Tripo ${name.zh}，尚未填写${name.zh}的密钥。请在「设置 → 生成服务」中填写。`,
      messageJa: `元のタスクは Tripo の${name.ja}のものですが、このリージョンの API キーが未入力です。「設定 → 生成サービス」で入力してください。`
    })
  }
  throw fail('tripo', 'auth', `This task belongs to ${name.en} of Tripo, and no key for that region is stored. Enter it in Settings → 3D providers.`, {
    messageZh: `此任务属于 Tripo ${name.zh}，尚未填写${name.zh}的密钥。请在「设置 → 生成服务」中填写。`,
    messageJa: `このタスクは Tripo の${name.ja}のものですが、このリージョンの API キーが未入力です。「設定 → 生成サービス」で入力してください。`
  })
}

function headersFor(ctx: Pick<ProviderContext, 'appVersion'>, key: string, json: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    'User-Agent': `Modelwright/${ctx.appVersion}`,
    // Tripo support asks for it together with the trace id
    'X-Request-ID': randomUUID()
  }
  if (json) headers['Content-Type'] = 'application/json'
  return headers
}

interface ParsedReply {
  ok: boolean
  data: unknown
  code: number | null
  message: string | null
  requestId: string | null
}

/** `key` is removed from the server's text: relays can echo it. */
function parseReply(reply: HttpReply, key: string): ParsedReply {
  const env = envelopeSchema.safeParse(reply.json)
  const trace = scrubSecrets(reply.headers.get('x-tripo-trace-id') ?? reply.headers.get('x-request-id'), [key])
  if (!env.success) {
    return { ok: false, data: undefined, code: null, message: scrubSecrets(reply.text, [key]).slice(0, 200) || null, requestId: trace }
  }
  const suggestion = env.data.suggestion ? ` (${env.data.suggestion})` : ''
  return {
    ok: reply.ok && env.data.code === 0,
    data: env.data.data,
    code: env.data.code,
    message: env.data.message ? scrubSecrets(`${env.data.message}${suggestion}`, [key]) : null,
    requestId: scrubSecrets(env.data.request_id ?? null, [key]) ?? trace
  }
}

function shapeFailure(what: string, requestId: string | null): AppFailure {
  return fail('tripo', 'provider', `Could not read Tripo's answer to ${what}. Retry later`, {
    messageZh: '无法识别 Tripo 返回的数据，请稍后重试',
    messageJa: 'Tripo から返されたデータを読み取れませんでした。しばらくしてからもう一度お試しください',
    retryable: false,
    httpStatus: 200,
    requestId,
    details: { unexpectedShape: true }
  })
}

export function isShapeFailure(thrown: unknown): boolean {
  return thrown instanceof AppFailure && detailsOf(thrown.error)['unexpectedShape'] === true
}

/** Success status without the Tripo envelope: a captive portal, proxy or gateway page. Retryable. */
function foreignAnswer(what: string, status: number, requestId: string | null): AppFailure {
  return fail('tripo', 'provider', `${what} was not answered by Tripo (HTTP ${status}). Check the proxy or the network sign-in; retrying shortly.`, {
    messageZh: '收到的不是 Tripo 的响应，请检查代理或网络登录状态。稍后将自动重试。',
    messageJa: 'Tripo 以外からの応答を受信しました。プロキシやネットワークへのログイン状態を確認してください。しばらくしてから自動で再試行します。',
    httpStatus: status,
    requestId
  })
}

export interface ReadOptions<S extends z.ZodType> {
  method: 'GET' | 'POST'
  path: string
  schema: S
  json?: JsonObject
  form?: FormData
  timeoutMs?: number
  attempts?: number
}

export async function apiRead<S extends z.ZodType>(
  ctx: Pick<ProviderContext, 'fetch' | 'signal' | 'clock' | 'appVersion'>,
  ep: TripoEndpoint,
  options: ReadOptions<S>
): Promise<{ data: z.infer<S>; serverNowMs: number | null }> {
  const attempts = Math.max(1, options.attempts ?? 1)
  for (let attempt = 1; ; attempt++) {
    let failure: AppFailure
    let waitMs: number | undefined
    try {
      const reply = await sendRead(ctx, {
        provider: 'tripo',
        url: ep.baseUrl + options.path,
        method: options.method,
        headers: headersFor(ctx, ep.key, options.json !== undefined),
        body: options.json !== undefined ? JSON.stringify(options.json) : options.form,
        timeoutMs: options.timeoutMs ?? READ_TIMEOUT_MS
      })
      const parsed = parseReply(reply, ep.key)
      if (parsed.ok) {
        const data = options.schema.safeParse(parsed.data)
        if (!data.success) throw shapeFailure(`${options.method} ${options.path}`, parsed.requestId)
        const date = Date.parse(reply.headers.get('date') ?? '')
        return { data: data.data, serverNowMs: Number.isFinite(date) ? date : null }
      }
      if (parsed.code === null && reply.status >= 200 && reply.status < 400) {
        throw foreignAnswer(`${options.method} ${options.path}`, reply.status, parsed.requestId)
      }
      waitMs = retryAfterMsFromHeaders(reply.headers, ctx.clock.now())
      failure = tripoApiFailure({
        httpStatus: reply.status,
        code: parsed.code,
        message: parsed.message,
        requestId: parsed.requestId,
        retryAfterMs: waitMs
      })
    } catch (thrown) {
      if (isAbortError(thrown)) throw thrown
      failure = thrown instanceof AppFailure ? thrown : new AppFailure(appError('network', messageOf(thrown)), { cause: thrown })
    }
    const transient =
      failure.error.kind === 'network' ||
      failure.error.kind === 'timeout' ||
      failure.error.kind === 'rate_limited' ||
      (failure.error.kind === 'provider' && failure.error.retryable)
    if (!transient || attempt >= attempts) throw failure
    await ctx.clock.sleep(Math.min(waitMs ?? backoffDelayMs(attempt), 15_000), ctx.signal)
  }
}

function lostCreation({ status, timedOut, cause }: LostAnswer, timeoutMs: number): AppFailure {
  if (cause instanceof AnswerTooLarge) return indeterminateFailure('tripo', `HTTP ${status} arrived but the answer is larger than ${cause.limitBytes} bytes and was not read`, { httpStatus: status, cause })
  if (timedOut) return indeterminateFailure('tripo', `no answer within ${Math.round(timeoutMs / 1000)} s`, { cause })
  return indeterminateFailure('tripo', status === null ? 'the connection failed' : `HTTP ${status} arrived but the answer broke off`, { httpStatus: status, providerMessage: messageOf(cause), cause })
}

/**
 * Sends a billed creation once and returns the task id. 429 and codes 1007 / 2000 mean nothing was created;
 * other 5xx, 408, 425, code 1000 and a 2xx without a task id are `submit_indeterminate`.
 */
export async function apiCreate(
  ctx: Pick<ProviderContext, 'fetchOnce' | 'signal' | 'clock' | 'appVersion' | 'log'>,
  ep: TripoEndpoint,
  path: string,
  body: JsonObject,
  timeoutMs: number
): Promise<string> {
  const reply = await sendCreation(ctx, {
    provider: 'tripo',
    url: ep.baseUrl + path,
    headers: headersFor(ctx, ep.key, true),
    body: JSON.stringify(body),
    timeoutMs,
    lost: (answer) => lostCreation(answer, timeoutMs)
  })
  const parsed = parseReply(reply, ep.key)
  const facts = { code: parsed.code === null ? null : String(parsed.code), httpStatus: reply.status, requestId: parsed.requestId, providerMessage: parsed.message }

  if (parsed.ok) {
    const created = createTaskSchema.safeParse(parsed.data)
    if (created.success) return created.data.task_id
    ctx.log.warn('tripo creation answered success without a task id', { path, requestId: parsed.requestId })
    throw indeterminateFailure('tripo', 'the answer carried no task id', facts)
  }
  const status = reply.status
  if (creationUncertain(status, parsed.code) || (status >= 200 && status < 300 && parsed.code === null)) {
    ctx.log.warn('tripo creation ended ambiguously', { path, status, code: parsed.code, requestId: parsed.requestId })
    throw indeterminateFailure('tripo', `HTTP ${status}${parsed.code === null ? '' : ` code ${parsed.code}`}`, facts)
  }
  const error = tripoApiError({
    httpStatus: status,
    code: parsed.code,
    message: parsed.message,
    requestId: parsed.requestId,
    retryAfterMs: retryAfterMsFromHeaders(reply.headers, ctx.clock.now())
  })
  throw new AppFailure(creationDeclined(status, parsed.code) ? error : { ...error, retryable: false })
}

type RegionVerdict =
  | { outcome: 'accepted'; balance: { available: number; frozen: number | null }; latencyMs: number }
  | { outcome: 'rejected'; failure: AppFailure }
  | { outcome: 'unreachable'; failure: AppFailure }

async function probeBase(
  ctx: Pick<ProviderContext, 'fetch' | 'clock' | 'appVersion'>,
  signal: AbortSignal,
  baseUrl: string,
  key: string
): Promise<RegionVerdict> {
  const started = ctx.clock.now()
  try {
    const { data } = await apiRead(
      { fetch: ctx.fetch, clock: ctx.clock, appVersion: ctx.appVersion, signal },
      { region: 'probe', baseUrl, key, keyFp: '', slot: 'tripo' },
      { method: 'GET', path: '/account/balance', schema: balanceSchema, timeoutMs: PROBE_TIMEOUT_MS }
    )
    return { outcome: 'accepted', balance: { available: data.balance, frozen: data.frozen ?? null }, latencyMs: ctx.clock.now() - started }
  } catch (thrown) {
    const failure = thrown instanceof AppFailure ? thrown : new AppFailure(appError('network', messageOf(thrown)), { cause: thrown })
    const status = failure.error.provider?.httpStatus
    return status === 401 || status === 403 ? { outcome: 'rejected', failure } : { outcome: 'unreachable', failure }
  }
}

export interface RegionProbe {
  /** Region that accepted the key, `custom` for a base-URL override, null when none did. */
  region: string | null
  baseUrl: string | null
  balance: { available: number; frozen: number | null } | null
  latencyMs: number | null
  verdicts: Record<string, RegionVerdict>
}

/** A key works in one region: both are asked in parallel, the first acceptance wins. */
export async function probeRegions(ctx: Pick<ProviderContext, 'fetch' | 'clock' | 'appVersion' | 'signal' | 'settings'>, key: string): Promise<RegionProbe> {
  const override = overrideBase(ctx.settings)
  const targets: Array<{ region: string; baseUrl: string }> = override
    ? [{ region: 'custom', baseUrl: override }]
    : TRIPO_REGION_IDS.map((region) => ({ region, baseUrl: TRIPO_REGIONS[region].baseUrl }))

  const stop = new AbortController()
  const signal = AbortSignal.any([ctx.signal, stop.signal])
  const verdicts: Record<string, RegionVerdict> = {}
  return new Promise<RegionProbe>((resolve) => {
    let pending = targets.length
    for (const target of targets) {
      void probeBase(ctx, signal, target.baseUrl, key).then((verdict) => {
        verdicts[target.region] = verdict
        pending--
        if (verdict.outcome === 'accepted') {
          stop.abort()
          resolve({ region: target.region, baseUrl: target.baseUrl, balance: verdict.balance, latencyMs: verdict.latencyMs, verdicts })
        } else if (pending === 0) {
          resolve({ region: null, baseUrl: null, balance: null, latencyMs: null, verdicts })
        }
      })
    }
  })
}

export async function rememberRegion(ctx: Pick<ProviderContext, 'rememberRegion' | 'log'>, region: TripoRegionId, slot: SecretSlot): Promise<void> {
  try {
    await ctx.rememberRegion(region, slot)
  } catch (thrown) {
    ctx.log.warn('could not remember the Tripo region', { error: messageOf(thrown) })
  }
}

export const TRIPO_NAME: LocalizedText = { zh: 'Tripo', en: 'Tripo', ja: 'Tripo' }
export const TRIPO_CUSTOM_ADDRESS: LocalizedText = { zh: '设置的自定义接口地址', en: 'the configured custom address', ja: '設定したカスタムアドレス' }

/**
 * Host and key for a call: the given region (a task is visible only in its own), else the one from the settings;
 * `auto` = the only key, or the China key when both are stored. A base-URL override replaces the host.
 */
export async function resolveEndpoint(ctx: ProviderContext, region?: string | null, chainingFrom = false): Promise<TripoEndpoint> {
  const override = overrideBase(ctx.settings)
  const wanted = isTripoRegionId(region) ? region : isTripoRegionId(ctx.settings.region) ? ctx.settings.region : null
  if (override) {
    const picked = wanted ? await pickKey(ctx, wanted).catch(() => pickKey(ctx, null)) : await pickKey(ctx, null)
    return { region: 'custom', baseUrl: override, key: picked.key, keyFp: picked.keyFp, slot: picked.slot }
  }
  if (wanted) {
    const { key, keyFp, slot } = await pickKey(ctx, wanted, isTripoRegionId(region) ? (chainingFrom ? 'source' : 'task') : 'settings')
    return { region: wanted, baseUrl: TRIPO_REGIONS[wanted].baseUrl, key, keyFp, slot }
  }

  const first = await pickKey(ctx, null)
  return { region: first.region, baseUrl: TRIPO_REGIONS[first.region].baseUrl, key: first.key, keyFp: first.keyFp, slot: first.slot }
}
