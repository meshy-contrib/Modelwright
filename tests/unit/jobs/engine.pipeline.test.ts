import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { JobEvent, JobStatus } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import { isGenerateRequest } from '@shared/domain/provider'
import { ipcSchemas } from '@shared/ipc/schemas'
import { EVENT_WINDOW_MS } from '@main/core/jobs/events'
import { readRigCheck } from '@main/core/providers/model3d/shared/rigCheck'
import { minimalGlb } from './helpers/model-bytes'
import { ANIMATE, CONVERT_FBX, DELIVERY_OPTIONS, PRESET, PROJECT, RIG, TEXTURE, World, generate, oneClick } from './helpers/world'

let world: World

beforeEach(() => {
  world = new World()
})

afterEach(() => {
  const errors = world.errorLogs()
  world.dispose()
  expect(errors).toEqual([])
})

describe('one-click job', () => {
  it('runs every step from upload to delivery', async () => {
    const image = world.library.addImage('chair')
    const run = await world.boot()
    const created = await run.engine.create(oneClick({ input: { mode: 'image', imageId: image.id } }))

    // the scheduler may have started it already
    expect(run.events[0]).toMatchObject({ type: 'job', job: { id: created.id, status: 'queued', currentStep: 0 } })
    expect(['queued', 'running']).toContain(created.status)
    expect(created.steps.map((s) => s.kind)).toEqual(['upload', 'generate', 'download', 'postprocess', 'thumbnail', 'deliver'])
    expect(created.thumbnailUrl).toBe(image.url)
    expect(created.cost.estimate?.amount).toBe(30)

    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    expect(job.steps.map((s) => s.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'succeeded', 'succeeded', 'succeeded'])
    expect(job.progress).toBe(100)
    expect(job.currentStep).toBeNull()
    expect(job.stopMode).toBe('none')
    expect(job.finishedAt).not.toBeNull()

    expect(world.cloud.sent()).toHaveLength(1)
    expect(world.cloud.prepareCalls).toEqual([{ sha256: image.sha256, purpose: 'image' }])
    const sent = world.cloud.sent()[0]?.request
    expect(sent?.op).toBe('image_to_3d')
    expect(sent?.op === 'image_to_3d' && sent.image.kind).toBe('provider')

    expect(job.versionIds).toHaveLength(2)
    const assetId = job.assetId
    expect(assetId).not.toBeNull()
    const versions = assetId === null ? [] : world.library.versionsOf(assetId)
    expect(versions.map((v) => v.op)).toEqual(['generate', 'postprocess'])
    const [generated, processed] = versions
    expect(generated?.provenance?.handle?.taskId).toBe('task_1')
    expect(generated?.provenance?.creditsUsed).toBe(30)
    expect(generated?.recipe).toMatchObject({ kind: 'cloud', request: { op: 'image_to_3d', image: { kind: 'library', imageId: image.id } } })
    expect(generated?.inputImageIds).toEqual([image.id])
    expect(generated?.stats?.triangles).toBe(12_000)
    expect(generated?.acceptance?.gates).toEqual(['A'])
    expect(generated?.files.map((f) => f.role).sort()).toEqual(['model', 'task_record'])
    expect(processed?.parentId).toBe(generated?.id)
    expect(processed?.flags).toMatchObject({ postprocessed: true, lods: true, collider: true })
    expect(processed?.pipeline?.versionId).toBe(processed?.id)
    expect(processed?.acceptance?.gates).toEqual(['A', 'B'])
    expect(world.library.getAsset(versions[0]?.assetId ?? 'ast_x')).toMatchObject({ name: 'Wooden Chair', slug: 'WoodenChair', category: 'prop', origin: 'image' })

    expect(world.unity.calls).toHaveLength(1)
    expect(world.unity.calls[0]).toMatchObject({ versionId: processed?.id, projectPath: PROJECT, formatChoice: null, jobId: job.id })
    expect(job.steps[5]?.deliveryId).toBe(world.unity.calls[0]?.deliveryId)
    expect(job.cost.actualCredits).toBe(30)
    expect(job.thumbnailUrl).toContain('thumb.webp')
    expect(run.engine.busy()).toBe(false)
  })

  it('stores the task handle before reporting it', async () => {
    const run = await world.boot()
    let stored: string | null = null
    run.engine.onEvent((event) => {
      if (stored !== null || event.type !== 'job' || event.job.steps[0]?.handle == null) return
      stored = String(world.db.get("SELECT data FROM job_steps WHERE job_id = ? AND step_id = 's0'", event.job.id)?.['data'])
    })
    const created = await run.engine.create(generate())
    await world.until(() => stored !== null)
    expect(stored).toContain('task_1')
    const running = run.job(created.id)
    expect(running.status).toBe('running')
    expect(running.stopMode).toBe('stop_waiting')
    expect(running.steps[0]?.submittedAt).not.toBeNull()
    expect(running.steps[0]?.pendingSubmitAt).toBeNull()
  })

  it('creates no job when pre-flight rejects the request', async () => {
    const run = await world.boot()
    world.preflight.rejectWith = { kind: 'validation', message: 'Cost was not confirmed', retryable: false }
    await expect(run.engine.create(generate())).rejects.toBeInstanceOf(AppFailure)
    expect(run.engine.snapshot().jobs).toHaveLength(0)
    expect(world.cloud.creationLog).toHaveLength(0)
  })
})

