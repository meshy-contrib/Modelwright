import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { CollectedFile, ResolvedCloudRequest, ResolvedImageInput, TaskHandle, TextTo3dRequest } from '@shared/domain/provider'
import { createMeshyProvider } from '@main/core/providers/model3d/meshy'
import { planSubmit } from '@main/core/providers/model3d/meshy/wire'
import { toFetchFailure } from '@main/net/errors'
import { cleanupTempDirs, fbxBytes, makeContext, tempDir, zipBytes } from '../providers-tripo/helpers'
import { meshyDefaults, persisted } from './helpers'

afterEach(cleanupTempDirs)

const meshy = createMeshyProvider()
const SECRETS = { meshy: 'msy_test_key' }

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const REQUEST: TextTo3dRequest = { op: 'text_to_3d', provider: 'meshy', prompt: 'a wooden barrel', negativePrompt: null, params: meshyDefaults() }
const MESH_TASK: TaskHandle = { provider: 'meshy', op: 'image_to_3d', taskId: 'mesh-1', region: null, expiresAt: null, data: {} }
const RIG_TASK: TaskHandle = { ...MESH_TASK, op: 'rig', taskId: 'rig-1' }
const IMAGE: ResolvedImageInput = {
  kind: 'provider',
  ref: { provider: 'meshy', kind: 'url', value: 'https://example.com/front.png', mime: 'image/png', bytes: 2000, sha256: null, expiresAt: null }
}
const TEXTURE: Extract<ResolvedCloudRequest, { op: 'texture' }> = {
  op: 'texture', provider: 'meshy', source: { kind: 'task', handle: MESH_TASK }, prompt: { kind: 'text', text: 'polished wood', styleImage: null },
  model: null, pbr: true, textureQuality: 'standard', seed: null, partNames: null, extra: {}
}

/** Creates `created-1`, `created-2`… and answers queries with `task(id)`. */
function meshyServer(task: (id: string) => Record<string, unknown>): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  let made = 0
  return async (input, init) => {
    if ((init?.method ?? 'GET') === 'POST') return answer({ id: `created-${++made}` }, 202)
    const id = String(input).split('/').at(-1)!
    return answer({ id, ...task(id) })
  }
}

describe('meshy refine', () => {
  async function refineWith(finishedAt: number, failedAt: number): Promise<{ preview: TaskHandle; earlier: TaskHandle | null }> {
    const { ctx, clock } = makeContext({
      fetch: meshyServer((id) =>
        id === 'created-1'
          ? { status: 'SUCCEEDED', progress: 100, consumed_credits: 20, finished_at: finishedAt }
          : { status: 'FAILED', task_error: { type: 'server_error', message: 'boom' } }
      ),
      key: null,
      secrets: SECRETS
    })
    clock.set(finishedAt)
    const preview = await meshy.poll(await meshy.submit(REQUEST, ctx), ctx)
    expect(preview).toMatchObject({ needsAdvance: true, creditsUsed: 20 })
    expect(meshy.creditsAhead!(persisted(preview.handle), REQUEST)).toBe(10)
    const refine = await meshy.advance!(persisted(preview.handle), REQUEST, ctx)
    expect(meshy.creditsAhead!(persisted(refine), REQUEST)).toBe(0)
    clock.set(failedAt)
    const failed = await meshy.poll(persisted(refine), ctx)
    expect(failed.status).toBe('failed')
    return { preview: preview.handle, earlier: meshy.earlierStage!(persisted(failed.handle), clock.now()) }
  }

  it('continues from the billed preview after a failure', async () => {
    const at = Date.UTC(2026, 11, 1)
    const { preview, earlier } = await refineWith(at, at + 60_000)
    expect(earlier).toMatchObject({ taskId: preview.taskId, expiresAt: preview.expiresAt, data: { stage: 'preview', refine: true, previewTaskId: null } })
  })

  it('starts over once the preview has expired', async () => {
    const at = Date.UTC(2026, 11, 1)
    expect((await refineWith(at, at + 4 * 24 * 3_600_000)).earlier).toBeNull()
  })
})

