import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { liveImageModelId } from '@shared/data/retiredModels'
import type { ConceptImageProgress, ImageDialect } from '@shared/domain/image'
import { createOpenAiCompatImageProvider } from '@main/core/providers/image/openai-compat'
import { DIALECTS, MODEL_WIRE, OPENAI_COMPAT_IMAGE_CATALOG } from '@main/core/providers/image/openai-compat/catalog'
import { editRequest, fakeDownloads, generateRequest, imageContext, json, makeImage, makeRef, runOf, scratch, scriptedFetch, silentLog } from './helpers'

const provider = createOpenAiCompatImageProvider()

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await scratch())
})
afterEach(() => cleanup())

function settings(dialect: ImageDialect, model: string, baseUrl = '') {
  return { openaiCompat: { dialect, baseUrl, model } }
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

describe('openai-compat image catalog', () => {
  it('has a profile per dialect and wire data per model', () => {
    const dialects: ImageDialect[] = ['openai', 'ark', 'dashscope', 'siliconflow', 'zhipu', 'custom']
    expect(OPENAI_COMPAT_IMAGE_CATALOG.profiles.map((p) => p.id).sort()).toEqual([...dialects].sort())
    for (const profile of OPENAI_COMPAT_IMAGE_CATALOG.profiles) {
      expect(DIALECTS[profile.id as ImageDialect], String(profile.id)).toBeDefined()
      for (const model of profile.models) {
        expect(MODEL_WIRE[model.id], model.id).toBeDefined()
        expect(model.refImage === null, model.id).toBe(model.maxRefs === 0)
      }
      expect(profile.models.filter((m) => m.default).length, String(profile.id)).toBeLessThanOrEqual(1)
    }
    expect(OPENAI_COMPAT_IMAGE_CATALOG.secretSlot).toBe('image.openai-compat')
    expect(OPENAI_COMPAT_IMAGE_CATALOG.unlistedModel).not.toBeNull()
  })

  it('names the replacement that requests move to', () => {
    const later = Date.parse('2030-01-01T00:00:00Z')
    for (const profile of OPENAI_COMPAT_IMAGE_CATALOG.profiles) {
      for (const { id, deprecated } of profile.models) {
        if (deprecated) expect(liveImageModelId(id, { dialect: profile.id as ImageDialect, baseUrl: '' }, later), id).toBe(deprecated.replacement)
      }
    }
  })
})

describe('ark dialect', () => {
  it('sends a JSON request and saves the base64 result', async () => {
    const png = await makeImage({ width: 96, height: 72 })
    const { fetch, calls } = scriptedFetch([
      json({ model: 'doubao-seedream-5-0-pro-260628', data: [{ b64_json: png.toString('base64'), size: '1024x1024' }], usage: { generated_images: 1 } })
    ])
    const progress: Array<Omit<ConceptImageProgress, 'requestId'>> = []
    const result = await provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir }), (p) => progress.push(p))

    const call = calls[0]!
    expect(call.url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
    expect(call.headers['authorization']).toBe('Bearer sk-image-key')
    expect(call.json).toEqual({
      model: 'doubao-seedream-5-0-pro-260628',
      prompt: '一把矮人战锤',
      size: '1024x1024',
      output_format: 'png',
      watermark: false,
      response_format: 'b64_json'
    })

    expect(result.files).toHaveLength(1)
    const file = result.files[0]!
    expect(file).toMatchObject({ mime: 'image/png', view: null })
    expect(file.path.startsWith(dir)).toBe(true)
    expect((await readFile(file.path)).equals(png)).toBe(true)
    expect(progress.map((p) => p.stage)).toEqual(['generating', 'downloading', 'downloading'])
  })

  it('sends pixel sizes for tier and ratio', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    await provider.run(runOf(generateRequest({ resolutionTier: '2K', aspectRatio: '4:1' })), dir, imageContext({ fetch, tempDir: dir }))
    expect(calls[0]!.json!['size']).toBe('4096x1024')
  })

  it('inlines references as data URLs', async () => {
    const png = await makeImage()
    const a = await makeRef(dir, 'a.png')
    const b = await makeRef(dir, 'b.jpg', { format: 'jpeg' })

    const one = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    await provider.run(runOf(editRequest(), [a]), dir, imageContext({ fetch: one.fetch, tempDir: dir }))
    expect(one.calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
    expect(one.calls[0]!.json!['image']).toMatch(/^data:image\/png;base64,/)

    const two = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    await provider.run(runOf(editRequest(), [a, b]), dir, imageContext({ fetch: two.fetch, tempDir: dir }))
    const images = two.calls[0]!.json!['image'] as string[]
    expect(images).toHaveLength(2)
    expect(images[1]).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('allows transparency for a single reference with alpha', async () => {
    const png = await makeImage({ alpha: true })
    const withAlpha = await makeRef(dir, 'alpha.png', { alpha: true })
    const opaque = await makeRef(dir, 'opaque.png')

    const ok = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    const run = runOf(editRequest({ background: 'transparent' }), [withAlpha])
    expect(provider.validate(run)).toEqual([])
    const result = await provider.run(run, dir, imageContext({ fetch: ok.fetch, tempDir: dir }))
    expect(ok.calls[0]!.json!['background']).toBe('transparent')
    expect((await readFile(result.files[0]!.path)).equals(png)).toBe(true)

    for (const impossible of [
      runOf(editRequest({ background: 'transparent' }), [opaque]),
      runOf(editRequest({ background: 'transparent' }), [withAlpha, opaque]),
      runOf(generateRequest({ background: 'transparent' }))
    ]) {
      const issues = provider.validate(impossible)
      expect(issues.map((i) => i.code)).toEqual(['transparent_needs_alpha_input'])
      expect(issues[0]!.message.zh).toContain('需要恰好一张带透明通道的 PNG 参考图')
    }

    const plain = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    await provider.run(runOf(editRequest(), [withAlpha]), dir, imageContext({ fetch: plain.fetch, tempDir: dir }))
    expect(plain.calls[0]!.json).not.toHaveProperty('background')
  })

  it('puts the ratio in the prompt for models without pixel sizes', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([json({ data: [{ url: 'https://ark-cdn.example.com/out.png?sig=1' }] })])
    const downloads = fakeDownloads({ 'https://ark-cdn.example.com/out.png?sig=1': png })
    await provider.run(
      runOf(generateRequest({ model: 'doubao-seedream-9-9-unlisted', resolutionTier: '2K', aspectRatio: '16:9' })),
      dir,
      imageContext({ fetch, tempDir: dir, download: downloads.download, settings: settings('ark', 'doubao-seedream-9-9-unlisted') })
    )
    const body = calls[0]!.json!
    expect(body['size']).toBe('2K')
    expect(body['prompt']).toBe('一把矮人战锤 The image aspect ratio is 16:9.')
    expect(body['watermark']).toBe(false)
    expect(body).not.toHaveProperty('output_format')
  })

  it('sends the background switch of Seedream 5.5 and prices its references', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    await provider.run(
      runOf(generateRequest({ model: 'doubao-seedream-5-5-261028', resolutionTier: '1K', aspectRatio: '1:1' })),
      dir,
      imageContext({ fetch, tempDir: dir, settings: settings('ark', 'doubao-seedream-5-5-261028') })
    )
    const body = calls[0]!.json!
    expect(body['model']).toBe('doubao-seedream-5-5-261028')
    expect(body).toHaveProperty('background')
    expect(body['output_format']).toBe('png')
    expect(provider.estimateCost(generateRequest({ model: 'doubao-seedream-5-5-261028', resolutionTier: '1K' }))).toEqual({ amount: 0.13, currency: 'CNY' })
    // ¥0.05 for each reference, the first included
    expect(provider.estimateCost(editRequest({ model: 'doubao-seedream-5-5-261028' }))).toEqual({ amount: 0.18, currency: 'CNY' })
  })

  it('charges more above 1.5K and for extra references', () => {
    expect(provider.estimateCost(generateRequest({ resolutionTier: '1.5K' }))).toEqual({ amount: 0.3, currency: 'CNY' })
    expect(provider.estimateCost(generateRequest({ resolutionTier: '2K' }))).toEqual({ amount: 0.6, currency: 'CNY' })
    const threeRefs = editRequest({
      refs: [
        { imageId: 'img_00000000000000000001', role: 'subject' },
        { imageId: 'img_00000000000000000002', role: 'style' },
        { imageId: 'img_00000000000000000003', role: 'view' }
      ]
    })
    expect(provider.estimateCost(threeRefs)).toEqual({ amount: 0.34, currency: 'CNY' })
    expect(provider.estimateCost(generateRequest({ model: 'some-unknown-model' }))).toBeNull()
  })
})

