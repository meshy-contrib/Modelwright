import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import type { TransferProgress } from '@main/net/types'
import { extractZip } from '@main/core/providers/model3d/shared/files'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { CDN_HOST, FakeTripo } from './fake-tripo'
import { cleanupTempDirs, fbxBytes, glbBytes, makeContext, pngBytes, tempDir, tripoHandle, zipBytes } from './helpers'
import type { TestContext } from './helpers'

const provider = createTripoProvider()
let fake: FakeTripo
let t: TestContext

beforeEach(() => {
  fake = new FakeTripo()
  t = makeContext({ fetch: fake.fetch })
})
afterEach(cleanupTempDirs)

async function succeeded(type: string, op: TaskHandle['op'], files: Record<string, Uint8Array>, outputKeys: Record<string, string | string[]>, data: TaskHandle['data'] = {}): Promise<TaskSnapshot> {
  const task = fake.addTask({ type, input: { prompt: 'a barrel', model: 'v3.1-20260211', model_seed: 7 } })
  fake.succeed(task.task_id, files, outputKeys)
  const snapshot = await provider.poll(tripoHandle(op, task.task_id, { taskType: type, startedAt: t.clock.now(), ...data }), t.ctx)
  expect(snapshot.status).toBe('succeeded')
  return snapshot
}

