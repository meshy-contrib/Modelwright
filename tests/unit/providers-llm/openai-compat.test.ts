import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AppFailure } from '@shared/common'
import type { LlmSettings } from '@shared/domain/settings'
import { createOpenAiCompatLlmProvider } from '@main/core/providers/llm/openai-compat'
import { CHAT_PROFILE_TRAITS, OPENAI_COMPAT_LLM_CATALOG } from '@main/core/providers/llm/openai-compat/catalog'
import type { LlmStructuredRequest } from '@main/core/providers/llm/types'
import { completion, json, llmContext, openAiError, scriptedFetch } from './helpers'

const schema = z.object({ name: z.string(), faces: z.number(), tags: z.array(z.string()) })
type Out = z.infer<typeof schema>
const GOOD: Out = { name: 'Oak chair', faces: 1800, tags: ['furniture'] }

function request(overrides: Partial<LlmStructuredRequest<Out>> = {}): LlmStructuredRequest<Out> {
  return {
    model: null,
    system: 'You are a test director.',
    user: [{ type: 'text', text: '{"brief":"橡木椅子"}' }],
    schema,
    schemaName: 'test_output',
    maxOutputTokens: 3000,
    effort: 'low',
    ...overrides
  }
}

function settings(openaiCompat: Partial<LlmSettings['openaiCompat']>): Partial<LlmSettings> {
  return {
    defaultProvider: 'openai-compat',
    openaiCompat: {
      profile: 'dashscope',
      baseUrl: '',
      model: 'qwen3.8-max',
      visionModel: null,
      unlisted: { vision: false, structured: 'json_object' },
      ...openaiCompat
    }
  }
}

async function failure(promise: Promise<unknown>): Promise<AppFailure> {
  try {
    await promise
  } catch (thrown) {
    if (thrown instanceof AppFailure) return thrown
    throw thrown
  }
  throw new Error('expected the call to fail')
}

const provider = createOpenAiCompatLlmProvider()
const PNG = { mime: 'image/png' as const, data: new Uint8Array([9, 8, 7]) }
const PNG_URL = `data:image/png;base64,${Buffer.from([9, 8, 7]).toString('base64')}`

describe('openai-compat catalog', () => {
  it('has a profile and wire traits for every endpoint family', () => {
    const ids = OPENAI_COMPAT_LLM_CATALOG.profiles.map((p) => p.id)
    for (const id of ['openai', 'deepseek', 'dashscope', 'zhipu', 'siliconflow', 'moonshot', 'openrouter', 'ollama']) {
      expect(ids, id).toContain(id)
      expect(CHAT_PROFILE_TRAITS[id], id).toBeDefined()
    }
    expect(OPENAI_COMPAT_LLM_CATALOG.customEndpoint).toBe(true)
    for (const profile of OPENAI_COMPAT_LLM_CATALOG.profiles) {
      expect(profile.models.filter((m) => m.default).length, profile.id).toBeLessThanOrEqual(1)
      expect(profile.baseUrl).toMatch(/^https?:\/\//)
    }
  })
})

describe('json_schema tier', () => {
  it('sends DashScope a strict schema and images as data URLs', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD), { model: 'qwen3.8-max' })])
    const result = await provider.structured(
      request({ user: [{ type: 'text', text: 'the brief' }, { type: 'image', image: PNG }] }),
      llmContext({ fetch, settings: settings({}) })
    )

    expect(result).toMatchObject({ data: GOOD, via: 'json_schema', repaired: false, model: 'qwen3.8-max' })

    const call = calls[0]!
    expect(call.url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
    expect(call.headers['authorization']).toBe('Bearer sk-test-key')
    const body = call.body!
    expect(body['model']).toBe('qwen3.8-max')
    expect(body['response_format']).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'test_output',
        strict: true,
        schema: expect.objectContaining({ type: 'object', additionalProperties: false, required: ['name', 'faces', 'tags'] })
      }
    })
    expect(body['enable_thinking']).toBe(false)
    expect(body['max_completion_tokens']).toBe(3000)
    expect(body).not.toHaveProperty('max_tokens')

    const messages = body['messages'] as Array<{ role: string; content: unknown }>
    expect(messages[0]).toEqual({ role: 'system', content: 'You are a test director.' })
    expect(messages[1]!.content).toEqual([
      { type: 'image_url', image_url: { url: PNG_URL } },
      { type: 'text', text: 'the brief' }
    ])
  })

  it('adds the 25,000-token reserve and the effort on OpenAI', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    await provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'openai', model: 'gpt-6.1-sol' }) }))
    const body = calls[0]!.body!
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions')
    expect(body['max_completion_tokens']).toBe(28_000)
    expect(body['reasoning_effort']).toBe('low')
    expect(body).not.toHaveProperty('max_tokens')
    expect(body).not.toHaveProperty('enable_thinking')
  })

  it('restricts OpenRouter to upstreams with response_format', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    await provider.structured(
      request(),
      llmContext({ fetch, settings: settings({ profile: 'openrouter', model: 'vendor/some-model', unlisted: { vision: false, structured: 'json_schema' } }) })
    )
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0]!.body!['provider']).toEqual({ require_parameters: true })
  })

  it('sends a text-only user message as a plain string', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    await provider.structured(request(), llmContext({ fetch, settings: settings({}) }))
    const messages = calls[0]!.body!['messages'] as Array<{ role: string; content: unknown }>
    expect(messages[1]).toEqual({ role: 'user', content: '{"brief":"橡木椅子"}' })
  })
})