describe('dashscope dialect', () => {
  it('uses the native DashScope call and downloads the results', async () => {
    const png = await makeImage({ width: 72, height: 72 })
    const url = 'https://dashscope-result.example.com/xxx.png?Expires=1790000000&Signature=abc'
    // native answer: output.choices[].message.content[].image
    const answer = { output: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: [{ image: url }, { image: url }] } }] }, usage: { output_image_count: 2 }, request_id: 'r' }
    const { fetch, calls } = scriptedFetch([json(answer)])
    const downloads = fakeDownloads({ [url]: png })
    const request = generateRequest({ model: 'qwen-image-3.0-pro', count: 2, seed: 42, negativePrompt: 'text, watermark', resolutionTier: '1.5K' })
    const result = await provider.run(
      runOf(request),
      dir,
      imageContext({ fetch, tempDir: dir, download: downloads.download, settings: settings('dashscope', 'qwen-image-3.0-pro') })
    )

    // dashscope.aliyuncs.com has no /compatible-mode/v1/images/generations (404)
    expect(calls[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
    expect(calls[0]!.json).toEqual({
      model: 'qwen-image-3.0-pro',
      input: { messages: [{ role: 'user', content: [{ text: '一把矮人战锤' }] }] },
      parameters: {
        size: '1536*1536',
        // a number, the API answers 400 to "2"
        n: 2,
        negative_prompt: 'text, watermark',
        seed: 42,
        watermark: false,
        prompt_extend: false
      }
    })

    expect(downloads.requests).toHaveLength(2)
    for (const download of downloads.requests) {
      expect(download.url).toBe(url)
      expect(download.dest.startsWith(dir)).toBe(true)
    }
    expect(result.files).toHaveLength(2)
    for (const file of result.files) {
      expect(existsSync(file.path)).toBe(true)
      expect(file).toMatchObject({ mime: 'image/png' })
    }
    // 1536² is above the 1k price tier: 0.5 per image
    expect(provider.estimateCost(request)).toEqual({ amount: 1, currency: 'CNY' })
  })

  it('omits the count and negative prompt when unused', async () => {
    const png = await makeImage()
    const url = 'https://dashscope-result.example.com/one.png'
    const { fetch, calls } = scriptedFetch([json({ data: [{ url }] })])
    await provider.run(
      runOf(generateRequest({ model: 'qwen-image-3.0' })),
      dir,
      imageContext({ fetch, tempDir: dir, download: fakeDownloads({ [url]: png }).download, settings: settings('dashscope', 'qwen-image-3.0') })
    )
    const parameters = (calls[0]!.json as { parameters: Record<string, unknown> }).parameters
    expect(parameters).not.toHaveProperty('n')
    expect(parameters).not.toHaveProperty('negative_prompt')
  })

  it('omits the negative prompt for Qwen-Image 2.1 Pro', async () => {
    const png = await makeImage()
    const url = 'https://dashscope-result.example.com/one.png'
    const { fetch, calls } = scriptedFetch([json({ data: [{ url }] })])
    await provider.run(
      runOf(generateRequest({ model: 'qwen-image-2.1-pro', negativePrompt: 'text, watermark', seed: 7 })),
      dir,
      imageContext({ fetch, tempDir: dir, download: fakeDownloads({ [url]: png }).download, settings: settings('dashscope', 'qwen-image-2.1-pro') })
    )
    expect(calls[0]!.json).toMatchObject({ model: 'qwen-image-2.1-pro', parameters: { seed: 7 } })
    expect(calls[0]!.json!['parameters']).not.toHaveProperty('negative_prompt')
  })
})