describe('chained cloud steps', () => {
  it('chains each op to the nearest task it can use', async () => {
    const run = await world.boot()
    const created = await run.engine.create(generate({ chain: [TEXTURE, RIG, ANIMATE, CONVERT_FBX, { ...CONVERT_FBX, format: 'obj' }] }))
    expect(created.steps.map((s) => s.kind)).toEqual([
      'generate',
      'download',
      'texture',
      'download',
      'rig',
      'download',
      'animate',
      'download',
      'convert',
      'download',
      'convert',
      'download',
      'thumbnail'
    ])
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')

    const sent = world.cloud.sent().map((r) => r.request)
    expect(sent.map((r) => r.op)).toEqual(['text_to_3d', 'texture', 'rig', 'animate', 'convert', 'convert'])
    const sourceTask = (index: number): string | null => {
      const request = sent[index]
      if (request === undefined || isGenerateRequest(request)) return null
      return request.source.kind === 'task' ? request.source.handle.taskId : `upload:${request.source.ref.value}`
    }
    expect(sourceTask(1)).toBe('task_1')
    expect(sourceTask(2)).toBe('task_2')
    expect(sourceTask(3)).toBe('task_3')
    expect(sourceTask(4)).toBe('task_4')
    expect(sourceTask(5)).toBe('task_4') // skips the first convert
    expect(world.cloud.prepareCalls).toHaveLength(0)

    const versions = world.library.versionsOf(job.assetId ?? 'ast_x')
    expect(versions.map((v) => v.op)).toEqual(['generate', 'texture', 'rig', 'animate', 'convert', 'convert'])
    expect(versions.map((v) => v.kind)).toEqual(['static', 'static', 'rigged', 'animated', 'animated', 'animated'])
    for (let i = 1; i < versions.length; i++) expect(versions[i]?.parentId).toBe(versions[i - 1]?.id)
    const convert = versions[4]
    expect(convert?.modelFormat).toBe('glb')
    expect(convert?.files.filter((f) => f.role === 'model_export').map((f) => f.format)).toEqual(['fbx'])
    expect(convert?.provenance?.rigType).toBe('biped')
    expect(versions[2]?.recipe).toMatchObject({ kind: 'cloud', request: { op: 'rig', source: { kind: 'version', versionId: versions[1]?.id } } })
    const animateValidation = world.cloud.validateCalls.filter((c) => c.request.op === 'animate').at(-1)
    expect(animateValidation?.upstream).toMatchObject({ op: 'rig', rigged: true, textured: true })
  })

  it('commits each download before the next cloud step starts', async () => {
    const run = await world.boot()
    const order: string[] = []
    world.library.afterCommit = () => order.push(`commit:${world.library.commits.at(-1)?.op ?? ''}`)
    const created = await run.engine.create(generate({ chain: [TEXTURE, RIG] }))
    const seen = new Set<string>()
    run.engine.onEvent(() => {
      for (const record of world.cloud.creationLog) {
        const key = `submit:${record.op}:${record.at}`
        if (!seen.has(key)) {
          seen.add(key)
          order.push(`submit:${record.op}`)
        }
      }
    })
    await world.untilStatus(run, created.id, 'succeeded')
    expect(order).toEqual(['submit:text_to_3d', 'commit:generate', 'submit:texture', 'commit:texture', 'submit:rig', 'commit:rig'])
  })

  it('keeps earlier versions when a later step fails', async () => {
    const run = await world.boot()
    world.cloud.behaviours.texture = { result: 'failed', error: { kind: 'invalid_input', message: 'The model cannot be textured', retryable: false } }
    const created = await run.engine.create(generate({ chain: [TEXTURE, RIG] }))
    const job = await world.untilStatus(run, created.id, 'failed')
    expect(job.error?.kind).toBe('invalid_input')
    expect(job.steps.map((s) => s.status)).toEqual(['succeeded', 'succeeded', 'failed', 'pending', 'pending', 'pending', 'pending'])
    expect(job.versionIds).toHaveLength(1)
    expect(world.library.versionsOf(job.assetId ?? 'ast_x').map((v) => v.op)).toEqual(['generate'])
  })

  it('skips post-processing for FBX and still delivers', async () => {
    const run = await world.boot()
    const created = await run.engine.create(oneClick({ params: { ...oneClick().params, topology: 'quad' } }))
    const job = await world.untilStatus(run, created.id, 'succeeded')
    const post = job.steps.find((s) => s.kind === 'postprocess')
    expect(post?.status).toBe('skipped')
    expect(post?.stage).toBe('not_gltf')
    expect(world.mesh.postProcessCalls).toHaveLength(0)
    expect(world.mesh.inspectCalls).toHaveLength(0)
    expect(world.unity.calls).toHaveLength(1)
  })
})

