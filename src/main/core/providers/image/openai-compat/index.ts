// One HTTP engine for all dialects. Answers list images under `data` or `images`, as base64 or as a URL.

import { readFile } from 'node:fs/promises'
import { appError, AppFailure, failure } from '@shared/common'
import type { JsonObject, LocalizedText } from '@shared/common'
import type { ConceptImageRequest, ImageCost, ImageDialect, ImageProviderCatalog } from '@shared/domain/image'
import type { SecretTestResult } from '@shared/domain/settings'
import { httpErrorFacts } from '../../llm/shared/errors'
import { KEY_WORKS, brokenKeyTest, keyTestResult, refusedKeyTest } from '../../keyTest'
import { clip, field, jsonInit, parseJsonSafe, readBodyText, scrubSecrets, stringField, timedFetch, trimBaseUrl } from '../../llm/shared/http'
import { charCount } from '../../model3d/shared/issues'
import type { ImageProvider, ImageProviderContext, ImageRunRequest, ImageRunResult, Progress } from '../types'
import { imageErrorKind, imageHttpFailure, noImageFailure } from '../shared/errors'
import { fileAsDataUrl, saveListedResults } from '../shared/files'
import type { ListedResult } from '../shared/files'
import { encodeMultipart } from '../shared/multipart'
import type { MultipartPart } from '../shared/multipart'
import { priceOf } from '../shared/price'
import { sendGeneration } from '../shared/send'
import { ASPECT_VALUE, pixelSize, sizeString } from '../shared/size'
import { extensionOf } from '../shared/sniff'
import { alphaInputIssue, descriptorIssues, wantsNativeAlpha } from '../shared/validate'
import { DEFAULT_WIRE, DIALECTS, MODEL_WIRE, OPENAI_COMPAT_IMAGE_CATALOG, wireDialect } from './catalog'
import type { DialectProfile, ImageModelWire } from './catalog'

const PROVIDER = 'openai-compat'
const SLOT = 'image.openai-compat'
/** OpenAI: "Complex prompts may take up to 2 minutes"; sets and 4K outputs take longer. */
const GENERATE_TIMEOUT_MS = 300_000

function wireOf(model: string, dialect: ImageDialect): ImageModelWire {
  return MODEL_WIRE[model] ?? DEFAULT_WIRE[dialect]
}

function encodeSize(run: ImageRunRequest, wire: ImageModelWire): { size: string | null; promptSuffix: string } {
  const { resolutionTier: tier, aspectRatio: aspect } = run.request
  switch (wire.size.mode) {
    case 'pixels':
      return { size: sizeString(pixelSize(tier, aspect, wire.size.rule)), promptSuffix: '' }
    case 'table':
      return { size: wire.size.sizes[aspect] ?? wire.size.sizes['1:1'] ?? null, promptSuffix: '' }
    case 'tier': {
      const suffix = run.model.promptLang === 'zh' ? ` 画面宽高比为 ${aspect}。` : ` The image aspect ratio is ${aspect}.`
      return { size: wire.size.names[tier] ?? tier, promptSuffix: ASPECT_VALUE[aspect] === 1 ? '' : suffix }
    }
    case 'none':
      return { size: null, promptSuffix: '' }
  }
}

function commonFields(run: ImageRunRequest, profile: DialectProfile, wire: ImageModelWire): JsonObject {
  const { request, model } = run
  const { size, promptSuffix } = encodeSize(run, wire)
  const fields: JsonObject = { model: request.model, prompt: run.prompt + promptSuffix }
  if (size !== null) fields[profile.sizeField] = size
  // a JSON number, DashScope answers 400 to "1"
  if (profile.countField !== null && request.count > 1) fields[profile.countField] = request.count
  if (profile.negativeField !== null && model.negativePrompt && run.negativePrompt && run.negativePrompt.trim().length > 0) {
    fields[profile.negativeField] = run.negativePrompt
  }
  if (profile.seedField !== null && request.seed !== null) fields[profile.seedField] = request.seed
  const quality = wire.quality?.[request.quality]
  if (quality !== undefined) fields['quality'] = quality

  const alpha = wantsNativeAlpha(run)
  if (model.transparent === 'native') {
    fields['background'] = request.background
  } else if (alpha) {
    fields['background'] = 'transparent'
  }
  if (wire.outputFormat) fields['output_format'] = 'png'

  return { ...fields, ...wire.extra, ...profile.forced }
}

/** Relays put inline `data:` URLs into `url`. */
function isDataUrl(value: string): boolean {
  return /^data:/i.test(value)
}

/**
 * DashScope's native synchronous URL for a base address ending in `/compatible-mode/v1`, else null. The
 * OpenAI-compatible image route exists on the workspace domains only; dashscope.aliyuncs.com answers it with 404.
 */
