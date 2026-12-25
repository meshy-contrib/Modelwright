import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppFailure } from '@shared/common'
import { SECRET_SLOTS } from '@shared/domain/settings'
import type { SecretStatus } from '@shared/domain/settings'
import { createSecretStoreCore, hintOf, SECRETS_FILE } from '@main/secrets/store'
import type { SecretCipher } from '@main/secrets/store'
import { tempDirs, testLogger } from './helpers'

const dirs = tempDirs('m3d-secrets-')
afterEach(() => dirs.cleanup())

/** Stands in for DPAPI: XOR with a per-machine key plus the version of the OS key. */
function fakeCipher(machine = 'pc-1', options: { available?: boolean; version?: 'v1' | 'v2' } = {}): SecretCipher & { decrypts: number } {
  const version = options.version ?? 'v1'
  const key = Buffer.from(machine)
  const xor = (data: Uint8Array): Buffer => Buffer.from(data.map((b, i) => b ^ (key[i % key.length] ?? 0)))
  const cipher = {
    decrypts: 0,
    isAvailable: () => Promise.resolve(options.available ?? true),
    encrypt: (plain: string) => Promise.resolve(xor(Buffer.from(`${version}:${plain}`, 'utf8'))),
    decrypt: (data: Uint8Array) => {
      cipher.decrypts++
      const text = xor(data).toString('utf8')
      if (!/^v[12]:/.test(text)) return Promise.reject(new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString'))
      return Promise.resolve({ result: text.slice(3), shouldReEncrypt: !text.startsWith(version) })
    }
  }
  return cipher
}

function setup(cipher: SecretCipher = fakeCipher(), data = dirs.make()): { data: string; file: string; log: ReturnType<typeof testLogger>; store: ReturnType<typeof createSecretStoreCore> } {
  const log = testLogger()
  let tick = Date.parse('2026-10-04T08:00:00.000Z')
  const store = createSecretStoreCore({ paths: { data }, log, cipher, clock: { now: () => (tick += 1000) } })
  return { data, file: path.join(data, SECRETS_FILE), log, store }
}

const KEY = 'tsk_unit_0123456789abcdefWXYZ'

describe('secret store', () => {
  it('starts with every slot empty', async () => {
    const { store } = setup()
    const status = await store.status()
    expect(status.map((s) => s.slot)).toEqual(SECRET_SLOTS.map((s) => s.slot))
    expect(status.every((s) => !s.present && s.hint === null && !s.needsReentry)).toBe(true)
    expect(await store.get('tripo')).toBeNull()
  })

  it('encrypts a value and reports only a hint', async () => {
    const { store, file } = setup()
    const status = await store.set('tripo', `  ${KEY}\r\n`)
    expect(status).toEqual({
      slot: 'tripo',
      present: true,
      hint: 'WXYZ',
      updatedAt: '2026-10-04T08:00:01.000Z',
      valid: null,
      lastTestedAt: null,
      region: null,
      needsReentry: false
    })
    expect(await store.get('tripo')).toBe(KEY)
    const onDisk = readFileSync(file, 'utf8')
    expect(onDisk).not.toContain(KEY)
    expect(onDisk).not.toContain('0123456789')
    expect(JSON.stringify(status)).not.toContain('0123456789')
    expect(JSON.stringify(await store.status())).not.toContain('0123456789')
  })

  it('keeps values across instances', async () => {
    const first = setup()
    await first.store.set('meshy', 'msy_abcdefghijklmnop')
    await first.store.setMeta('meshy', { valid: true, lastTestedAt: '2026-10-04T09:00:00.000Z' })
    const second = setup(fakeCipher(), first.data)
    expect(await second.store.get('meshy')).toBe('msy_abcdefghijklmnop')
    expect(await second.store.statusOf('meshy')).toMatchObject({ present: true, valid: true, lastTestedAt: '2026-10-04T09:00:00.000Z', hint: 'mnop' })
  })

  it('asks for a new entry when a value no longer decrypts', async () => {
    const first = setup(fakeCipher('pc-1'))
    await first.store.set('tripo', KEY)
    await first.store.setMeta('tripo', { valid: true, region: 'cn', lastTestedAt: '2026-10-04T09:00:00.000Z' })
    const moved = setup(fakeCipher('OMEGA-other-machine'), first.data)
    expect(await moved.store.get('tripo')).toBeNull()
    expect(await moved.store.statusOf('tripo')).toEqual({
      slot: 'tripo',
      present: false,
      hint: 'WXYZ',
      updatedAt: '2026-10-04T08:00:01.000Z',
      valid: null,
      lastTestedAt: null,
      region: null,
      needsReentry: true
    })
    expect(moved.log.lines.some((l) => l.level === 'warn' && l.message.includes('cannot be decrypted'))).toBe(true)
    const status = await moved.store.set('tripo', KEY)
    expect(status.present).toBe(true)
    expect(status.needsReentry).toBe(false)
    expect(await moved.store.get('tripo')).toBe(KEY)
  })

  it('resets test result and region when a new value is stored', async () => {
    const { store } = setup()
    await store.set('tripo', KEY)
    const tested = await store.setMeta('tripo', { valid: true, lastTestedAt: '2026-10-04T09:00:00.000Z', region: 'cn' })
    expect(tested).toMatchObject({ valid: true, region: 'cn', lastTestedAt: '2026-10-04T09:00:00.000Z' })
    expect(await store.setMeta('tripo', { valid: false })).toMatchObject({ valid: false, region: 'cn' })
    expect(await store.set('tripo', 'tsk_another_key_0000000000')).toMatchObject({ valid: null, region: null, lastTestedAt: null, hint: '0000' })
  })

  it('ignores metadata for an empty slot', async () => {
    const { store } = setup()
    let events = 0
    store.onChanged(() => events++)
    expect(await store.setMeta('meshy', { valid: true })).toMatchObject({ present: false, valid: null })
    expect(events).toBe(0)
  })

  it('notifies listeners about each change', async () => {
    const { store } = setup()
    const seen: SecretStatus[][] = []
    const off = store.onChanged((s) => seen.push(s))
    await store.set('llm.anthropic', 'sk-ant-0123456789abcdef')
    await store.setMeta('llm.anthropic', { valid: true })
    await store.setMeta('llm.anthropic', { valid: true })
    await store.delete('llm.anthropic')
    await store.delete('llm.anthropic')
    expect(seen).toHaveLength(3)
    expect(seen.every((list) => list.length === SECRET_SLOTS.length)).toBe(true)
    const of = (i: number): SecretStatus | undefined => seen[i]?.find((s) => s.slot === 'llm.anthropic')
    expect(of(0)).toMatchObject({ present: true, valid: null })
    expect(of(1)).toMatchObject({ present: true, valid: true })
    expect(of(2)).toMatchObject({ present: false, hint: null })
    off()
    await store.set('meshy', 'msy_abcdefghijklmnop')
    expect(seen).toHaveLength(3)
    expect(await store.get('llm.anthropic')).toBeNull()
  })

  it('refuses to store without OS encryption', async () => {
    const { store, file } = setup(fakeCipher('pc-1', { available: false }))
    const error = await store.set('tripo', KEY).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppFailure)
    expect((error as AppFailure).error.kind).toBe('unsupported')
    expect(() => readFileSync(file)).toThrow()
  })

  it('rejects an empty value', async () => {
    const { store } = setup()
    await expect(store.set('tripo', '   ')).rejects.toMatchObject({ error: { kind: 'validation' } })
  })

  it('trims keys but keeps the spaces of a proxy password', async () => {
    const { store } = setup()
    await store.set('proxy.password', ' pass word \r\n')
    expect(await store.get('proxy.password')).toBe(' pass word ')
    await store.set('meshy', '  msy_0123456789abcdef \n')
    expect(await store.get('meshy')).toBe('msy_0123456789abcdef')
  })

  it('stores a new ciphertext when the OS asks to re-encrypt', async () => {
    const first = setup()
    const stored = (): { ct: string } => (JSON.parse(readFileSync(first.file, 'utf8')) as { items: { tripo: { ct: string } } }).items.tripo
    await first.store.set('tripo', KEY)
    const before = stored()
    const second = setup(fakeCipher('pc-1', { version: 'v2' }), first.data)
    let events = 0
    second.store.onChanged(() => events++)
    expect(await second.store.get('tripo')).toBe(KEY)
    await vi.waitFor(() => expect(stored().ct).not.toBe(before.ct))
    const { ct } = stored()
    expect(stored()).toEqual({ ...before, ct })
    expect(events).toBe(0)
    expect(await second.store.get('tripo')).toBe(KEY)
    const third = setup(fakeCipher('pc-1', { version: 'v2' }), first.data)
    expect(await third.store.get('tripo')).toBe(KEY)
    await third.store.setMeta('tripo', { valid: true })
    expect(stored().ct).toBe(ct)
  })

  it('decrypts each value once', async () => {
    const first = setup()
    await first.store.set('tripo', KEY)
    const cipher = fakeCipher()
    const second = setup(cipher, first.data)
    await second.store.get('tripo')
    await second.store.get('tripo')
    await second.store.status()
    expect(cipher.decrypts).toBe(1)
  })

  it('ignores a corrupt file, unknown slots and malformed entries', async () => {
    const data = dirs.make()
    writeFileSync(path.join(data, SECRETS_FILE), '{ not json')
    const corrupt = setup(fakeCipher(), data)
    expect((await corrupt.store.status()).every((s) => !s.present)).toBe(true)
    expect(readFileSync(path.join(data, 'secrets.corrupt.json'), 'utf8')).toBe('{ not json')

    const data2 = dirs.make()
    writeFileSync(
      path.join(data2, SECRETS_FILE),
      JSON.stringify({ v: 1, items: { bogus: { ct: 'AAAA', hint: 'x', updatedAt: 'y' }, tripo: { hint: 'no ciphertext' }, meshy: 42 } })
    )
    const odd = setup(fakeCipher(), data2)
    expect((await odd.store.status()).every((s) => !s.present && !s.needsReentry)).toBe(true)
  })

  it('keeps every value of concurrent writes', async () => {
    const { store, file } = setup()
    await Promise.all([
      store.set('tripo', KEY),
      store.set('meshy', 'msy_abcdefghijklmnop'),
      store.set('hunyuan', 'sk-hunyuan-0123456789'),
      store.set('proxy.password', 'p@ss')
    ])
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { items: Record<string, unknown> }
    expect(Object.keys(doc.items).sort()).toEqual(['hunyuan', 'meshy', 'proxy.password', 'tripo'])
  })
})

describe('hintOf', () => {
  it('shows at most a quarter of the value', () => {
    expect(hintOf('tsk_0123456789abcd')).toBe('abcd')
    expect(hintOf('12345678')).toBe('78')
    expect(hintOf('p@ss')).toBe('s')
    expect(hintOf('abc')).toBe('')
  })
})