describe('post-processing a rigged model', () => {
  it('adds a version that stays rigged', async () => {
    world.mesh.mode = 'wrapper'
    const run = await world.boot()
    const created = await run.engine.create(generate({ chain: [RIG], preset: PRESET, postprocess: { overrides: NO_POSTPROCESS_OVERRIDES } }))
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    const versions = world.library.versionsOf(job.assetId ?? 'ast_x')
    expect(versions.map((v) => v.op)).toEqual(['generate', 'rig', 'postprocess'])
    const processed = versions[2]
    expect(processed).toMatchObject({ kind: 'rigged', parentId: versions[1]?.id, flags: { rigged: true, postprocessed: true, lods: false } })
    expect(processed?.pipeline?.transform.baked).toBe(false)
    expect(processed?.preset?.selection).toEqual(PRESET)
    expect(processed?.recipe.kind).toBe('postprocess')
    expect(job.steps.find((s) => s.kind === 'postprocess')?.stage).toBe('wrapper')
    expect(world.mesh.postProcessCalls[0]?.inputPath).toBe(world.library.abs(versions[1]?.modelPath ?? ''))
    expect(world.mesh.postProcessCalls[0]?.outputDir).toContain(processed?.id ?? 'ver_x')
    expect(versions[1]?.quality?.stats.triangles).toBe(12_000)
  })
})

describe('thumbnail and inspection', () => {
  it.each(['failed', 'never'] as const)('delivers with thumbnail mode %s', async (mode) => {
    world.library.thumbnails = mode
    const run = await world.boot()
    const created = await run.engine.create(oneClick())
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    const thumbnail = job.steps.find((s) => s.kind === 'thumbnail')
    expect(thumbnail?.status).toBe('succeeded')
    expect(thumbnail?.stage).toBe('no_thumbnail')
    expect(job.steps.find((s) => s.kind === 'deliver')?.status).toBe('succeeded')
    expect(world.unity.calls).toHaveLength(1)
  })

  it('commits a version without statistics when inspection fails', async () => {
    world.mesh.inspectFails = true
    const run = await world.boot()
    const created = await run.engine.create(generate())
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    const version = world.library.getVersion(job.versionIds[0] ?? 'ver_x')
    expect(version?.stats).toBeNull()
    expect(version?.quality).toBeNull()
    expect(run.logs.some((l) => l.level === 'warn' && l.message.includes('inspection failed'))).toBe(true)
  })
})