describe('siliconflow dialect', () => {
  it('sends one image per request with image_size', async () => {
    const png = await makeImage()
    const url = 'https://sf-cdn.example.com/a.png'
    const { fetch, calls } = scriptedFetch([json({ images: [{ url }], timings: { inference: 1.2 }, seed: 7 })])
    const result = await provider.run(
      runOf(generateRequest({ model: 'Qwen/Qwen-Image', count: 1, aspectRatio: '16:9', negativePrompt: 'blur', seed: 7 })),
      dir,
      imageContext({ fetch, tempDir: dir, download: fakeDownloads({ [url]: png }).download, settings: settings('siliconflow', 'Qwen/Qwen-Image') })
    )
    expect(calls[0]!.url).toBe('https://api.siliconflow.cn/v1/images/generations')
    expect(calls[0]!.json).toEqual({
      model: 'Qwen/Qwen-Image',
      prompt: '一把矮人战锤',
      image_size: '1664x928',
      negative_prompt: 'blur',
      seed: 7
    })
    expect(result.files).toHaveLength(1)
    expect(provider.estimateCost(generateRequest({ model: 'Qwen/Qwen-Image' }))).toEqual({ amount: 0.3, currency: 'CNY' })
  })

  it('names the reference field per model', async () => {
    const png = await makeImage()
    const url = 'https://sf-cdn.example.com/b.png'
    const ref = await makeRef(dir, 'ref.png')
    for (const [model, fieldName] of [
      ['Qwen/Qwen-Image-Edit', 'image'],
      ['black-forest-labs/FLUX.1-Kontext-pro', 'input_image']
    ] as const) {
      const { fetch, calls } = scriptedFetch([json({ images: [{ url }] })])
      await provider.run(
        runOf(editRequest({ model }), [ref]),
        dir,
        imageContext({ fetch, tempDir: dir, download: fakeDownloads({ [url]: png }).download, settings: settings('siliconflow', model) })
      )
      expect(calls[0]!.json![fieldName], model).toMatch(/^data:image\/png;base64,/)
      expect(calls[0]!.json).not.toHaveProperty('image_size')
    }
  })
})