describe('meshy text motion', () => {
  it('prices the apply stage after the clip', async () => {
    const motionUrl = 'https://assets.meshy.ai/clip'
    const server = meshyServer(() => ({ status: 'SUCCEEDED', progress: 100, consumed_credits: 10, output: { motion_url: motionUrl, motion_format: 'FBX' } }))
    const { ctx } = makeContext({
      fetch: async (input, init) => String(input) === motionUrl ? new Response(new Uint8Array(fbxBytes())) : server(input, init),
      key: null,
      secrets: SECRETS
    })
    const rig: TaskHandle = { provider: 'meshy', op: 'rig', taskId: 'rig-1', region: null, expiresAt: null, data: {} }
    const request: ResolvedCloudRequest = {
      op: 'animate',
      provider: 'meshy',
      source: { kind: 'task', handle: rig },
      animations: ['motion:text'],
      textMotion: { prompt: 'wave', durationSec: 4 },
      outFormat: 'glb',
      inPlace: true,
      withGeometry: true,
      extra: {}
    }
    const clip = await meshy.poll(await meshy.submit(request, ctx), ctx)
    expect(clip.needsAdvance).toBe(true)
    expect(meshy.creditsAhead!(persisted(clip.handle), request)).toBe(3)
    const apply = await meshy.advance!(persisted(clip.handle), request, ctx)
    expect(meshy.creditsAhead!(persisted(apply), request)).toBe(0)
    expect(meshy.creditsAhead!(meshy.earlierStage!(persisted(apply), 0)!, request)).toBe(3)
    await expect(meshy.stageFiles!(persisted(apply), tempDir(), ctx)).resolves.toMatchObject({
      taskId: 'created-1', files: [{ role: 'animation', format: 'fbx', label: 'meshy-motion' }]
    })
  })
})

describe('meshy collect', () => {
  async function collectObj(url: string, bytes: Uint8Array<ArrayBuffer>, finalExtension: string, legacy = false): Promise<CollectedFile[]> {
    const model = { model_urls: { obj: url } }
    const task = meshyServer(() => ({ status: 'SUCCEEDED', progress: 100, consumed_credits: 20, ...(legacy ? model : { output: model }) }))
    const { ctx } = makeContext({ fetch: async (input, init) => (String(input) === url ? new Response(bytes) : task(input, init)), key: null, secrets: SECRETS })
    const untextured = { ...REQUEST, params: { ...REQUEST.params, texture: false, pbr: false } }
    const snapshot = await meshy.poll(await meshy.submit(untextured, ctx), ctx)
    return meshy.collect(snapshot, tempDir(), { ...ctx, download: async (options) => ({ ...(await ctx.download(options)), urlExtension: finalExtension }) })
  }

  it('takes the OBJ of an archive as the main model', async () => {
    const zip = zipBytes({ 'chest.fbx': fbxBytes(), 'chest.obj': Buffer.from('v 0 0 0\n') })
    const files = await collectObj('https://assets.meshy.ai/chest.zip', new Uint8Array(zip), 'zip')
    expect(files.find((file) => file.primary)).toMatchObject({ role: 'model', format: 'obj' })
  })

  it('uses the extension of the final link when the first one has none', async () => {
    const [file] = await collectObj('https://assets.meshy.ai/download', new Uint8Array(Buffer.from('v 0 0 0\n')), 'obj', true)
    expect(file).toMatchObject({ primary: true, format: 'obj' })
    expect(path.basename(file!.path)).toBe('model.obj')
  })
})

