import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import { redactText } from '@main/bootstrap/redact'
import { createIpcEventEmitter } from '@main/ipc/events'
import { dispatchIpc } from '@main/ipc/router'
import type { IpcRouterDeps } from '@main/ipc/router'
import { forgetSecrets, rememberSecret, scrubSecrets, scrubSecretsDeep, scrubThrown, scrubbing } from '@main/secrets/scrub'
import { createSecretStoreCore } from '@main/secrets/store'
import type { SecretCipher } from '@main/secrets/store'
import { tempDirs, testLogger } from './helpers'

const KEY = 'sk-modelwrightUnitTestKey0123456789abcdef'
const dirs = tempDirs('m3d-scrub-')

afterEach(() => {
  forgetSecrets()
  dirs.cleanup()
})

describe('scrubSecrets', () => {
  it('replaces every occurrence of a known value with its tail', () => {
    rememberSecret(KEY)
    const text = `Incorrect API key provided: ${KEY}. Check ${KEY} again.`
    expect(scrubSecrets(text)).toBe('Incorrect API key provided: ••••cdef. Check ••••cdef again.')
  })

  it('replaces the URL-encoded form', () => {
    rememberSecret('p@ss w/rd+1')
    expect(scrubSecrets('http://user:p%40ss%20w%2Frd%2B1@proxy.local:8080 refused')).toBe('http://user:••••@proxy.local:8080 refused'.replace('••••', '••••+1'))
    expect(scrubSecrets('password was p@ss w/rd+1')).toBe('password was ••••+1')
  })

  it('leaves unknown and short values alone', () => {
    expect(scrubSecrets(`nothing known: ${KEY}`)).toBe(`nothing known: ${KEY}`)
    rememberSecret('abcd')
    expect(scrubSecrets('abcd is an ordinary word here: abcdef')).toBe('abcd is an ordinary word here: abcdef')
  })

  it('shows at most a quarter of a value', () => {
    rememberSecret('abcdefgh')
    expect(scrubSecrets('x abcdefgh y')).toBe('x ••••gh y')
    rememberSecret('abcdef7')
    expect(scrubSecrets('abcdef7')).toBe('••••7')
  })
})

describe('scrubSecretsDeep', () => {
  it('returns the same object when it holds no secret', () => {
    rememberSecret(KEY)
    const payload = { jobs: [{ id: 'job_1', error: { message: 'timeout' } }], bytes: new Uint8Array([1, 2, 3]) }
    expect(scrubSecretsDeep(payload)).toBe(payload)
  })

  it('copies only the path to a changed string', () => {
    rememberSecret(KEY)
    const untouched = { name: 'crate' }
    const bytes = new Uint8Array([1, 2, 3])
    const payload = { a: untouched, bytes, list: ['ok', { error: { message: `bad key ${KEY}`, details: { echoed: [KEY] } } }], when: new Date(0) }
    const clean = scrubSecretsDeep(payload)
    expect(clean).not.toBe(payload)
    expect(clean.a).toBe(untouched)
    expect(clean.bytes).toBe(bytes)
    expect(clean.when).toBe(payload.when)
    expect(JSON.stringify(clean)).not.toContain(KEY)
    expect((clean.list[1] as { error: { message: string } }).error.message).toBe('bad key ••••cdef')
    expect(JSON.stringify(payload.list)).toContain(KEY)
  })
})

describe('scrubThrown', () => {
  it('cleans an AppFailure in place', () => {
    rememberSecret(KEY)
    const cause = new Error('raw')
    const failure = new AppFailure(appError('auth', `Rejected: ${KEY}`, { messageZh: `密钥被拒绝：${KEY}`, details: { body: `{"key":"${KEY}"}` } }), { cause })
    const out = scrubThrown(failure)
    expect(out).toBe(failure)
    expect(failure.error.kind).toBe('auth')
    expect(failure.message).toBe('Rejected: ••••cdef')
    expect(failure.error.messageZh).toBe('密钥被拒绝：••••cdef')
    expect(JSON.stringify(failure.error)).not.toContain(KEY)
    expect(failure.cause).toBe(cause)
  })

  it('cleans plain errors and strings', () => {
    rememberSecret(KEY)
    const error = new TypeError(`fetch failed for ${KEY}`)
    expect(scrubThrown(error)).toBe(error)
    expect(error.message).toBe('fetch failed for ••••cdef')
    expect(scrubThrown(`oops ${KEY}`)).toBe('oops ••••cdef')
    expect(scrubThrown(42)).toBe(42)
  })
})