describe('zhipu dialect', () => {
  it('sends a fixed size, hd quality and no watermark', async () => {
    const png = await makeImage()
    const url = 'https://zhipu-cdn.example.com/c.png'
    const { fetch, calls } = scriptedFetch([json({ created: 1, data: [{ url }] })])
    await provider.run(
      runOf(generateRequest({ model: 'glm-image', aspectRatio: '3:4' })),
      dir,
      imageContext({ fetch, tempDir: dir, download: fakeDownloads({ [url]: png }).download, settings: settings('zhipu', 'glm-image') })
    )
    expect(calls[0]!.url).toBe('https://open.bigmodel.cn/api/paas/v4/images/generations')
    expect(calls[0]!.json).toEqual({ model: 'glm-image', prompt: '一把矮人战锤', size: '1088x1472', quality: 'hd', watermark_enabled: false })
  })

  it('rejects a reference image', async () => {
    const ref = await makeRef(dir, 'ref.png')
    const issues = provider.validate(runOf(editRequest({ model: 'glm-image' }), [ref]))
    expect(issues.map((i) => i.code)).toContain('model_takes_no_refs')
    expect(issues[0]!.message.zh).toContain('不接受参考图。请更换支持参考图的模型')
  })
})

describe('openai dialect', () => {
  it('generates through JSON', async () => {
    const png = await makeImage({ alpha: true })
    const { fetch, calls } = scriptedFetch([json({ created: 1, data: [{ b64_json: png.toString('base64') }] })])
    const result = await provider.run(
      runOf(generateRequest({ model: 'gpt-image-2.5-flare', prompt: 'A dwarven war hammer', background: 'transparent', quality: 'high', count: 3, aspectRatio: '3:1' })),
      dir,
      imageContext({ fetch, tempDir: dir, settings: settings('openai', 'gpt-image-2.5-flare') })
    )
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/images/generations')
    expect(calls[0]!.json).toEqual({
      model: 'gpt-image-2.5-flare',
      prompt: 'A dwarven war hammer',
      size: '1776x592',
      n: 3,
      quality: 'high',
      background: 'transparent',
      output_format: 'png'
    })
    expect((await readFile(result.files[0]!.path)).equals(png)).toBe(true)
  })

  it('edits through multipart with one part per reference', async () => {
    const png = await makeImage()
    const a = await makeRef(dir, 'front.png')
    const b = await makeRef(dir, 'style.webp', { format: 'webp', role: 'style' })
    const { fetch, calls } = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    const progress: string[] = []
    await provider.run(
      runOf(editRequest({ model: 'gpt-image-2.5-sunburst', prompt: 'keep the design' }), [a, b], 'Redraw the subject.'),
      dir,
      imageContext({ fetch, tempDir: dir, settings: settings('openai', 'gpt-image-2.5-sunburst') }),
      (p) => progress.push(p.stage)
    )

    const call = calls[0]!
    expect(call.url).toBe('https://api.openai.com/v1/images/edits')
    expect(call.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/)
    expect(call.headers['authorization']).toBe('Bearer sk-image-key')
    const form = call.form!
    const fields = Object.fromEntries(form.filter((p) => p.filename === null).map((p) => [p.name, p.value]))
    expect(fields).toEqual({
      model: 'gpt-image-2.5-sunburst',
      prompt: 'Redraw the subject.',
      size: '1024x1024',
      quality: 'medium',
      background: 'opaque',
      output_format: 'png'
    })
    const files = form.filter((p) => p.filename !== null)
    expect(files.map((p) => [p.name, p.filename, p.contentType])).toEqual([
      ['image[]', 'input-1.png', 'image/png'],
      ['image[]', 'input-2.webp', 'image/webp']
    ])
    expect(files.map((p) => p.bytes)).toEqual([a.bytes, b.bytes])
    expect(progress[0]).toBe('uploading')
  })
})

