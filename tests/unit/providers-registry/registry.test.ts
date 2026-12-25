import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { IMAGE_PROVIDER_IDS, LLM_PROVIDER_IDS, MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import type { ImageProviderId, LlmProviderId, Model3dProviderCatalog, Model3dProviderId, ProviderConfigStatus, ResolvedCloudRequest } from '@shared/domain/provider'
import { openDb } from '@main/db'
import { createDemoProvider } from '@main/core/providers/model3d/demo'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import type { Model3dProvider } from '@main/core/providers/model3d/types'
import { createProviderRegistry } from '@main/core/providers/registry'
import { CN_HOST, FakeTripo, GLOBAL_HOST } from '../providers-tripo/fake-tripo'
import { cleanupTempDirs, fakeClock, params } from '../providers-tripo/helpers'
import { closeDbs, makeHarness } from './fakes'

afterEach(() => {
  closeDbs()
  cleanupTempDirs()
})

const live = (): AbortSignal => new AbortController().signal

function statusOf(list: ProviderConfigStatus[], family: 'model3d' | 'image' | 'llm', id: string): ProviderConfigStatus {
  const hit = list.find((s) => s.ref.family === family && s.ref.id === id)
  if (!hit) throw new Error(`no status for ${family}/${id}`)
  return hit
}

function twoModeAdapter(): Model3dProvider {
  const demo = createDemoProvider()
  const catalog: Model3dProviderCatalog = {
    ...demo.catalog(),
    id: 'hunyuan',
    label: { zh: '双模式', en: 'Two modes', ja: 'Two modes' },
    ops: ['text_to_3d', 'image_to_3d', 'texture', 'convert'],
    models: [
      { ...demo.catalog().models[0]!, id: 'pro' },
      { ...demo.catalog().models[0]!, id: 'rapid', default: false }
    ],
    credentials: [
      { id: 'gateway', label: { zh: '网关', en: 'Gateway', ja: 'Gateway' }, slots: ['hunyuan'], keyPrefix: 'sk-', ops: ['text_to_3d', 'image_to_3d'], models: ['pro'] },
      { id: 'pair', label: { zh: '密钥对', en: 'Key pair', ja: 'Key pair' }, slots: ['meshy', 'tripo'], keyPrefix: null, ops: null, models: null }
    ]
  }
  return { ...demo, id: 'hunyuan', catalog: () => catalog }
}

describe('registry adapters', () => {
  it('registers the built-in adapters in UI order', () => {
    const { registry } = makeHarness()
    const catalogs = registry.catalogs()
    expect(catalogs.model3d.map((c) => c.id)).toEqual([...MODEL3D_PROVIDER_IDS])
    expect(catalogs.image.map((c) => c.id)).toEqual([...IMAGE_PROVIDER_IDS])
    expect(catalogs.llm.map((c) => c.id)).toEqual([...LLM_PROVIDER_IDS])
    for (const id of MODEL3D_PROVIDER_IDS) {
      expect(registry.model3d(id).id).toBe(id)
      expect(registry.catalog(id)).toBe(registry.model3d(id).catalog())
    }
    for (const id of IMAGE_PROVIDER_IDS) expect(registry.image(id).id).toBe(id)
    for (const id of LLM_PROVIDER_IDS) expect(registry.llm(id).id).toBe(id)
    expect(() => structuredClone(catalogs)).not.toThrow()
    expect(JSON.parse(JSON.stringify(catalogs))).toEqual(catalogs)
  })

  it('throws `unsupported` for an unknown id', () => {
    const { registry } = makeHarness()
    const attempts = [
      () => registry.model3d('rodin' as Model3dProviderId),
      () => registry.image('flux' as ImageProviderId),
      () => registry.llm('local' as LlmProviderId),
      () => registry.catalog('rodin' as Model3dProviderId),
      () => registry.context('rodin' as Model3dProviderId, live()),
      () => registry.imageContext('flux' as ImageProviderId, live()),
      () => registry.llmContext('local' as LlmProviderId, live())
    ]
    for (const attempt of attempts) {
      let thrown: unknown
      try {
        attempt()
      } catch (e) {
        thrown = e
      }
      expect(thrown).toBeInstanceOf(AppFailure)
      expect((thrown as AppFailure).error.kind).toBe('unsupported')
    }
  })
})

describe('registry status', () => {
  it('marks only the demo provider as configured without keys', async () => {
    const { registry } = makeHarness()
    const list = await registry.status()
    expect(list.map((s) => `${s.ref.family}/${s.ref.id}`)).toEqual([
      ...MODEL3D_PROVIDER_IDS.map((id) => `model3d/${id}`),
      ...IMAGE_PROVIDER_IDS.map((id) => `image/${id}`),
      ...LLM_PROVIDER_IDS.map((id) => `llm/${id}`)
    ])
    expect(list.filter((s) => s.configured).map((s) => s.ref.id)).toEqual(['demo'])
    expect(statusOf(list, 'model3d', 'demo')).toMatchObject({ configured: true, credentials: ['none'], ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d'], models: null, keyHint: null, region: null, baseUrl: null })
    expect(statusOf(list, 'model3d', 'tripo')).toMatchObject({ configured: false, credentials: [], ops: [], models: [], keyHint: null, region: null })
    for (const status of list) expect(status.label.zh.length).toBeGreaterThan(0)
  })

  it('reports hint, ops, region and base URL of a Tripo key', async () => {
    const h = makeHarness({ secrets: { tripo: 'tsk_abcdef1234' } })
    let tripo = statusOf(await h.registry.status(), 'model3d', 'tripo')
    expect(tripo).toMatchObject({ configured: true, credentials: ['api_key'], models: null, keyHint: '1234' })
    expect(JSON.stringify(tripo)).not.toContain('tsk_abcdef1234')
    expect(tripo.ops).toEqual(h.registry.catalog('tripo').ops)
    // the `tripo` slot is the China account
    expect(tripo.region).toBe('cn')
    expect(tripo.baseUrl).toBe(`https://${CN_HOST}/v3`)

    h.settings.value.model3d.providers.tripo = { region: 'cn', baseUrl: 'https://relay.example.com/v3/', defaultModel: null, poolLimits: {} }
    tripo = statusOf(await h.registry.status(), 'model3d', 'tripo')
    expect(tripo).toMatchObject({ region: 'cn', baseUrl: 'https://relay.example.com/v3' })
  })

  it('merges ops and models of the satisfied credential modes', async () => {
    const adapters = { model3d: [twoModeAdapter()] }
    const none = makeHarness({ adapters })
    expect(statusOf(await none.registry.status(), 'model3d', 'hunyuan')).toMatchObject({ configured: false, credentials: [], ops: [], models: [] })

    const gateway = makeHarness({ adapters, secrets: { hunyuan: 'sk-gateway-0001' } })
    expect(statusOf(await gateway.registry.status(), 'model3d', 'hunyuan')).toMatchObject({ configured: true, credentials: ['gateway'], ops: ['text_to_3d', 'image_to_3d'], models: ['pro'], keyHint: '0001' })

    const half = makeHarness({ adapters, secrets: { meshy: 'msy-half' } })
    expect(statusOf(await half.registry.status(), 'model3d', 'hunyuan')).toMatchObject({ configured: false, credentials: [], keyHint: 'half' })

    const both = makeHarness({ adapters, secrets: { hunyuan: 'sk-gateway-0001', meshy: 'msy-0002', tripo: 'tsk-0003' } })
    expect(statusOf(await both.registry.status(), 'model3d', 'hunyuan')).toMatchObject({ configured: true, credentials: ['gateway', 'pair'], ops: ['text_to_3d', 'image_to_3d', 'texture', 'convert'], models: null })
    expect((await both.registry.status()).filter((s) => s.ref.family === 'model3d')).toHaveLength(1)
  })

  it('reports a rejected key only when every stored key failed its test', async () => {
    const h = makeHarness({ secrets: { tripo: 'tsk_cn', tripo_global: 'tsk_global' } })
    await h.secrets.setMeta('tripo', { valid: false })
    expect(statusOf(await h.registry.status(), 'model3d', 'tripo').keyRejected).toBe(false)
    await h.secrets.setMeta('tripo_global', { valid: false })
    expect(statusOf(await h.registry.status(), 'model3d', 'tripo').keyRejected).toBe(true)
    expect(statusOf(await h.registry.status(), 'model3d', 'demo').keyRejected).toBe(false)
  })

  it('reports keys and endpoints of image and LLM providers', async () => {
    const h = makeHarness({ secrets: { 'image.openai-compat': 'sk-img-9999', 'image.gemini': 'AIza-7777', 'llm.anthropic': 'sk-ant-5555', 'llm.openai-compat': 'sk-llm-3333', tripo: 'tsk_abcdef1234' } })
    let list = await h.registry.status()
    expect(statusOf(list, 'image', 'openai-compat')).toMatchObject({ configured: false, keyHint: '9999', credentials: [], ops: null, models: null, baseUrl: null })
    expect(statusOf(list, 'llm', 'openai-compat')).toMatchObject({ configured: false, keyHint: '3333' })
    expect(statusOf(list, 'image', 'gemini')).toMatchObject({ configured: true, keyHint: '7777' })
    expect(statusOf(list, 'llm', 'anthropic')).toMatchObject({ configured: true, keyHint: '5555', region: null })
    expect(statusOf(list, 'llm', 'anthropic').baseUrl).toMatch(/^https:\/\//)
    expect(statusOf(list, 'image', 'tripo-image')).toMatchObject({ configured: true, keyHint: '1234', baseUrl: `https://${CN_HOST}/v3` })

    h.settings.value.image.openaiCompat = { dialect: 'ark', baseUrl: 'https://ark.example.com/api/v3/', model: 'seedream' }
    h.settings.value.llm.openaiCompat = { ...h.settings.value.llm.openaiCompat, baseUrl: 'https://llm.example.com/v1', model: 'qwen' }
    h.settings.value.llm.anthropic = { baseUrl: 'https://relay.example.com/', model: 'claude-opus-5-5' }
    list = await h.registry.status()
    expect(statusOf(list, 'image', 'openai-compat')).toMatchObject({ configured: true, baseUrl: 'https://ark.example.com/api/v3' })
    expect(statusOf(list, 'llm', 'openai-compat')).toMatchObject({ configured: true, baseUrl: 'https://llm.example.com/v1' })
    expect(statusOf(list, 'llm', 'anthropic').baseUrl).toBe('https://relay.example.com')
  })

  it('reports the Tripo key of the region in use', async () => {
    const h = makeHarness({ secrets: { tripo_global: 'tsk_global_9876' } })
    await h.registry.status()
    expect(h.registry.imageContext('tripo-image', live()).tripo).toEqual({ region: 'global', baseUrl: `https://${GLOBAL_HOST}/v3`, slot: 'tripo_global' })
    expect(statusOf(await h.registry.status(), 'image', 'tripo-image')).toMatchObject({ configured: true, keyHint: '9876', region: 'global' })

    await h.secrets.set('tripo', 'tsk_china_1234')
    h.settings.value.model3d.providers.tripo = { region: 'global', baseUrl: null, defaultModel: null, poolLimits: {} }
    const list = await h.registry.status()
    expect(statusOf(list, 'image', 'tripo-image')).toMatchObject({ configured: true, keyHint: '9876', region: 'global' })
    expect(statusOf(list, 'model3d', 'tripo')).toMatchObject({ keyHint: '9876', region: 'global' })
  })
})

describe('registry contexts', () => {
  it('builds a 3D context from net, secrets, settings and paths', async () => {
    const plain: string[] = []
    const h = makeHarness({
      secrets: { tripo: 'tsk_abcdef1234' },
      fetch: async (input) => {
        plain.push(String(input))
        return new Response('{}')
      }
    })
    h.settings.value.model3d.providers.tripo = { region: 'global', baseUrl: null, defaultModel: 'P1-20260311', poolLimits: { gen_h: 3 } }
    const controller = new AbortController()
    const ctx = h.registry.context('tripo', controller.signal)

    await ctx.fetch('https://api.example.com/v3/task/1')
    expect(plain).toEqual(['https://api.example.com/v3/task/1'])
    expect(h.once).toEqual([])
    expect(ctx.signal).toBe(controller.signal)
    expect(ctx.clock).toBe(h.clock)
    expect(ctx.appVersion).toBe('9.9.9-test')
    expect(ctx.resourcesDir).toBe(h.paths.resources)
    expect(ctx.settings).toEqual({ region: 'global', baseUrl: null, defaultModel: 'P1-20260311', poolLimits: { gen_h: 3 } })
    expect(Object.keys(ctx.secrets)).toEqual(['get'])
    expect(await ctx.secrets.get('tripo')).toBe('tsk_abcdef1234')
    await h.secrets.set('tripo', 'tsk_replaced')
    expect(await ctx.secrets.get('tripo')).toBe('tsk_replaced')
  })

  it('resolves the auto region from the stored keys', async () => {
    const h = makeHarness({ secrets: { tripo: 'tsk_abcdef1234' } })
    await h.registry.status()
    const ctx = h.registry.context('tripo', live())
    expect(ctx.settings.region).toBe('cn')

    await ctx.rememberRegion('cn')
    expect((await h.secrets.statusOf('tripo')).region).toBe('cn')
    expect(h.settings.value.model3d.providers.tripo.region).toBe('auto')

    await ctx.rememberRegion('mars')
    expect((await h.secrets.statusOf('tripo')).region).toBe('cn')
    // with both keys stored `auto` takes China first
    await h.secrets.set('tripo', 'tsk_another_key')
    expect(h.registry.context('tripo', live()).settings.region).toBe('cn')
    await h.secrets.set('tripo_global', 'tsk_global_key')
    expect(h.registry.context('tripo', live()).settings.region).toBe('cn')
    await h.secrets.delete('tripo')
    expect(h.registry.context('tripo', live()).settings.region).toBe('global')
    await h.registry.context('demo', live()).rememberRegion('cn')
    expect(h.secrets.meta.size).toBe(1)
  })

  it('gives the image context a Tripo endpoint with a stored key', async () => {
    const without = makeHarness()
    await without.registry.status()
    expect(without.registry.imageContext('tripo-image', live()).tripo).toBeNull()

    const h = makeHarness({ secrets: { tripo: 'tsk_abcdef1234' } })
    await h.registry.status()
    const ctx = h.registry.imageContext('tripo-image', live())
    expect(ctx.tripo).toEqual({ region: 'cn', baseUrl: `https://${CN_HOST}/v3`, slot: 'tripo' })
    expect(ctx.settings).toBe(h.settings.value.image)
    expect(ctx.tempDir).toBe(path.join(h.paths.temp, 'providers', 'image-tripo-image'))

    await h.secrets.set('tripo_global', 'tsk_global_key')
    h.settings.value.model3d.providers.tripo = { region: 'global', baseUrl: null, defaultModel: null, poolLimits: {} }
    expect(h.registry.imageContext('tripo-image', live()).tripo).toEqual({ region: 'global', baseUrl: `https://${GLOBAL_HOST}/v3`, slot: 'tripo_global' })
    h.settings.value.model3d.providers.tripo = { region: 'auto', baseUrl: null, defaultModel: null, poolLimits: {} }
    expect(h.registry.imageContext('tripo-image', live()).tripo).toEqual({ region: 'cn', baseUrl: `https://${CN_HOST}/v3`, slot: 'tripo' })
    await h.secrets.delete('tripo_global')
    h.settings.value.model3d.providers.tripo = { region: 'cn', baseUrl: null, defaultModel: null, poolLimits: {} }
    expect(h.registry.imageContext('tripo-image', live()).tripo).toEqual({ region: 'cn', baseUrl: `https://${CN_HOST}/v3`, slot: 'tripo' })
    h.settings.value.model3d.providers.tripo = { region: 'auto', baseUrl: 'https://relay.example.com/v3/', defaultModel: null, poolLimits: {} }
    expect(h.registry.imageContext('tripo-image', live()).tripo).toEqual({ region: 'custom', baseUrl: 'https://relay.example.com/v3', slot: 'tripo' })

    await h.secrets.delete('tripo')
    expect(h.registry.imageContext('tripo-image', live()).tripo).toBeNull()
  })

  it('gives every 3D context a fetchOnce transport', async () => {
    const h = makeHarness({ secrets: { tripo: 'tsk_abcdef1234' } })
    // Chromium may re-send a POST of the session fetch
    for (const id of MODEL3D_PROVIDER_IDS) {
      const ctx = h.registry.context(id, live())
      expect(typeof ctx.fetchOnce, id).toBe('function')
      const before = h.once.length
      await ctx.fetchOnce?.(`https://api.example.com/${id}/create`, { method: 'POST', body: '{}' }).catch(() => undefined)
      expect(h.once.slice(before), id).toEqual([`POST api.example.com/${id}/create`])
      await ctx.fetch(`https://api.example.com/${id}/read`).catch(() => undefined)
      expect(h.once.slice(before), id).toHaveLength(1)
    }
  })

  it('sends only the Tripo creation POST through fetchOnce', async () => {
    const fake = new FakeTripo()
    const h = makeHarness({ fetch: fake.fetch, secrets: { tripo: 'tsk_cn_test' } })
    h.settings.value.model3d.providers.tripo = { region: 'cn', baseUrl: null, defaultModel: null, poolLimits: {} }
    const tripo = h.registry.model3d('tripo')
    const ctx = h.registry.context('tripo', live())
    const handle = await tripo.submit({ op: 'text_to_3d', provider: 'tripo', prompt: 'a wooden barrel', negativePrompt: null, params: tripo.catalog().models[0]!.defaults }, ctx)
    await tripo.poll(handle, ctx)
    await tripo.balance(ctx)
    expect(h.once).toEqual([`POST ${CN_HOST}/v3/generation/text-to-model`])
    expect(fake.creations()).toHaveLength(1)
    expect(fake.calls('POST', '/tasks/list')).toHaveLength(1)
    expect(fake.calls('GET', '/account/balance')).toHaveLength(1)
  })

  it('sends image and LLM writes through fetchOnce', async () => {
    const plain: string[] = []
    const h = makeHarness({
      fetch: async (input, init) => {
        plain.push(`${(init?.method ?? 'GET').toUpperCase()} ${new URL(String(input)).pathname}`)
        return new Response('{}')
      },
      secrets: { tripo: 'tsk_abcdef1234', 'llm.anthropic': 'sk-ant-5555' }
    })
    const contexts = [
      ...IMAGE_PROVIDER_IDS.map((id) => h.registry.imageContext(id, live())),
      ...LLM_PROVIDER_IDS.map((id) => h.registry.llmContext(id, live()))
    ]
    for (const ctx of contexts) {
      plain.length = 0
      h.once.length = 0
      await ctx.fetch('https://api.example.com/v1/generate', { method: 'POST', body: '{}' })
      await ctx.fetch('https://api.example.com/v1/upload', { method: 'post', body: 'x' })
      await ctx.fetch('https://api.example.com/v1/files/1', { method: 'PUT', body: 'x' })
      await ctx.fetch('https://api.example.com/v1/files/1', { method: 'DELETE' })
      await ctx.fetch('https://api.example.com/v1/task/1', { method: 'GET' })
      await ctx.fetch('https://api.example.com/v1/models')
      await ctx.fetch('https://api.example.com/v1/models', { method: 'HEAD' })
      await ctx.fetch('https://api.example.com/v1/task/2', { method: 'get' })
      expect(h.once).toEqual(['POST api.example.com/v1/generate', 'POST api.example.com/v1/upload', 'PUT api.example.com/v1/files/1', 'DELETE api.example.com/v1/files/1'])
      expect(plain).toHaveLength(8)
      expect(plain.slice(4)).toEqual(['GET /v1/task/1', 'GET /v1/models', 'HEAD /v1/models', 'GET /v1/task/2'])
      expect('fetchOnce' in ctx).toBe(false)
    }
  })

  it('builds an LLM context from the LLM settings', () => {
    const h = makeHarness({ secrets: { 'llm.anthropic': 'sk-ant-5555' } })
    const controller = new AbortController()
    const ctx = h.registry.llmContext('anthropic', controller.signal)
    expect(ctx.settings).toBe(h.settings.value.llm)
    expect(ctx.signal).toBe(controller.signal)
    expect(Object.keys(ctx.secrets)).toEqual(['get'])
  })
})

describe('registry provider cache', () => {
  it('stores JSON values per provider with an optional expiry', async () => {
    const h = makeHarness()
    const tripo = h.registry.context('tripo', live()).cache
    const demo = h.registry.context('demo', live()).cache

    expect(await tripo.get('missing')).toBeNull()
    await tripo.set('token', { token: 'file_1', uploadedAt: 5 })
    await tripo.set('window', [1, 2, 3], 60_000)
    expect(await tripo.get('token')).toEqual({ token: 'file_1', uploadedAt: 5 })
    expect(await tripo.get<number[]>('window')).toEqual([1, 2, 3])
    expect(await demo.get('token')).toBeNull()
    await demo.set('token', 'demo-value')
    expect(await tripo.get('token')).toEqual({ token: 'file_1', uploadedAt: 5 })

    await tripo.set('token', 'second', 1000)
    expect(await tripo.get('token')).toBe('second')
    h.clock.advance(999)
    expect(await tripo.get('token')).toBe('second')
    h.clock.advance(2)
    expect(await tripo.get('token')).toBeNull()
    expect(await tripo.get<number[]>('window')).toEqual([1, 2, 3])
    await tripo.delete('window')
    expect(await tripo.get('window')).toBeNull()
    expect(await demo.get('token')).toBe('demo-value')
  })

  it('keeps the cache in the database and purges expired rows', async () => {
    const db = openDb(':memory:')
    try {
      const clock = fakeClock()
      const first = makeHarness({ db, clock })
      const cache = first.registry.context('tripo', live()).cache
      await cache.set('keep', { n: 1 })
      await cache.set('short', 'x', 500)
      clock.advance(1000)

      const second = createProviderRegistry({ ...first.deps, db })
      expect(await second.context('tripo', live()).cache.get('keep')).toEqual({ n: 1 })
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM provider_cache')?.n).toBe(1)
    } finally {
      db.close()
    }
  })
})

describe('registry with Tripo adapter', () => {
  it('reuses the region found by the key test', async () => {
    const fake = new FakeTripo()
    fake.keys = { cn: null, global: 'tsk_global_key' }
    const h = makeHarness({ fetch: fake.fetch, secrets: { tripo_global: 'tsk_global_key' }, adapters: { model3d: [createTripoProvider(), createDemoProvider()] } })
    await h.registry.status()

    const tripo = h.registry.model3d('tripo')
    const result = await tripo.testKey(h.registry.context('tripo', live()), 'tripo_global')
    expect(result).toMatchObject({ ok: true, region: 'global' })
    expect((await h.secrets.statusOf('tripo_global')).region).toBe('global')
    expect(statusOf(await h.registry.status(), 'model3d', 'tripo')).toMatchObject({ region: 'global', baseUrl: `https://${GLOBAL_HOST}/v3` })

    const probes = fake.calls('GET', '/account/balance').length
    const request: ResolvedCloudRequest = { op: 'text_to_3d', provider: 'tripo', prompt: 'a lantern', negativePrompt: null, params: params() }
    const handle = await tripo.submit(request, h.registry.context('tripo', live()))
    expect(handle.region).toBe('global')
    expect(fake.creations()).toHaveLength(1)
    expect(fake.creations()[0]?.host).toBe(GLOBAL_HOST)
    expect(fake.creations()[0]?.headers['user-agent']).toBe('Modelwright/9.9.9-test')
    expect(fake.calls('GET', '/account/balance')).toHaveLength(probes)

    expect(JSON.stringify(h.log)).not.toContain('tsk_global_key')
  })
})
