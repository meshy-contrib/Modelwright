import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toAppError } from '@shared/common'
import type { TaskHandle } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import type { FetchLike } from '@main/net/types'
import { FakeTripo, GLOBAL_HOST } from './fake-tripo'
import { cleanupTempDirs, glbBytes, makeContext, tripoHandle } from './helpers'
import type { TestContext } from './helpers'

const provider = createTripoProvider()
let fake: FakeTripo
let t: TestContext

beforeEach(() => {
  fake = new FakeTripo()
  t = makeContext({ fetch: fake.fetch })
})
afterEach(cleanupTempDirs)

function handleFor(taskId: string, op: TaskHandle['op'] = 'image_to_3d', data: TaskHandle['data'] = {}, region = 'cn'): TaskHandle {
  return tripoHandle(op, taskId, { taskType: 'image_to_model', startedAt: t.clock.now(), keyFp: 'x', typicalSec: 120, ...data }, region)
}

describe('tripo poll', () => {
  it('polls with a single POST /tasks/list', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'running', progress: 42 })
    const snapshot = await provider.poll(handleFor(task.task_id), t.ctx)
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /tasks/list'])
    expect(fake.requests[0]?.json).toEqual({ task_ids: [task.task_id] })
    expect(fake.creations()).toHaveLength(0)
    expect(snapshot).toMatchObject({ status: 'running', progress: 42, progressEstimated: false, needsAdvance: false, lostReason: null, error: null, outputs: [], stage: null })
  })

  it.each(['map', 'array', 'bare'] as const)('accepts the "%s" response shape', async (shape) => {
    fake.listShape = shape
    const a = fake.addTask({ type: 'image_to_model', status: 'running', progress: 10 })
    const b = fake.addTask({ type: 'image_to_model', status: 'queued' })
    const [sa, sb, sc] = await provider.pollMany!([handleFor(a.task_id), handleFor(b.task_id), handleFor('00000000-0000-0000-0000-00000000dead')], t.ctx)
    expect(sa).toMatchObject({ status: 'running', progress: 10 })
    expect(sb).toMatchObject({ status: 'queued', progress: 0 })
    expect(sc?.status).toBe('queued')
    expect(sc?.handle.data).toMatchObject({ strikes: 1 })
  })

  it('maps the task states', async () => {
    const queued = fake.addTask({ type: 'image_to_model', status: 'queued' })
    const failed = fake.addTask({ type: 'image_to_model', status: 'failed', error_code: 9999, error_message: 'mesh exploded' })
    const moderated = fake.addTask({ type: 'image_to_model', status: 'failed', error_code: 2008 })
    const banned = fake.addTask({ type: 'image_to_model', status: 'banned' })
    const expired = fake.addTask({ type: 'image_to_model', status: 'failed', error_code: 2018 })
    const cancelled = fake.addTask({ type: 'image_to_model', status: 'cancelled' })
    const s = await provider.pollMany!([queued, failed, moderated, banned, expired, cancelled].map((x) => handleFor(x.task_id)), t.ctx)

    expect(s[0]).toMatchObject({ status: 'queued', error: null })
    expect(s[1]).toMatchObject({ status: 'failed', error: { kind: 'provider', retryable: false, provider: { provider: 'tripo', code: '9999', message: 'mesh exploded' } } })
    expect(s[1]?.error?.message).toContain('mesh exploded')
    expect(s[2]).toMatchObject({ status: 'failed', error: { kind: 'content_policy', retryable: false } })
    expect(s[3]).toMatchObject({ status: 'failed', error: { kind: 'content_policy' } })
    // 2018 as a task error = timed out in the queue
    expect(s[4]).toMatchObject({ status: 'failed', error: { kind: 'expired', retryable: true } })
    expect(s[5]).toMatchObject({ status: 'cancelled', error: null })
    for (const snapshot of s) if (snapshot.error) expect(snapshot.error.messageZh).toBeTruthy()
    // a deleted, billed task may come back as failed or expired
    for (const snapshot of [s[1], s[2], s[3], s[4]]) {
      expect(snapshot?.error?.messageZh, snapshot?.error?.kind).toContain('扣费情况请以 Tripo 控制台为准。')
      expect(snapshot?.error?.messageZh, snapshot?.error?.kind).not.toContain('未扣积分')
      expect(snapshot?.error?.message, snapshot?.error?.kind).toContain('Check the Tripo console for charges')
      expect(snapshot?.error?.message, snapshot?.error?.kind).not.toContain('no credits were charged')
    }
  })

  it('lists the outputs of a succeeded task with one primary', async () => {
    const task = fake.addTask({ type: 'text_to_model' })
    fake.succeed(task.task_id, { 'model.glb': glbBytes() }, { model_url: 'model.glb', rendered_image_url: 'preview.webp', generated_image_url: 'ref.png' }, { credits_consumed: 30.5 })
    const s = await provider.poll(handleFor(task.task_id, 'text_to_3d'), t.ctx)
    expect(s).toMatchObject({ status: 'succeeded', progress: 100, creditsUsed: 30.5, nextPollMs: null })
    expect(s.outputs.map((o) => [o.role, o.primary, o.format, o.label])).toEqual([
      ['model', true, 'glb', null],
      ['thumbnail', false, 'webp', 'rendered_image'],
      ['preview', false, 'png', 'generated_image']
    ])
    expect(s.outputs.every((o) => o.url.startsWith(`https://`))).toBe(true)
  })

  it('takes the output format from the URL', async () => {
    const quad = fake.addTask({ type: 'image_to_model' })
    fake.succeed(quad.task_id, {}, { model_url: 'model.glb' })
    const triangles = fake.addTask({ type: 'image_to_model' })
    fake.succeed(triangles.task_id, {}, { model_url: 'model.fbx' })
    const [a, b] = await provider.pollMany!([handleFor(quad.task_id, 'image_to_3d', { quad: true }), handleFor(triangles.task_id)], t.ctx)
    expect(a?.outputs[0]).toMatchObject({ role: 'model', primary: true, format: 'glb' })
    expect(b?.outputs[0]).toMatchObject({ role: 'model', primary: true, format: 'fbx' })
  })

  it('merges legacy model keys and labels animation files', async () => {
    const legacy = fake.addTask({ type: 'image_to_model' })
    fake.succeed(legacy.task_id, {}, { pbr_model_url: 'pbr.glb', base_model_url: 'base.glb' })
    const folded = await provider.poll(handleFor(legacy.task_id), t.ctx)
    expect(folded.outputs.map((o) => [o.role, o.primary])).toEqual([
      ['model', true],
      ['base_model', false]
    ])

    const retarget = fake.addTask({ type: 'animate_retarget' })
    fake.succeed(retarget.task_id, {}, { model_urls: ['a.fbx', 'b.fbx'] })
    const anim = await provider.poll(handleFor(retarget.task_id, 'animate', { animations: ['preset:idle', 'preset:walk'] }), t.ctx)
    expect(anim.outputs.map((o) => [o.role, o.primary, o.label, o.format])).toEqual([
      ['animation', true, 'preset:idle', 'fbx'],
      ['animation', false, 'preset:walk', 'fbx']
    ])

    const rig = fake.addTask({ type: 'animate_rig' })
    fake.succeed(rig.task_id, {}, { model_url: 'rigged.fbx' })
    const rigged = await provider.poll(handleFor(rig.task_id, 'rig', { stage: 'rig', rigType: 'biped', rigModel: 'v2.5-20260210' }), t.ctx)
    expect(rigged.outputs[0]).toMatchObject({ role: 'rig', primary: true, format: 'fbx' })
    expect(rigged).toMatchObject({ stage: 'rig', info: { rigType: 'biped', rigModel: 'v2.5-20260210' } })
  })

  it('reports the answer of the rig pre-check', async () => {
    const poll = async (output: Record<string, unknown>) => {
      const check = fake.addTask({ type: 'animate_prerigcheck', status: 'success' })
      Object.assign(check, { output })
      return provider.poll(handleFor(check.task_id, 'rig', { stage: 'rig_check' }), t.ctx)
    }
    expect(await poll({ riggable: false })).toMatchObject({ status: 'failed', info: { riggable: false, rigType: null } })
    const passed = await poll({ riggable: true, rig_type: 'quadruped' })
    expect(passed).toMatchObject({ needsAdvance: true, info: { riggable: true, rigType: 'quadruped' } })
    expect(provider.creditsAhead!(passed.handle, { op: 'rig', provider: 'tripo', source: { kind: 'previous' }, rigType: 'auto', skeleton: 'mixamo', outFormat: 'fbx', heightMeters: null, model: null, extra: {} })).toBe(25)
  })

  it('tolerates fields of unexpected types', async () => {
    const odd = fake.addTask({ type: 'image_to_model', status: 'running' })
    Object.assign(odd, { progress: '42', credits_consumed: '30.50', queuing_num: 'three', completed_at: { weird: true } })
    const broken = fake.addTask({ type: 'image_to_model' })
    Object.assign(broken, { status: 404, input: 'not an object' })
    const failed = fake.addTask({ type: 'image_to_model', status: 'failed' })
    Object.assign(failed, { error_code: '2008', error_message: 12345 })
    const [a, b, c] = await provider.pollMany!([odd, broken, failed].map((x) => handleFor(x.task_id)), t.ctx)
    expect(a).toMatchObject({ status: 'running', progress: 42, creditsUsed: 30.5, queuePosition: null })
    expect(b?.status).toBe('queued')
    expect(b?.handle.data).toMatchObject({ strikes: 1 })
    expect(c).toMatchObject({ status: 'failed', error: { kind: 'content_policy' } })
  })

  it('estimates progress when the server sends none', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'running', created_at: new Date(t.clock.now() - 60_000).toISOString() })
    const s = await provider.poll(handleFor(task.task_id, 'image_to_3d', { typicalSec: 120 }), t.ctx)
    expect(s.progressEstimated).toBe(true)
    // 95 · (1 − e^(−60 s / 60 s)) ≈ 60
    expect(s.progress).toBe(60)
    const unknown = await provider.poll(handleFor(task.task_id, 'image_to_3d', { typicalSec: null }), t.ctx)
    expect(unknown).toMatchObject({ progress: null, progressEstimated: false })
  })

  it('lengthens the poll interval with the task age', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'running', progress: 5 })
    const handle = handleFor(task.task_id)
    expect((await provider.poll(handle, t.ctx)).nextPollMs).toBe(2000)
    t.clock.advance(90_000)
    expect((await provider.poll(handle, t.ctx)).nextPollMs).toBe(3000)
    t.clock.advance(600_000)
    expect((await provider.poll(handle, t.ctx)).nextPollMs).toBe(5000)
  })

  it('reports a missing task as lost after five polls', async () => {
    let handle = handleFor('00000000-0000-0000-0000-0000000000aa')
    for (let i = 1; i <= 4; i++) {
      const s = await provider.poll(handle, t.ctx)
      expect(s.status, `poll ${i}`).toBe('queued')
      expect(s.lostReason).toBeNull()
      expect(s.handle.data['strikes']).toBe(i)
      handle = s.handle
    }
    const lost = await provider.poll(handle, t.ctx)
    expect(lost).toMatchObject({ status: 'lost', lostReason: 'missed', error: null, outputs: [] })
    expect(lost.handle.taskId).toBe(handle.taskId)
    expect(fake.creations()).toHaveLength(0)
  })

  it('resets the miss count when the task is seen again', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'running', progress: 50 })
    let handle = handleFor(task.task_id)
    fake.tasks.delete(task.task_id)
    for (let i = 0; i < 3; i++) handle = (await provider.poll(handle, t.ctx)).handle
    expect(handle.data['strikes']).toBe(3)
    fake.tasks.set(task.task_id, task)
    const seen = await provider.poll(handle, t.ctx)
    expect(seen).toMatchObject({ status: 'running', progress: 50 })
    expect(seen.handle.data['strikes']).toBe(0)
    fake.tasks.delete(task.task_id)
    expect((await provider.poll(seen.handle, t.ctx)).status).toBe('running')
  })

  it('reports an unknown state as lost after five polls', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'unknown' })
    let handle = handleFor(task.task_id)
    let last = await provider.poll(handle, t.ctx)
    for (let i = 0; i < 4; i++) {
      expect(last.status).not.toBe('failed')
      expect(last.status).not.toBe('lost')
      handle = last.handle
      last = await provider.poll(handle, t.ctx)
    }
    expect(last).toMatchObject({ status: 'lost', lostReason: 'unknown' })
    task.status = 'something_new'
    expect((await provider.poll(handleFor(task.task_id), t.ctx)).handle.data).toMatchObject({ strikes: 1 })
  })

  it('counts a "task not found" answer as a miss', async () => {
    fake.listQueue.push({ status: 404, code: 2001, message: 'Task not found' })
    const s = await provider.poll(handleFor('00000000-0000-0000-0000-0000000000bb'), t.ctx)
    expect(s.status).toBe('queued')
    expect(s.handle.data['strikes']).toBe(1)
  })

  it('throws network and server failures as retryable errors', async () => {
    fake.listQueue.push({ status: 500, code: 1000, message: 'boom' })
    const task = fake.addTask({ type: 'image_to_model', status: 'running' })
    const server = toAppError(await provider.poll(handleFor(task.task_id), t.ctx).catch((e: unknown) => e))
    expect(server).toMatchObject({ kind: 'provider', retryable: true })
    expect(fake.calls('POST', '/tasks/list')).toHaveLength(1)

    fake.unreachable.cn = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
    const net = toAppError(await provider.poll(handleFor(task.task_id), t.ctx).catch((e: unknown) => e))
    expect(net).toMatchObject({ kind: 'network', retryable: true })

    delete fake.unreachable.cn
    fake.keys.cn = 'tsk_other'
    const auth = toAppError(await provider.poll(handleFor(task.task_id), t.ctx).catch((e: unknown) => e))
    expect(auth).toMatchObject({ kind: 'auth', retryable: false })
  })

  function listAnswers(body: unknown, contentType = 'application/json'): FetchLike {
    return async (input, init) => {
      if (init?.method === 'POST' && String(input).endsWith('/tasks/list')) {
        await fake.fetch(input, init)
        return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': contentType } })
      }
      return fake.fetch(input, init)
    }
  }

  it('reads tasks one by one when the batch shape is unknown', async () => {
    const running = fake.addTask({ type: 'image_to_model', status: 'running', progress: 55 })
    const done = fake.addTask({ type: 'image_to_model' })
    fake.succeed(done.task_id, { 'model.glb': glbBytes() }, { model_url: 'model.glb' })
    const gone = '00000000-0000-0000-0000-00000000dead'
    t = makeContext({ fetch: listAnswers({ code: 0, data: { items: [{ id: running.task_id }], total: 2 } }) })
    const [a, b, c] = await provider.pollMany!([handleFor(running.task_id), handleFor(done.task_id), handleFor(gone)], t.ctx)
    expect(a).toMatchObject({ status: 'running', progress: 55 })
    expect(b).toMatchObject({ status: 'succeeded' })
    expect(b?.outputs).toHaveLength(1)
    expect(c?.handle.data).toMatchObject({ strikes: 1 })
    expect(fake.calls('GET').map((r) => r.path).sort()).toEqual([`/tasks/${running.task_id}`, `/tasks/${done.task_id}`, `/tasks/${gone}`].sort())
    expect(fake.creations()).toHaveLength(0)
    expect(t.log.some((line) => line.level === 'warn' && line.message.includes('unknown shape'))).toBe(true)
  })

  it('reports a task as lost after five unreadable answers', async () => {
    const id = '11111111-2222-3333-4444-555555555555'
    const weird: FetchLike = async (input, init) => {
      await fake.fetch(input, init)
      return new Response(JSON.stringify({ code: 0, data: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    t = makeContext({ fetch: weird })
    let handle = handleFor(id)
    for (let i = 1; i <= 5; i++) {
      const snapshot = await provider.poll(handle, t.ctx)
      handle = snapshot.handle
      expect(snapshot.handle.data).toMatchObject({ strikes: i })
      expect(snapshot.status).toBe(i < 5 ? 'queued' : 'lost')
      expect(snapshot.error).toBeNull()
    }
  })

  it('counts list entries that are not tasks as missed', async () => {
    const real = fake.addTask({ type: 'image_to_model', status: 'running', progress: 7 })
    const listedNull = '22222222-2222-3333-4444-555555555555'
    t = makeContext({ fetch: listAnswers({ code: 0, data: { tasks: { [real.task_id]: { status: 'running', progress: 7 }, [listedNull]: null, stray: 'x' }, missed: null } }) })
    const [a, b] = await provider.pollMany!([handleFor(real.task_id), handleFor(listedNull)], t.ctx)
    expect(a).toMatchObject({ status: 'running', progress: 7 })
    expect(b?.handle.data).toMatchObject({ strikes: 1 })
    expect(fake.calls('GET')).toHaveLength(0)
  })

  it('throws a retryable error for an HTML answer', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'running', progress: 10 })
    t = makeContext({ fetch: listAnswers('<html><body>Please sign in to the network</body></html>', 'text/html') })
    const error = toAppError(await provider.poll(handleFor(task.task_id), t.ctx).catch((e: unknown) => e))
    expect(error).toMatchObject({ kind: 'provider', retryable: true, provider: { httpStatus: 200, code: null } })
    expect(error.messageZh).toContain('不是 Tripo 的响应')
  })

  it('fails a succeeded task without a model file', async () => {
    const task = fake.addTask({ type: 'image_to_model', status: 'success', progress: 100, credits_consumed: 30, output: { result: { glb: 'https://cdn.example.com/x.glb' }, rendered_image: 'https://cdn.example.com/x.webp' } })
    const snapshot = await provider.poll(handleFor(task.task_id), t.ctx)
    expect(snapshot).toMatchObject({ status: 'failed', creditsUsed: 30, outputs: [], nextPollMs: null, error: { kind: 'provider', retryable: false } })
    expect(snapshot.error?.details).toMatchObject({ taskId: task.task_id, outputKeys: ['result', 'rendered_image'] })
    expect(snapshot.handle.taskId).toBe(task.task_id)
  })

  it('stops when ctx.signal is aborted', async () => {
    t.abort.abort()
    const error = toAppError(await provider.poll(handleFor('x'), t.ctx).catch((e: unknown) => e))
    expect(error.kind).toBe('cancelled')
    expect(fake.requests).toHaveLength(0)
  })
})

describe('tripo pollMany', () => {
  it('keeps the input order in one call', async () => {
    const tasks = Array.from({ length: 100 }, (_, i) => fake.addTask({ type: 'image_to_model', status: 'running', progress: i }))
    const snapshots = await provider.pollMany!(tasks.map((task) => handleFor(task.task_id)), t.ctx)
    expect(snapshots.map((s) => s.progress)).toEqual(tasks.map((_, i) => i))
    expect(fake.calls('POST', '/tasks/list')).toHaveLength(1)
  })

  it('polls a region with its own key', async () => {
    fake.keys.global = 'tsk_global_key'
    const both = makeContext({ fetch: fake.fetch, secrets: { tripo_global: 'tsk_global_key' } })
    const global = fake.addTask({ type: 'image_to_model', status: 'running', progress: 2, region: 'global' })
    const snapshots = await provider.pollMany!([handleFor(global.task_id, 'image_to_3d', {}, 'global')], both.ctx)
    expect(snapshots.map((s) => s.progress)).toEqual([2])
    expect(fake.calls('POST', '/tasks/list').map((c) => c.host)).toEqual([GLOBAL_HOST])
  })
})