describe('custom dialect', () => {
  it('sends a retired model id unchanged', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([json({ data: [{ b64_json: png.toString('base64') }] })])
    const retired = runOf(generateRequest({ model: 'doubao-seedream-4-5-251128', resolutionTier: '2K', aspectRatio: '1:1' }))
    await provider.run(retired, dir, imageContext({ fetch, tempDir: dir, settings: settings('custom', 'doubao-seedream-4-5-251128', 'https://gateway.example.com/v1') }))
    expect(calls[0]!.json!['model']).toBe('doubao-seedream-4-5-251128')
    expect(provider.estimateCost(generateRequest({ model: 'doubao-seedream-5-0-lite-260128', resolutionTier: '1.5K' }))).toBeNull()
  })

  it('sends the plain OpenAI fields to a custom base URL', async () => {
    const png = await makeImage()
    const { fetch, calls } = scriptedFetch([json({ images: [png.toString('base64')] })])
    const result = await provider.run(
      runOf(generateRequest({ model: 'my-sd-model', prompt: 'a chair', resolutionTier: '1K' })),
      dir,
      imageContext({ fetch, tempDir: dir, settings: settings('custom', 'my-sd-model', 'https://img.example.com/v1/') })
    )
    expect(calls[0]!.url).toBe('https://img.example.com/v1/images/generations')
    expect(calls[0]!.json).toEqual({ model: 'my-sd-model', prompt: 'a chair', size: '1024x1024' })
    expect(result.files).toHaveLength(1)
  })

  it('needs a base URL', async () => {
    const { fetch, calls } = scriptedFetch([json({})])
    const error = (await failure(provider.run(runOf(generateRequest({ model: 'x' })), dir, imageContext({ fetch, tempDir: dir, settings: settings('custom', 'x') })))).error
    expect(error.kind).toBe('validation')
    expect(calls).toHaveLength(0)
  })
})

