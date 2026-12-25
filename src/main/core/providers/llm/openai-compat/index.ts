import { z } from 'zod'
import { appError, AppFailure, failure } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'
import type { LlmModelDescriptor, LlmProviderCatalog } from '@shared/domain/provider'
import type { SecretTestResult } from '@shared/domain/settings'
import { KEYLESS_OK, KEY_WORKS, brokenKeyTest, keyTestResult, refusedKeyTest } from '../../keyTest'
import type { LlmContentPart, LlmContext, LlmProvider, LlmStructuredRequest, LlmStructuredResponse } from '../types'
import { httpErrorFacts, isShapeRejection, llmErrorKind, llmHttpFailure, truncatedFailure } from '../shared/errors'
import { clip, jsonInit, parseJsonSafe, readBodyText, scrubSecrets, timedFetch, trimBaseUrl } from '../shared/http'
import { toStrictJsonSchema } from '../shared/json-schema'
import { jsonContractSuffix, runStructuredTiers, TierRejected, tiersFrom } from '../shared/structured'
import type { StructuredTier, TierAnswer, TierRepair } from '../shared/structured'
import { liveLlmModelId } from '@shared/data/retiredModels'
import { CHAT_PROFILE_TRAITS, CUSTOM_PROFILE_TRAITS, OPENAI_COMPAT_LLM_CATALOG, chatModelWire, isOfficialChatEndpoint } from './catalog'
import type { ChatEffort, ChatModelWire, ChatProfileTraits } from './catalog'

const PROVIDER = 'openai-compat'
const SLOT = 'llm.openai-compat'

const completionSchema = z.looseObject({
  model: z.string().optional(),
  choices: z
    .array(
      z.looseObject({
        finish_reason: z.string().nullable().optional(),
        message: z
          .looseObject({
            content: z.union([z.string(), z.array(z.looseObject({ type: z.string().optional(), text: z.string().optional() }))]).nullable().optional(),
            refusal: z.string().nullable().optional()
          })
          .optional()
      })
    )
    .optional()
})

interface Resolved {
  baseUrl: string
  model: string
  vision: boolean
  structured: 'json_schema' | 'json_object' | 'none'
  traits: ChatProfileTraits
  wire: ChatModelWire
}

function profileOf(id: string) {
  return OPENAI_COMPAT_LLM_CATALOG.profiles.find((p) => p.id === id) ?? null
}

function findDescriptor(profileId: string, model: string): LlmModelDescriptor | null {
  // relays serve the same model ids, so any profile may know the model
  const own = profileOf(profileId)?.models.find((m) => m.id === model)
  if (own) return own
  for (const profile of OPENAI_COMPAT_LLM_CATALOG.profiles) {
    const found = profile.models.find((m) => m.id === model)
    if (found) return found
  }
  return null
}

function resolve(ctx: LlmContext, model: string | null): Resolved {
  const settings = ctx.settings.openaiCompat
  const profile = profileOf(settings.profile)
  const baseUrl = trimBaseUrl(settings.baseUrl.trim().length > 0 ? settings.baseUrl : (profile?.baseUrl ?? ''))
  if (baseUrl.length === 0) {
    throw new AppFailure(
      appError('validation', 'The LLM endpoint has no base URL. Enter it in Settings → Images & prompts → Prompt LLM.', {
        messageZh: '尚未填写大模型接口地址，请在「设置 → 概念图与提示词 → 提示词大模型」中填写',
        messageJa: 'LLM API のアドレスが未入力です。「設定 → 画像とプロンプト → プロンプト用 LLM」で入力してください。'
      })
    )
  }
  const asked = (model ?? settings.model).trim() || (profile?.models.find((m) => m.default)?.id ?? '')
  const chosen = liveLlmModelId(asked, { preset: settings.profile, baseUrl: settings.baseUrl }, ctx.clock.now())
  if (chosen.length === 0) {
    throw new AppFailure(
      appError('validation', 'No LLM model name is set. Enter it in Settings → Images & prompts → Prompt LLM.', {
        messageZh: '尚未填写模型名称，请在「设置 → 概念图与提示词 → 提示词大模型」中填写',
        messageJa: 'モデル名が未入力です。「設定 → 画像とプロンプト → プロンプト用 LLM」で入力してください。'
      })
    )
  }
  const descriptor = findDescriptor(settings.profile, chosen)
  const profileTraits = CHAT_PROFILE_TRAITS[settings.profile] ?? CUSTOM_PROFILE_TRAITS
  const listed = chatModelWire(settings.profile, chosen)
  const official = isOfficialChatEndpoint(settings.profile, settings.baseUrl)
  let wire: ChatModelWire = official ? listed : listed.tokenParam === undefined ? {} : { tokenParam: listed.tokenParam }
  let traits = wire.tokenParam === undefined ? profileTraits : { ...profileTraits, tokenParam: wire.tokenParam }
  // On a gateway the preset's own switch (百炼 `enable_thinking: false`) is sent first and dropped if refused.
  if (!official && Object.keys(profileTraits.extraBody).length > 0) {
    wire = { ...wire, thinkingOff: { ...profileTraits.extraBody } }
    traits = { ...traits, extraBody: {} }
  }
  return {
    baseUrl,
    model: chosen,
    vision: descriptor ? descriptor.vision : settings.unlisted.vision,
    structured: descriptor ? descriptor.structured : settings.unlisted.structured,
    traits,
    wire
  }
}

