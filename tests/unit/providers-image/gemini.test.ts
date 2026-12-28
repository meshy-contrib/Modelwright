import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { createGeminiImageProvider } from '@main/core/providers/image/gemini'
import { GEMINI_IMAGE_CATALOG, GEMINI_IMAGE_WIRE } from '@main/core/providers/image/gemini/catalog'
import { editRequest, fakeDownloads, generateRequest, imageContext, json, makeImage, makeRef, runOf, scratch, scriptedFetch } from './helpers'

const provider = createGeminiImageProvider()

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await scratch())
})
afterEach(() => cleanup())

function interaction(blocks: unknown[], extra: Record<string, unknown> = {}): Response {
  return json({
    id: 'v1_test',
    object: 'interaction',
    status: 'completed',
    steps: [{ type: 'model_output', content: blocks }],
    usage: { total_input_tokens: 300, total_output_tokens: 1300, total_thought_tokens: 40, total_tokens: 1640 },
    ...extra
  })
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

const base = { provider: 'gemini' as const, model: 'gemini-3.1-flash-image' }

describe('gemini image catalog', () => {
  it('lists the current image models with wire and price data', () => {
    expect(GEMINI_IMAGE_CATALOG.secretSlot).toBe('image.gemini')
    const models = GEMINI_IMAGE_CATALOG.profiles[0]!.models
    expect(models.map((m) => m.id)).toEqual(['gemini-3.1-flash-image', 'gemini-nano-banana-2.1', 'gemini-nano-banana-3', 'gemini-3.1-flash-lite-image', 'gemini-3-pro-image'])
    expect(models.filter((m) => m.default).map((m) => m.id)).toEqual(['gemini-3.1-flash-image'])
    for (const model of models) {
      expect(GEMINI_IMAGE_WIRE[model.id], model.id).toBeDefined()
      expect(model.maxRefs).toBe(14)
      expect(model.refImage).not.toBeNull()
      expect(model.transparent).toBe('none')
      expect(model.price?.currency).toBe('USD')
    }
  })

  it('asks for PNG on every listed model', () => {
    for (const model of GEMINI_IMAGE_CATALOG.profiles[0]!.models) expect(GEMINI_IMAGE_WIRE[model.id]!.outputMime, model.id).toBe('image/png')
  })
})

describe('gemini image request', () => {
  it('posts a stateless interaction and saves the image', async () => {
    const png = await makeImage({ width: 96, height: 96 })
    const { fetch, calls } = scriptedFetch([interaction([{ type: 'image', mime_type: 'image/png', data: png.toString('base64') }])])
    const stages: string[] = []
    const result = await provider.run(
      runOf(generateRequest({ ...base, prompt: 'A dwarven war hammer', aspectRatio: '4:3', resolutionTier: '2K' })),
      dir,
      imageContext({ fetch, tempDir: dir }),
      (p) => stages.push(p.stage)
    )

    const call = calls[0]!
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(call.method).toBe('POST')
    expect(call.headers['x-goog-api-key']).toBe('gm-key')
    expect(call.headers['authorization']).toBeUndefined()
    expect(call.json).toEqual({
      model: 'gemini-3.1-flash-image',
      input: [{ type: 'text', text: 'A dwarven war hammer' }],
      // the default format is undocumented
      response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '4:3', image_size: '2K' },
      generation_config: { thinking_level: 'minimal' },
      store: false
    })

    expect(result.files).toHaveLength(1)
    expect(result.files[0]).toMatchObject({ mime: 'image/png', view: null })
    expect((await readFile(result.files[0]!.path)).equals(png)).toBe(true)
    expect(stages).toEqual(['generating', 'downloading', 'downloading'])
  })

  it('sends references as inline images after the prompt', async () => {
    const png = await makeImage()
    const a = await makeRef(dir, 'a.png')
    const b = await makeRef(dir, 'b.jpg', { format: 'jpeg' })
    const { fetch, calls } = scriptedFetch([interaction([{ type: 'image', mime_type: 'image/png', data: png.toString('base64') }])])
    await provider.run(runOf(editRequest({ ...base }), [a, b], 'Redraw the subject.'), dir, imageContext({ fetch, tempDir: dir }))

    const input = calls[0]!.json!['input'] as Array<Record<string, string>>
    expect(input.map((p) => p['type'])).toEqual(['text', 'image', 'image'])
    expect(input[0]!['text']).toBe('Redraw the subject.')
    expect(input[1]).toEqual({ type: 'image', mime_type: 'image/png', data: (await readFile(a.path)).toString('base64') })
    expect(input[2]!['mime_type']).toBe('image/jpeg')
  })

  it('honours a custom base URL with a version segment', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([interaction([{ type: 'image', data: png.toString('base64') }])])
    await provider.run(
      runOf(generateRequest({ ...base })),
      dir,
      imageContext({ fetch, tempDir: dir, settings: { gemini: { baseUrl: 'https://gemini-relay.example.com/v1beta/', model: 'gemini-3.1-flash-image' } } })
    )
    expect(calls[0]!.url).toBe('https://gemini-relay.example.com/v1beta/interactions')
  })

  it('downloads an image returned as a URL', async () => {
    const png = await makeImage({ width: 80, height: 80 })
    const uri = 'https://files.example.com/generated/abc.png'
    const { fetch } = scriptedFetch([json({ status: 'completed', outputs: [{ type: 'text', text: 'Here you go' }, { type: 'image', uri }] })])
    const downloads = fakeDownloads({ [uri]: png })
    const result = await provider.run(runOf(generateRequest({ ...base })), dir, imageContext({ fetch, tempDir: dir, download: downloads.download }))
    expect(downloads.requests).toHaveLength(1)
    expect((await readFile(result.files[0]!.path)).equals(png)).toBe(true)
  })
})