describe('events', () => {
  it('numbers events in order and merges progress per job', async () => {
    world.cloud.pollIntervalMs = 20
    world.cloud.defaults = { ...world.cloud.defaults, queueMs: 100, durationMs: 3000 }
    const run = await world.boot()
    const times = new Map<JobEvent, number>()
    run.engine.onEvent((e) => times.set(e, world.time.now()))
    const a = await run.engine.create(generate())
    const b = await run.engine.create(generate())
    await world.untilStatus(run, a.id, 'succeeded')
    await world.untilStatus(run, b.id, 'succeeded')
    await world.advance(500)

    const seqs = run.events.map((e) => e.seq)
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1] ?? 0)

    const signature = (e: Extract<JobEvent, { type: 'job' }>): string =>
      [e.job.status, e.job.held, e.job.currentStep, e.job.attention?.type, e.job.stopMode, e.job.steps.map((s) => s.status).join(',')].join('|')
    let progressEvents = 0
    for (const id of [a.id, b.id]) {
      const own = [...times.entries()].filter((entry): entry is [Extract<JobEvent, { type: 'job' }>, number] => entry[0].type === 'job' && entry[0].job.id === id)
      for (let i = 1; i < own.length; i++) {
        const [event, at] = own[i] ?? []
        const [previous, previousAt] = own[i - 1] ?? []
        if (event === undefined || previous === undefined || at === undefined || previousAt === undefined) continue
        if (signature(event) === signature(previous)) {
          progressEvents += 1
          expect(at - previousAt).toBeGreaterThanOrEqual(EVENT_WINDOW_MS)
        }
      }
      expect(own.at(-1)?.[0].job.status).toBe('succeeded')
    }
    expect(progressEvents).toBeGreaterThan(0)
    expect(world.cloud.snapshots).toBeGreaterThan(progressEvents * 2)

    expect(run.engine.snapshot().seq).toBe(seqs.at(-1))
  })

  it('continues the sequence after a restart', async () => {
    const first = await world.boot()
    const job = await first.engine.create(generate())
    await world.untilStatus(first, job.id, 'succeeded')
    const lastSeq = first.engine.snapshot().seq
    await first.engine.stop()

    const second = await world.boot()
    expect(second.engine.snapshot().seq).toBeGreaterThanOrEqual(lastSeq)
    expect(second.engine.snapshot().jobs.map((j) => j.id)).toEqual([job.id])
    const { removed } = await second.engine.removeJobs(null)
    expect(removed).toEqual([job.id])
    const event = second.events.at(-1)
    expect(event).toMatchObject({ type: 'removed', jobId: job.id })
    expect(event?.seq).toBeGreaterThan(lastSeq)
    expect(second.engine.snapshot().jobs).toHaveLength(0)
    expect(() => second.engine.get(job.id)).toThrowError(AppFailure)
  })

  it('lists the newest job first, also before start', async () => {
    const run = await world.boot({ start: false })
    expect(run.engine.snapshot()).toMatchObject({ jobs: [], batches: [] })
    const a = await run.engine.create(generate())
    await world.advance(10)
    const b = await run.engine.create(generate())
    expect(run.engine.snapshot().jobs.map((j) => j.id)).toEqual([b.id, a.id])
    expect(run.engine.busy()).toBe(true)
    await world.advance(5000)
    expect(world.cloud.creationLog).toHaveLength(0)
    const statuses: JobStatus[] = run.engine.snapshot().jobs.map((j) => j.status)
    expect(statuses).toEqual(['queued', 'queued'])
    await run.engine.start()
    await world.untilStatus(run, b.id, 'succeeded')
    await world.untilStatus(run, a.id, 'succeeded')
  })
})

