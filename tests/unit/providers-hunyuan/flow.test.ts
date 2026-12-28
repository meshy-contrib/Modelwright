import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import type { GenerationParams, ImageTo3dRequest, ResolvedImageInput, ResolvedModelInput, RigRequest, TaskHandle, TaskSnapshot, TextTo3dRequest } from '@shared/domain/provider'
import { createHunyuanProvider } from '@main/core/providers/model3d/hunyuan'
import type { ProviderContext } from '@main/core/providers/model3d/types'
import type { FetchLike } from '@main/net/types'
import { persisted } from '../providers-meshy/helpers'
import { cleanupTempDirs, makeContext, pngBytes, tempDir } from '../providers-tripo/helpers'
import type { TestContext } from '../providers-tripo/helpers'
import { CN, FakeHunyuan, GLOBAL } from './fake-hunyuan'

const hunyuan = createHunyuanProvider()

let fake: FakeHunyuan
/** On the China site. */
let cn: TestContext
/** Region not chosen: the first call finds it. */
let auto: TestContext
/** Where the pictures of a request lie. */
let inputs: string

function context(key: string | null, region: 'cn' | 'auto', fetch: FetchLike = fake.fetch): TestContext {
  const made = makeContext({ fetch, key: null, secrets: key === null ? {} : { hunyuan: key }, settings: { region } })
  made.clock.set(fake.now)
  made.ctx = { ...made.ctx, localInputRoots: [inputs] }
  return made
}

beforeEach(() => {
  fake = new FakeHunyuan()
  inputs = tempDir('m3d-hunyuan-in-')
  cn = context(fake.apiKey, 'cn')
  auto = context(fake.apiKey, 'auto')
})
afterAll(cleanupTempDirs)

function defaults(): GenerationParams {
  const descriptor = hunyuan.catalog().models.find((model) => model.id === 'hy-3d-3.1')
  if (descriptor === undefined) throw new Error('no model hy-3d-3.1')
  return structuredClone(descriptor.defaults)
}

const textRequest = (params: Partial<GenerationParams> = {}): TextTo3dRequest => ({ op: 'text_to_3d', provider: 'hunyuan', prompt: '一只小猫', negativePrompt: null, params: { ...defaults(), ...params } })

function imageRequest(params: Partial<GenerationParams> = {}): ImageTo3dRequest<ResolvedImageInput> {
  const bytes = pngBytes()
  const file = join(inputs, 'ref.png')
  writeFileSync(file, bytes)
  const image: ResolvedImageInput = { kind: 'provider', ref: { provider: 'hunyuan', kind: 'local', value: file, mime: 'image/png', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), expiresAt: null } }
  return { op: 'image_to_3d', provider: 'hunyuan', image, params: { ...defaults(), ...params } }
}

const rigRequest = (source: ResolvedModelInput): RigRequest<ResolvedModelInput> => ({ op: 'rig', provider: 'hunyuan', source, rigType: 'auto', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {} })

async function failure(promise: Promise<unknown>): Promise<AppFailure> {
  const thrown = await promise.then(
    () => null,
    (error: unknown) => error
  )
  expect(thrown).toBeInstanceOf(AppFailure)
  return thrown as AppFailure
}