function reasoningFields(wire: ChatModelWire, effort: ChatEffort): JsonObject {
  const also = wire.alsoSend ?? {}
  if (wire.thinkingOff !== undefined) return { ...also, ...wire.thinkingOff }
  const value = wire.effort?.[effort]
  return value === undefined ? { ...also } : { ...also, reasoning_effort: value }
}

function toDataUrl(mime: string, data: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64')}`
}

/** Plain string without images: text-only models reject part arrays. */
function userContent(parts: readonly LlmContentPart[], traits: ChatProfileTraits): JsonValue {
  const hasImage = parts.some((p) => p.type === 'image')
  if (!hasImage) {
    return parts
      .map((p) => (p.type === 'text' ? p.text : ''))
      .filter((t) => t.length > 0)
      .join('\n\n')
  }
  const images: JsonValue[] = []
  const texts: JsonValue[] = []
  for (const part of parts) {
    if (part.type === 'image') {
      const url = toDataUrl(part.image.mime, part.image.data)
      images.push({ type: 'image_url', image_url: traits.imagePart === 'string' ? url : { url } })
    } else {
      texts.push({ type: 'text', text: part.text })
    }
  }
  return [...images, ...texts]
}

function authHeaders(key: string | null): Record<string, string> {
  return key ? { authorization: `Bearer ${key}` } : {}
}

