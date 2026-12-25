import { sameText } from '@shared/common'
import { hostOf } from '@shared/data/retiredModels'
import type { JsonValue } from '@shared/common'
import type { LlmProviderCatalog, LlmProviderProfile } from '@shared/domain/provider'

export interface ChatProfileTraits {
  /** `object` = `{ image_url: { url } }` (standard); `string` = `{ image_url: "data:…" }` (Ollama) */
  imagePart: 'object' | 'string'
  /** Current OpenAI models only accept `max_completion_tokens`. */
  tokenParam: 'max_tokens' | 'max_completion_tokens'
  extraBody: Record<string, JsonValue>
  jsonSchemaExtraBody: Record<string, JsonValue>
  /** Extra tokens where reasoning cannot be switched off: reasoning counts against the limit. */
  reasoningHeadroom: number
  keyOptional: boolean
  timeoutMs: number
}

const CHAT_TIMEOUT_MS = 180_000

const STANDARD: ChatProfileTraits = {
  imagePart: 'object',
  tokenParam: 'max_tokens',
  extraBody: {},
  jsonSchemaExtraBody: {},
  reasoningHeadroom: 4_000,
  keyOptional: false,
  timeoutMs: CHAT_TIMEOUT_MS
}

export const CHAT_PROFILE_TRAITS: Record<string, ChatProfileTraits> = {
  openai: { ...STANDARD, tokenParam: 'max_completion_tokens' },
  deepseek: { ...STANDARD },
  // `enable_thinking` is Qwen's own flag. `max_tokens` is marked 即将废弃 in favour of `max_completion_tokens`.
  dashscope: { ...STANDARD, tokenParam: 'max_completion_tokens', extraBody: { enable_thinking: false }, reasoningHeadroom: 0 },
  // Ark recommends 30 minutes for non-streamed calls that think. Thinking is off for Seed 2.1 (CHAT_MODEL_WIRE).
  ark: { ...STANDARD, timeoutMs: 600_000 },
  zhipu: { ...STANDARD },
  siliconflow: { ...STANDARD },
  // `max_tokens` 已弃用，请使用 max_completion_tokens (platform.kimi.com/docs/api/chat, 2026-11)
  moonshot: { ...STANDARD, tokenParam: 'max_completion_tokens' },
  // route to upstream providers that honour `response_format`; both token fields work (2026-12)
  openrouter: { ...STANDARD, tokenParam: 'max_completion_tokens', jsonSchemaExtraBody: { provider: { require_parameters: true } } },
  ollama: { ...STANDARD, imagePart: 'string', reasoningHeadroom: 2_000, keyOptional: true }
}

export const CUSTOM_PROFILE_TRAITS: ChatProfileTraits = { ...STANDARD }

export type ChatEffort = 'low' | 'medium' | 'high'

/** Documented request fields of one model, sent to its provider's own address only (`isOfficialChatEndpoint`). */
export interface ChatModelWire {
  tokenParam?: ChatProfileTraits['tokenParam']
  thinkingOff?: Record<string, JsonValue>
  effort?: Partial<Record<ChatEffort, string>>
  reasoningHeadroom?: number
  alsoSend?: Record<string, JsonValue>
}

// OpenAI reasoning guide: "reserving at least 25,000 tokens for reasoning and outputs when you start experimenting"
const OPENAI_REASONING: ChatModelWire = { effort: { low: 'low', medium: 'medium', high: 'high' }, reasoningHeadroom: 25_000 }
// GLM-5.3 / 5.3-Flash and Kimi K3 always think and default to `max`; they take low / high / max
const ALWAYS_THINKS: ChatModelWire = { effort: { low: 'low', medium: 'high', high: 'high' }, reasoningHeadroom: 16_000 }
const THINKING_TYPE_OFF: ChatModelWire = { thinkingOff: { thinking: { type: 'disabled' } } }