async function finish(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot> {
  fake.set(handle.taskId, { status: 'completed' })
  return hunyuan.poll(persisted(handle), ctx)
}

/** A finished image job, to go on from. */
async function generated(): Promise<TaskHandle> {
  const handle = await hunyuan.submit(imageRequest(), cn.ctx)
  fake.set(handle.taskId, { status: 'completed' })
  return persisted(handle)
}

describe('a Hunyuan generation', () => {
  it('is created with the key, asked about with its model id, and ends with a GLB and an OBJ archive', async () => {
    const handle = persisted(await hunyuan.submit(textRequest({ targetFaces: 100_000 }), cn.ctx))
    expect(handle).toMatchObject({ provider: 'hunyuan', op: 'text_to_3d', region: 'cn' })
    // job ids and result links live for a day
    expect(handle.expiresAt).toBe(new Date(fake.now + 24 * 3600 * 1000).toISOString())

    const created = fake.requests[0]
    expect(created).toMatchObject({ region: 'cn', action: 'submit', url: `${CN}/api/3d/submit` })
    expect(created?.headers).toMatchObject({ authorization: `Bearer ${fake.apiKey}`, 'content-type': 'application/json' })
    expect(created?.body).toMatchObject({ model: 'hy-3d-3.1', generate_type: 'Normal', face_count: 100_000, prompt: '一只小猫' })

    const queued = await hunyuan.poll(handle, cn.ctx)
    expect(queued).toMatchObject({ status: 'queued', progressEstimated: true })
    expect(fake.requests[1]).toMatchObject({ action: 'query', url: `${CN}/api/3d/query`, body: { model: 'hy-3d-3.1', id: handle.taskId } })

    const done = await finish(queued.handle, cn.ctx)
    expect(done).toMatchObject({ status: 'succeeded', progress: 100, error: null })
    expect(done.outputs.map((output) => `${output.role}:${output.label}:${output.format}:${output.primary}`)).toEqual(['model:glb:glb:true', 'model_alt:obj:zip:false', 'thumbnail:null:png:false'])
  })

  it('sends a picture inside the request and keeps it out of the saved task', async () => {
    const handle = await hunyuan.submit(imageRequest({ texture: false, pbr: false }), cn.ctx)
    const body = fake.calls('submit')[0]?.body
    expect(String(body?.image_base64)).toMatch(/^iVBORw0KGgo/)
    expect(body).not.toHaveProperty('image_url')
    // a white model
    expect(body).toMatchObject({ generate_type: 'Geometry' })
    expect(JSON.stringify(handle)).not.toContain('iVBORw0KGgo')
  })

  it('sends every creation on the connection that is never replayed, and reads on the ordinary one', async () => {
    const plain: string[] = []
    const once: string[] = []
    const recording =
      (log: string[]): FetchLike =>
      async (input, init) => {
        const answer = await fake.fetch(input, init)
        const request = fake.requests.at(-1)
        log.push(`${request?.action} ${request?.model}`.trim())
        return answer
      }
    const ctx: ProviderContext = { ...cn.ctx, fetch: recording(plain), fetchOnce: recording(once) }
    const source = await hunyuan.submit(imageRequest(), ctx)
    fake.set(source.taskId, { status: 'completed' })
    await hunyuan.submit(rigRequest({ kind: 'task', handle: persisted(source) }), ctx)
    expect(once).toEqual(['submit hy-3d-3.1', 'submit hy-3d-rigging'])
    // the source is asked for a fresh link first
    expect(plain).toEqual(['query hy-3d-3.1'])
  })
})

describe('a Hunyuan rig', () => {
  it('starts from a finished task with a fresh link to its model, and comes back as FBX', async () => {
    const source = await generated()
    const handle = persisted(await hunyuan.submit(rigRequest({ kind: 'task', handle: source }), cn.ctx))
    const body = fake.calls('submit').at(-1)?.body as { model: string; file_3d: { type: string; url: string } }
    expect(body).toMatchObject({ model: 'hy-3d-rigging', file_3d: { type: 'glb' } })
    expect(body.file_3d.url).toContain('/model.glb?')
    expect(handle.data).toMatchObject({ kind: 'rig', model: 'hy-3d-rigging', inputTask: { taskId: source.taskId, model: 'hy-3d-3.1' } })
    // signed links are not kept
    expect(JSON.stringify(handle)).not.toContain('q-signature')
    const done = await finish(handle, cn.ctx)
    expect(done.outputs).toEqual([expect.objectContaining({ role: 'model', primary: true, format: 'fbx' })])
  })

  it('is not started from a task that has not finished', async () => {
    const running = persisted(await hunyuan.submit(textRequest(), cn.ctx))
    await failure(hunyuan.submit(rigRequest({ kind: 'task', handle: running }), cn.ctx))
    expect(fake.calls('submit')).toHaveLength(1)
  })
})

describe('the site of a Hunyuan key', () => {
  it('is found once with the free model list, and jobs are created there', async () => {
    const handle = await hunyuan.submit(textRequest(), auto.ctx)
    expect(fake.requests.map((request) => `${request.region} ${request.action}`)).toEqual(['cn models', 'cn submit'])
    expect(handle.region).toBe('cn')
    await hunyuan.submit(textRequest(), auto.ctx)
    await hunyuan.poll(handle, auto.ctx)
    expect(fake.calls('models')).toHaveLength(1)
  })

  it('is the international one when the China site refuses the key', async () => {
    const handle = await hunyuan.submit(textRequest(), context(fake.globalKey, 'auto').ctx)
    expect(fake.requests.map((request) => `${request.region} ${request.action}`)).toEqual(['cn models', 'global models', 'global submit'])
    expect(handle.region).toBe('global')
    expect(fake.requests[2]?.url).toBe(`${GLOBAL}/api/3d/submit`)
  })

  it('fails as `auth` without a key, or with one neither site takes, and nothing is created', async () => {
    expect((await failure(hunyuan.submit(textRequest(), context(null, 'auto').ctx))).error.kind).toBe('auth')
    expect(fake.requests).toHaveLength(0)
    expect((await failure(hunyuan.submit(textRequest(), context('sk-made-up', 'auto').ctx))).error.kind).toBe('auth')
    expect(fake.requests.map((request) => request.action)).toEqual(['models', 'models'])
    expect(fake.jobs.size).toBe(0)
  })
})

describe('a Hunyuan creation that goes wrong', () => {
  it('is sent once when the answer is a 503: the job may exist and may be charged', async () => {
    fake.forcedSubmits.push({ status: 503, body: null })
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'submit_indeterminate', retryable: false, provider: { httpStatus: 503 } })
    expect(fake.calls('submit')).toHaveLength(1)

    // created, and then answered 503
    const lostAnswer: FetchLike = async (input, init) => {
      const answer = await fake.fetch(input, init)
      return String(input).endsWith('/api/3d/submit') ? new Response(null, { status: 503 }) : answer
    }
    const ctx = context(fake.apiKey, 'cn', lostAnswer).ctx
    expect((await failure(hunyuan.submit(textRequest(), ctx))).error.kind).toBe('submit_indeterminate')
    expect(fake.jobs.size).toBe(1)
    expect(fake.calls('submit')).toHaveLength(2)
    // the service has no list of jobs to look the lost one up in
    expect(await hunyuan.reconcile!(textRequest(), new Date(fake.now).toISOString(), [], null, ctx)).toEqual({ result: 'unsupported' })
  })

  it('is a refusal that can be sent again when the service names a rate or concurrency limit', async () => {
    const refusal = (status: number, code: string): { status: number; body: unknown } => ({ status, body: { error: { code, type: 'invalid_request_error', message: 'refused', source: 'tokenhub', request_id: 'req-forced' } } })
    fake.forcedSubmits.push(refusal(503, '429005'), refusal(503, '429002'), { status: 429, body: null }, refusal(400, '400001'))
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'concurrency_limited', retryable: true })
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'rate_limited', retryable: true })
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'rate_limited', retryable: true })
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'invalid_input', retryable: false })
    expect(fake.jobs.size).toBe(0)
  })

  it('names the model that is not switched on in the console', async () => {
    fake.enabled.delete('hy-3d-3.1')
    expect((await failure(hunyuan.submit(textRequest(), cn.ctx))).error).toMatchObject({ kind: 'auth', retryable: false, provider: { code: '401006', httpStatus: 401 } })
    expect(fake.jobs.size).toBe(0)
  })

  it('sends nothing once the task was cancelled', async () => {
    auto.abort.abort()
    await expect(hunyuan.submit(textRequest(), auto.ctx)).rejects.toBeDefined()
    expect(fake.requests).toHaveLength(0)
  })
})

