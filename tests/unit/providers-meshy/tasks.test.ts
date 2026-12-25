import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { CollectedFile, ResolvedCloudRequest, TaskHandle, TextTo3dRequest } from '@shared/domain/provider'
import { createMeshyProvider } from '@main/core/providers/model3d/meshy'
import { toFetchFailure } from '@main/net/errors'
import { cleanupTempDirs, fbxBytes, makeContext, tempDir, zipBytes } from '../providers-tripo/helpers'
import { meshyDefaults, persisted } from './helpers'

afterEach(cleanupTempDirs)

const meshy = createMeshyProvider()
const SECRETS = { meshy: 'msy_test_key' }

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const REQUEST: TextTo3dRequest = { op: 'text_to_3d', provider: 'meshy', prompt: 'a wooden barrel', negativePrompt: null, params: meshyDefaults() }

/** Creates `created-1`, `created-2`… and answers queries with `task(id)`. */
function meshyServer(task: (id: string) => Record<string, unknown>): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  let made = 0
  return async (input, init) => {
    if ((init?.method ?? 'GET') === 'POST') return answer({ result: `created-${++made}` }, 202)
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
    const { ctx } = makeContext({ fetch: meshyServer(() => ({ status: 'SUCCEEDED', progress: 100, consumed_credits: 10 })), key: null, secrets: SECRETS })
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
  })
})

describe('meshy collect', () => {
  async function collectObj(url: string, bytes: Uint8Array<ArrayBuffer>, finalExtension: string): Promise<CollectedFile[]> {
    const task = meshyServer(() => ({ status: 'SUCCEEDED', progress: 100, consumed_credits: 20, model_urls: { obj: url } }))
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
    const [file] = await collectObj('https://assets.meshy.ai/download', new Uint8Array(Buffer.from('v 0 0 0\n')), 'obj')
    expect(file).toMatchObject({ primary: true, format: 'obj' })
    expect(path.basename(file!.path)).toBe('model.obj')
  })
})

describe('meshy requests', () => {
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