describe('meshy requests', () => {
  it('prefers the v2 create ID and polls and cancels a persisted task on the encoded Tasks route', async () => {
    const calls: string[] = []
    const { ctx } = makeContext({
      fetch: async (input, init) => {
        const method = init?.method ?? 'GET'
        calls.push(`${method} ${new URL(String(input)).pathname}`)
        if (method === 'POST') return answer({ id: 'new/task', result: 'old' }, 202)
        if (method === 'DELETE') return new Response(null)
        return answer({ id: 'new/task', status: 'PENDING', preceding_tasks: 2, output: null })
      },
      key: null,
      secrets: SECRETS
    })
    const handle = persisted(await meshy.submit(REQUEST, ctx))
    expect(handle).toMatchObject({ taskId: 'new/task', data: { v: 1, family: 'text-to-3d' } })
    await expect(meshy.poll(handle, ctx)).resolves.toMatchObject({ status: 'queued', queuePosition: 2, outputs: [] })
    await expect(meshy.cancel!(handle, ctx)).resolves.toBe('cancelled')
    expect(calls).toEqual([
      'POST /openapi/v2/text-to-3d', 'GET /openapi/v2/tasks/new%2Ftask', 'GET /openapi/v2/tasks/new%2Ftask', 'DELETE /openapi/v2/tasks/new%2Ftask'
    ])
  })

  it('treats a create response with no usable task ID as indeterminate', async () => {
    const { ctx } = makeContext({ fetch: async () => answer({ id: '', output: null }, 202), key: null, secrets: SECRETS })
    await expect(meshy.submit(REQUEST, ctx)).rejects.toMatchObject({ error: { kind: 'submit_indeterminate' } })
  })

  it.each([
    ['parameter_unknown', 400, 'invalid_input'],
    ['pending_task_limit_reached', 429, 'concurrency_limited'],
    ['NoMorePendingTasks', 429, 'concurrency_limited']
  ])('preserves error semantics for %s', async (code, status, kind) => {
    const body = code === 'NoMorePendingTasks' ? { message: code } : { code, type: kind, message: 'Meshy rejected the request' }
    const { ctx } = makeContext({ fetch: async () => answer(body, status), key: null, secrets: SECRETS })
    await expect(meshy.submit(REQUEST, ctx)).rejects.toMatchObject({ error: { kind, provider: { code, httpStatus: status } } })
  })

  it('checks v2 balance when a concurrent-task limit can indicate an empty account', async () => {
    const { ctx } = makeContext({
      fetch: async (input, init) => {
        if (init?.method === 'POST') return answer({ code: 'concurrent_task_limit_reached', message: 'Concurrent task limit reached' }, 429)
        expect(new URL(String(input)).pathname).toBe('/openapi/v2/balance')
        return answer({ balance: 0 })
      },
      key: null,
      secrets: SECRETS
    })
    await expect(meshy.submit(REQUEST, ctx)).rejects.toMatchObject({ error: { kind: 'insufficient_credits', provider: { code: 'concurrent_task_limit_reached' } } })
  })

  it('uses the v2 library and preserves Unity rig and animation output roles', async () => {
    const rigUrl = 'https://assets.meshy.ai/rig.fbx'
    const walkUrl = 'https://assets.meshy.ai/walk.fbx'
    const animUrl = 'https://assets.meshy.ai/animation.fbx'
    const rig: ResolvedCloudRequest = {
      op: 'rig', provider: 'meshy', source: { kind: 'task', handle: MESH_TASK }, rigType: 'biped', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {}
    }
    const animate: ResolvedCloudRequest = {
      op: 'animate', provider: 'meshy', source: { kind: 'task', handle: RIG_TASK }, animations: ['30'], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {}
    }
    const { ctx } = makeContext({
      fetch: async (input) => {
        switch (new URL(String(input)).pathname) {
          case '/openapi/v2/rigging': return answer({ id: 'rig-1' }, 202)
          case '/openapi/v2/animations/library': return answer([{ action_id: 30, name: 'Walk', rig_type: 'biped' }])
          case '/openapi/v2/animations': return answer({ id: 'anim-1' }, 202)
          case '/openapi/v2/tasks/rig-1': return answer({ id: 'rig-1', status: 'SUCCEEDED', output: { rigged_character_fbx_url: rigUrl, basic_animations: { walking_fbx_url: walkUrl } } })
          case '/openapi/v2/tasks/anim-1': return answer({ id: 'anim-1', status: 'SUCCEEDED', output: { animation_fbx_url: animUrl } })
          default: return answer({}, 404)
        }
      },
      key: null,
      secrets: SECRETS
    })
    const rigged = await meshy.submit(rig, ctx)
    expect((await meshy.poll(rigged, ctx)).outputs).toMatchObject([
      { role: 'rig', primary: true, url: rigUrl }, { role: 'animation', primary: false, url: walkUrl }
    ])
    const animated = await meshy.submit({ ...animate, source: { kind: 'task', handle: rigged } }, ctx)
    expect((await meshy.poll(animated, ctx)).outputs).toMatchObject([{ role: 'animation', primary: true, url: animUrl }])
  })
  it('accepts WebP reference images', async () => {
    const { ctx } = makeContext({ fetch: async () => answer({}), key: null, secrets: SECRETS })
    const file = { purpose: 'image', path: 'C:/pictures/front.webp', mime: 'image/webp', bytes: 2_000, sha256: 'a'.repeat(64) } as const
    await expect(meshy.prepareInput(file, ctx)).resolves.toMatchObject({ kind: 'local', mime: 'image/webp' })
  })

  it('treats a poll whose answer breaks off as a network failure', async () => {
    const broken = (): Response => new Response(new ReadableStream({ start: (body) => body.error(new TypeError('terminated')) }))
    const { ctx } = makeContext({ fetch: async (_url, init) => (init?.method === 'POST' ? answer({ result: 'created-1' }, 202) : broken()), key: null, secrets: SECRETS })
    const handle = await meshy.submit(REQUEST, ctx)
    await expect(meshy.poll(handle, ctx)).rejects.toMatchObject({ error: { kind: 'network', retryable: true } })
  })

  it('names a proxy that is not running', async () => {
    const { ctx } = makeContext({ fetch: async () => answer({}), key: null, secrets: SECRETS })
    const once = async (): Promise<Response> => {
      throw toFetchFailure(new Error('net::ERR_PROXY_CONNECTION_FAILED'), 'https://api.meshy.ai/openapi/v2/text-to-3d')
    }
    await expect(meshy.submit(REQUEST, { ...ctx, fetchOnce: once })).rejects.toMatchObject({
      error: { kind: 'network', retryable: true, messageZh: expect.stringContaining('代理') }
    })
  })

  it('passes on the refusal of an unsafe address', async () => {
    const { ctx } = makeContext({ fetch: async () => answer({}), key: null, secrets: SECRETS })
    const refused = new AppFailure(appError('validation', 'The address is plain http', { retryable: false, details: { reason: 'endpoint_refused', sent: false } }))
    await expect(meshy.submit(REQUEST, { ...ctx, fetchOnce: () => Promise.reject(refused) })).rejects.toBe(refused)
  })
})

