// `<data>/secrets.json`: { v: 1, items: { <slot>: { ct, hint, updatedAt, valid, lastTestedAt, region } } }
// `ct` is base64 ciphertext. Changes fail with `io` while the file exists but cannot be read (EBUSY, EACCES).

import { copyFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { AppFailure, appError, errnoCode, messageOf } from '@shared/common'
import type { Clock, Logger } from '@shared/common'
import { SECRET_SLOTS } from '@shared/domain/settings'
import type { SecretSlot, SecretStatus } from '@shared/domain/settings'
import { writeFileAtomic } from '../settings/atomicFile'
import type { AppPaths } from '../settings/types'
import type { SecretMeta, SecretStore } from './types'

export interface SecretCipher {
  isAvailable(): Promise<boolean>
  encrypt(plain: string): Promise<Uint8Array>
  decrypt(data: Uint8Array): Promise<{ result: string; shouldReEncrypt: boolean }>
}

export interface SecretStoreCoreDeps {
  paths: Pick<AppPaths, 'data'>
  log: Logger
  clock?: Pick<Clock, 'now'>
  cipher: SecretCipher
  onPlain?: (value: string, slot: SecretSlot) => void
}

export const SECRETS_FILE = 'secrets.json'

const itemSchema = z.object({
  ct: z.string().min(1),
  hint: z.string(),
  updatedAt: z.string(),
  valid: z.boolean().nullable().catch(null),
  lastTestedAt: z.string().nullable().catch(null),
  region: z.string().nullable().catch(null)
})
type StoredItem = z.infer<typeof itemSchema>

const KNOWN_SLOTS: ReadonlySet<string> = new Set(SECRET_SLOTS.map((s) => s.slot))

// locks by antivirus or sync clients last milliseconds
const READ_ATTEMPTS = 3
const READ_RETRY_MS = 40

interface Loaded {
  map: Map<SecretSlot, StoredItem>
  readable: boolean
}

export function hintOf(value: string): string {
  const shown = Math.min(4, Math.floor(value.length / 4))
  return shown > 0 ? value.slice(-shown) : ''
}

/** Older files keep the Tripo key of either region under `tripo`, or a second one under `tripo_second`. */
function migrateTripoSlots(entries: Record<string, unknown>, loaded: Map<SecretSlot, StoredItem>): boolean {
  let changed = false
  const interim = itemSchema.safeParse(entries['tripo_second'])
  if (interim.success && !loaded.has('tripo_global')) {
    loaded.set('tripo_global', interim.data)
    changed = true
  }
  const cn = loaded.get('tripo')
  const global = loaded.get('tripo_global')
  if (cn !== undefined && cn.region === 'global' && (global === undefined || global.region !== 'global')) {
    loaded.set('tripo_global', cn)
    if (global !== undefined) loaded.set('tripo', global)
    else loaded.delete('tripo')
    changed = true
  }
  return changed
}

export function createSecretStoreCore(deps: SecretStoreCoreDeps): SecretStore {
  const log = deps.log.child('secrets')
  const file = path.join(deps.paths.data, SECRETS_FILE)
  const now = (): string => new Date(deps.clock?.now() ?? Date.now()).toISOString()
  const listeners = new Set<(status: SecretStatus[]) => void>()

  /** null until a read succeeded or found no file */
  let items: Map<SecretSlot, StoredItem> | null = null
  let loading: Promise<Loaded> | null = null
  let readFailureLogged = false
  const decrypted = new Map<string, string>()
  const undecryptable = new Set<string>()
  let queue: Promise<unknown> = Promise.resolve()

  function load(): Promise<Loaded> {
    if (items) return Promise.resolve({ map: items, readable: true })
    loading ??= readItems().finally(() => {
      loading = null
    })
    return loading
  }

  async function readItems(): Promise<Loaded> {
    let text: string | null = null
    const attempts = readFailureLogged ? 1 : READ_ATTEMPTS
    for (let attempt = 1; ; attempt++) {
      try {
        text = await readFile(file, 'utf8')
        break
      } catch (error) {
        const code = errnoCode(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') break
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS * attempt))
          continue
        }
        if (!readFailureLogged) {
          log.error('cannot read the secrets file', { error: messageOf(error) })
        }
        readFailureLogged = true
        return { map: new Map(), readable: false }
      }
    }
    readFailureLogged = false
    const loaded = new Map<SecretSlot, StoredItem>()
    let migrated = false
    if (text !== null) {
      try {
        const doc: unknown = JSON.parse(text)
        const entries = typeof doc === 'object' && doc !== null && 'items' in doc ? (doc as { items: unknown }).items : null
        if (typeof entries === 'object' && entries !== null) {
          for (const [slot, value] of Object.entries(entries)) {
            const parsed = itemSchema.safeParse(value)
            if (KNOWN_SLOTS.has(slot) && parsed.success) loaded.set(slot as SecretSlot, parsed.data)
          }
          if (migrateTripoSlots(entries as Record<string, unknown>, loaded)) migrated = true
        }
      } catch (error) {
        // copy for inspection before the next write
        await copyFile(file, path.join(deps.paths.data, 'secrets.corrupt.json')).catch(() => undefined)
        log.warn('secrets file is not valid JSON', { error: messageOf(error) })
      }
    }
    items = loaded
    if (migrated) await persist(loaded).catch(() => undefined)
    return { map: loaded, readable: true }
  }

  async function persist(map: Map<SecretSlot, StoredItem>): Promise<void> {
    const out: Record<string, StoredItem> = {}
    for (const { slot } of SECRET_SLOTS) {
      const item = map.get(slot)
      if (item) out[slot] = item
    }
    try {
      await writeFileAtomic(file, JSON.stringify({ v: 1, items: out }, null, 2))
    } catch (cause) {
      log.error('cannot write the secrets file', { file, code: errnoCode(cause), error: messageOf(cause) })
      throw new AppFailure(
        appError('io', 'Could not save the key. Check that the data folder can be written to.', {
          messageZh: '无法保存密钥，请检查数据目录是否可写',
          messageJa: 'API キーを保存できませんでした。データフォルダーに書き込めるか確認してください',
          details: { file, code: errnoCode(cause) }
        }),
        { cause }
      )
    }
  }

  /** null = not decryptable right now */
  async function reveal(slot: SecretSlot, item: StoredItem): Promise<string | null> {
    const cached = decrypted.get(item.ct)
    if (cached !== undefined) return cached
    try {
      const { result, shouldReEncrypt } = await deps.cipher.decrypt(Buffer.from(item.ct, 'base64'))
      deps.onPlain?.(result, slot)
      decrypted.set(item.ct, result)
      undecryptable.delete(item.ct)
      if (shouldReEncrypt) void reEncrypt(slot, item.ct, result)
      return result
    } catch (error) {
      // the data folder moved to another PC or account, or the encryptor failed for a moment
      if (!undecryptable.has(item.ct)) {
        undecryptable.add(item.ct)
        log.warn('stored key cannot be decrypted on this machine', { slot, error: messageOf(error) })
      }
      return null
    }
  }

  /** For when the OS rotated its key. */
  function reEncrypt(slot: SecretSlot, oldCt: string, plain: string): Promise<void> {
    return mutate(async (map) => {
      const item = map.get(slot)
      if (!item || item.ct !== oldCt) return false
      const ct = Buffer.from(await deps.cipher.encrypt(plain)).toString('base64')
      map.set(slot, { ...item, ct })
      decrypted.delete(oldCt)
      decrypted.set(ct, plain)
      return true
    }, false).catch((error: unknown) => log.warn('re-encryption failed', { slot, error: messageOf(error) }))
  }

  async function statusFor(slot: SecretSlot, map: Map<SecretSlot, StoredItem>): Promise<SecretStatus> {
    const item = map.get(slot)
    if (!item) {
      return { slot, present: false, hint: null, updatedAt: null, valid: null, lastTestedAt: null, region: null, needsReentry: false }
    }
    const usable = (await reveal(slot, item)) !== null
    return {
      slot,
      present: usable,
      hint: item.hint,
      updatedAt: item.updatedAt,
      valid: usable ? item.valid : null,
      lastTestedAt: usable ? item.lastTestedAt : null,
      region: usable ? item.region : null,
      needsReentry: !usable
    }
  }

  async function statusAll(): Promise<SecretStatus[]> {
    const { map } = await load()
    const out: SecretStatus[] = []
    for (const { slot } of SECRET_SLOTS) out.push(await statusFor(slot, map))
    return out
  }

  function mutate(change: (map: Map<SecretSlot, StoredItem>) => Promise<boolean> | boolean, notify = true): Promise<void> {
    const run = queue.then(async () => {
      const { map, readable } = await load()
      if (!readable) {
        throw new AppFailure(
          appError('io', 'The key file cannot be read right now, so the change was not saved. Try again later', {
            messageZh: '密钥文件暂时无法读取，本次更改未保存，请稍后重试',
            messageJa: 'キーのファイルを一時的に読み込めないため、今回の変更は保存されていません。しばらくしてからもう一度お試しください',
            retryable: true,
            details: { file }
          })
        )
      }
      const draft = new Map(map)
      if (!(await change(draft))) return
      await persist(draft)
      items = draft
      if (!notify || listeners.size === 0) return
      const status = await statusAll()
      for (const listener of [...listeners]) {
        try {
          listener(status)
        } catch (error) {
          log.error('secrets listener failed', { error: messageOf(error) })
        }
      }
    })
    queue = run.catch(() => undefined)
    return run
  }

  return {
    async get(slot) {
      const item = (await load()).map.get(slot)
      return item ? reveal(slot, item) : null
    },

    async set(slot, value) {
      // pasted keys are trimmed, but a password may begin or end with a space
      const plain = slot === 'proxy.password' ? value.replace(/[\r\n]+$/, '') : value.trim()
      if (plain.length === 0) {
        throw new AppFailure(appError('validation', 'The key cannot be empty', { messageZh: '密钥不能为空', messageJa: 'API キーを入力してください' }))
      }
      if (!(await deps.cipher.isAvailable())) {
        throw new AppFailure(
          appError('unsupported', 'The system’s encryption service is not available, so the key cannot be saved', {
            messageZh: '系统加密服务不可用，无法保存密钥',
            messageJa: 'システムの暗号化サービスを使えないため、API キーを保存できません'
          })
        )
      }
      deps.onPlain?.(plain, slot)
      let ct: string
      try {
        ct = Buffer.from(await deps.cipher.encrypt(plain)).toString('base64')
      } catch (cause) {
        log.error('the OS encryptor refused a value', { slot, error: messageOf(cause) })
        throw new AppFailure(appError('unsupported', 'The key could not be encrypted, so it was not saved', { messageZh: '密钥加密失败，未保存', messageJa: 'API キーを暗号化できなかったため、保存されていません' }), { cause })
      }
      await mutate((map) => {
        map.set(slot, { ct, hint: hintOf(plain), updatedAt: now(), valid: null, lastTestedAt: null, region: null })
        decrypted.set(ct, plain)
        return true
      })
      return statusFor(slot, (await load()).map)
    },

    async delete(slot) {
      await mutate((map) => {
        const item = map.get(slot)
        if (!item) return false
        decrypted.delete(item.ct)
        undecryptable.delete(item.ct)
        return map.delete(slot)
      })
    },

    async setMeta(slot, meta: Partial<SecretMeta>) {
      await mutate((map) => {
        const item = map.get(slot)
        if (!item) return false
        const next: StoredItem = {
          ...item,
          valid: meta.valid !== undefined ? meta.valid : item.valid,
          lastTestedAt: meta.lastTestedAt !== undefined ? meta.lastTestedAt : item.lastTestedAt,
          region: meta.region !== undefined ? meta.region : item.region
        }
        if (next.valid === item.valid && next.lastTestedAt === item.lastTestedAt && next.region === item.region) return false
        map.set(slot, next)
        return true
      })
      return statusFor(slot, (await load()).map)
    },

    status: statusAll,

    async statusOf(slot) {
      return statusFor(slot, (await load()).map)
    },

    onChanged(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