describe('image results and errors', () => {
  it('converts unsupported result formats to PNG', async () => {
    const gif = await makeImage({ format: 'gif', width: 128, height: 64 })
    const { fetch } = scriptedFetch([json({ data: [{ b64_json: gif.toString('base64') }] })])
    const result = await provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir }))
    expect(result.files[0]!.mime).toBe('image/png')
    expect(await sharp(result.files[0]!.path).metadata()).toMatchObject({ format: 'png', width: 128, height: 64 })
    expect(result.files[0]!.path.endsWith('.png')).toBe(true)
  })

  it('keeps the images that could be saved', async () => {
    const png = await makeImage()
    const cut = (await makeImage({ width: 512, height: 512 })).subarray(0, 300)
    const good = 'https://dashscope-result.example.com/1.png?Expires=1'
    const dead = 'https://dashscope-result.example.com/2.png?Expires=1'
    const dashscope = settings('dashscope', 'qwen-image-3.0-pro')
    const warnings: string[] = []
    const log = { ...silentLog, warn: (message: string) => void warnings.push(message) }

    const mixed = scriptedFetch([json({ data: [{ url: dead }, { url: good }, { b64_json: cut.toString('base64') }] })])
    const result = await provider.run(
      runOf(generateRequest({ model: 'qwen-image-3.0-pro', count: 3 })),
      dir,
      { ...imageContext({ fetch: mixed.fetch, tempDir: dir, settings: dashscope, download: fakeDownloads({ [good]: png }).download }), log }
    )
    expect(result.files.map((f) => f.path.endsWith('image-2.png'))).toEqual([true])
    expect(result.lost).toBe(2)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('2 of 3')

    const none = scriptedFetch([json({ data: [{ url: dead }, { b64_json: cut.toString('base64') }] })])
    const error = (await failure(provider.run(runOf(generateRequest({ model: 'qwen-image-3.0-pro', count: 2 })), dir, imageContext({ fetch: none.fetch, tempDir: dir, settings: dashscope })))).error
    expect(error).toMatchObject({ kind: 'expired', retryable: false })
    expect(error.messageZh).toContain('图片已经生成，但下载失败')
    expect(error.messageZh).toContain('重新生成会再次计费')
  })

  it('rejects truncated and placeholder images', async () => {
    const whole = await makeImage({ width: 256, height: 256 })
    const truncated = scriptedFetch([json({ data: [{ b64_json: whole.subarray(0, Math.floor(whole.byteLength / 2)).toString('base64') }] })])
    const damaged = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch: truncated.fetch, tempDir: dir })))).error
    expect(damaged).toMatchObject({ kind: 'provider', retryable: true, provider: { code: 'bad_image' } })
    expect(damaged.messageZh).toContain('不是可读取的图片')

    const tiny = scriptedFetch([json({ data: [{ b64_json: (await makeImage({ width: 63, height: 400 })).toString('base64') }] })])
    const placeholder = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch: tiny.fetch, tempDir: dir })))).error
    expect(placeholder.provider?.code).toBe('bad_image')
    expect(placeholder.message).toContain('63×400')

    expect((await readdir(dir)).filter((name) => name.startsWith('image-'))).toEqual([])
  })

  it('reads an inline data URL without a download', async () => {
    const png = await makeImage()
    const downloads = fakeDownloads({})
    const inline = `data:image/png;base64,${png.toString('base64')}`
    for (const data of [[{ url: inline }], [inline]]) {
      const { fetch } = scriptedFetch([json({ data })])
      const ctx = imageContext({ fetch, tempDir: dir, download: downloads.download, settings: settings('custom', 'relay-model', 'https://relay.example.com/v1') })
      const result = await provider.run(runOf(generateRequest({ model: 'relay-model' })), dir, ctx)
      expect((await readFile(result.files[0]!.path)).equals(png)).toBe(true)
    }
    expect(downloads.requests).toHaveLength(0)
  })

  it.each([
    ['siliconflow', 'Qwen/Qwen-Image'],
    ['siliconflow', 'vendor/new-image'],
    ['ark', 'ep-20261004-abcde'],
    ['zhipu', 'ep-20261004-abcde']
  ] as const)('refuses several images on the single-image dialect %s with %s', async (dialect, model) => {
    const { fetch, calls } = scriptedFetch([json({})])
    const error = (await failure(provider.run(runOf(generateRequest({ model, count: 2 })), dir, imageContext({ fetch, tempDir: dir, settings: settings(dialect, model) })))).error
    expect(error.kind).toBe('unsupported')
    expect(error.messageZh).toContain('只能生成 1 张')
    expect(calls).toHaveLength(0)
  })

  it('reports an unknown outcome when no complete answer arrives', async () => {
    const cutOff = (): Response => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('terminated')) }), { status: 200 })
    for (const reply of [cutOff, new Error('net::ERR_CONNECTION_RESET')]) {
      const { fetch } = scriptedFetch([reply])
      const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
      expect(error).toMatchObject({ kind: 'submit_indeterminate', retryable: false })
      expect(error.message).not.toContain('try again')
    }
  })

  it('reports an unknown outcome when a gateway answers in place of the service', async () => {
    for (const status of [408, 502, 504, 524]) {
      const { fetch, calls } = scriptedFetch([new Response('<html>Gateway Time-out</html>', { status })])
      const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
      expect(error, `HTTP ${status}`).toMatchObject({ kind: 'submit_indeterminate', retryable: false, provider: { httpStatus: status } })
      expect(error.messageZh).toContain(`HTTP ${status}`)
      expect(error.messageZh).toContain('可能已计费')
      expect(calls).toHaveLength(1)
    }
  })

  it('fails with a network error when the connection is refused', async () => {
    const { fetch } = scriptedFetch([new Error('net::ERR_CONNECTION_REFUSED')])
    const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
    expect(error).toMatchObject({ kind: 'network', retryable: true })
  })

  it('redacts an echoed key from the error', async () => {
    const echoes = [
      json({ error: { message: 'invalid token: Bearer sk-image-key (request id 42)', type: 'auth_error' } }, 401),
      new Response('<html>401 for Authorization: Bearer sk-image-key</html>', { status: 401 }),
      json({ data: [{ error: { message: 'item failed for key sk-image-key' } }] })
    ]
    for (const reply of echoes) {
      const { fetch } = scriptedFetch([reply])
      const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
      expect(JSON.stringify(error)).not.toContain('sk-image-key')
    }
  })

  it('fails without an image and quotes the item error', async () => {
    const { fetch } = scriptedFetch([json({ data: [{ error: { code: 'OutputImageSensitiveContentDetected', message: 'blocked' } }] })])
    const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
    expect(error.kind).toBe('provider')
    expect(error.message).toContain('blocked')
  })

  it('rejects bytes that are not an image', async () => {
    const { fetch } = scriptedFetch([json({ data: [{ b64_json: Buffer.from('<html>error</html>').toString('base64') }] })])
    const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
    expect(error.kind).toBe('provider')
    expect(error.provider?.code).toBe('bad_image')
  })

  it('maps HTTP failures to error kinds without retrying', async () => {
    const cases: Array<[Response, string]> = [
      [json({ error: { message: 'Incorrect API key', code: 'invalid_api_key' } }, 401), 'auth'],
      [json({ error: { message: 'quota', code: 'insufficient_quota' } }, 429), 'insufficient_credits'],
      [json({ error: { message: '您的账户已欠费，请充值后重试。', code: '1113' } }, 429), 'insufficient_credits'],
      [json({ error: { message: 'no quota', code: 'insufficient_user_quota' } }, 403), 'insufficient_credits'],
      [json({ error: { message: 'slow down', code: 'rate_limit_exceeded' } }, 429, { 'retry-after': '5' }), 'rate_limited'],
      [json({ error: { message: 'blocked', code: 'InputTextSensitiveContentDetected' } }, 400), 'content_policy'],
      [json({ error: { message: 'bad size', code: 'InvalidParameter' } }, 400), 'invalid_input'],
      [json({ error: { message: 'boom' } }, 500), 'provider']
    ]
    for (const [response, kind] of cases) {
      const { fetch, calls } = scriptedFetch([response])
      const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir })))).error
      expect(error.kind, `HTTP ${response.status}`).toBe(kind)
      expect(error.messageZh).toBeTruthy()
      expect(calls).toHaveLength(1)
    }
  })

  it('fails with auth when no key is stored', async () => {
    const { fetch, calls } = scriptedFetch([json({})])
    const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir, keys: {} })))).error
    expect(error.kind).toBe('auth')
    expect(calls).toHaveLength(0)
  })

  it('reports an aborted run as canceled', async () => {
    const controller = new AbortController()
    controller.abort()
    const { fetch } = scriptedFetch([json({})])
    const error = (await failure(provider.run(runOf(generateRequest()), dir, imageContext({ fetch, tempDir: dir, signal: controller.signal })))).error
    expect(error.kind).toBe('cancelled')
  })
})

