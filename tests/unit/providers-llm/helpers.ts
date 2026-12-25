import type { Clock, Logger } from '@shared/common'
import type { LlmSettings } from '@shared/domain/settings'
import type { LlmContext } from '@main/core/providers/llm/types'
import type { FetchLike } from '@main/net/types'

export interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown> | null
  signal: AbortSignal | null
}

export type Reply = Response | Error | ((call: RecordedCall) => Response | Promise<Response>)

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(init?.headers).forEach((value, key) => {
    out[key.toLowerCase()] = value
  })
  return out
}

/** Answers from a queue, the last reply repeats. */
export function scriptedFetch(replies: Reply[]): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  let next = 0
  const fetch: FetchLike = async (input, init) => {
    let body: Record<string, unknown> | null = null
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>
      } catch {
        body = null
      }
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: headersOf(init),
      body,
      signal: init?.signal ?? null
    }
    calls.push(call)
    if (call.signal?.aborted) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
    const reply = replies[Math.min(next, replies.length - 1)]
    next++
    if (reply === undefined) throw new Error('scriptedFetch: no reply scripted')
    if (reply instanceof Error) throw reply
    return typeof reply === 'function' ? reply(call) : reply.clone()
  }
  return { fetch, calls }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

export const silentLog: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silentLog
  }
}

function fakeClock(): Clock {
  let now = 1_790_000_000_000
  return {
    now: () => now,
    async sleep(ms: number, signal?: AbortSignal) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      now += ms
    }
  }
}

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  defaultProvider: 'anthropic',
  anthropic: { baseUrl: null, model: 'claude-opus-5-5' },
  openaiCompat: {
    profile: 'dashscope',
    baseUrl: '',
    model: 'qwen3.8-max',
    visionModel: null,
    unlisted: { vision: false, structured: 'json_object' }
  }
}

export function llmContext(options: {
  fetch: FetchLike
  settings?: Partial<LlmSettings>
  keys?: Record<string, string>
  signal?: AbortSignal
}): LlmContext {
  const keys = options.keys ?? { 'llm.anthropic': 'sk-ant-test-key', 'llm.openai-compat': 'sk-test-key' }
  return {
    fetch: options.fetch,
    secrets: { get: async (slot) => keys[slot] ?? null },
    settings: { ...DEFAULT_LLM_SETTINGS, ...options.settings },
    log: silentLog,
    signal: options.signal ?? new AbortController().signal,
    clock: fakeClock()
  }
}

export function completion(content: string | null, extra: { finish_reason?: string; refusal?: string; model?: string } = {}): Response {
  return json({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    model: extra.model ?? 'test-model',
    choices: [
      {
        index: 0,
        finish_reason: extra.finish_reason ?? 'stop',
        message: { role: 'assistant', content, ...(extra.refusal ? { refusal: extra.refusal } : {}) }
      }
    ],
    usage: { prompt_tokens: 900, completion_tokens: 250, total_tokens: 1150 }
  })
}

export function openAiError(status: number, message: string, code: string | null = null, headers: Record<string, string> = {}): Response {
  return json({ error: { message, type: 'invalid_request_error', code } }, status, headers)
}