describe('json_object tier', () => {
  it('starts at json_object for a model without native schemas', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    const result = await provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'deepseek', model: 'deepseek-flash' }) }))

    expect(result.via).toBe('json_object')
    const body = calls[0]!.body!
    expect(calls[0]!.url).toBe('https://api.deepseek.com/chat/completions')
    expect(body['response_format']).toEqual({ type: 'json_object' })
    expect(body['thinking']).toEqual({ type: 'disabled' })
    expect(body['max_tokens']).toBe(7000)
    const system = (body['messages'] as Array<{ content: string }>)[0]!.content
    // DashScope and Ark require the word "json" in lower case
    expect(system).toContain('You are a test director.')
    expect(system).toContain('json')
    expect(system).toContain('"required":["name","faces","tags"]')
  })

  it('takes the capabilities of an unlisted model from settings', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    const ctx = llmContext({
      fetch,
      settings: settings({ profile: 'custom', baseUrl: 'https://llm.example.com/v1/', model: 'my-model', unlisted: { vision: true, structured: 'json_object' } })
    })
    expect(provider.supportsVision(ctx, null)).toBe(true)
    const result = await provider.structured(request({ user: [{ type: 'image', image: PNG }, { type: 'text', text: 'x' }] }), ctx)
    expect(result.via).toBe('json_object')
    expect(calls[0]!.url).toBe('https://llm.example.com/v1/chat/completions')
    expect(calls[0]!.body!['model']).toBe('my-model')
  })
})

describe('text tier', () => {
  it('extracts JSON from prose for a model without response_format', async () => {
    const { fetch, calls } = scriptedFetch([completion('好的，结果如下：\n```json\n' + JSON.stringify(GOOD) + '\n```\n希望有帮助')])
    const result = await provider.structured(
      request({ user: [{ type: 'image', image: PNG }, { type: 'text', text: 'x' }] }),
      llmContext({ fetch, settings: settings({ profile: 'zhipu', model: 'glm-5v-turbo' }) })
    )
    expect(result).toMatchObject({ data: GOOD, via: 'text' })
    expect(calls[0]!.body).not.toHaveProperty('response_format')
    expect((calls[0]!.body!['messages'] as Array<{ content: string }>)[0]!.content).toContain('JSON Schema')
  })

  it('strips leaked reasoning tags and trailing commas', async () => {
    const { fetch } = scriptedFetch([completion('<think>let me think {"x":1}</think>{"name":"Oak chair","faces":1800,"tags":["furniture",],}')])
    const result = await provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'zhipu', model: 'glm-5v-turbo' }) }))
    expect(result.data).toEqual(GOOD)
  })
})