export function createOpenAiCompatLlmProvider(): LlmProvider {
  function catalog(): LlmProviderCatalog {
    return OPENAI_COMPAT_LLM_CATALOG
  }

  async function structured<T>(request: LlmStructuredRequest<T>, ctx: LlmContext): Promise<LlmStructuredResponse<T>> {
    const target = resolve(ctx, request.model)
    const key = await ctx.secrets.get(SLOT)
    if (!key && !target.traits.keyOptional) throw failure('auth', 'No LLM API key is stored. Enter it in Settings → Images & prompts → Prompt LLM.', '尚未填写大模型 API 密钥，请在「设置 → 概念图与提示词 → 提示词大模型」中填写', 'LLM の API キーが未入力です。「設定 → 画像とプロンプト → プロンプト用 LLM」で入力してください。')

    if (!target.vision && request.user.some((p) => p.type === 'image')) {
      throw new AppFailure(
        appError('unsupported', `${target.model} takes no image input. Set a vision model in Settings → Images & prompts → Prompt LLM.`, {
          messageZh: `模型 ${target.model} 不支持图片输入，请在「设置 → 概念图与提示词 → 提示词大模型」中指定视觉模型`,
          messageJa: `モデル ${target.model} は画像入力に対応していません。「設定 → 画像とプロンプト → プロンプト用 LLM」でビジョンモデルを指定してください。`
        })
      )
    }

    const schema = toStrictJsonSchema(request.schema)
    const url = `${target.baseUrl}/chat/completions`
    const content = userContent(request.user, target.traits)
    // `wireRefused`: the endpoint took the plain request right after refusing the one with reasoning fields
    const reasoning = reasoningFields(target.wire, request.effort)
    const wired = Object.keys(reasoning).length > 0 || target.wire.reasoningHeadroom !== undefined
    let wireRefused = false
    const maxTokensFor = (withWire: boolean): number =>
      request.maxOutputTokens + (withWire ? (target.wire.reasoningHeadroom ?? target.traits.reasoningHeadroom) : target.traits.reasoningHeadroom)

    async function call(tier: StructuredTier, repair: TierRepair<string> | null): Promise<TierAnswer<string>> {
      const system = tier === 'json_schema' ? request.system : request.system + jsonContractSuffix(schema)
      const messages: JsonValue[] = [
        { role: 'system', content: system },
        { role: 'user', content }
      ]
      if (repair) {
        // several endpoints reject an empty assistant message
        if (repair.previous.length > 0) messages.push({ role: 'assistant', content: repair.previous })
        messages.push({ role: 'user', content: repair.instruction })
      }

      async function send(withWire: boolean): Promise<{ response: Response; text: string; failure: AppFailure | null }> {
        const body: JsonObject = { model: target.model, messages, [target.traits.tokenParam]: maxTokensFor(withWire), ...target.traits.extraBody, ...(withWire ? reasoning : {}) }
        if (tier === 'json_schema') {
          body['response_format'] = { type: 'json_schema', json_schema: { name: request.schemaName, strict: true, schema } }
          Object.assign(body, target.traits.jsonSchemaExtraBody)
        } else if (tier === 'json_object') {
          body['response_format'] = { type: 'json_object' }
        }
        const response = await timedFetch(ctx, url, jsonInit(body, authHeaders(key)), target.traits.timeoutMs)
        const text = await readBodyText(response, ctx.signal)
        const failure = response.ok ? null : llmHttpFailure(PROVIDER, httpErrorFacts(response, text, ctx.clock.now(), [key]))
        return { response, text, failure }
      }
      // unsupported `response_format` is worded too differently to recognise, so most 400 / 422 move to the next tier
      const shapeRejected = (sent: { response: Response; failure: AppFailure | null }): boolean =>
        sent.failure !== null && isShapeRejection(sent.response.status) && sent.failure.error.kind === 'provider'

      let sent = await send(wired && !wireRefused)
      if (wired && !wireRefused && shapeRejected(sent)) {
        const plain = await send(false)
        if (plain.failure === null) wireRefused = true
        ctx.log.info('endpoint refused the reasoning fields, trying without them', {
          model: target.model,
          tier,
          status: sent.response.status,
          plainStatus: plain.response.status,
          plainAccepted: plain.failure === null
        })
        sent = plain
      }
      const { response, text } = sent
      if (sent.failure !== null) {
        if (shapeRejected(sent)) throw new TierRejected(sent.failure)
        throw sent.failure
      }

      const parsed = completionSchema.safeParse(parseJsonSafe(text))
      const choice = parsed.success ? parsed.data.choices?.[0] : undefined
      if (!parsed.success || !choice) {
        throw new AppFailure(
          appError('provider', 'The endpoint did not return a valid chat completion. Check that its address is OpenAI-compatible.', {
            messageZh: '接口返回的内容不是有效的对话结果，请检查接口地址是否为 OpenAI 兼容格式',
            messageJa: 'エンドポイントから有効な応答が返されませんでした。アドレスが OpenAI 互換の形式か確認してください。',
            retryable: false,
            provider: { provider: PROVIDER, code: 'bad_response', httpStatus: response.status, requestId: null, message: clip(scrubSecrets(text.slice(0, 4_000), [key]), 200) }
          })
        )
      }

      const refusal = choice.message?.refusal
      if (choice.finish_reason === 'content_filter' || (typeof refusal === 'string' && refusal.length > 0)) {
        throw new AppFailure(
          appError('content_policy', `The model declined this request${refusal ? `: ${clip(refusal, 200)}` : ''}`, {
            messageZh: '模型因内容安全原因拒绝了本次请求，请修改描述后重试',
            messageJa: 'モデルがコンテンツの安全上の理由でこのリクエストを拒否しました。説明文を修正してから、もう一度お試しください。',
            provider: { provider: PROVIDER, code: choice.finish_reason ?? 'refusal', httpStatus: 200, requestId: null, message: refusal ?? null }
          })
        )
      }
      if (choice.finish_reason === 'length') throw truncatedFailure(PROVIDER, 'length')

      const raw = choice.message?.content
      const answer = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((part) => part.text ?? '').join('') : ''
      return {
        text: answer,
        model: parsed.data.model ?? target.model,
        echo: answer
      }
    }

    return runStructuredTiers<T, string>({
      request,
      schema,
      tiers: tiersFrom(target.structured),
      provider: PROVIDER,
      log: ctx.log,
      call
    })
  }

  async function testKey(ctx: LlmContext): Promise<SecretTestResult> {
    try {
      const target = resolve(ctx, null)
      const key = await ctx.secrets.get(SLOT)
      if (!key && !target.traits.keyOptional) return keyTestResult(SLOT, 'auth', { zh: '尚未填写大模型 API 密钥', en: 'No LLM API key is stored', ja: 'LLM の API キーが未入力です' }, null)
      const headers = authHeaders(key)
      const started = ctx.clock.now()

      // `/models` is free; endpoints without it get the smallest completion
      let response = await timedFetch(ctx, `${target.baseUrl}/models`, { method: 'GET', headers }, 20_000)
      if (response.status === 404 || response.status === 405) {
        response = await timedFetch(
          ctx,
          `${target.baseUrl}/chat/completions`,
          jsonInit({ model: target.model, messages: [{ role: 'user', content: 'ping' }], [target.traits.tokenParam]: 16 }, headers),
          30_000
        )
      }
      const latency = ctx.clock.now() - started
      if (response.ok) return keyTestResult(SLOT, null, key ? KEY_WORKS : KEYLESS_OK, latency)

      const facts = httpErrorFacts(response, await readBodyText(response, ctx.signal), ctx.clock.now(), [key])
      return refusedKeyTest(SLOT, llmErrorKind(facts), facts, latency)
    } catch (thrown) {
      return brokenKeyTest(SLOT, thrown, { zh: '大模型接口', en: 'the LLM endpoint', ja: 'LLM API' })
    }
  }

  return {
    id: 'openai-compat',
    catalog,
    supportsVision(ctx: LlmContext, model: string | null): boolean {
      try {
        return resolve(ctx, model).vision
      } catch {
        return false
      }
    },
    structured,
    testKey
  }
}