describe('gemini image errors', () => {
  it('fails when the model answers with text', async () => {
    const { fetch } = scriptedFetch([interaction([{ type: 'text', text: 'I cannot create that image.' }])])
    const error = (await failure(provider.run(runOf(generateRequest({ ...base })), dir, imageContext({ fetch, tempDir: dir })))).error
    expect(error.kind).toBe('provider')
    expect(error.message).toContain('I cannot create that image.')
  })

  it('maps Google API errors', async () => {
    const google = (status: number, code: string, message: string, reason?: string): Response =>
      json({ error: { code: status, message, status: code, details: reason ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] : [] } }, status)
    const cases: Array<[Response, string]> = [
      [google(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'), 'auth'],
      [google(403, 'PERMISSION_DENIED', 'denied'), 'auth'],
      [google(429, 'RESOURCE_EXHAUSTED', 'quota'), 'rate_limited'],
      [google(404, 'NOT_FOUND', 'models/x is not found'), 'not_found'],
      [google(400, 'INVALID_ARGUMENT', 'bad aspect ratio'), 'invalid_input'],
      [google(500, 'INTERNAL', 'boom'), 'provider']
    ]
    for (const [response, kind] of cases) {
      const { fetch, calls } = scriptedFetch([response])
      const error = (await failure(provider.run(runOf(generateRequest({ ...base })), dir, imageContext({ fetch, tempDir: dir })))).error
      expect(error.kind, `HTTP ${response.status}`).toBe(kind)
      expect(error.messageZh).toBeTruthy()
      expect(calls).toHaveLength(1)
    }
  })

  it('reports a gateway timeout as possibly billed', async () => {
    const { fetch, calls } = scriptedFetch([new Response('upstream request timeout', { status: 504 })])
    const error = (await failure(provider.run(runOf(generateRequest({ ...base })), dir, imageContext({ fetch, tempDir: dir })))).error
    expect(error).toMatchObject({ kind: 'submit_indeterminate', retryable: false, provider: { httpStatus: 504 } })
    expect(calls).toHaveLength(1)
  })

  it('redacts an echoed key from the error', async () => {
    const { fetch } = scriptedFetch([
      json({ error: { code: 400, message: 'API key not valid: gm-secret-key-123. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400)
    ])
    const ctx = imageContext({ fetch, tempDir: dir, keys: { 'image.gemini': 'gm-secret-key-123' } })
    const error = (await failure(provider.run(runOf(generateRequest({ ...base })), dir, ctx))).error
    expect(error.kind).toBe('auth')
    expect(JSON.stringify(error)).not.toContain('gm-secret-key-123')
    expect(error.message).toContain('API key not valid: ***')
  })

  it('fails without a key', async () => {
    const { fetch, calls } = scriptedFetch([json({})])
    const error = (await failure(provider.run(runOf(generateRequest({ ...base })), dir, imageContext({ fetch, tempDir: dir, keys: {} })))).error
    expect(error.kind).toBe('auth')
    expect(calls).toHaveLength(0)
  })
})

describe('gemini checks and pricing', () => {
  it('validates tiers, ratios and reference counts', async () => {
    expect(provider.validate(runOf(generateRequest({ ...base })))).toEqual([])
    // 3:1 is not a Gemini ratio, the lite model is 1K only
    expect(provider.validate(runOf(generateRequest({ ...base, aspectRatio: '3:1' }))).map((i) => i.code)).toEqual(['aspect_unsupported'])
    expect(provider.validate(runOf(generateRequest({ ...base, model: 'gemini-3.1-flash-lite-image', resolutionTier: '2K' }))).map((i) => i.code)).toEqual(['tier_unsupported'])
    const refs = await Promise.all(Array.from({ length: 15 }, (_, i) => makeRef(dir, `r${i}.png`)))
    expect(provider.validate(runOf(editRequest({ ...base }), refs)).map((i) => i.code)).toEqual(['too_many_refs'])
    expect(provider.validate(runOf(generateRequest({ ...base, background: 'transparent' })))).toEqual([])
  })

  it('estimates from the tier price table', () => {
    expect(provider.estimateCost(generateRequest({ ...base, resolutionTier: '1K' }))?.amount).toBe(0.067)
    expect(provider.estimateCost(generateRequest({ ...base, resolutionTier: '2K' }))?.amount).toBe(0.101)
    expect(provider.estimateCost(generateRequest({ ...base, resolutionTier: '4K' }))?.amount).toBe(0.151)
    expect(provider.estimateCost(generateRequest({ ...base, model: 'gemini-3-pro-image', resolutionTier: '4K' }))?.amount).toBe(0.24)
    expect(provider.estimateCost(generateRequest({ ...base, model: 'gemini-next' }))).toBeNull()
  })

  it('tests the key with the free model listing', async () => {
    const ok = scriptedFetch([json({ models: [] })])
    expect(await provider.testKey!(imageContext({ fetch: ok.fetch, tempDir: dir }))).toMatchObject({ slot: 'image.gemini', ok: true })
    expect(ok.calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1')
    expect(ok.calls[0]!.headers['x-goog-api-key']).toBe('gm-key')

    const rejected = scriptedFetch([json({ error: { code: 400, message: 'API key not valid', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400)])
    expect(await provider.testKey!(imageContext({ fetch: rejected.fetch, tempDir: dir }))).toMatchObject({ ok: false, failure: 'auth' })

    const unreachable = scriptedFetch([new AppFailure({ kind: 'network', message: 'blocked', retryable: true })])
    const result = await provider.testKey!(imageContext({ fetch: unreachable.fetch, tempDir: dir }))
    expect(result).toMatchObject({ ok: false, failure: 'network' })
    expect(result.message.zh).toContain('代理')
  })
})