describe('tier fallback and repair', () => {
  it('falls back from json_schema to json_object to text', async () => {
    const { fetch, calls } = scriptedFetch([
      openAiError(400, 'response_format.type json_schema is not supported'),
      openAiError(422, 'response_format is not supported by this model'),
      completion(JSON.stringify(GOOD))
    ])
    const result = await provider.structured(request(), llmContext({ fetch, settings: settings({}) }))
    expect(result).toMatchObject({ data: GOOD, via: 'text', repaired: false })
    expect(calls).toHaveLength(3)
    expect((calls[0]!.body!['response_format'] as { type: string }).type).toBe('json_schema')
    expect((calls[1]!.body!['response_format'] as { type: string }).type).toBe('json_object')
    expect(calls[2]!.body).not.toHaveProperty('response_format')
  })

  it('reports the last rejection when every tier is refused', async () => {
    const { fetch, calls } = scriptedFetch([openAiError(400, 'model not found')])
    const error = (await failure(provider.structured(request(), llmContext({ fetch, settings: settings({}) })))).error
    expect(error.kind).toBe('provider')
    expect(error.retryable).toBe(false)
    expect(error.provider?.httpStatus).toBe(400)
    expect(calls).toHaveLength(3)
  })

  it('does not change tier for a content-policy 400', async () => {
    const { fetch, calls } = scriptedFetch([openAiError(400, 'Input data may contain inappropriate content.', 'data_inspection_failed')])
    const error = (await failure(provider.structured(request(), llmContext({ fetch, settings: settings({}) })))).error
    expect(error.kind).toBe('content_policy')
    expect(calls).toHaveLength(1)
  })

  it('repairs an invalid answer once in the same tier', async () => {
    const bad = JSON.stringify({ name: 'Oak chair', faces: 'a lot', tags: [] })
    const { fetch, calls } = scriptedFetch([completion(bad), completion(JSON.stringify(GOOD))])
    const result = await provider.structured(request(), llmContext({ fetch, settings: settings({}) }))

    expect(result).toMatchObject({ data: GOOD, via: 'json_schema', repaired: true })
    expect(calls).toHaveLength(2)
    const messages = calls[1]!.body!['messages'] as Array<{ role: string; content: string }>
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(messages[2]!.content).toBe(bad)
    expect(messages[3]!.content).toContain('faces')
    expect((calls[1]!.body!['response_format'] as { type: string }).type).toBe('json_schema')
  })

  it('fails when the repaired answer is still invalid', async () => {
    const { fetch, calls } = scriptedFetch([completion('not json at all'), completion('{"name": 5}')])
    const error = (await failure(provider.structured(request(), llmContext({ fetch, settings: settings({}) })))).error
    expect(error.kind).toBe('provider')
    expect(error.provider?.code).toBe('invalid_structured_output')
    expect(calls).toHaveLength(2)
  })

  it('rejects truncated and refused answers', async () => {
    const truncated = scriptedFetch([completion('{"name":"Oak', { finish_reason: 'length' })])
    const cut = (await failure(provider.structured(request(), llmContext({ fetch: truncated.fetch, settings: settings({}) })))).error
    expect(cut.kind).toBe('provider')
    expect(cut.provider?.code).toBe('length')
    expect(truncated.calls).toHaveLength(1)

    const filtered = scriptedFetch([completion(null, { finish_reason: 'content_filter' })])
    expect((await failure(provider.structured(request(), llmContext({ fetch: filtered.fetch, settings: settings({}) })))).error.kind).toBe('content_policy')

    const refused = scriptedFetch([completion(null, { refusal: 'I cannot help with that.' })])
    expect((await failure(provider.structured(request(), llmContext({ fetch: refused.fetch, settings: settings({}) })))).error.kind).toBe('content_policy')
  })
})