describe('meshy v2 wire payloads', () => {
  it('selects image geometry and texture independently', async () => {
    const request = { op: 'image_to_3d', provider: 'meshy', image: IMAGE, params: meshyDefaults('meshy-t2.5') } as const
    const textured = await planSubmit(request, [])
    expect(textured.body).toMatchObject({ ai_model: 'meshy-t2.5', should_texture: true, texture_model: 'meshy-7' })
    expect(textured.body).not.toHaveProperty('model_type')
    const lite = meshyDefaults('meshy-6-lite')
    expect((await planSubmit({ ...request, params: lite }, [])).body.texture_model).toBe('meshy-6-lite')
    const untextured = await planSubmit({ ...request, params: { ...lite, texture: false, pbr: false } }, [])
    expect(untextured.body.should_texture).toBe(false)
    expect(untextured.body).not.toHaveProperty('texture_model')
    const multiview = await planSubmit({ op: 'multiview_to_3d', provider: 'meshy', views: { front: IMAGE, back: IMAGE }, params: lite }, [])
    expect(multiview.body).toMatchObject({ ai_model: 'meshy-6-lite', should_texture: true, texture_model: 'meshy-7' })
    expect(multiview.body).not.toHaveProperty('model_type')
  })

  it.each([null, 'latest', 'meshy-6'])('uses the v2 texture model for saved selection %s', async (model) => {
    const { body } = await planSubmit({ ...TEXTURE, model, extra: { enable_original_uv: true } }, [])
    expect(body).toMatchObject({ input_task_id: 'mesh-1', texture_prompt: 'polished wood', texture_model: 'meshy-7', uv_mode: 'preserve' })
    for (const legacy of ['text_style_prompt', 'ai_model', 'enable_original_uv']) expect(body).not.toHaveProperty(legacy)
    expect(meshy.validate({ ...TEXTURE, model }).ok).toBe(true)
  })

  it('uses the v2 image reference and translates opting out of keeping UVs', async () => {
    const { body } = await planSubmit({ ...TEXTURE, model: 'meshy-6-lite', prompt: { kind: 'image', image: IMAGE }, extra: { enable_original_uv: false } }, [])
    expect(body).toMatchObject({ texture_image_url: IMAGE.ref.value, texture_model: 'meshy-6-lite', uv_mode: 'regenerate' })
    expect(body).not.toHaveProperty('image_style_url')
    expect(body).not.toHaveProperty('enable_original_uv')
    expect((await planSubmit(TEXTURE, [])).body).not.toHaveProperty('uv_mode')
  })
})

