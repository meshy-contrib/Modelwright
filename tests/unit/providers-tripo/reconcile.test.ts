import { afterEach, expect, it } from 'vitest'
import { toAppError } from '@shared/common'
import type { ResolvedCloudRequest } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { FakeTripo, GLOBAL_HOST } from './fake-tripo'
import { cleanupTempDirs, makeContext, tripoHandle } from './helpers'

afterEach(cleanupTempDirs)

it('looks for a lost chained creation in the region of its source task', async () => {
  const provider = createTripoProvider()
  const fake = new FakeTripo()
  fake.keys.global = 'tsk_global_key'
  const { ctx, clock } = makeContext({ fetch: fake.fetch, secrets: { tripo_global: 'tsk_global_key' }, settings: { region: 'cn' } })
  fake.now = clock.now
  const request: ResolvedCloudRequest = {
    op: 'texture',
    provider: 'tripo',
    source: { kind: 'task', handle: tripoHandle('image_to_3d', 'source-task', {}, 'global') },
    prompt: { kind: 'text', text: 'weathered oak', styleImage: null },
    model: null,
    pbr: true,
    textureQuality: 'standard',
    seed: null,
    partNames: null,
    extra: {}
  }
  fake.createQueue.push({ status: 500, created: true })
  const submittedAt = new Date(clock.now()).toISOString()
  const lost = toAppError(await provider.submit(request, ctx).catch((e: unknown) => e))
  expect(lost.kind).toBe('submit_indeterminate')
  const task = [...fake.tasks.values()][0]!
  fake.usage = [{ task_id: task.task_id, type: task.type, created_at: task.created_at }]

  const outcome = await provider.reconcile!(request, submittedAt, [], null, ctx)
  expect(fake.calls('GET', '/account/usage').map((r) => r.host)).toEqual([GLOBAL_HOST])
  expect(outcome).toMatchObject({ result: 'ambiguous', candidates: [{ handle: { taskId: task.task_id, region: 'global' } }] })
})
