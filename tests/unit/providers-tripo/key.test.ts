import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toAppError } from '@shared/common'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { FakeTripo } from './fake-tripo'
import { cleanupTempDirs, makeContext } from './helpers'

const provider = createTripoProvider()
const down = (): Error => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
let fake: FakeTripo

beforeEach(() => {
  fake = new FakeTripo()
  fake.keys = { cn: null, global: null }
})
afterEach(cleanupTempDirs)

describe('tripo key test', () => {
  it('rejects a key that both regions refuse', async () => {
    const result = await provider.testKey(makeContext({ fetch: fake.fetch }).ctx, 'tripo')
    expect(result).toMatchObject({ ok: false, failure: 'auth', region: null })
  })

  it('reports a network failure when a region cannot be reached', async () => {
    fake.unreachable = { global: down() }
    const half = await provider.testKey(makeContext({ fetch: fake.fetch }).ctx, 'tripo')
    expect(half).toMatchObject({ ok: false, failure: 'network' })
    expect(half.message.en).toMatch(/^One Tripo region rejected the key.*Tripo could not be reached/)

    fake.unreachable = { cn: down(), global: down() }
    const none = await provider.testKey(makeContext({ fetch: fake.fetch }).ctx, 'tripo')
    expect(none).toMatchObject({ ok: false, failure: 'network', message: { en: 'Tripo could not be reached: check the network or the proxy settings' } })
  })

  it('names the region a key in the wrong field belongs to', async () => {
    fake.keys = { cn: 'tsk_cn_test', global: null }
    const result = await provider.testKey(makeContext({ fetch: fake.fetch, key: null, secrets: { tripo_global: 'tsk_cn_test' } }).ctx, 'tripo_global')
    expect(result).toMatchObject({ ok: false, failure: 'auth', message: { en: expect.stringContaining('China') } })
  })
})

describe('tripo balance', () => {
  it('names the pinned region when its key is missing', async () => {
    const error = await provider.balance(makeContext({ fetch: fake.fetch, settings: { region: 'global' } }).ctx).then(() => null, toAppError)
    expect(error).toMatchObject({ kind: 'auth', message: expect.stringMatching(/^Tripo is pinned to the global region/) })
  })

  it('keeps the technical cause of a network failure out of the message', async () => {
    fake.unreachable = { cn: down(), global: down() }
    const error = await provider.balance(makeContext({ fetch: fake.fetch }).ctx).then(() => null, toAppError)
    expect(error).toMatchObject({ kind: 'network', message: 'Could not reach the provider. Check the network or the proxy.', provider: { message: 'fetch failed' } })
  })
})
