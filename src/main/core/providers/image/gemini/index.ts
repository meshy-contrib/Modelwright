// Gemini Interactions API (`POST {base}/v1beta/interactions`), one synchronous call per image.
// Images come back in `steps[].content[]` or a flat `outputs[]`.

import { appError, AppFailure, errorText, failure, isRecord } from '@shared/common'
import type { ErrorKind, JsonObject, JsonValue, LocalizedText } from '@shared/common'
import type { ConceptImageRequest, ImageCost, ImageProviderCatalog } from '@shared/domain/image'
import type { SecretTestResult } from '@shared/domain/settings'
import { retryAfterMs } from '../../../../net/body'
import {
  clip,
  field,
  jsonInit,
  parseJsonSafe,
  readBodyText,
  requestIdOf,
  scrubSecrets,
  stringField,
  timedFetch,
  trimBaseUrl
} from '../../llm/shared/http'
import { KEY_WORKS, brokenKeyTest, keyTestResult } from '../../keyTest'
import type { ImageProvider, ImageProviderContext, ImageRunRequest, ImageRunResult, Progress } from '../types'
import { noImageFailure } from '../shared/errors'
import { fileAsBase64, saveListedResults } from '../shared/files'
import type { ListedResult } from '../shared/files'
import { priceOf } from '../shared/price'
import { sendGeneration } from '../shared/send'
import { descriptorIssues } from '../shared/validate'
import { GEMINI_BASE_URL, GEMINI_DEFAULT_WIRE, GEMINI_IMAGE_CATALOG, GEMINI_IMAGE_WIRE, GEMINI_PATHS, GEMINI_TIMEOUT_MS } from './catalog'

const PROVIDER = 'gemini'
const SLOT = 'image.gemini'

function baseUrlOf(ctx: ImageProviderContext): string {
  const custom = ctx.settings.gemini.baseUrl
  const base = trimBaseUrl(custom && custom.trim().length > 0 ? custom : GEMINI_BASE_URL)
  return base.replace(/\/v1beta$/, '')
}