describe('meshy v2 task reconciliation', () => {
  const rig: ResolvedCloudRequest = {
    op: 'rig', provider: 'meshy', source: { kind: 'task', handle: MESH_TASK }, rigType: 'biped', skeleton: 'provider', outFormat: 'glb', heightMeters: null, model: null, extra: {}
  }
  const animate: ResolvedCloudRequest = {
    op: 'animate', provider: 'meshy', source: { kind: 'task', handle: RIG_TASK }, animations: ['30'], outFormat: 'glb', inPlace: false, withGeometry: true, extra: {}
  }
  const now = Date.UTC(2027, 0, 1)
  const submittedAt = new Date(now - 12 * 60_000).toISOString()
  const listing = (data: unknown[], has_more: boolean): Response =>
    new Response(JSON.stringify({ data, has_more }), { headers: { 'content-type': 'application/json', date: new Date(now).toUTCString() } })
  const task = (id: string, input?: object) => ({ id, input, status: 'PENDING', created_at: Date.parse(submittedAt) })

  it.each([[rig, 'rig', 'input_task_id', 'mesh-1'], [animate, 'animate', 'rig_task_id', 'rig-1']] as const)(
    'filters by Tasks type %j and ranks the nested source reference across pages',
    async (request, type, field, id) => {
      const pages: string[] = []
      const { ctx, clock } = makeContext({
        fetch: async (input) => {
          const url = new URL(String(input))
          expect(url.pathname).toBe('/openapi/v2/tasks')
          expect(url.searchParams.get('type')).toBe(type)
          expect(url.searchParams.get('sort_by')).toBe('-created_at')
          const page = url.searchParams.get('page_num')!
          pages.push(page)
          return page === '1' ? listing([task('other')], true) : listing([task('grounded', { [field]: id })], false)
        },
        key: null,
        secrets: SECRETS
      })
      clock.set(now)
      await expect(meshy.reconcile!(request, submittedAt, [], null, ctx)).resolves.toMatchObject({
        result: 'ambiguous', candidates: [{ handle: { taskId: 'grounded' } }, { handle: { taskId: 'other' } }]
      })
      expect(pages).toEqual(['1', '2'])
    }
  )

  it('matches nested Retexture text and falls back to a legacy echo', async () => {
    const { ctx, clock } = makeContext({
      fetch: async () => listing([
        { ...task('wrong', { texture_prompt: 'painted stone' }), text_style_prompt: 'polished wood' },
        task('v2', { texture_prompt: 'polished wood' }),
        { ...task('legacy'), text_style_prompt: 'polished wood' },
        task('legacy-input', { text_style_prompt: 'polished wood' })
      ], false),
      key: null,
      secrets: SECRETS
    })
    clock.set(now)
    await expect(meshy.reconcile!(TEXTURE, submittedAt, [], null, ctx)).resolves.toMatchObject({
      result: 'ambiguous', candidates: [
        { handle: { taskId: 'v2' }, summary: 'polished wood' }, { handle: { taskId: 'legacy' }, summary: 'polished wood' },
        { handle: { taskId: 'legacy-input' }, summary: 'polished wood' }
      ]
    })
  })

  it('reports no creation after a settled, complete empty page', async () => {
    const { ctx, clock } = makeContext({ fetch: async () => listing([], false), key: null, secrets: SECRETS })
    clock.set(now)
    await expect(meshy.reconcile!(REQUEST, submittedAt, [], null, ctx)).resolves.toEqual({ result: 'not_created' })
  })

  it('does not infer no creation from a malformed task list', async () => {
    const { ctx } = makeContext({ fetch: async () => answer({ data: null, has_more: false }), key: null, secrets: SECRETS })
    await expect(meshy.reconcile!(REQUEST, submittedAt, [], null, ctx)).resolves.toEqual({ result: 'unsupported' })
  })
})
