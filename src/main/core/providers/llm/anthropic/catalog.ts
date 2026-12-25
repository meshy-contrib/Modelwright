// Claude models and per-model request rules (Claude API reference, models overview and deprecations, 2026-11).

import { sameText } from '@shared/common'
import type { LlmProviderCatalog } from '@shared/domain/provider'

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
export const ANTHROPIC_VERSION = '2023-06-01'
/** Enables `fallbacks: "default"`: a declined request is retried server-side on another model. */
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5'

/** Mainland China, Hong Kong and Macau are not among Anthropic's supported regions. */
export const ANTHROPIC_CATALOG: LlmProviderCatalog = {
  id: 'anthropic',
  label: { zh: 'Anthropic Claude', en: 'Anthropic Claude', ja: 'Anthropic Claude' },
  homepage: 'https://platform.claude.com/settings/keys',
  mainlandChina: 'unavailable',
  profiles: [
    {
      id: 'anthropic',
      label: { zh: 'Anthropic 官方接口', en: 'Anthropic API', ja: 'Anthropic 公式 API' },
      baseUrl: ANTHROPIC_BASE_URL,
      models: [
        { id: ANTHROPIC_DEFAULT_MODEL, label: sameText('Claude Opus 5.5'), vision: true, structured: 'json_schema', default: true },
        { id: 'claude-sonnet-5-5', label: sameText('Claude Sonnet 5.5'), vision: true, structured: 'json_schema', default: false },
        // Haiku 4.5 can be retired any time since 2026-10-15; saved choices still have a rules row below
        { id: 'claude-haiku-5-5', label: sameText('Claude Haiku 5.5'), vision: true, structured: 'json_schema', default: false }
      ]
    }
  ],
  customEndpoint: true
}

/**
 * Differences between model families in a Messages request. `thinking`, sampling parameters, `tool_choice` and
 * assistant prefill are left out for all of them: each gets HTTP 400 from at least one current model.
 */
export interface AnthropicModelRules {
  /** Substring of the model id. The first match wins, longer ids come first. */
  match: string
  /** accepts `output_config.effort` (Haiku 4.5 and Sonnet 4.5 reject it) */
  effort: boolean
  /** Thinks when the `thinking` field is omitted. Thinking counts toward `max_tokens`. */
  thinksByDefault: boolean
  refusalFallback: boolean
}

const ANTHROPIC_MODEL_RULES: readonly AnthropicModelRules[] = [
  { match: 'claude-fable-5-2', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-mythos-5-2', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-fable-5-1', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-fable-5', effort: true, thinksByDefault: true, refusalFallback: false },
  { match: 'claude-mythos-5', effort: true, thinksByDefault: true, refusalFallback: false },
  { match: 'claude-opus-5-5', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-opus-5', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-sonnet-5-5', effort: true, thinksByDefault: true, refusalFallback: true },
  { match: 'claude-sonnet-5', effort: true, thinksByDefault: true, refusalFallback: false },
  { match: 'claude-opus-4-8', effort: true, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-opus-4-7', effort: true, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-opus-4-6', effort: true, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-opus-4-5', effort: true, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-sonnet-4-6', effort: true, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-sonnet-4-5', effort: false, thinksByDefault: false, refusalFallback: false },
  { match: 'claude-haiku-5-5', effort: true, thinksByDefault: true, refusalFallback: false },
  { match: 'claude-haiku-4-5', effort: false, thinksByDefault: false, refusalFallback: false }
]

const ANTHROPIC_UNKNOWN_MODEL_RULES: AnthropicModelRules = {
  match: '',
  effort: false,
  thinksByDefault: true,
  refusalFallback: false
}

export const ANTHROPIC_TOKENS = {
  minWithThinking: 16_000,
  thinkingHeadroom: 8_000
} as const

export const ANTHROPIC_TIMEOUT_MS = 180_000

export function anthropicRulesFor(model: string): AnthropicModelRules {
  return ANTHROPIC_MODEL_RULES.find((rule) => model.includes(rule.match)) ?? ANTHROPIC_UNKNOWN_MODEL_RULES
}
