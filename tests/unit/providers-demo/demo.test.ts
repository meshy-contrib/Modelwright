import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toAppError } from '@shared/common'
import type { CloudRequest, GenerationParams, ResolvedCloudRequest, TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import { CLOUD_OPS } from '@shared/domain/provider'
import { ASSET_TYPE_IDS } from '@shared/domain/preset'
import { createDemoProvider } from '@main/core/providers/model3d/demo'
import type { Model3dProvider, ProviderContext } from '@main/core/providers/model3d/types'
import { cleanupTempDirs, glbBytes, localFile, makeContext, params, pngBytes, tempDir } from '../providers-tripo/helpers'
import type { TestContext } from '../providers-tripo/helpers'

interface Row {
  slug: string
  name: { zh: string; en: string; ja: string }
  category: string
  assetType: string
  keywords: { zh: string[]; en: string[]; ja: string[] }
  triangles: number
  rigged: boolean
  animations: string[]
  tier?: string
}

const ROWS: Row[] = [
  { slug: 'wooden-crate', name: { zh: '木箱', en: 'Wooden Crate', ja: '木箱' }, category: 'prop', assetType: 'prop_medium', keywords: { zh: ['木箱', '箱子', '道具'], en: ['crate', 'box', 'prop'], ja: ['箱'] }, triangles: 2604, rigged: false, animations: [] },
  { slug: 'barrel', name: { zh: '木桶', en: 'Barrel', ja: '樽' }, category: 'prop', assetType: 'prop_medium', keywords: { zh: ['木桶', '酒桶', '道具'], en: ['barrel', 'cask', 'prop'], ja: ['樽'] }, triangles: 1864, rigged: false, animations: [] },
  { slug: 'sword', name: { zh: '长剑', en: 'Longsword', ja: 'ロングソード' }, category: 'weapon', assetType: 'weapon', keywords: { zh: ['剑', '长剑', '武器'], en: ['sword', 'blade', 'weapon'], ja: ['剣', '武器'] }, triangles: 1054, rigged: false, animations: [] },
  { slug: 'shield', name: { zh: '盾牌', en: 'Shield', ja: '盾' }, category: 'weapon', assetType: 'weapon', keywords: { zh: ['盾', '盾牌', '武器'], en: ['shield', 'weapon'], ja: ['盾', '武器'] }, triangles: 1260, rigged: false, animations: [] },
  { slug: 'robot', name: { zh: '机器人', en: 'Robot', ja: 'ロボット' }, category: 'character', assetType: 'character_humanoid', keywords: { zh: ['机器人', '角色'], en: ['robot', 'character'], ja: ['ロボット'] }, triangles: 5324, rigged: true, animations: ['Idle', 'Walk', 'Wave'] },
  { slug: 'tree', name: { zh: '树', en: 'Tree', ja: '木' }, category: 'nature', assetType: 'foliage', keywords: { zh: ['树', '植物'], en: ['tree', 'plant'], ja: ['樹木'] }, triangles: 3176, rigged: false, animations: [] },
  { slug: 'sculpt-highpoly', name: { zh: '高模雕塑', en: 'High-poly Sculpt', ja: 'ハイポリ彫刻' }, category: 'prop', assetType: 'prop_large', keywords: { zh: ['高模', '雕塑'], en: ['sculpt', 'high poly'], ja: ['彫刻'] }, triangles: 250000, rigged: false, animations: [], tier: 'highpoly' }
]

function makeLibrary(rows: Row[] = ROWS): string {
  const resources = tempDir('m3d-demo-res-')
  mkdirSync(path.join(resources, 'demo', 'models'), { recursive: true })
  writeFileSync(path.join(resources, 'demo', 'catalog.json'), JSON.stringify({ schema: 1, categories: [], models: rows.map((r) => ({ ...r, file: `models/${r.slug}.glb` })) }))
  for (const row of rows) writeFileSync(path.join(resources, 'demo', 'models', `${row.slug}.glb`), glbBytes(row.slug))
  return resources
}

const noFetch = async (): Promise<Response> => {
  throw new Error('the demo provider must not use the network')
}

let provider: Model3dProvider
let t: TestContext
let ctx: ProviderContext

beforeEach(() => {
  provider = createDemoProvider({ durationMs: 6000 })
  t = makeContext({ fetch: noFetch, key: null, resourcesDir: makeLibrary(), settings: { region: 'auto' } })
  ctx = t.ctx
})
afterEach(cleanupTempDirs)

function text(prompt: string, p: Partial<GenerationParams> = {}): ResolvedCloudRequest {
  return { op: 'text_to_3d', provider: 'demo', prompt, negativePrompt: null, params: params({ model: 'demo-library', ...p }) }
}

function slugOf(handle: TaskHandle): string {
  return String(handle.data['slug'])
}

async function runToEnd(handle: TaskHandle): Promise<TaskSnapshot[]> {
  const seen: TaskSnapshot[] = []
  let current = handle
  for (let i = 0; i < 200; i++) {
    const snapshot = await provider.poll(current, ctx)
    seen.push(snapshot)
    current = snapshot.handle
    if (snapshot.status !== 'queued' && snapshot.status !== 'running') return seen
    t.clock.advance(snapshot.nextPollMs ?? provider.catalog().pollIntervalMs)
  }
  throw new Error('the demo task never finished')
}

describe('demo provider catalog', () => {
  it('lists a keyless catalog with generation ops only', () => {
    const catalog = provider.catalog()
    expect(catalog).toMatchObject({ id: 'demo', regions: [], balance: false, cancel: 'any', opCaps: {}, homepage: null })
    expect(catalog.ops).toEqual(['text_to_3d', 'image_to_3d', 'multiview_to_3d'])
    expect(catalog.credentials).toEqual([expect.objectContaining({ slots: [], keyPrefix: null })])
    expect(catalog.models).toHaveLength(1)
    expect(catalog.models[0]).toMatchObject({ id: 'demo-library', default: true, faces: null, extraFormats: null })
    expect(catalog.pools.map((p) => p.id)).toEqual(['demo'])
    expect(catalog.extras.find((e) => e.key === 'asset_type')?.values).toEqual([...ASSET_TYPE_IDS])
    expect(provider.id).toBe('demo')
  })

  it('accepts its model defaults unchanged', () => {
    const defaults = provider.catalog().models[0]!.defaults
    const request: CloudRequest = { op: 'text_to_3d', provider: 'demo', prompt: 'a crate', negativePrompt: null, params: defaults }
    expect(provider.validate(request)).toEqual({ ok: true, request, issues: [] })
  })

  it('resets unsupported parameters with a note', () => {
    const request = text('a crate', { topology: 'quad', lowPoly: true, parts: true, targetFaces: 3000, texture: false, pbr: false, textureQuality: 'extreme', geometryQuality: 'detailed', pose: 'a-pose', autoSize: true, delight: true, enhanceInput: true, textureSeed: 4, alsoFormats: ['fbx'], model: 'v3.1-20260211', seed: 7 })
    const first = provider.validate(request)
    expect(first.ok).toBe(true)
    expect(first.request.op === 'text_to_3d' && first.request.params).toEqual({ ...provider.catalog().models[0]!.defaults, seed: 7, texture: false, pbr: false })
    expect(first.issues.filter((i) => i.fix !== null)).toHaveLength(13)
    expect(first.issues.filter((i) => i.fix === null).map((i) => i.code)).toEqual(['demo_sample_textured'])
    for (const issue of first.issues) {
      expect(issue.severity).toBe('info')
      expect(issue.message.zh).toContain('演示模式')
    }
    const second = provider.validate(first.request)
    expect(second.request).toBe(first.request)
    expect(second.issues.map((i) => i.code)).toEqual(['demo_sample_textured'])
    expect(request.op === 'text_to_3d' && request.params.topology).toBe('quad')
  })

  it('blocks empty prompts, missing front views and bad extras', () => {
    expect(provider.validate(text('  ')).ok).toBe(false)
    const lib = { kind: 'library', imageId: 'img_00000000000000000001' } as const
    const noFront = provider.validate({ op: 'multiview_to_3d', provider: 'demo', views: { left: lib }, params: params({ model: 'demo-library' }) })
    expect(noFront.issues.map((i) => i.code)).toEqual(['multiview_front_missing'])
    expect(provider.validate({ op: 'multiview_to_3d', provider: 'demo', views: { front: lib }, params: params({ model: 'demo-library' }) }).ok).toBe(true)
    expect(provider.validate(text('crate', { extra: { asset_type: 'weapon' } })).issues).toEqual([])
    expect(provider.validate(text('crate', { extra: { asset_type: 'spaceship' } })).ok).toBe(false)
    expect(provider.validate(text('crate', { extra: { mystery: true } })).issues).toEqual([expect.objectContaining({ code: 'extra_unknown', severity: 'warn' })])
  })

  it('rejects ops outside generation', async () => {
    const source = { kind: 'previous' } as const
    const posts: CloudRequest[] = [
      { op: 'texture', provider: 'demo', source, prompt: { kind: 'original' }, model: null, pbr: true, textureQuality: 'standard', seed: null, partNames: null, extra: {} },
      { op: 'remesh', provider: 'demo', source, mode: 'retopology', targetFaces: null, topology: 'triangle', bakeTextures: true, extra: {} },
      { op: 'rig', provider: 'demo', source, rigType: 'auto', skeleton: 'mixamo', outFormat: 'fbx', heightMeters: null, model: null, extra: {} },
      { op: 'animate', provider: 'demo', source, animations: ['x'], outFormat: 'fbx', inPlace: true, withGeometry: true, extra: {} },
      { op: 'convert', provider: 'demo', source, format: 'fbx', quad: false, targetFaces: null, textureSize: null, textureFormat: null, pivotToBottomCenter: false, flattenBottom: false, scaleFactor: 1, forwardAxis: null, withAnimation: true, animateInPlace: false, packUv: false, bake: true, extra: {} },
      { op: 'segment', provider: 'demo', source, granularity: null, model: null, extra: {} }
    ]
    expect(posts.map((p) => p.op).sort()).toEqual(CLOUD_OPS.filter((op) => !provider.catalog().ops.includes(op)).sort())
    for (const request of posts) {
      const v = provider.validate(request)
      expect(v.ok, request.op).toBe(false)
      expect(v.issues).toEqual([expect.objectContaining({ code: 'op_unsupported', severity: 'block' })])
      expect(v.issues[0]?.message.zh).toContain('演示模式')
    }
  })

  it('is free and needs no key', async () => {
    const estimate = provider.estimateCost([text('a'), text('b')])
    expect(estimate).toMatchObject({ provider: 'demo', unit: 'credits', amount: 0, min: 0, max: 0, money: null, basis: 'list_price' })
    expect(estimate.lines).toHaveLength(2)
    expect(provider.estimateCost([]).amount).toBe(0)
    expect(provider.poolOf(text('a'))).toBe('demo')
    expect(await provider.balance(ctx)).toBeNull()
    expect(await provider.testKey(ctx, 'tripo')).toMatchObject({ ok: true, failure: null, balance: null })
    expect(await provider.reconcile!(text('a'), new Date().toISOString(), [], null, ctx)).toEqual({ result: 'not_created' })
  })
})

describe('demo provider tasks', () => {
  it('runs from queued to succeeded and collects the model', async () => {
    const handle = await provider.submit(text('a wooden crate for my game'), ctx)
    expect(handle).toMatchObject({ provider: 'demo', op: 'text_to_3d', region: null, expiresAt: null })
    expect(handle.taskId).toMatch(/^demo-[0-9a-f-]{36}$/)
    expect(JSON.parse(JSON.stringify(handle))).toEqual(handle)

    const started = t.clock.now()
    const snapshots = await runToEnd(handle)
    const statuses = snapshots.map((s) => s.status)
    expect(statuses[0]).toBe('queued')
    expect(statuses).toContain('running')
    expect(statuses.at(-1)).toBe('succeeded')
    const order = { queued: 0, running: 1, succeeded: 2 } as Record<string, number>
    expect(statuses.map((s) => order[s])).toEqual([...statuses.map((s) => order[s])].sort((a, b) => (a ?? 0) - (b ?? 0)))
    const progress = snapshots.filter((s) => s.status === 'running').map((s) => s.progress ?? -1)
    expect(progress.length).toBeGreaterThan(5)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(Math.max(...progress)).toBeLessThan(100)
    expect(new Set(progress).size).toBeGreaterThan(4)
    expect(t.clock.now() - started).toBeGreaterThanOrEqual(6000)
    expect(t.clock.now() - started).toBeLessThan(8000)

    const done = snapshots.at(-1)!
    expect(done).toMatchObject({ progress: 100, creditsUsed: 0, needsAdvance: false, error: null, info: { demo: true, slug: 'wooden-crate', name: { zh: '木箱', en: 'Wooden Crate', ja: '木箱' }, triangles: 2604 } })
    expect(done.outputs).toEqual([expect.objectContaining({ role: 'model', primary: true, format: 'glb', label: null })])
    expect(done.outputs[0]?.url.startsWith('file:')).toBe(true)

    const dest = tempDir()
    const files = await provider.collect(done, dest, ctx)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ role: 'model', primary: true, format: 'glb', label: null, bytes: glbBytes('wooden-crate').length })
    expect(path.basename(files[0]!.path)).toBe('model.glb')
    expect(readFileSync(files[0]!.path)).toEqual(Buffer.from(glbBytes('wooden-crate')))
    expect(readdirSync(dest).sort()).toEqual(['model.glb', 'task.json'])
    const record = JSON.parse(readFileSync(path.join(dest, 'task.json'), 'utf8')) as Record<string, unknown>
    expect(record).toMatchObject({ provider: 'demo', op: 'text_to_3d', taskId: handle.taskId, creditsUsed: 0, info: { slug: 'wooden-crate' } })
    expect(existsSync(path.join(ctx.resourcesDir, 'demo', 'models', 'wooden-crate.glb'))).toBe(true)
  })

  it('finishes at once with a 1 ms duration', async () => {
    const quick = createDemoProvider({ durationMs: 1 })
    const handle = await quick.submit(text('a barrel'), ctx)
    t.clock.advance(1)
    expect((await quick.poll(handle, ctx)).status).toBe('succeeded')
  })

  it('resumes a task from its handle', async () => {
    const handle = JSON.parse(JSON.stringify(await provider.submit(text('a sword'), ctx))) as TaskHandle
    t.clock.advance(3600_000)
    const again = createDemoProvider()
    expect(await again.poll(handle, ctx)).toMatchObject({ status: 'succeeded', info: { slug: 'sword' } })
  })

  it('picks the model by Chinese or English keywords', async () => {
    const cases: Array<[string, string]> = [
      ['a rusty sword stuck in a stone', 'sword'],
      ['一把骑士长剑', 'sword'],
      ['wooden barrels in a cellar', 'barrel'],
      ['酒桶', 'barrel'],
      ['a friendly robot waving', 'robot'],
      ['一个可爱的机器人', 'robot'],
      ['high poly sculpt', 'sculpt-highpoly'],
      ['a boxing robot', 'robot']
    ]
    for (const [prompt, slug] of cases) expect(slugOf(await provider.submit(text(prompt), ctx)), prompt).toBe(slug)
  })

  it('matches a single kanji keyword only in a Japanese prompt', async () => {
    expect(slugOf(await provider.submit(text('古い箱', { extra: { asset_type: 'foliage' } }), ctx))).toBe('wooden-crate')
    expect(slugOf(await provider.submit(text('箱', { extra: { asset_type: 'foliage' } }), ctx))).toBe('wooden-crate')
    expect(slugOf(await provider.submit(text('冰箱', { extra: { asset_type: 'foliage' } }), ctx))).toBe('tree')
  })

  it('falls back to the asset type, then to a low-poly sample', async () => {
    for (let seed = 0; seed < 12; seed++) {
      const weapon = await provider.submit(text('something unnameable', { seed, extra: { asset_type: 'weapon' } }), ctx)
      expect(['sword', 'shield']).toContain(slugOf(weapon))
      const foliage = await provider.submit(text('qwerty', { seed, extra: { asset_type: 'foliage' } }), ctx)
      expect(slugOf(foliage)).toBe('tree')
      const free = await provider.submit(text('zzz unknown thing', { seed }), ctx)
      expect(slugOf(free)).not.toBe('sculpt-highpoly')
    }
    // no exact row for prop_small: the "prop" category without its heavy model
    for (let seed = 0; seed < 24; seed++) {
      const prop = await provider.submit(text('qwerty', { seed, extra: { asset_type: 'prop_small' } }), ctx)
      expect(['wooden-crate', 'barrel']).toContain(slugOf(prop))
      const large = await provider.submit(text('qwerty', { seed, extra: { asset_type: 'prop_large' } }), ctx)
      expect(slugOf(large)).not.toBe('sculpt-highpoly')
    }
  })

  it('picks the same model for the same seed', async () => {
    const pick = async (seed: number | null, prompt = 'a mysterious weapon'): Promise<string> => slugOf(await provider.submit(text(prompt, { seed }), ctx))
    const seen = new Set<string>()
    for (let seed = 0; seed < 16; seed++) {
      const first = await pick(seed)
      expect(await pick(seed)).toBe(first)
      expect(['sword', 'shield']).toContain(first)
      seen.add(first)
    }
    expect(seen.size).toBe(2)
    expect(await pick(null)).toBe(await pick(null))
  })

  it('accepts image and multiview requests', async () => {
    const file = localFile('ref.png', pngBytes(), 'image/png')
    const ref = await provider.prepareInput(file, ctx)
    expect(ref).toEqual({ provider: 'demo', kind: 'local', value: file.path, mime: 'image/png', bytes: file.bytes, sha256: file.sha256, expiresAt: null })

    const image: ResolvedCloudRequest = { op: 'image_to_3d', provider: 'demo', image: { kind: 'provider', ref }, params: params({ model: 'demo-library', extra: { asset_type: 'character_humanoid' } }) }
    const a = await provider.submit(image, ctx)
    expect(slugOf(a)).toBe('robot')
    expect((await runToEnd(a)).at(-1)).toMatchObject({ status: 'succeeded', info: { rigged: true, animations: ['Idle', 'Walk', 'Wave'] } })

    const plain: ResolvedCloudRequest = { op: 'image_to_3d', provider: 'demo', image: { kind: 'provider', ref }, params: params({ model: 'demo-library' }) }
    expect(slugOf(await provider.submit(plain, ctx))).toBe(slugOf(await provider.submit(plain, ctx)))

    const multiview: ResolvedCloudRequest = { op: 'multiview_to_3d', provider: 'demo', views: { front: { kind: 'provider', ref }, back: { kind: 'provider', ref } }, params: params({ model: 'demo-library' }) }
    const mv = await provider.submit(multiview, ctx)
    expect(mv.op).toBe('multiview_to_3d')
    expect((await runToEnd(mv)).at(-1)?.status).toBe('succeeded')
  })

  it('cancels a running task but not a finished one', async () => {
    const handle = await provider.submit(text('a tree'), ctx)
    t.clock.advance(2000)
    expect((await provider.poll(handle, ctx)).status).toBe('running')
    expect(await provider.cancel(handle, ctx)).toBe('cancelled')
    expect(await provider.poll(handle, ctx)).toMatchObject({ status: 'cancelled', outputs: [] })
    t.clock.advance(60_000)
    expect((await provider.poll(handle, ctx)).status).toBe('cancelled')

    const finished = await provider.submit(text('a tree'), ctx)
    t.clock.advance(10_000)
    expect(await provider.cancel(finished, ctx)).toBe('too_late')
    expect((await provider.poll(finished, ctx)).status).toBe('succeeded')
  })

  it('rejects calls with an aborted signal', async () => {
    t.abort.abort()
    expect(toAppError(await provider.submit(text('a crate'), ctx).catch((e: unknown) => e)).kind).toBe('cancelled')
    expect(toAppError(await provider.poll({ provider: 'demo', op: 'text_to_3d', taskId: 'demo-x', region: null, expiresAt: null, data: {} }, ctx).catch((e: unknown) => e)).kind).toBe('cancelled')
  })

  it('reports an unreadable handle as lost', async () => {
    expect(await provider.poll({ provider: 'demo', op: 'text_to_3d', taskId: 'demo-old', region: null, expiresAt: null, data: {} }, ctx)).toMatchObject({ status: 'lost', lostReason: 'missed', error: null })
  })

  it('reports a missing or damaged library as an io failure', async () => {
    const empty = makeContext({ fetch: noFetch, key: null, resourcesDir: tempDir() })
    const missing = toAppError(await provider.submit(text('a crate'), empty.ctx).catch((e: unknown) => e))
    expect(missing.kind).toBe('io')
    expect(missing.messageZh).toBeTruthy()

    const damaged = makeLibrary()
    writeFileSync(path.join(damaged, 'demo', 'catalog.json'), '{ not json')
    expect(toAppError(await provider.submit(text('a crate'), makeContext({ fetch: noFetch, key: null, resourcesDir: damaged }).ctx).catch((e: unknown) => e)).kind).toBe('io')

    const noFile = makeLibrary()
    rmSync(path.join(noFile, 'demo', 'models', 'sword.glb'))
    expect(toAppError(await provider.submit(text('a sword'), makeContext({ fetch: noFetch, key: null, resourcesDir: noFile }).ctx).catch((e: unknown) => e)).kind).toBe('io')

    const evil = makeLibrary([{ ...ROWS[0]!, slug: '../../secret' }])
    expect(toAppError(await provider.submit(text('a crate'), makeContext({ fetch: noFetch, key: null, resourcesDir: evil }).ctx).catch((e: unknown) => e)).kind).toBe('io')
  })
})