describe('other job kinds', () => {
  it('chains a model op from the task of its version', async () => {
    const run = await world.boot()
    const base = await run.engine.create(generate())
    const done = await world.untilStatus(run, base.id, 'succeeded')
    const versionId = done.versionIds[0]
    if (versionId === undefined) throw new Error('no version')

    const created = await run.engine.create({
      kind: 'modelOp',
      provider: 'tripo',
      versionId,
      op: RIG,
      postprocess: { preset: PRESET, overrides: NO_POSTPROCESS_OVERRIDES },
      deliver: { projectPath: PROJECT, options: DELIVERY_OPTIONS },
      acks: null
    })
    expect(created.steps.map((s) => s.kind)).toEqual(['upload', 'rig', 'download', 'postprocess', 'thumbnail', 'deliver'])
    expect(created.assetId).toBe(done.assetId)
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    const rig = world.cloud.sent().at(-1)?.request
    expect(rig?.op === 'rig' && rig.source.kind === 'task' && rig.source.handle.taskId).toBe('task_1')
    expect(world.cloud.prepareCalls).toHaveLength(0)
    const versions = world.library.versionsOf(done.assetId ?? 'ast_x')
    expect(versions.map((v) => v.op)).toEqual(['generate', 'rig', 'postprocess'])
    expect(versions[1]?.recipe).toMatchObject({ kind: 'cloud', request: { source: { kind: 'version', versionId } } })
  })

  it('stores the rig check of a refused rig job for its model', async () => {
    const run = await world.boot()
    const base = await run.engine.create(generate())
    const versionId = (await world.untilStatus(run, base.id, 'succeeded')).versionIds[0]!
    world.cloud.behaviours.rig = { result: 'failed', error: appError('invalid_input', 'Not riggable'), info: { riggable: false, rigType: null } }
    const created = await run.engine.create({ kind: 'modelOp', provider: 'tripo', versionId, op: RIG, postprocess: null, deliver: null, acks: null })
    await world.untilStatus(run, created.id, 'failed')
    const stored = await readRigCheck({ ...world.provider, clock: world.time.view() }, { kind: 'task', handle: { taskId: 'task_1' } })
    expect(stored).toMatchObject({ status: 'fail', lastPass: null })
  })

  it('uploads a post-processed version for a cloud op', async () => {
    const run = await world.boot()
    const base = await run.engine.create(generate({ postprocess: { overrides: NO_POSTPROCESS_OVERRIDES } }))
    const done = await world.untilStatus(run, base.id, 'succeeded')
    const processed = done.versionIds[1]
    if (processed === undefined) throw new Error('no version')
    const created = await run.engine.create({ kind: 'modelOp', provider: 'tripo', versionId: processed, op: TEXTURE, postprocess: null, deliver: null, acks: null })
    await world.untilStatus(run, created.id, 'succeeded')
    const texture = world.cloud.sent().at(-1)?.request
    expect(texture?.op === 'texture' && texture.source.kind).toBe('provider')
    expect(world.cloud.prepareCalls).toEqual([expect.objectContaining({ purpose: 'model' })])
  })

  it('keeps the source task when an uploaded image is refused', async () => {
    const run = await world.boot()
    const base = await run.engine.create(generate())
    const done = await world.untilStatus(run, base.id, 'succeeded')
    const versionId = done.versionIds[0]
    if (versionId === undefined) throw new Error('no version')
    const refused = { provider: 'tripo', code: '2019', httpStatus: 400, requestId: null, message: 'file token expired' }
    world.cloud.creations.push({ type: 'reject', error: appError('expired', 'The uploaded file is no longer available', { provider: refused }) })
    const created = await run.engine.create({ kind: 'modelOp', provider: 'tripo', versionId, op: TEXTURE, postprocess: null, deliver: null, acks: null })
    expect((await world.untilStatus(run, created.id, 'succeeded', 'failed')).status).toBe('succeeded')
    const sources = world.cloud.sent().flatMap(({ request }) => (request.op === 'texture' && request.source.kind === 'task' ? [request.source.handle.taskId] : []))
    expect(sources).toEqual(['task_1', 'task_1'])
    expect(world.cloud.prepareCalls).toHaveLength(0)
  })

  it('imports a local file and post-processes it', async () => {
    const run = await world.boot()
    const dir = mkdtempSync(path.join(tmpdir(), 'm3d-import-'))
    try {
      const file = path.join(dir, 'Old Barrel.glb')
      writeFileSync(file, minimalGlb())
      const imported = await run.engine.create({
        kind: 'import',
        filePath: file,
        naming: { name: '旧木桶 Barrel', slug: null, category: null, tags: ['import'] },
        assetType: 'prop_small',
        postprocess: null
      })
      expect(imported.steps.map((s) => s.kind)).toEqual(['import', 'thumbnail'])
      const job = await world.untilStatus(run, imported.id, 'succeeded', 'failed')
      expect(job.status).toBe('succeeded')
      const version = world.library.getVersion(job.versionIds[0] ?? 'ver_x')
      expect(version).toMatchObject({ op: 'import', modelFormat: 'glb', provenance: null, recipe: { kind: 'import', fileName: 'Old Barrel.glb' } })
      expect(world.library.getAsset(version?.assetId ?? 'ast_x')).toMatchObject({ slug: 'OldBarrel', origin: 'import', category: 'prop', tags: ['import'] })

      const post = await run.engine.create({
        kind: 'postprocess',
        versionId: version?.id ?? 'ver_x',
        stage: { preset: null, overrides: NO_POSTPROCESS_OVERRIDES },
        deliver: null
      })
      const processed = await world.untilStatus(run, post.id, 'succeeded', 'failed')
      expect(processed.status).toBe('succeeded')
      expect(world.library.versionsOf(version?.assetId ?? 'ast_x').map((v) => v.op)).toEqual(['import', 'postprocess'])
      expect(world.cloud.creationLog).toHaveLength(0)

      await expect(run.engine.create({ kind: 'import', filePath: path.join(dir, 'scene.blend'), naming: { name: 'x', slug: null, category: null, tags: [] }, assetType: null, postprocess: null })).rejects.toMatchObject({
        error: { kind: 'validation' }
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('imports a model from a link and names it after the file', async () => {
    const url = 'https://models.example.com/files/%E8%8A%B1%E7%93%B6.glb?token=1'
    world.fetch = (input) => Promise.resolve(String(input) === url ? new Response(new Uint8Array(minimalGlb())) : new Response(null, { status: 404 }))
    const run = await world.boot()
    const { request } = ipcSchemas['jobs:create'].parse({
      request: { kind: 'import', filePath: '', sourceUrl: url, naming: { name: '', slug: null, category: null, tags: [], folderId: null }, assetType: null, postprocess: null }
    })
    const created = await run.engine.create(request)
    expect(created.title).toBe('花瓶')
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    const version = world.library.getVersion(job.versionIds[0] ?? 'ver_x')
    expect(version).toMatchObject({ op: 'import', modelFormat: 'glb', recipe: { fileName: '花瓶.glb', sourceUrl: url } })
    expect(world.library.getAsset(version?.assetId ?? 'ast_x')).toMatchObject({ name: '花瓶', origin: 'import' })
  })

  it('names the pictures an imported OBJ refers to and does not have', async () => {
    const run = await world.boot()
    const dir = mkdtempSync(path.join(tmpdir(), 'm3d-import-'))
    try {
      const file = path.join(dir, 'lantern.obj')
      writeFileSync(file, 'mtllib lantern.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')
      writeFileSync(path.join(dir, 'lantern.mtl'), 'newmtl Stone\nmap_Kd textures/stone wall.png\nbump textures/stone wall.png\nmap_Ke glow.png\n')
      writeFileSync(path.join(dir, 'glow.png'), 'a picture')
      const created = await run.engine.create({ kind: 'import', filePath: file, naming: { name: 'lantern', slug: null, category: null, tags: [] }, assetType: null, postprocess: null })
      const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
      expect(job).toMatchObject({ status: 'succeeded', notices: [{ type: 'textures_missing', files: ['stone wall.png'] }] })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('imports a read-only OBJ that is not UTF-8', async () => {
    const run = await world.boot()
    const dir = mkdtempSync(path.join(tmpdir(), 'm3d-import-'))
    try {
      const file = path.join(dir, 'lantern.obj')
      writeFileSync(file, Buffer.concat([Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl '), Buffer.from([0xba, 0xec]), Buffer.from('\nf 1 2 3\n')]), { mode: 0o444 })
      const created = await run.engine.create({ kind: 'import', filePath: file, naming: { name: 'lantern', slug: null, category: null, tags: [] }, assetType: null, postprocess: null })
      expect(await world.untilStatus(run, created.id, 'succeeded', 'failed')).toMatchObject({ status: 'succeeded' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names the reason when the model cannot be copied into the library', async () => {
    const run = await world.boot()
    const dir = mkdtempSync(path.join(tmpdir(), 'm3d-import-'))
    const beginVersion = world.library.beginVersion.bind(world.library)
    world.library.beginVersion = async (assetId) => {
      const staged = await beginVersion(assetId)
      rmSync(staged.dir, { recursive: true })
      return staged
    }
    try {
      const file = path.join(dir, 'barrel.glb')
      writeFileSync(file, minimalGlb())
      const created = await run.engine.create({ kind: 'import', filePath: file, naming: { name: 'barrel', slug: null, category: null, tags: [] }, assetType: null, postprocess: null })
      const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
      expect(job.error).toMatchObject({ kind: 'io', messageZh: '文件或文件夹不存在', details: { code: 'ENOENT' } })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs mesh work and deliveries one at a time', async () => {
    const run = await world.boot()
    world.cloud.poolLimits = { gen: 4, post: 4 }
    const jobs = await Promise.all([run.engine.create(oneClick()), run.engine.create(oneClick()), run.engine.create(oneClick())])
    for (const job of jobs) await world.untilStatus(run, job.id, 'succeeded', 'failed')
    expect(jobs.map((j) => run.job(j.id).status)).toEqual(['succeeded', 'succeeded', 'succeeded'])
    expect(world.mesh.postProcessCalls).toHaveLength(3)
    expect(world.mesh.maxActive).toBe(1)
    expect(world.unity.maxActive).toBe(1)
  })
})