describe('tripo collect', () => {
  it('reads the task again and downloads every output', async () => {
    const snapshot = await succeeded('image_to_model', 'image_to_3d', { 'model.glb': glbBytes('m'), 'preview.png': pngBytes() }, { model_url: 'model.glb', rendered_image_url: 'preview.png' })
    const staleUrl = snapshot.outputs[0]?.url
    const dest = tempDir()
    const progress: TransferProgress[] = []
    const files = await provider.collect(snapshot, dest, t.ctx, (p) => progress.push(p))

    expect(fake.calls('GET', `/tasks/${snapshot.handle.taskId}`)).toHaveLength(1)
    const cdn = fake.requests.filter((r) => r.host === CDN_HOST)
    expect(cdn).toHaveLength(2)
    expect(cdn[0]?.url).not.toBe(staleUrl)

    expect(files.map((f) => [f.role, f.primary, f.format, path.basename(f.path)])).toEqual([
      ['model', true, 'glb', 'model.glb'],
      ['thumbnail', false, 'png', 'thumbnail_rendered_image.png']
    ])
    expect(files.filter((f) => f.primary)).toHaveLength(1)
    expect(readFileSync(files[0]!.path)).toEqual(Buffer.from(glbBytes('m')))
    expect(files[0]!.bytes).toBe(glbBytes('m').length)
    expect(files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(progress.at(-1)).toEqual({ done: glbBytes('m').length + pngBytes().length, total: glbBytes('m').length + pngBytes().length })
  })

  it('fetches new signed URLs after a CDN 403', async () => {
    const snapshot = await succeeded('image_to_model', 'image_to_3d', { 'model.glb': glbBytes() }, { model_url: 'model.glb' })
    fake.cdnQueue.push(403)
    const files = await provider.collect(snapshot, tempDir(), t.ctx)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ role: 'model', primary: true, format: 'glb' })
    // before the download, and after the 403
    expect(fake.calls('GET', `/tasks/${snapshot.handle.taskId}`)).toHaveLength(2)
    const cdn = fake.requests.filter((r) => r.host === CDN_HOST)
    expect(cdn).toHaveLength(2)
    expect(cdn[0]?.query.get('sig')).not.toBe(cdn[1]?.query.get('sig'))
  })

  it('downloads a task whose snapshot URLs have expired', async () => {
    const snapshot = await succeeded('image_to_model', 'image_to_3d', { 'model.glb': glbBytes() }, { model_url: 'model.glb' })
    const stale = await fake.fetch(snapshot.outputs[0]!.url)
    await provider.poll(snapshot.handle, t.ctx)
    expect((await fake.fetch(snapshot.outputs[0]!.url)).status).toBe(403)
    expect(stale.status).toBe(200)
    expect((await provider.collect(snapshot, tempDir(), t.ctx))[0]?.format).toBe('glb')
  })

  it('falls back to the snapshot URLs when the task read fails', async () => {
    const snapshot = await succeeded('image_to_model', 'image_to_3d', { 'model.glb': glbBytes() }, { model_url: 'model.glb' })
    const inner = fake.fetch
    let failReads = 3
    t = makeContext({
      fetch: async (input, init) => {
        if (String(input).includes('/tasks/') && (init?.method ?? 'GET') === 'GET' && failReads-- > 0) {
          throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
        }
        return inner(input, init)
      }
    })
    const files = await provider.collect(snapshot, tempDir(), t.ctx)
    expect(files[0]).toMatchObject({ role: 'model', primary: true })
    expect(t.log.some((l) => l.level === 'warn')).toBe(true)
    expect(JSON.stringify(t.log)).not.toContain('sig=')
  })

  it('trusts magic bytes over the file extension', async () => {
    const wrong = await succeeded('convert_model', 'convert', { 'out.glb': fbxBytes() }, { model_url: 'out.glb' })
    const renamed = (await provider.collect(wrong, tempDir(), t.ctx))[0]
    expect(renamed).toMatchObject({ role: 'model', format: 'fbx', primary: true })
    expect(path.basename(renamed!.path)).toBe('model.fbx')
    const none = await succeeded('convert_model', 'convert', { download: glbBytes() }, { model_url: 'download' })
    const file = (await provider.collect(none, tempDir(), t.ctx))[0]
    expect(file).toMatchObject({ format: 'glb', primary: true })
    expect(path.basename(file!.path)).toBe('model.glb')
  })

  it('extracts a ZIP and marks its model as primary', async () => {
    const zip = zipBytes({ 'export/chest.obj': Buffer.from('v 0 0 0\n'), 'export/chest.mtl': Buffer.from('newmtl a\n'), 'export/textures/chest_basecolor.png': pngBytes() })
    const snapshot = await succeeded('convert_model', 'convert', { 'chest.zip': zip }, { model_url: 'chest.zip' })
    const dest = tempDir()
    const files = await provider.collect(snapshot, dest, t.ctx)
    expect(files.map((f) => [f.role, f.primary, f.format, path.relative(dest, f.path).replace(/\\/g, '/')])).toEqual([
      ['model', true, 'obj', 'export/chest.obj'],
      ['other', false, 'mtl', 'export/chest.mtl'],
      ['texture', false, 'png', 'export/textures/chest_basecolor.png']
    ])
    expect(readFileSync(files[0]!.path, 'utf8')).toBe('v 0 0 0\n')
    expect(existsSync(path.join(dest, 'model.zip'))).toBe(false)
  })

  it('fails when an archive holds no model', async () => {
    const zip = zipBytes({ 'export/chest_basecolor.png': pngBytes() })
    const snapshot = await succeeded('convert_model', 'convert', { 'chest.zip': zip }, { model_url: 'chest.zip' })
    await expect(provider.collect(snapshot, tempDir(), t.ctx)).rejects.toMatchObject({ error: { kind: 'provider', messageZh: expect.stringContaining('主模型'), retryable: false } })
  })

  it('tells a failed write from a damaged archive', async () => {
    const dir = tempDir()
    const zip = path.join(dir, 'chest.zip')
    const blocked = path.join(dir, 'blocked')
    writeFileSync(zip, zipBytes({ 'chest.obj': Buffer.from('v 0 0 0\n') }))
    writeFileSync(blocked, '')
    await expect(extractZip(zip, blocked, { log: t.ctx.log })).rejects.toMatchObject({ error: { kind: 'io', details: { code: 'EEXIST' } } })
    writeFileSync(zip, 'cut off')
    await expect(extractZip(zip, path.join(dir, 'out'), { log: t.ctx.log })).rejects.toMatchObject({ error: { kind: 'io', messageZh: expect.stringContaining('解压') } })
  })

  it('keeps a USDZ file whole', async () => {
    const usdz = zipBytes({ 'scene.usdc': Buffer.from('x') })
    const snapshot = await succeeded('convert_model', 'convert', { 'out.usdz': usdz }, { model_url: 'out.usdz' })
    const files = await provider.collect(snapshot, tempDir(), t.ctx)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ format: 'usdz', primary: true })
  })

  it('collects every clip of a multi-animation task', async () => {
    const snapshot = await succeeded('animate_retarget', 'animate', { 'idle.fbx': fbxBytes(), 'walk.fbx': fbxBytes() }, { model_urls: ['idle.fbx', 'walk.fbx'] }, { animations: ['preset:idle', 'preset:walk'] })
    const files = await provider.collect(snapshot, tempDir(), t.ctx)
    expect(files.map((f) => [f.role, f.primary, f.label, path.basename(f.path)])).toEqual([
      ['animation', true, 'preset:idle', 'model.fbx'],
      ['animation', false, 'preset:walk', 'animation_preset_walk.fbx']
    ])
  })

  it('writes task.json without signed URLs', async () => {
    const snapshot = await succeeded('image_to_model', 'image_to_3d', { 'model.glb': glbBytes(), 'preview.png': pngBytes() }, { model_url: 'model.glb', rendered_image_url: 'preview.png' })
    const dest = tempDir()
    const files = await provider.collect(snapshot, dest, t.ctx)
    expect(files.map((f) => path.basename(f.path))).not.toContain('task.json')
    expect(readdirSync(dest).sort()).toEqual(['model.glb', 'task.json', 'thumbnail_rendered_image.png'])
    const text = readFileSync(path.join(dest, 'task.json'), 'utf8')
    const record = JSON.parse(text) as Record<string, unknown>
    expect(record).toMatchObject({
      provider: 'tripo',
      op: 'image_to_3d',
      taskId: snapshot.handle.taskId,
      region: 'cn',
      taskType: 'image_to_model',
      status: 'succeeded',
      creditsUsed: 30,
      input: { prompt: 'a barrel', model: 'v3.1-20260211', model_seed: 7 }
    })
    expect(record['files']).toEqual([
      expect.objectContaining({ role: 'model', primary: true, file: 'model.glb', format: 'glb' }),
      expect.objectContaining({ role: 'thumbnail', primary: false, file: 'thumbnail_rendered_image.png' })
    ])
    expect(text).not.toMatch(/https?:\/\//)
    expect(text).not.toContain('tsk_')
  })

  it('strips query strings from the URLs in task.json', async () => {
    const task = fake.addTask({ type: 'image_to_model', input: { input: 'https://user-bucket.example.com/ref.png?X-Amz-Signature=abc123&Expires=9', model: 'v3.1-20260211', nested: { url: 'https://x.example.com/a.png?token=s3cr3t' } } })
    fake.succeed(task.task_id, { 'model.glb': glbBytes() }, { model_url: 'model.glb' })
    const snapshot = await provider.poll(tripoHandle('image_to_3d', task.task_id), t.ctx)
    const dest = tempDir()
    await provider.collect(snapshot, dest, t.ctx)
    const text = readFileSync(path.join(dest, 'task.json'), 'utf8')
    expect(text).toContain('https://user-bucket.example.com/ref.png')
    expect(text).not.toContain('abc123')
    expect(text).not.toContain('s3cr3t')
    expect(text).not.toContain('?')
  })
})