describe('scrubbing', () => {
  const adapter = {
    id: 'hunyuan',
    prefix: 'echo',
    describe(this: { prefix: string }, text: string) {
      return { said: `${this.prefix}: ${text}` }
    },
    async testKey(text: string) {
      return { ok: false, message: { zh: `拒绝 ${text}`, en: `rejected ${text}`, ja: `rejected ${text}` } }
    },
    explode(text: string): never {
      throw new AppFailure(appError('auth', `sync ${text}`))
    },
    async reject(text: string): Promise<never> {
      throw new AppFailure(appError('provider', `async ${text}`))
    }
  }

  it('cleans results and errors of wrapped methods', async () => {
    rememberSecret(KEY)
    const wrapped = scrubbing(adapter)
    expect(wrapped.id).toBe('hunyuan')
    expect(wrapped.describe(KEY)).toEqual({ said: 'echo: ••••cdef' })
    expect(await wrapped.testKey(KEY)).toEqual({ ok: false, message: { zh: '拒绝 ••••cdef', en: 'rejected ••••cdef', ja: 'rejected ••••cdef' } })
    expect(() => wrapped.explode(KEY)).toThrow('sync ••••cdef')
    await expect(wrapped.reject(KEY)).rejects.toMatchObject({ error: { kind: 'provider', message: 'async ••••cdef' } })
    expect(wrapped.testKey).toBe(wrapped.testKey)
  })
})

describe('scrubbing call sites', () => {
  const cipher: SecretCipher = {
    isAvailable: () => Promise.resolve(true),
    encrypt: (plain) => Promise.resolve(Buffer.from(`enc:${plain}`, 'utf8')),
    decrypt: (data) => Promise.resolve({ result: Buffer.from(data).toString('utf8').slice(4), shouldReEncrypt: false })
  }

  it('reports a value when the store saves or decrypts it', async () => {
    const data = dirs.make()
    const seen: string[] = []
    const store = createSecretStoreCore({ paths: { data }, log: testLogger(), cipher, onPlain: (value) => seen.push(value) })
    await store.set('hunyuan', `  ${KEY}\n`)
    expect(seen).toEqual([KEY])

    const afterRestart: string[] = []
    const again = createSecretStoreCore({ paths: { data }, log: testLogger(), cipher, onPlain: (value) => afterRestart.push(value) })
    expect(await again.get('hunyuan')).toBe(KEY)
    expect(afterRestart).toEqual([KEY])
  })

  const routerDeps = (handler: () => unknown): IpcRouterDeps =>
    ({
      services: {},
      handlers: { 'app:info': handler },
      isTrustedSender: () => true,
      log: testLogger(),
      checkResults: false
    }) as unknown as IpcRouterDeps
  const event = { senderFrame: { url: 'm3d-app://app/index.html', parent: null }, sender: { id: 1 } }

  it('removes stored values from invoke results and errors', async () => {
    rememberSecret(KEY)
    const ok = await dispatchIpc(routerDeps(() => ({ message: { zh: `错误：${KEY}`, en: `bad ${KEY}`, ja: `bad ${KEY}` } })), event as never, 'app:info', undefined)
    expect(ok.ok).toBe(true)
    expect(JSON.stringify(ok)).not.toContain(KEY)
    expect(JSON.stringify(ok)).toContain('••••cdef')

    const failed = await dispatchIpc(
      routerDeps(() => {
        throw new AppFailure(appError('auth', `Tencent says: ${KEY}`, { details: { raw: KEY } }))
      }),
      event as never,
      'app:info',
      undefined
    )
    expect(failed.ok).toBe(false)
    expect(JSON.stringify(failed)).not.toContain(KEY)
  })

  it('removes stored values from events', () => {
    rememberSecret(KEY)
    const sent: unknown[][] = []
    const emitter = createIpcEventEmitter({ targets: () => [{ isDestroyed: () => false, send: (...args: unknown[]) => void sent.push(args) }], log: testLogger() })
    emitter.emit('app:notice', { level: 'error', message: { zh: `代理拒绝：${KEY}`, en: `proxy said ${KEY}`, ja: `proxy said ${KEY}` } })
    expect(sent.length).toBe(1)
    expect(JSON.stringify(sent)).not.toContain(KEY)
  })

  it('removes stored values from log lines', () => {
    rememberSecret('Zq9vT2mXw4Lr8HcY1sNd')
    expect(redactText('proxy auth failed for user bob with Zq9vT2mXw4Lr8HcY1sNd')).toBe('proxy auth failed for user bob with ••••1sNd')
  })
})
