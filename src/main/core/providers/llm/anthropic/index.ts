// Anthropic Messages API over `ctx.fetch`. The API has no JSON mode: the `json_object` tier sends a result tool with the
// output schema and leaves `tool_choice` at auto.

import { z } from 'zod'
import { appError, AppFailure, failure } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'
import type { LlmProviderCatalog } from '@shared/domain/provider'
import type { SecretTestResult } from '@shared/domain/settings'
import { liveLlmModelId } from '@shared/data/retiredModels'
import { KEY_WORKS, brokenKeyTest, keyTestResult, refusedKeyTest } from '../../keyTest'
import type { LlmContentPart, LlmContext, LlmProvider, LlmStructuredRequest, LlmStructuredResponse } from '../types'
import { httpErrorFacts, isTierShapeRejection, llmErrorKind, llmHttpFailure, truncatedFailure } from '../shared/errors'
import { clip, jsonInit, parseJsonSafe, readBodyText, scrubSecrets, timedFetch, trimBaseUrl } from '../shared/http'
import { toStrictJsonSchema } from '../shared/json-schema'
import { acceptedJsonValues, canonicalJson } from '../shared/extract'
import { jsonContractSuffix, runStructuredTiers, TierRejected, tiersFrom } from '../shared/structured'
import type { StructuredTier, TierAnswer, TierRepair } from '../shared/structured'
import {
  ANTHROPIC_BASE_URL,
  ANTHROPIC_CATALOG,
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_FALLBACK_BETA,
  ANTHROPIC_TIMEOUT_MS,
  ANTHROPIC_TOKENS,
  ANTHROPIC_VERSION,
  anthropicRulesFor
} from './catalog'

const PROVIDER = 'anthropic'
const SLOT = 'llm.anthropic'

const messageSchema = z.looseObject({
  model: z.string().optional(),
  content: z.array(z.looseObject({ type: z.string() })).optional(),
  stop_reason: z.string().nullable().optional(),
  stop_details: z
    .looseObject({ category: z.string().nullable().optional(), explanation: z.string().nullable().optional() })
    .nullable()
    .optional()
})

type ContentBlock = { type: string; [key: string]: unknown }

function baseUrlOf(ctx: LlmContext): string {
  const custom = ctx.settings.anthropic.baseUrl
  return trimBaseUrl(custom && custom.trim().length > 0 ? custom : ANTHROPIC_BASE_URL)
}

function endpoint(base: string, path: string): string {
  return base.endsWith('/v1') ? `${base}/${path}` : `${base}/v1/${path}`
}

function isOfficialHost(base: string): boolean {
  try {
    return new URL(base).host === 'api.anthropic.com'
  } catch {
    return false
  }
}

function effectiveModel(ctx: LlmContext, model: string | null): string {
  const chosen = model ?? ctx.settings.anthropic.model
  if (chosen && chosen.trim().length > 0) return liveLlmModelId(chosen.trim(), { preset: 'anthropic', baseUrl: ctx.settings.anthropic.baseUrl ?? '' }, ctx.clock.now())
  return ANTHROPIC_DEFAULT_MODEL
}

function toBase64(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64')
}

/** Images first: the API reads them best before the text that refers to them. */
function userBlocks(parts: readonly LlmContentPart[]): JsonValue[] {
  const images: JsonValue[] = []
  const texts: JsonValue[] = []
  for (const part of parts) {
    if (part.type === 'image') {
      images.push({ type: 'image', source: { type: 'base64', media_type: part.image.mime, data: toBase64(part.image.data) } })
    } else {
      texts.push({ type: 'text', text: part.text })
    }
  }
  return [...images, ...texts]
}

// Server-side fallback: a model that declines hands the request to another one, marked by a `fallback` block in
// `content`. What comes after the last one belongs to the answering model; it continued from the text before it.

/** Index of the last `fallback` block, or -1. */
function lastBoundary(content: readonly ContentBlock[]): number {
  let at = -1
  content.forEach((block, index) => {
    if (block.type === 'fallback') at = index
  })
  return at
}

/** Tool calls run by the API, answered in the same turn by a `…_tool_result` block. */
const SERVER_TOOL_USE = new Set(['server_tool_use', 'mcp_tool_use'])