describe('bundled demo library', () => {
  const resources = path.resolve('resources')
  const bundled = existsSync(path.join(resources, 'demo', 'catalog.json'))

  it.skipIf(!bundled)('has a model file for every catalog row', async () => {
    const real = makeContext({ fetch: noFetch, key: null, resourcesDir: resources })
    const catalog = JSON.parse(readFileSync(path.join(resources, 'demo', 'catalog.json'), 'utf8')) as { models: Array<{ slug: string; keywords: { en: string[] } }> }
    expect(catalog.models.length).toBeGreaterThan(0)
    for (const row of catalog.models) {
      expect(existsSync(path.join(resources, 'demo', 'models', `${row.slug}.glb`)), row.slug).toBe(true)
    }
    const quick = createDemoProvider({ durationMs: 1 })
    const first = catalog.models[0]!
    const handle = await quick.submit(text(`a ${first.keywords.en[0] ?? first.slug}`), real.ctx)
    real.clock.advance(5)
    const done = await quick.poll(handle, real.ctx)
    expect(done.status).toBe('succeeded')
    const files = await quick.collect(done, tempDir(), real.ctx)
    expect(files[0]).toMatchObject({ role: 'model', primary: true, format: 'glb' })
    expect(files[0]!.bytes).toBeGreaterThan(1000)
  })
})