describe('image validation', () => {
  it('explains each limit it enforces', async () => {
    const refs = await Promise.all(Array.from({ length: 4 }, (_, i) => makeRef(dir, `r${i}.png`)))
    const issues = provider.validate(
      runOf(editRequest({ model: 'qwen-image-3.0-pro', resolutionTier: '4K', count: 9 }), refs)
    )
    expect(issues.map((i) => i.code).sort()).toEqual(['count_too_high', 'tier_unsupported', 'too_many_refs'])
    for (const issue of issues) {
      expect(issue.message.zh.length).toBeGreaterThan(8)
      expect(issue.message.en.length).toBeGreaterThan(8)
    }
    expect(issues.find((i) => i.code === 'tier_unsupported')!.message.en).toContain('1K / 1.5K / 2K')
  })

  it('counts an emoji as one prompt character', () => {
    const codes = (length: number) => provider.validate(runOf(generateRequest({ model: 'glm-image', prompt: '👋'.repeat(length) }))).map((i) => i.code)
    expect(codes(1000)).toEqual([])
    expect(codes(1001)).toEqual(['prompt_too_long'])
  })

  it('refuses a reference that is too elongated', async () => {
    const thin = { ...(await makeRef(dir, 'thin.png')), width: 4000, height: 100 }
    const codes = provider.validate(runOf(editRequest(), [thin])).map((i) => i.code)
    expect(codes).toEqual(['ref_aspect'])
  })

  it('accepts a valid request and an unlisted model id', () => {
    expect(provider.validate(runOf(generateRequest()))).toEqual([])
    expect(provider.validate(runOf(generateRequest({ model: 'brand-new-model' })))).toEqual([])
    expect(provider.validate(runOf(generateRequest({ prompt: ' ' }), [], ' ')).map((i) => i.code)).toEqual(['prompt_empty'])
  })
})

describe('openai-compat testKey', () => {
  it('reports accepted, rejected and unverifiable keys', async () => {
    const ok = scriptedFetch([json({ data: [] })])
    expect(await provider.testKey!(imageContext({ fetch: ok.fetch, tempDir: dir }))).toMatchObject({ slot: 'image.openai-compat', ok: true })
    expect(ok.calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/models')

    const rejected = scriptedFetch([json({ error: { message: 'bad key' } }, 401)])
    expect(await provider.testKey!(imageContext({ fetch: rejected.fetch, tempDir: dir }))).toMatchObject({ ok: false, failure: 'auth' })

    const noModels = scriptedFetch([json({ error: 'not found' }, 404)])
    const unknown = await provider.testKey!(imageContext({ fetch: noModels.fetch, tempDir: dir }))
    expect(unknown).toMatchObject({ ok: false, failure: 'other' })
    expect(unknown.message.zh).toContain('密钥将在首次生成时验证')

    const missing = scriptedFetch([json({})])
    expect(await provider.testKey!(imageContext({ fetch: missing.fetch, tempDir: dir, keys: {} }))).toMatchObject({ ok: false, failure: 'auth' })
  })
})