/** profile id -> model id */
const CHAT_MODEL_WIRE: Readonly<Record<string, Readonly<Record<string, ChatModelWire>>>> = {
  openai: {
    'gpt-6.2-sol': OPENAI_REASONING,
    'gpt-6.2-astra': OPENAI_REASONING,
    'gpt-6.1-sol': OPENAI_REASONING,
    'gpt-6-luna': OPENAI_REASONING,
    'gpt-6-astra': OPENAI_REASONING
  },
  // thinking is on by default (api-docs.deepseek.com/guides/thinking_mode)
  deepseek: { 'deepseek-flash': THINKING_TYPE_OFF, 'deepseek-v4-pro': THINKING_TYPE_OFF },
  // Seed 2.1 Pro / Turbo / Lite: `thinking` enabled (default) or disabled (doc 1449737)
  ark: {
    'doubao-seed-2-1-pro-260915': THINKING_TYPE_OFF,
    'doubao-seed-2-1-turbo-260628': THINKING_TYPE_OFF,
    'doubao-seed-2-1-lite-260915': THINKING_TYPE_OFF
  },
  // docs.bigmodel.cn (2026-12): 5.3 always thinks; on 5.2 `none` or `minimal` stops thinking; 4.7 always thinks and
  // takes no `reasoning_effort`. 5.4: `thinking.type` only `enabled`, effort low / high / max, output limit 128K.
  // From 5.4 on `clear_thinking` defaults to false and expects the reasoning of earlier turns to be sent back.
  zhipu: {
    'glm-5.4': { ...ALWAYS_THINKS, reasoningHeadroom: 32_000, alsoSend: { thinking: { type: 'enabled', clear_thinking: true } } },
    'glm-5.3': ALWAYS_THINKS,
    'glm-5.3-flash': ALWAYS_THINKS,
    'glm-5.2': { thinkingOff: { reasoning_effort: 'none' } },
    'glm-4.7-flash': { reasoningHeadroom: 16_000 }
  },
  // always thinks ("目前关不了"), default `max`; `max_completion_tokens` defaults to 131072
  moonshot: { 'kimi-k3': ALWAYS_THINKS },
  // `max_completion_tokens` is documented for Qwen Max 3.7+ and Plus / Flash 3.5+, not for Qwen3-VL (2026-11)
  dashscope: { 'qwen3-vl-plus': { tokenParam: 'max_tokens' } }
}

export function chatModelWire(profileId: string, modelId: string): ChatModelWire {
  return CHAT_MODEL_WIRE[profileId]?.[modelId] ?? {}
}

const OFFICIAL_EXTRA_HOSTS: Readonly<Record<string, readonly string[]>> = {
  dashscope: ['dashscope-intl.aliyuncs.com'],
  moonshot: ['api.moonshot.ai']
}

export function isOfficialChatEndpoint(profileId: string, baseUrl: string): boolean {
  const profile = PROFILES.find((p) => p.id === profileId)
  if (profile === undefined) return false
  if (baseUrl.trim().length === 0) return true
  const host = hostOf(baseUrl)
  return host !== null && (host === hostOf(profile.baseUrl) || (OFFICIAL_EXTRA_HOSTS[profileId] ?? []).includes(host))
}