/** Google errors: `{ error: { code, message, status, details: [{ reason }] } }`. */
function geminiErrorKind(httpStatus: number, status: string | null, reason: string | null): keyof typeof KIND_TEXT {
  if (reason === 'API_KEY_INVALID' || status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED' || httpStatus === 401 || httpStatus === 403) return 'auth'
  if (status === 'RESOURCE_EXHAUSTED' || httpStatus === 429) return 'rate_limited'
  if (status === 'NOT_FOUND' || httpStatus === 404) return 'not_found'
  if (status === 'DEADLINE_EXCEEDED' || httpStatus === 504) return 'timeout'
  if (httpStatus >= 500) return 'provider'
  return 'invalid_input'
}

const KIND_TEXT = {
  auth: { zh: 'Gemini API 密钥无效或没有权限', en: 'The Gemini API key is not valid or has no permission', ja: 'Gemini API キーが無効か、権限がありません' },
  rate_limited: { zh: 'Gemini 请求过于频繁或配额已用完', en: 'Too many Gemini requests, or the quota is used up', ja: 'Gemini へのリクエストが多すぎるか、割り当てを使い切っています' },
  not_found: { zh: '找不到该 Gemini 模型或接口地址', en: 'The Gemini model or endpoint was not found', ja: 'Gemini のモデルまたは API のアドレスが見つかりません' },
  timeout: { zh: 'Gemini 服务响应超时', en: 'Gemini timed out', ja: 'Gemini からの応答がタイムアウトしました' },
  invalid_input: { zh: 'Gemini 拒绝了本次请求', en: 'Gemini rejected the request', ja: 'Gemini がこのリクエストを拒否しました' },
  provider: { zh: 'Gemini 服务返回了错误', en: 'Gemini returned an error', ja: 'Gemini でエラーが発生しました' }
} satisfies Partial<Record<ErrorKind, LocalizedText>>

function geminiFailure(response: Response, bodyText: string, nowMs: number, key: string | null): AppFailure {
  const error = field(parseJsonSafe(bodyText), 'error')
  const status = stringField(error, 'status')
  const details = field(error, 'details')
  const reason = Array.isArray(details) ? (details.map((d) => stringField(d, 'reason')).find((r) => r !== null) ?? null) : null
  const said = stringField(error, 'message')
  const message = said === null ? null : scrubSecrets(said, [key])
  const kind = geminiErrorKind(response.status, status, reason)
  const text = KIND_TEXT[kind]
  const retry = retryAfterMs(response.headers, nowMs)
  return new AppFailure(
    appError(kind, `${text.en} (HTTP ${response.status})${message ? `: ${clip(message)}` : ''}`, {
      messageZh: `${text.zh}（HTTP ${response.status}）${message ? `：${clip(message)}` : ''}`,
      messageJa: `${text.ja}（HTTP ${response.status}）${message ? `：${clip(message)}` : ''}`,
      ...(retry === undefined ? {} : { retryAfterMs: retry }),
      provider: { provider: PROVIDER, code: reason ?? status, httpStatus: response.status, requestId: requestIdOf(response.headers), message: message === null ? null : clip(message) }
    })
  )
}

function readOutputs(json: unknown): { images: ListedResult[]; text: string } {
  const blocks: unknown[] = []
  const steps = field(json, 'steps')
  if (Array.isArray(steps)) {
    for (const step of steps) {
      const content = field(step, 'content')
      if (Array.isArray(content)) blocks.push(...content)
    }
  }
  const outputs = field(json, 'outputs')
  if (Array.isArray(outputs)) blocks.push(...outputs)

  const images: ListedResult[] = []
  let text = ''
  for (const block of blocks) {
    if (!isRecord(block)) continue
    if (block['type'] === 'image') {
      const data = stringField(block, 'data')
      const url = stringField(block, 'uri') ?? stringField(block, 'url')
      if (data !== null && data.length > 0) images.push({ base64: data, url: null })
      else if (url !== null && url.length > 0) images.push({ base64: null, url })
    } else if (block['type'] === 'text') {
      text += stringField(block, 'text') ?? ''
    }
  }
  return { images, text }
}

export function createGeminiImageProvider(): ImageProvider {
  function catalog(): ImageProviderCatalog {
    return GEMINI_IMAGE_CATALOG
  }

  function validate(run: ImageRunRequest): Array<{ code: string; message: LocalizedText }> {
    return descriptorIssues(run)
  }

  function estimateCost(request: ConceptImageRequest): ImageCost | null {
    const wire = GEMINI_IMAGE_WIRE[request.model]
    return wire ? priceOf(wire.price, request) : null
  }

  async function run(runRequest: ImageRunRequest, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    const key = await ctx.secrets.get(SLOT)
    if (!key) throw failure('auth', 'No Gemini API key is stored. Enter it in Settings → Images & prompts → Concept images.', '尚未填写 Gemini API 密钥，请在「设置 → 概念图与提示词 → 概念图服务」中填写', 'Gemini の API キーが未入力です。「設定 → 画像とプロンプト → コンセプト画像サービス」で入力してください。')
    const { request, refs } = runRequest
    const wire = GEMINI_IMAGE_WIRE[request.model] ?? GEMINI_DEFAULT_WIRE

    const input: JsonValue[] = [{ type: 'text', text: runRequest.prompt }]
    if (refs.length > 0) onProgress?.({ stage: 'uploading', progress: null })
    for (const ref of refs) input.push({ type: 'image', mime_type: ref.mime, data: await fileAsBase64(ref.path) })

    const body: JsonObject = {
      model: request.model,
      input,
      // without `type: "image"` the model may answer with text as well
      response_format: {
        type: 'image',
        ...(wire.outputMime === null ? {} : { mime_type: wire.outputMime }),
        aspect_ratio: request.aspectRatio,
        image_size: wire.imageSize[request.resolutionTier] ?? request.resolutionTier
      },
      generation_config: { thinking_level: wire.thinkingLevel },
      store: false
    }

    onProgress?.({ stage: 'generating', progress: null })
    const { response, text } = await sendGeneration(ctx, baseUrlOf(ctx) + GEMINI_PATHS.interactions, jsonInit(body, { 'x-goog-api-key': key }), GEMINI_TIMEOUT_MS)
    if (!response.ok) throw geminiFailure(response, text, ctx.clock.now(), key)

    const json = parseJsonSafe(text)
    const status = stringField(json, 'status')
    const { images, text: said } = readOutputs(json)
    if (images.length === 0) {
      const explanation = said.trim().length > 0 ? clip(said, 300) : status !== null && status !== 'completed' ? `status ${status}` : null
      throw noImageFailure(PROVIDER, explanation)
    }

    return saveListedResults(images, outDir, PROVIDER, ctx, onProgress)
  }

  async function testKey(ctx: ImageProviderContext): Promise<SecretTestResult> {
    try {
      const key = await ctx.secrets.get(SLOT)
      if (!key) return keyTestResult(SLOT, 'auth', { zh: '尚未填写 Gemini API 密钥', en: 'No Gemini API key is stored', ja: 'Gemini の API キーが未入力です' }, null)
      const started = ctx.clock.now()
      const response = await timedFetch(ctx, `${baseUrlOf(ctx)}${GEMINI_PATHS.models}?pageSize=1`, { method: 'GET', headers: { 'x-goog-api-key': key } }, 20_000)
      const latency = ctx.clock.now() - started
      if (response.ok) return keyTestResult(SLOT, null, KEY_WORKS, latency)
      const error = geminiFailure(response, await readBodyText(response, ctx.signal), ctx.clock.now(), key).error
      return keyTestResult(SLOT, error.kind === 'auth' ? 'auth' : 'other', errorText(error), latency)
    } catch (thrown) {
      return brokenKeyTest(SLOT, thrown, { zh: 'Gemini', en: 'Gemini', ja: 'Gemini' })
    }
  }

  return { id: 'gemini', catalog, validate, estimateCost, run, testKey }
}
