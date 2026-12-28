import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toAppError } from '@shared/common'
import type { ResolvedCloudRequest } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { FakeTripo } from './fake-tripo'
import { cleanupTempDirs, glbBytes, localFile, makeContext, params, pngBytes } from './helpers'
import type { TestContext } from './helpers'

let fake: FakeTripo
let t: TestContext

beforeEach(() => {
  fake = new FakeTripo()
  t = makeContext({ fetch: fake.fetch })
})
afterEach(cleanupTempDirs)

describe('tripo upload token that expired early (error 2019)', () => {
  it('the next submit uploads the file again and sends the new token', async () => {
    const provider = createTripoProvider()
    const file = localFile('ref.png', pngBytes(), 'image/png')
    const ref = await provider.prepareInput(file, t.ctx)
    const request: ResolvedCloudRequest = { op: 'image_to_3d', provider: 'tripo', image: { kind: 'provider', ref }, params: params() }

    t.clock.advance(10 * 60_000)
    fake.createQueue.push({ status: 404, code: 2019, message: 'File not found' })
    const error = toAppError(await provider.submit(request, t.ctx).catch((e: unknown) => e))
    expect(error).toMatchObject({ kind: 'expired', provider: { code: '2019' } })
    expect(fake.uploads).toHaveLength(1)

    await provider.submit(request, t.ctx)
    expect(fake.uploads).toHaveLength(2)
    const creations = fake.creations()
    expect(creations[0]?.json?.['input']).toBe(ref.value)
    expect(creations[1]?.json?.['input']).toBe(fake.uploads[1]?.token)

    // a second job with the same picture reuses the new token
    await provider.submit(request, t.ctx)
    expect(fake.uploads).toHaveLength(2)
    expect(fake.creations()[2]?.json?.['input']).toBe(fake.uploads[1]?.token)
  })

  it('a rig that passed its pre-check uploads the model again before the paid stage', async () => {
    const provider = createTripoProvider()
    const model = localFile('hero.glb', glbBytes('hero'), 'model/gltf-binary', 'model')
    const ref = await provider.prepareInput(model, t.ctx)
    const request: ResolvedCloudRequest = {
      op: 'rig',
      provider: 'tripo',
      source: { kind: 'provider', ref },
      rigType: 'auto',
      skeleton: 'provider',
      outFormat: 'glb',
      heightMeters: null,
      model: null,
      extra: {}
    }
    const check = await provider.submit(request, t.ctx)
    expect(check.data['stage']).toBe('rig_check')
    const passed = { ...check, data: { ...check.data, rigType: 'biped' } }

    fake.createQueue.push({ status: 404, code: 2019, message: 'File not found' })
    const error = toAppError(await provider.advance!(passed, request, t.ctx).catch((e: unknown) => e))
    expect(error).toMatchObject({ kind: 'expired', provider: { code: '2019' } })
    expect(fake.uploads).toHaveLength(1)

    const rig = await provider.advance!(passed, request, t.ctx)
    expect(rig.data['stage']).toBe('rig')
    expect(fake.uploads).toHaveLength(2)
    expect(fake.calls('POST', '/animations/rig')[1]?.json?.['input']).toBe(fake.uploads[1]?.token)
  })
})