function stringId(block: ContentBlock, key: 'id' | 'tool_use_id'): string | null {
  const value = block[key]
  return typeof value === 'string' ? value : null
}

/**
 * The assistant turn to send back for a repair. Before the last `fallback` block, thinking, client tool calls and
 * server tool calls without a result are dropped; everything after it goes back as received.
 */
function echoBlocks(content: readonly ContentBlock[]): JsonValue[] {
  const boundary = lastBoundary(content)
  if (boundary < 0) return content as unknown as JsonValue[]
  const before = content.slice(0, boundary)
  const answered = new Set(before.filter((block) => block.type.endsWith('_tool_result')).map((block) => stringId(block, 'tool_use_id')))
  const called = new Set(before.filter((block) => SERVER_TOOL_USE.has(block.type)).map((block) => stringId(block, 'id')))
  const kept = before.filter((block) => {
    if (block.type === 'text' || block.type === 'fallback') return true
    if (SERVER_TOOL_USE.has(block.type)) return answered.has(stringId(block, 'id'))
    if (block.type.endsWith('_tool_result')) return called.has(stringId(block, 'tool_use_id'))
    return false
  })
  return [...kept, ...content.slice(boundary)] as unknown as JsonValue[]
}

const RESULT_TOOL = 'emit_result'

/** Request fields of each tier. A 400 that names one of them moves on to the next tier. */
const TIER_FIELDS: Record<StructuredTier, RegExp | null> = {
  json_schema: /output_config|output_format|json_schema|structured output|\b(?:format|schema)\b/i,
  json_object: /input_schema|tool_use|tool_choice|\btools?\b/i,
  text: null
}

const RESULT_TOOL_INSTRUCTION =
  `\n\nOUTPUT FORMAT\nGive your answer by calling the \`${RESULT_TOOL}\` tool exactly once. ` +
  'Its input is the complete result object. Do not write the answer as text.'

function toolUseIdsOf(blocks: readonly JsonValue[]): string[] {
  const ids: string[] = []
  for (const block of blocks) {
    if (typeof block === 'object' && block !== null && !Array.isArray(block) && block['type'] === 'tool_use' && typeof block['id'] === 'string') {
      ids.push(block['id'])
    }
  }
  return ids
}

function refusalFailure(category: string | null, explanation: string | null): AppFailure {
  const label = category ? ` (${category})` : ''
  return new AppFailure(
    appError('content_policy', `Claude declined this request${label}${explanation ? `: ${clip(explanation, 200)}` : ''}`, {
      messageZh: `Claude 拒绝了本次请求${category ? `（安全类别：${category}）` : ''}，请修改描述后重试`,
      messageJa: `Claude がこのリクエストを拒否しました${category ? `（安全カテゴリ：${category}）` : ''}。説明文を修正してから、もう一度お試しください。`,
      provider: { provider: PROVIDER, code: category ?? 'refusal', httpStatus: 200, requestId: null, message: explanation }
    })
  )
}