/** `structured` is the best mechanism documented for the model. An empty list = the user types a model id. */
const PROFILES: LlmProviderProfile[] = [
  {
    id: 'dashscope',
    label: { zh: '阿里云百炼（通义千问）', en: 'Alibaba DashScope (Qwen)', ja: 'Alibaba DashScope（Qwen）' },
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    homepage: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key',
    mainlandChina: 'direct',
    models: [
      { id: 'qwen3.8-max', label: sameText('Qwen3.8-Max'), vision: true, structured: 'json_schema', default: true },
      { id: 'qwen4-max', label: sameText('Qwen4-Max'), vision: true, structured: 'json_schema', default: false },
      { id: 'qwen3.8-flash', label: sameText('Qwen3.8-Flash'), vision: true, structured: 'json_schema', default: false },
      // retired by Bailian on 2027-03-01 (aliyun.com/notice/118917), then moved to Qwen3.8-Flash by retiredModels.ts
      { id: 'qwen3-vl-plus', label: sameText('Qwen3-VL-Plus'), vision: true, structured: 'json_object', default: false }
    ]
  },
  {
    id: 'deepseek',
    label: { zh: 'DeepSeek', en: 'DeepSeek', ja: 'DeepSeek' },
    baseUrl: 'https://api.deepseek.com',
    homepage: 'https://platform.deepseek.com/api_keys',
    mainlandChina: 'direct',
    models: [
      { id: 'deepseek-flash', label: sameText('DeepSeek Flash'), vision: true, structured: 'json_object', default: true },
      { id: 'deepseek-v4-pro', label: sameText('DeepSeek V4 Pro'), vision: false, structured: 'json_object', default: false }
    ]
  },
  {
    id: 'ark',
    label: { zh: '火山方舟（豆包）', en: 'Volcengine Ark (Doubao)', ja: '火山方舟（Doubao）' },
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    homepage: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    mainlandChina: 'direct',
    models: [
      // `json_schema` is a beta on Ark; all three are listed under 视觉理解 (docs.volcengine.com/docs/ark/model-list)
      { id: 'doubao-seed-2-1-pro-260915', label: sameText('Doubao Seed 2.1 Pro'), vision: true, structured: 'json_schema', default: true },
      { id: 'doubao-seed-2-1-turbo-260628', label: sameText('Doubao Seed 2.1 Turbo'), vision: true, structured: 'json_schema', default: false },
      { id: 'doubao-seed-2-1-lite-260915', label: sameText('Doubao Seed 2.1 Lite'), vision: true, structured: 'json_schema', default: false }
    ]
  },
  {
    id: 'zhipu',
    label: { zh: '智谱 BigModel', en: 'Zhipu BigModel', ja: '智譜 BigModel' },
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    homepage: 'https://open.bigmodel.cn/usercenter/apikeys',
    mainlandChina: 'direct',
    models: [
      { id: 'glm-5.4', label: sameText('GLM-5.4'), vision: true, structured: 'json_object', default: false },
      { id: 'glm-5.3', label: sameText('GLM-5.3'), vision: false, structured: 'json_object', default: true },
      // `response_format`: "仅 GLM-5.3 系列及以上的模型支持此字段" (2026-12)
      { id: 'glm-5.2', label: sameText('GLM-5.2'), vision: false, structured: 'none', default: false },
      { id: 'glm-4.7-flash', label: sameText('GLM-4.7-Flash'), vision: false, structured: 'none', default: false },
      { id: 'glm-5.3-flash', label: sameText('GLM-5.3-Flash'), vision: true, structured: 'json_object', default: false },
      { id: 'glm-5v-turbo', label: sameText('GLM-5V-Turbo'), vision: true, structured: 'none', default: false }
    ]
  },
  {
    id: 'moonshot',
    label: { zh: '月之暗面 Kimi', en: 'Moonshot Kimi', ja: 'Moonshot Kimi' },
    baseUrl: 'https://api.moonshot.cn/v1',
    homepage: 'https://platform.kimi.com/console/api-keys',
    mainlandChina: 'direct',
    models: [
      // K2.6 retires at the end of December 2026 and moves to K3 (shared/data/retiredModels.ts)
      { id: 'kimi-k3', label: sameText('Kimi K3'), vision: true, structured: 'json_object', default: true }
    ]
  },
  {
    id: 'siliconflow',
    label: { zh: '硅基流动 SiliconFlow', en: 'SiliconFlow', ja: 'SiliconFlow' },
    baseUrl: 'https://api.siliconflow.cn/v1',
    homepage: 'https://cloud.siliconflow.cn/account/ak',
    mainlandChina: 'direct',
    models: []
  },
  {
    id: 'openai',
    label: { zh: 'OpenAI', en: 'OpenAI', ja: 'OpenAI' },
    baseUrl: 'https://api.openai.com/v1',
    homepage: 'https://platform.openai.com/api-keys',
    mainlandChina: 'unavailable',
    models: [
      { id: 'gpt-6.2-sol', label: sameText('GPT-6.2 Sol'), vision: true, structured: 'json_schema', default: false },
      { id: 'gpt-6.2-astra', label: sameText('GPT-6.2 Astra'), vision: true, structured: 'json_schema', default: false },
      { id: 'gpt-6.1-sol', label: sameText('GPT-6.1 Sol'), vision: true, structured: 'json_schema', default: true },
      { id: 'gpt-6-luna', label: sameText('GPT-6 Luna'), vision: true, structured: 'json_schema', default: false },
      { id: 'gpt-6-astra', label: sameText('GPT-6 Astra'), vision: true, structured: 'json_schema', default: false }
    ]
  },
  {
    id: 'openrouter',
    label: { zh: 'OpenRouter', en: 'OpenRouter', ja: 'OpenRouter' },
    baseUrl: 'https://openrouter.ai/api/v1',
    homepage: 'https://openrouter.ai/keys',
    models: []
  },
  {
    id: 'ollama',
    label: { zh: 'Ollama（本机）', en: 'Ollama (local)', ja: 'Ollama（ローカル）' },
    baseUrl: 'http://localhost:11434/v1',
    models: []
  }
]

export const OPENAI_COMPAT_LLM_CATALOG: LlmProviderCatalog = {
  id: 'openai-compat',
  label: { zh: 'OpenAI 兼容接口', en: 'OpenAI-compatible', ja: 'OpenAI 互換 API' },
  profiles: PROFILES.map((profile) => (CHAT_PROFILE_TRAITS[profile.id]?.keyOptional === true ? { ...profile, keyOptional: true } : profile)),
  customEndpoint: true
}
