// Structured output in tiers, strongest first: `json_schema` (constrained by the API), `json_object` (JSON mode, schema
// as text in the system prompt), `text` (plain text + JSON extraction).
// Every answer is validated with the caller's zod schema; a failure gets one repair round-trip.

import type { z } from 'zod'
import { AppFailure, appError } from '@shared/common'
import type { JsonObject, Logger } from '@shared/common'
import type { LlmStructuredRequest, LlmStructuredResponse } from '../types'
import { extractJson } from './extract'

export type StructuredTier = 'json_schema' | 'json_object' | 'text'

export function tiersFrom(best: 'json_schema' | 'json_object' | 'none'): StructuredTier[] {
  if (best === 'json_schema') return ['json_schema', 'json_object', 'text']
  if (best === 'json_object') return ['json_object', 'text']
  return ['text']
}

export interface TierAnswer<E> {
  text: string
  model: string
  echo: E
  /** Set when the answer is unusable although it may parse, e.g. two contradicting results. Triggers the repair. */
  problem?: string
}

export interface TierRepair<E> {
  previous: E
  instruction: string
}

export class TierRejected extends Error {
  readonly failure: AppFailure
  constructor(failure: AppFailure) {
    super(failure.message)
    this.name = 'TierRejected'
    this.failure = failure
  }
}

/** Contains the word "json" in lower case: DashScope and Ark refuse `json_object` mode without it. */
export function jsonContractSuffix(schema: JsonObject): string {
  return (
    '\n\nOUTPUT FORMAT\n' +
    'Answer with exactly one JSON object and nothing else (valid json, no prose before or after it, no Markdown code fences). ' +
    'The object must validate against this JSON Schema:\n' +
    JSON.stringify(schema)
  )
}

function repairInstruction(problem: string, schema: JsonObject): string {
  return (
    `Your previous answer could not be used: ${problem}\n` +
    'Answer again with ONLY one corrected JSON object (valid json, no prose, no Markdown code fences) that validates against this JSON Schema:\n' +
    JSON.stringify(schema)
  )
}

type Checked<T> = { ok: true; data: T } | { ok: false; problem: string }

function summariseIssues(error: z.ZodError): string {
  const lines = error.issues.slice(0, 8).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)'
    return `${path}: ${issue.message}`
  })
  const more = error.issues.length > 8 ? ` (+${error.issues.length - 8} more)` : ''
  return lines.join('; ') + more
}

function check<T>(text: string, schema: z.ZodType<T>): Checked<T> {
  const extracted = extractJson(text, (value) => schema.safeParse(value).success)
  if (!extracted.ok) return { ok: false, problem: `it is not valid JSON (${extracted.reason}).` }
  const parsed = schema.safeParse(extracted.value)
  if (parsed.success) return { ok: true, data: parsed.data }
  return { ok: false, problem: `it does not match the schema: ${summariseIssues(parsed.error)}.` }
}

export interface StructuredRun<T, E> {
  request: LlmStructuredRequest<T>
  schema: JsonObject
  tiers: readonly StructuredTier[]
  provider: string
  log: Logger
  call(tier: StructuredTier, repair: TierRepair<E> | null): Promise<TierAnswer<E>>
}

export async function runStructuredTiers<T, E>(run: StructuredRun<T, E>): Promise<LlmStructuredResponse<T>> {
  const { request, schema, tiers, provider, log, call } = run

  for (let i = 0; ; i++) {
    const tier = tiers[i] as StructuredTier
    const last = i === tiers.length - 1

    let first: TierAnswer<E>
    try {
      first = await call(tier, null)
    } catch (thrown) {
      if (thrown instanceof TierRejected) {
        if (last) throw thrown.failure
        log.warn(`${provider}: the endpoint rejected the ${tier} request shape, trying the next tier`, {
          status: thrown.failure.error.provider?.httpStatus ?? null
        })
        continue
      }
      throw thrown
    }

    const checked: Checked<T> = first.problem !== undefined ? { ok: false, problem: first.problem } : check(first.text, request.schema)
    if (checked.ok) {
      return { data: checked.data, model: first.model, via: tier, repaired: false }
    }

    log.warn(`${provider}: the answer failed local validation, asking for one repair`, { tier, problem: checked.problem })
    let second: TierAnswer<E>
    try {
      second = await call(tier, { previous: first.echo, instruction: repairInstruction(checked.problem, schema) })
    } catch (thrown) {
      throw thrown instanceof TierRejected ? thrown.failure : thrown
    }
    const rechecked: Checked<T> = second.problem !== undefined ? { ok: false, problem: second.problem } : check(second.text, request.schema)
    if (rechecked.ok) {
      return { data: rechecked.data, model: second.model, via: tier, repaired: true }
    }
    throw new AppFailure(
      appError('provider', 'The model’s answer was not in the expected format. Retry or pick another model.', {
        messageZh: '模型返回的结果格式不符，请重试或更换模型',
        messageJa: 'モデルの回答の形式が正しくありませんでした。もう一度試すか、別のモデルを選んでください。',
        retryable: true,
        provider: { provider, code: 'invalid_structured_output', httpStatus: null, requestId: null, message: rechecked.problem },
        details: { tier, model: second.model }
      })
    )
  }
}