function dashscopeNativeUrl(base: string): string | null {
  const match = /^(https?:\/\/[^/?#]+)\/compatible-mode\/v1$/i.exec(base)
  return match ? `${match[1]}/api/v1/services/aigc/multimodal-generation/generation` : null
}

function dashscopeNativeBody(fields: JsonObject, images: readonly string[]): JsonObject {
  const { model, prompt, size, ...parameters } = fields
  if (typeof size === 'string') parameters['size'] = size.replace('x', '*')
  const content: JsonObject[] = [...images.map((image) => ({ image })), { text: typeof prompt === 'string' ? prompt : '' }]
  return { model: model ?? null, input: { messages: [{ role: 'user', content }] }, parameters }
}

/** `output.choices[].message.content[].image`, a URL or a data URL. */
function nativeImages(json: unknown): string[] | null {
  const choices = field(field(json, 'output'), 'choices')
  if (!Array.isArray(choices)) return null
  const images: string[] = []
  for (const choice of choices) {
    const content = field(field(choice, 'message'), 'content')
    if (!Array.isArray(content)) continue
    for (const part of content) {
      const image = stringField(part, 'image')
      if (image !== null && image.length > 0) images.push(image)
    }
  }
  return images
}

function resultItems(json: unknown, profile: DialectProfile): { items: ListedResult[]; itemError: string | null } {
  const lists = [nativeImages(json), field(json, profile.resultList), field(json, 'data'), field(json, 'images')]
  const list = lists.find((l): l is unknown[] => Array.isArray(l) && l.length > 0) ?? []
  const items: ListedResult[] = []
  let itemError: string | null = null
  for (const entry of list) {
    if (typeof entry === 'string') {
      items.push(/^https?:/i.test(entry) ? { base64: null, url: entry } : { base64: entry, url: null })
      continue
    }
    const base64 = stringField(entry, 'b64_json') ?? stringField(entry, 'b64')
    const url = stringField(entry, 'url')
    if (base64 !== null && base64.length > 0) items.push({ base64, url: null })
    else if (url !== null && isDataUrl(url)) items.push({ base64: url, url: null })
    else if (url !== null && url.length > 0) items.push({ base64: null, url })
    else itemError ??= stringField(field(entry, 'error'), 'message')
  }
  return { items, itemError }
}

function baseUrlOf(ctx: ImageProviderContext): string {
  const { dialect, baseUrl } = ctx.settings.openaiCompat
  const preset = OPENAI_COMPAT_IMAGE_CATALOG.profiles.find((p) => p.id === dialect)?.baseUrl ?? ''
  const base = trimBaseUrl(baseUrl.trim().length > 0 ? baseUrl : preset)
  if (base.length === 0) {
    throw new AppFailure(
      appError('validation', 'The image endpoint has no base URL. Enter it in Settings → Images & prompts → Concept images.', {
        messageZh: '尚未填写图像接口地址，请在「设置 → 概念图与提示词 → 概念图服务」中填写',
        messageJa: '画像 API のアドレスが未入力です。「設定 → 画像とプロンプト → コンセプト画像サービス」で入力してください。'
      })
    )
  }
  return base
}

export function createOpenAiCompatImageProvider(): ImageProvider {
  function catalog(): ImageProviderCatalog {
    return OPENAI_COMPAT_IMAGE_CATALOG
  }

  function validate(run: ImageRunRequest): Array<{ code: string; message: LocalizedText }> {
    const issues = descriptorIssues(run)
    const alpha = alphaInputIssue(run)
    if (alpha) issues.push(alpha)
    return issues
  }

  function estimateCost(request: ConceptImageRequest): ImageCost | null {
    const rule = MODEL_WIRE[request.model]?.price ?? null
    return rule ? priceOf(rule, request) : null
  }

  async function run(runRequest: ImageRunRequest, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult> {
    const key = await ctx.secrets.get(SLOT)
    if (!key) throw failure('auth', 'The image endpoint has no API key. Enter it in Settings → Images & prompts → Concept images.', '尚未填写图像接口的 API 密钥，请在「设置 → 概念图与提示词 → 概念图服务」中填写', '画像 API の API キーが未入力です。「設定 → 画像とプロンプト → コンセプト画像サービス」で入力してください。')

    const dialect = wireDialect(ctx.settings.openaiCompat.dialect, ctx.settings.openaiCompat.baseUrl)
    const profile = DIALECTS[dialect]
    const base = baseUrlOf(ctx)
    const { request, refs, model } = runRequest
    const wire = wireOf(request.model, dialect)
    if (request.count > 1 && profile.countField === null) {
      throw new AppFailure(
        appError('unsupported', 'This image endpoint makes one image per request. Set the count to 1.', {
          messageZh: '当前图像接口每次只能生成 1 张图片，请将张数改为 1。',
          messageJa: 'この画像 API が 1 回に生成できるのは 1 枚です。枚数を 1 にしてください。'
        })
      )
    }
    const fields = commonFields(runRequest, profile, wire)
    const promptChars = charCount(String(fields['prompt']))
    if (model.maxPromptChars !== null && promptChars > model.maxPromptChars) {
      throw new AppFailure(
        appError('validation', `The final prompt has ${promptChars} characters; ${model.label.en} accepts ${model.maxPromptChars}. Shorten the description.`, {
          messageZh: `最终提示词共 ${promptChars} 个字符，超过 ${model.label.zh} 的上限 ${model.maxPromptChars}。请缩短描述。`,
          messageJa: `最終的なプロンプトが ${promptChars} 文字あり、${model.label.ja} の上限 ${model.maxPromptChars} 文字を超えています。説明文を短くしてください。`,
          details: { promptChars, limitChars: model.maxPromptChars }
        })
      )
    }
    const auth = { authorization: `Bearer ${key}` }

    let url: string
    let init: RequestInit
    if (refs.length > 0 && profile.editPath !== null) {
      onProgress?.({ stage: 'uploading', progress: null })
      const parts: MultipartPart[] = Object.entries(fields).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value) }))
      for (const [index, ref] of refs.entries()) {
        parts.push({ name: 'image[]', filename: `input-${index + 1}.${extensionOf(ref.mime)}`, contentType: ref.mime, data: new Uint8Array(await readFile(ref.path)) })
      }
      const multipart = encodeMultipart(parts, `${ctx.clock.now()}${request.requestId}`)
      url = base + profile.editPath
      init = { method: 'POST', headers: { ...auth, 'content-type': multipart.contentType }, body: multipart.body }
    } else if (dialect === 'dashscope' && dashscopeNativeUrl(base) !== null) {
      const images: string[] = []
      if (refs.length > 0) {
        onProgress?.({ stage: 'uploading', progress: null })
        for (const ref of refs) images.push(await fileAsDataUrl(ref.path, ref.mime))
      }
      url = dashscopeNativeUrl(base) as string
      init = jsonInit(dashscopeNativeBody(fields, images), auth)
    } else {
      const body: JsonObject = { ...fields }
      const refField = wire.refField ?? profile.refField
      if (refs.length > 0) {
        if (refField === null) {
          throw new AppFailure(
            appError('unsupported', 'This image endpoint takes no reference images. Pick another image model.', {
              messageZh: '当前图像接口不支持参考图，请更换图像模型',
              messageJa: 'この画像 API は参考画像に対応していません。別の画像モデルを選んでください。'
            })
          )
        }
        onProgress?.({ stage: 'uploading', progress: null })
        const urls: string[] = []
        for (const ref of refs) urls.push(await fileAsDataUrl(ref.path, ref.mime))
        // one reference as a string, several as an array; DashScope answers 400 to `[]` and null
        const [only] = urls
        body[refField] = urls.length === 1 && only !== undefined ? only : urls
      }
      url = base + profile.generatePath
      init = jsonInit(body, auth)
    }

    onProgress?.({ stage: 'generating', progress: null })
    const { response, text } = await sendGeneration(ctx, url, init, GENERATE_TIMEOUT_MS)
    if (!response.ok) throw imageHttpFailure(PROVIDER, httpErrorFacts(response, text, ctx.clock.now(), [key]))

    const json = parseJsonSafe(text)
    const { items, itemError } = resultItems(json, profile)
    if (items.length === 0) {
      const said = itemError ?? stringField(field(json, 'error'), 'message') ?? stringField(json, 'message')
      throw noImageFailure(PROVIDER, said === null ? null : clip(scrubSecrets(said, [key])))
    }

    return saveListedResults(items, outDir, PROVIDER, ctx, onProgress)
  }

  async function testKey(ctx: ImageProviderContext): Promise<SecretTestResult> {
    try {
      const key = await ctx.secrets.get(SLOT)
      if (!key) return keyTestResult(SLOT, 'auth', { zh: '尚未填写图像接口的 API 密钥', en: 'No API key is stored for the image endpoint', ja: '画像 API の API キーが未入力です' }, null)
      const base = baseUrlOf(ctx)
      const started = ctx.clock.now()
      const response = await timedFetch(ctx, `${base}/models`, { method: 'GET', headers: { authorization: `Bearer ${key}` } }, 20_000)
      const latency = ctx.clock.now() - started
      if (response.ok) return keyTestResult(SLOT, null, KEY_WORKS, latency)
      const facts = httpErrorFacts(response, await readBodyText(response, ctx.signal), ctx.clock.now(), [key])
      if (response.status === 404 || response.status === 405) {
        return keyTestResult(
          SLOT,
          'other',
          {
            zh: '接口已连通，密钥将在首次生成时验证。',
            en: 'The endpoint is reachable. The key is checked on the first generation.',
            ja: 'エンドポイントに接続できました。キーは最初の生成時に確認されます。'
          },
          latency
        )
      }
      return refusedKeyTest(SLOT, imageErrorKind(facts), facts, latency)
    } catch (thrown) {
      return brokenKeyTest(SLOT, thrown, { zh: '图像接口', en: 'the image endpoint', ja: '画像 API' })
    }
  }

  return { id: 'openai-compat', catalog, validate, estimateCost, run, testKey }
}
