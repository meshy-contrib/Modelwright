// Model ids a provider has switched off, each with its replacement. Applies to the provider's own endpoint, a custom
// address keeps the id. Chat models are at the end.

import type { ImageDialect } from '@shared/domain/image'

export interface RetiredModel {
  replacement: string
  /** From when the replacement is sent (ISO with offset), null = at once. */
  replaceFrom: string | null
  dialect: ImageDialect
  hosts: readonly string[]
}

// Off since 2026-11-24 (Volcengine Ark docs 82379/1350667).
const ARK_RETIRED = { replacement: 'doubao-seedream-5-0-pro-260628', replaceFrom: null, dialect: 'ark', hosts: ['ark.cn-beijing.volces.com'] } as const

// Dates: developers.openai.com/api/docs/deprecations. 2.5 Flare takes the sizes and qualities of gpt-image-2 at the
// same token rates.
const OPENAI_IMAGE_1 = { replacement: 'gpt-image-2.5-flare', replaceFrom: null, dialect: 'openai', hosts: ['api.openai.com'] } as const
const OPENAI_IMAGE_2 = { replacement: 'gpt-image-2.5-flare', replaceFrom: '2027-02-10T00:00:00Z', dialect: 'openai', hosts: ['api.openai.com'] } as const

const RETIRED_IMAGE_MODELS: Readonly<Record<string, RetiredModel>> = {
  'doubao-seedream-5-0-lite-260128': ARK_RETIRED,
  'doubao-seedream-5-0-260128': ARK_RETIRED,
  'doubao-seedream-4-5-251128': ARK_RETIRED,
  'doubao-seedream-4-0-250828': ARK_RETIRED,
  'gpt-image-1': OPENAI_IMAGE_1,
  'gpt-image-1-mini': OPENAI_IMAGE_1,
  'gpt-image-1.5': OPENAI_IMAGE_1,
  'gpt-image-1.5-2025-12-16': OPENAI_IMAGE_1,
  'chatgpt-image-latest': OPENAI_IMAGE_1,
  'gpt-image-2': OPENAI_IMAGE_2,
  'gpt-image-2-2026-04-21': OPENAI_IMAGE_2
}

export interface ImageEndpoint {
  dialect: ImageDialect
  baseUrl: string
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url.trim()).host.toLowerCase()
  } catch {
    return null
  }
}

/** null = still served, waiting for its date, or on a custom endpoint. */
export function retiredImageModel(model: string, endpoint: ImageEndpoint, nowMs: number): RetiredModel | null {
  const retired = RETIRED_IMAGE_MODELS[model]
  if (retired === undefined) return null
  if (retired.replaceFrom !== null && nowMs < Date.parse(retired.replaceFrom)) return null
  if (endpoint.baseUrl.trim().length === 0) return endpoint.dialect === retired.dialect ? retired : null
  const host = hostOf(endpoint.baseUrl)
  return host !== null && retired.hosts.includes(host) ? retired : null
}

export function liveImageModelId(model: string, endpoint: ImageEndpoint, nowMs: number): string {
  return retiredImageModel(model, endpoint, nowMs)?.replacement ?? model
}

// chat models (prompt LLM), same rule

interface RetiredLlmModel {
  replacement: string
  replaceFrom: string | null
  preset: string
  hosts: readonly string[]
}

// Off since 2026-10-10 (help.aliyun.com/zh/model-studio/model-depreciation).
const QWEN3_VL_FLASH: RetiredLlmModel = {
  replacement: 'qwen3.8-flash',
  replaceFrom: null,
  preset: 'dashscope',
  hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com']
}

// Off from 2027-03-01 (aliyun.com/notice/118917).
const QWEN3_VL_PLUS: RetiredLlmModel = {
  replacement: 'qwen3.8-flash',
  replaceFrom: '2027-03-01T00:00:00+08:00',
  preset: 'dashscope',
  hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com']
}

// Off since 2026-11-30, Opus 4.5 from 2027-01-22 (Claude API model deprecations page).
const SONNET_4_5: RetiredLlmModel = {
  replacement: 'claude-sonnet-5-5',
  replaceFrom: null,
  preset: 'anthropic',
  hosts: ['api.anthropic.com']
}

const OPUS_4_5: RetiredLlmModel = {
  replacement: 'claude-opus-5-5',
  replaceFrom: '2027-01-22T00:00:00Z',
  preset: 'anthropic',
  hosts: ['api.anthropic.com']
}

// Off at the end of 2026 (platform.kimi.com/docs/models).
const KIMI_K2_6: RetiredLlmModel = {
  replacement: 'kimi-k3',
  replaceFrom: null,
  preset: 'moonshot',
  hosts: ['api.moonshot.cn', 'api.moonshot.ai']
}

const RETIRED_LLM_MODELS: Readonly<Record<string, RetiredLlmModel>> = {
  'qwen3-vl-flash': QWEN3_VL_FLASH,
  'qwen3-vl-flash-2026-01-22': QWEN3_VL_FLASH,
  'qwen3-vl-flash-2025-10-15': QWEN3_VL_FLASH,
  'qwen3-vl-plus': QWEN3_VL_PLUS,
  'qwen3-vl-plus-us': QWEN3_VL_PLUS,
  'qwen3-vl-plus-2025-12-19-us': QWEN3_VL_PLUS,
  'qwen3-vl-plus-2025-09-23': QWEN3_VL_FLASH,
  'qwen3-vl-plus-2025-12-19': QWEN3_VL_FLASH,
  'claude-sonnet-4-5': SONNET_4_5,
  'claude-sonnet-4-5-20250929': SONNET_4_5,
  'claude-opus-4-5': OPUS_4_5,
  'claude-opus-4-5-20251101': OPUS_4_5,
  'kimi-k2.6': KIMI_K2_6
}

export interface LlmEndpoint {
  preset: string
  baseUrl: string
}

function retiredLlmModel(model: string, endpoint: LlmEndpoint, nowMs: number): RetiredLlmModel | null {
  const retired = RETIRED_LLM_MODELS[model.trim()]
  if (retired === undefined) return null
  if (retired.replaceFrom !== null && nowMs < Date.parse(retired.replaceFrom)) return null
  if (endpoint.baseUrl.trim().length === 0) return endpoint.preset === retired.preset ? retired : null
  const host = hostOf(endpoint.baseUrl)
  return host !== null && retired.hosts.includes(host) ? retired : null
}

export function liveLlmModelId(model: string, endpoint: LlmEndpoint, nowMs: number): string {
  return retiredLlmModel(model, endpoint, nowMs)?.replacement ?? model
}