describe('a Hunyuan job that does not finish', () => {
  it('comes back as a failed task with the reason, and is not charged', async () => {
    const handle = await hunyuan.submit(textRequest(), cn.ctx)
    fake.set(handle.taskId, { status: 'failed', errorCode: 'FailedOperation.ContentAudit', errorMessage: '输入图片未通过内容安全审核' })
    expect(await hunyuan.poll(handle, cn.ctx)).toMatchObject({ status: 'failed', outputs: [], creditsUsed: 0, error: { kind: 'content_policy', retryable: false } })
    fake.set(handle.taskId, { errorCode: 'InternalError', errorMessage: '内部错误。' })
    expect((await hunyuan.poll(handle, cn.ctx)).error).toMatchObject({ kind: 'provider', retryable: true })
  })

  it('counts as lost after five answers that no longer know it', async () => {
    let handle = persisted(await hunyuan.submit(textRequest(), cn.ctx))
    fake.jobs.clear()
    for (let strikes = 1; strikes <= 4; strikes++) {
      const snapshot = await hunyuan.poll(handle, cn.ctx)
      expect(snapshot).toMatchObject({ status: 'running', lostReason: null, error: null })
      expect(snapshot.handle.data).toMatchObject({ strikes })
      handle = persisted(snapshot.handle)
    }
    expect(await hunyuan.poll(handle, cn.ctx)).toMatchObject({ status: 'lost', lostReason: 'missed', error: null, outputs: [] })
  })
})

describe('the files of a Hunyuan job', () => {
  it('are the GLB and the unpacked OBJ, with a record that holds no link and no key', async () => {
    const snapshot = await finish(await generated(), cn.ctx)
    const dir = tempDir('m3d-hunyuan-')
    const files = await hunyuan.collect(snapshot, dir, cn.ctx)

    expect(files.filter((file) => file.primary)).toEqual([expect.objectContaining({ role: 'model', format: 'glb' })])
    const unpacked = files.filter((file) => file.path.includes('model_obj'))
    expect(unpacked.map((file) => `${file.role}:${basename(file.path)}:${file.format}`).sort()).toEqual(['model_alt:model.obj:obj', 'other:material.mtl:mtl', 'texture:texture.png:png'])
    for (const file of files) {
      expect(existsSync(file.path)).toBe(true)
      expect(file.path.startsWith(dir)).toBe(true)
    }
    // the archive itself is not kept
    expect(files.some((file) => file.format === 'zip')).toBe(false)
    expect(existsSync(join(dir, 'model_obj.zip'))).toBe(false)

    // the object store gets no header of ours
    for (const request of fake.calls('file')) expect(request.headers).not.toHaveProperty('authorization')
    const record = readFileSync(join(dir, 'task.json'), 'utf8')
    expect(JSON.parse(record)).toMatchObject({ provider: 'hunyuan', op: 'image_to_3d', region: 'cn', taskType: 'hy-3d-3.1', status: 'succeeded' })
    expect(record).not.toContain('https://')
    expect(record).not.toContain('q-signature')
    expect(record).not.toContain(fake.apiKey)
    expect(record).not.toContain('iVBORw0KGgo')
  })
})