export function createAnthropicProvider(): LlmProvider {
  function catalog(): LlmProviderCatalog {
    return ANTHROPIC_CATALOG
  }

  function descriptorOf(model: string) {
    for (const profile of ANTHROPIC_CATALOG.profiles) {
      const found = profile.models.find((m) => m.id === model)
      if (found) return found
    }
    return null
  }

  async function structured<T>(request: LlmStructuredRequest<T>, ctx: LlmContext): Promise<LlmStructuredResponse<T>> {
    const stored = await ctx.secrets.get(SLOT)
    if (!stored) throw failure('auth', 'No Anthropic API key is stored. Enter it in Settings → Images & prompts → Prompt LLM.', '尚未填写 Anthropic API 密钥，请在「设置 → 概念图与提示词 → 提示词大模型」中填写', 'Anthropic の API キーが未入力です。「設定 → 画像とプロンプト → プロンプト用 LLM」で入力してください。')
    const key: string = stored

    const model = effectiveModel(ctx, request.model)
    const rules = anthropicRulesFor(model)
    const base = baseUrlOf(ctx)
    const url = endpoint(base, 'messages')
    const schema = toStrictJsonSchema(request.schema)
    const maxTokens = rules.thinksByDefault
      ? Math.max(ANTHROPIC_TOKENS.minWithThinking, request.maxOutputTokens + ANTHROPIC_TOKENS.thinkingHeadroom)
      : request.maxOutputTokens
    // beta of the first-party API, relays reject the field and the header
    let useFallback = rules.refusalFallback && isOfficialHost(base)

    const tiers = tiersFrom(descriptorOf(model)?.structured ?? 'json_schema')
    const firstUserTurn: JsonObject = { role: 'user', content: userBlocks(request.user) }

    async function call(tier: StructuredTier, repair: TierRepair<JsonValue[]> | null): Promise<TierAnswer<JsonValue[]>> {
      const outputConfig: JsonObject = {}
      if (rules.effort) outputConfig['effort'] = request.effort
      if (tier === 'json_schema') outputConfig['format'] = { type: 'json_schema', schema }

      const messages: JsonValue[] = [firstUserTurn]
      if (repair) {
        // an empty assistant turn is not a valid message
        if (repair.previous.length > 0) messages.push({ role: 'assistant', content: repair.previous })
        // Every tool call of the replayed turn needs a tool_result; the first one carries the validation problem.
        const toolUseIds = toolUseIdsOf(repair.previous)
        messages.push({
          role: 'user',
          content:
            toolUseIds.length > 0
              ? toolUseIds.map((id, index) => ({ type: 'tool_result', tool_use_id: id, is_error: true, content: index === 0 ? repair.instruction : `Call \`${RESULT_TOOL}\` exactly once.` }))
              : [{ type: 'text', text: repair.instruction }]
        })
      }

      const systemText =
        tier === 'json_schema' ? request.system : tier === 'json_object' ? request.system + RESULT_TOOL_INSTRUCTION : request.system + jsonContractSuffix(schema)
      const body: JsonObject = {
        model,
        max_tokens: maxTokens,
        system: [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }],
        messages
      }
      if (tier === 'json_object') {
        body['tools'] = [{ name: RESULT_TOOL, description: 'Return the final result object. Call it exactly once.', input_schema: schema }]
      }
      if (Object.keys(outputConfig).length > 0) body['output_config'] = outputConfig

      const send = (withFallback: boolean): Promise<Response> => {
        const headers: Record<string, string> = { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }
        if (withFallback) headers['anthropic-beta'] = ANTHROPIC_FALLBACK_BETA
        return timedFetch(ctx, url, jsonInit(withFallback ? { ...body, fallbacks: 'default' } : body, headers), ANTHROPIC_TIMEOUT_MS)
      }

      let response = await send(useFallback)
      let text = await readBodyText(response, ctx.signal)
      if (!response.ok && useFallback && response.status === 400) {
        const facts = httpErrorFacts(response, text, ctx.clock.now(), [key])
        // organisations without the fallback beta get a 400 that names it: repeat once without
        if (facts.message !== null && /anthropic-beta|fallbacks/i.test(facts.message)) {
          ctx.log.warn('anthropic: refusal fallback not available for this key')
          useFallback = false
          response = await send(false)
          text = await readBodyText(response, ctx.signal)
        }
      }

      if (!response.ok) {
        const facts = httpErrorFacts(response, text, ctx.clock.now(), [key])
        const failure = llmHttpFailure(PROVIDER, facts)
        const tierFields = TIER_FIELDS[tier]
        if (tierFields !== null && failure.error.kind === 'provider' && isTierShapeRejection(facts, tierFields)) throw new TierRejected(failure)
        throw failure
      }

      const parsed = messageSchema.safeParse(parseJsonSafe(text))
      if (!parsed.success) {
        throw new AppFailure(
          appError('provider', 'The endpoint did not return a valid message. Check that the custom address uses the Anthropic format.', {
            messageZh: '接口返回的内容不是有效的消息，请检查自定义接口地址是否为 Anthropic 格式',
            messageJa: 'エンドポイントから有効なメッセージが返されませんでした。カスタムアドレスが Anthropic 形式か確認してください。',
            retryable: false,
            provider: { provider: PROVIDER, code: 'bad_response', httpStatus: response.status, requestId: null, message: clip(scrubSecrets(text.slice(0, 4_000), [key]), 200) }
          })
        )
      }
      const message = parsed.data
      if (message.stop_reason === 'refusal') {
        throw refusalFailure(message.stop_details?.category ?? null, message.stop_details?.explanation ?? null)
      }
      if (message.stop_reason === 'max_tokens') throw truncatedFailure(PROVIDER, 'max_tokens')

      const content: ContentBlock[] = message.content ?? []
      const echo = echoBlocks(content)
      const answeredBy = message.model ?? model
      const boundary = lastBoundary(content)
      const finalSegment = content.slice(boundary + 1)
      const textOf = (blocks: readonly ContentBlock[]): string =>
        blocks
          .filter((block) => block.type === 'text' && typeof block['text'] === 'string')
          .map((block) => block['text'] as string)
          .join('')
      const fits = (value: unknown): boolean => request.schema.safeParse(value).success

      const calls = finalSegment.filter((block) => block.type === 'tool_use' && block['name'] === RESULT_TOOL)
      if (calls.length > 0) {
        const inputs = [...new Map(calls.map((call) => [canonicalJson(call['input'] ?? null), JSON.stringify(call['input'] ?? null)])).values()]
        if (inputs.length > 1) {
          return { text: '', model: answeredBy, echo, problem: `it called \`${RESULT_TOOL}\` ${calls.length} times with different results; call it exactly once, with the one final result.` }
        }
        return { text: inputs[0] as string, model: answeredBy, echo }
      }

      // A complete answer after the last hand-over wins, else the whole text is read.
      const ambiguous = 'it contains more than one complete result that differ; give only the one final JSON object.'
      const finalText = textOf(finalSegment)
      if (boundary >= 0) {
        const own = acceptedJsonValues(finalText, fits)
        if (own.length === 1) return { text: finalText, model: answeredBy, echo }
        if (own.length > 1) return { text: '', model: answeredBy, echo, problem: ambiguous }
        const whole = textOf(content)
        if (acceptedJsonValues(whole, fits).length > 1) return { text: '', model: answeredBy, echo, problem: ambiguous }
        return { text: whole, model: answeredBy, echo }
      }
      if (acceptedJsonValues(finalText, fits).length > 1) return { text: '', model: answeredBy, echo, problem: ambiguous }
      return { text: finalText, model: answeredBy, echo }
    }

    return runStructuredTiers<T, JsonValue[]>({ request, schema, tiers, provider: PROVIDER, log: ctx.log, call })
  }

  async function testKey(ctx: LlmContext): Promise<SecretTestResult> {
    try {
      const key = await ctx.secrets.get(SLOT)
      if (!key) return keyTestResult(SLOT, 'auth', { zh: '尚未填写 Anthropic API 密钥', en: 'No Anthropic API key is stored', ja: 'Anthropic API キーが未入力です' }, null)
      const base = baseUrlOf(ctx)
      const headers = { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }
      const started = ctx.clock.now()

      // Listing models is free. Relays often implement only /messages: on 404 / 405 send the smallest message.
      let response = await timedFetch(ctx, endpoint(base, 'models?limit=1'), { method: 'GET', headers }, 20_000)
      if (response.status === 404 || response.status === 405) {
        const model = effectiveModel(ctx, null)
        response = await timedFetch(
          ctx,
          endpoint(base, 'messages'),
          jsonInit({ model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }, headers),
          30_000
        )
      }
      const latency = ctx.clock.now() - started
      if (response.ok) return keyTestResult(SLOT, null, KEY_WORKS, latency)

      const facts = httpErrorFacts(response, await readBodyText(response, ctx.signal), ctx.clock.now(), [key])
      return refusedKeyTest(SLOT, llmErrorKind(facts), facts, latency)
    } catch (thrown) {
      return brokenKeyTest(SLOT, thrown, { zh: 'Anthropic', en: 'Anthropic', ja: 'Anthropic' })
    }
  }

  return {
    id: 'anthropic',
    catalog,
    supportsVision(ctx: LlmContext, model: string | null): boolean {
      return descriptorOf(effectiveModel(ctx, model))?.vision ?? true
    },
    structured,
    testKey
  }
}