describe('vision, keys and errors', () => {
  it('reports vision support per model', () => {
    const { fetch } = scriptedFetch([completion('{}')])
    expect(provider.supportsVision(llmContext({ fetch, settings: settings({}) }), null)).toBe(true)
    expect(provider.supportsVision(llmContext({ fetch, settings: settings({ profile: 'deepseek', model: 'deepseek-v4-pro' }) }), null)).toBe(false)
    expect(provider.supportsVision(llmContext({ fetch, settings: settings({ profile: 'deepseek', model: 'deepseek-v4-pro' }) }), 'deepseek-flash')).toBe(true)
    expect(provider.supportsVision(llmContext({ fetch, settings: settings({ profile: 'custom', baseUrl: '', model: '' }) }), null)).toBe(false)
  })

  it('rejects images for a model without vision', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    const error = (
      await failure(
        provider.structured(
          request({ user: [{ type: 'image', image: PNG }, { type: 'text', text: 'x' }] }),
          llmContext({ fetch, settings: settings({ profile: 'deepseek', model: 'deepseek-v4-pro' }) })
        )
      )
    ).error
    expect(error.kind).toBe('unsupported')
    expect(calls).toHaveLength(0)
  })

  it('calls Ollama without a key and with string image parts', async () => {
    const { fetch, calls } = scriptedFetch([completion(JSON.stringify(GOOD))])
    await provider.structured(
      request({ user: [{ type: 'image', image: PNG }, { type: 'text', text: 'x' }] }),
      llmContext({ fetch, keys: {}, settings: settings({ profile: 'ollama', model: 'llava', unlisted: { vision: true, structured: 'json_object' } }) })
    )
    expect(calls[0]!.url).toBe('http://localhost:11434/v1/chat/completions')
    expect(calls[0]!.headers['authorization']).toBeUndefined()
    const content = (calls[0]!.body!['messages'] as Array<{ content: unknown }>)[1]!.content as Array<Record<string, unknown>>
    expect(content[0]).toEqual({ type: 'image_url', image_url: PNG_URL })
  })

  it('requires a key for a hosted endpoint', async () => {
    const { fetch, calls } = scriptedFetch([completion('{}')])
    const error = (await failure(provider.structured(request(), llmContext({ fetch, keys: {}, settings: settings({}) })))).error
    expect(error.kind).toBe('auth')
    expect(calls).toHaveLength(0)
  })

  it('maps HTTP failures to error kinds', async () => {
    const cases: Array<[Response, string]> = [
      [openAiError(401, 'Incorrect API key provided', 'invalid_api_key'), 'auth'],
      [openAiError(429, 'You exceeded your current quota', 'insufficient_quota'), 'insufficient_credits'],
      [openAiError(429, 'Rate limit reached', 'rate_limit_exceeded', { 'retry-after': '3' }), 'rate_limited'],
      [openAiError(503, 'overloaded'), 'provider'],
      [json({ message: 'Arrearage', code: 'Arrearage' }, 400), 'insufficient_credits']
    ]
    for (const [response, kind] of cases) {
      const { fetch } = scriptedFetch([response])
      const error = (await failure(provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'zhipu', model: 'glm-5v-turbo' }) })))).error
      expect(error.kind, `HTTP ${response.status}`).toBe(kind)
    }
  })

  it('requires a base URL and a model', async () => {
    const { fetch } = scriptedFetch([completion('{}')])
    const noUrl = await failure(provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'custom', baseUrl: '', model: 'm' }) })))
    expect(noUrl.error.kind).toBe('validation')
    const noModel = await failure(provider.structured(request(), llmContext({ fetch, settings: settings({ profile: 'custom', baseUrl: 'https://gateway.example.com/v1', model: '' }) })))
    expect(noModel.error.kind).toBe('validation')
  })

  it('reports an answer that breaks off by its cause', async () => {
    const brokenWith = (error: Error) => scriptedFetch([() => new Response(new ReadableStream({ start: (c) => c.error(error) }), { status: 200 })]).fetch
    const lost = await failure(provider.structured(request(), llmContext({ fetch: brokenWith(new TypeError('terminated')), settings: settings({}) })))
    expect(lost.error).toMatchObject({ kind: 'network', retryable: true })
    const late = await failure(provider.structured(request(), llmContext({ fetch: brokenWith(new DOMException('timed out', 'TimeoutError')), settings: settings({}) })))
    expect(late.error).toMatchObject({ kind: 'timeout', retryable: true })
  })

  it('tests the key against /models and reports failures', async () => {
    const ok = scriptedFetch([json({ data: [] })])
    const result = await provider.testKey(llmContext({ fetch: ok.fetch, settings: settings({}) }))
    expect(result).toMatchObject({ slot: 'llm.openai-compat', ok: true })
    expect(ok.calls[0]!.url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/models')

    const rejected = scriptedFetch([openAiError(401, 'bad key')])
    expect(await provider.testKey(llmContext({ fetch: rejected.fetch, settings: settings({}) }))).toMatchObject({ ok: false, failure: 'auth' })

    const unreachable = scriptedFetch([new AppFailure({ kind: 'timeout', message: 'timed out', retryable: true })])
    expect(await provider.testKey(llmContext({ fetch: unreachable.fetch, settings: settings({}) }))).toMatchObject({ ok: false, failure: 'network' })
  })
})
