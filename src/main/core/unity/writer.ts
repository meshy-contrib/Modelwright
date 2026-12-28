// Files are staged in `.modelwright-staging-<8 hex>~` (Unity ignores a leading "." and a trailing "~") and renamed
// into place: each `.meta` before its asset, the sidecar last (its import starts the plugin's pipeline).
// A failed or interrupted commit is rolled back from the journal and the copies in `.modelwright-undo-<8 hex>~`.
// A file someone changed after the commit was cut off stays as it is.

import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AppFailure, appError, detailsOf, errnoCode } from '@shared/common'
import type { ManifestFile, SidecarTextureRole } from '@shared/bridge/sidecar'
import { DEFAULT_RETRY, ioFailure, present, removeWithRetry, renameWithRetry, withBusyRetry } from './fs-retry'
import type { RetryPolicy } from './fs-retry'
import { unityGuid } from './guid'
import { metaFolder, metaGuidOnly, metaTextureV12 } from './meta'
import { assertSafeFileName, isSafeFileName, normalizeAssetsRelative, toPosix } from './paths'
import { serializeSidecar } from './sidecar'
import type { DeliveryFileSpec, DeliveryWritePlan, DeliveryWriteResult, OwnedFile, WriteDelivery } from './types'
import { entryKind, removeTree } from '@main/fsRemove'
import { writeFileAtomic } from '@main/settings/atomicFile'
import { hashFile } from '../library/fsx'

/** Windows MAX_PATH is 260 including the terminating NUL. */
const MAX_ABSOLUTE_PATH = 259
const STAGING_PREFIX = '.modelwright-staging-'
const UNDO_PREFIX = '.modelwright-undo-'
const JOURNAL = 'journal.json'
const UNFINISHED_JOURNAL = /^journal\.json\..+\.tmp$/
const STALE_STAGING_MS = 10 * 60_000

const TEXTURE_ROLES: readonly string[] = ['baseColor', 'normal', 'mask', 'emission']

function isTextureRole(role: DeliveryFileSpec['role']): role is SidecarTextureRole {
  return TEXTURE_ROLES.includes(role)
}

function ancestorsInsideAssets(projectDir: string, targetAbs: string): string[] {
  const assets = path.join(projectDir, 'Assets')
  const out: string[] = []
  for (let d = targetAbs; d.length > assets.length && d.startsWith(assets); d = path.dirname(d)) out.unshift(d)
  return out
}

async function removeStaleStaging(parentAbs: string): Promise<void> {
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(parentAbs, { withFileTypes: true })
  } catch {
    return
  }
  const now = Date.now()
  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith(STAGING_PREFIX) || !e.name.endsWith('~')) continue
    const abs = path.join(parentAbs, e.name)
    try {
      const stat = await fs.promises.stat(abs)
      if (now - stat.mtimeMs > STALE_STAGING_MS) await removeTree(abs)
    } catch {
      // best effort
    }
  }
}

interface SavedFile {
  name: string
  sha256: string
}

/** Written atomically into the undo folder before each step. */
interface UndoJournal {
  version: 1
  target: string
  state: 'committing' | 'done' | 'undone'
  backups: SavedFile[]
  placing: string[]
  /** Digests of the new files. Journals of 0.1.37 and older have none. */
  placed?: SavedFile[]
  createdMetas: SavedFile[]
  movedStale: SavedFile[]
  createdTarget: boolean
  createdTargetMeta: string | null
}

function isSavedFiles(value: unknown): value is SavedFile[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'object' && v !== null && typeof (v as SavedFile).name === 'string' && isSafeFileName((v as SavedFile).name) && typeof (v as SavedFile).sha256 === 'string')
}

function parseJournal(text: string): UndoJournal | null {
  try {
    const j = JSON.parse(text) as Partial<UndoJournal>
    const ok =
      j.version === 1 &&
      typeof j.target === 'string' &&
      (j.state === 'committing' || j.state === 'done' || j.state === 'undone') &&
      isSavedFiles(j.backups) &&
      (j.placed === undefined || isSavedFiles(j.placed)) &&
      isSavedFiles(j.createdMetas) &&
      isSavedFiles(j.movedStale) &&
      Array.isArray(j.placing) &&
      j.placing.every((n) => typeof n === 'string' && isSafeFileName(n)) &&
      typeof j.createdTarget === 'boolean' &&
      (j.createdTargetMeta === null || typeof j.createdTargetMeta === 'string')
    return ok ? (j as UndoJournal) : null
  } catch {
    return null
  }
}

const activeUndo = new Set<string>()

/** Part of the undo folder's name, identifies the delivery folder when the journal is unreadable. */
export function undoKeyOf(targetRel: string): string {
  return createHash('sha256').update(targetRel.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 8)
}

const sha256Of = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

export async function sha256File(file: string): Promise<string> {
  return (await hashFile(file)).sha256
}

/** By digest. Without one (sidecar, dry run on an older folder): same size and not newer than `notAfterMs`. */
export async function stillHolds(abs: string, o: OwnedFile | undefined): Promise<boolean> {
  if (o === undefined) return false
  const stat = await fs.promises.lstat(abs)
  if (!stat.isFile()) return false
  if (o.sha256 !== null) return (await sha256File(abs)) === o.sha256
  // every version writes the sidecar last, so an unchanged file is not newer
  if (o.notAfterMs === null || !(stat.mtimeMs <= o.notAfterMs)) return false
  return o.bytes === null || stat.size === o.bytes
}

/** Copies keep the read-only flag of their source. */
async function discard(file: string): Promise<void> {
  await fs.promises.chmod(file, 0o666).catch(() => undefined)
  await fs.promises.rm(file, { force: true })
}

/** Restores file by file. Throws when one could not be restored, the undo folder then stays for the next attempt. */
async function rollBack(targetAbs: string, undo: string, journal: UndoJournal, retry: RetryPolicy): Promise<void> {
  const failed: string[] = []
  const attempt = async (name: string, step: () => Promise<void>): Promise<void> => {
    try {
      await step()
    } catch {
      failed.push(name)
    }
  }
  const putBack = async (entry: SavedFile): Promise<void> => {
    const saved = path.join(undo, entry.name)
    const dest = path.join(targetAbs, entry.name)
    if (await present(saved)) {
      if ((await present(dest)) && (await sha256File(dest)) === entry.sha256) {
        await discard(saved)
        return
      }
      if ((await sha256File(saved)) !== entry.sha256) throw new Error(`the saved copy of ${entry.name} is damaged`)
      await renameWithRetry(saved, dest, retry)
      return
    }
    if (!(await present(dest)) || (await sha256File(dest)) !== entry.sha256) throw new Error(`the saved copy of ${entry.name} is gone`)
  }
  for (const entry of [...journal.movedStale].reverse()) {
    await attempt(entry.name, async () => {
      const dest = path.join(targetAbs, entry.name)
      // a file that appeared under the name since stays
      if ((await present(dest)) && (await sha256File(dest)) !== entry.sha256) await discard(path.join(undo, entry.name))
      else await putBack(entry)
    })
  }
  const placed = new Map((journal.placed ?? []).map((p) => [p.name, p.sha256]))
  for (const name of [...journal.placing].reverse()) {
    const backup = journal.backups.find((b) => b.name === name)
    await attempt(name, async () => {
      const dest = path.join(targetAbs, name)
      const ours = placed.get(name)
      if (ours !== undefined && (await present(dest))) {
        const now = await sha256File(dest)
        if (now !== ours && now !== backup?.sha256) {
          // neither the file from before nor the new one: changed since, it stays
          await discard(path.join(undo, name))
          return
        }
      }
      await (backup !== undefined ? putBack(backup) : withBusyRetry(() => fs.promises.rm(dest, { force: true }), retry))
    })
  }
  for (const entry of journal.createdMetas) {
    await attempt(entry.name, async () => {
      const meta = path.join(targetAbs, entry.name)
      if ((await present(meta)) && (await sha256File(meta)) === entry.sha256) await withBusyRetry(() => fs.promises.rm(meta, { force: true }), retry)
    })
  }
  if (failed.length > 0) throw new Error(`could not put back: ${failed.join(', ')}`)
  if (journal.createdTarget) {
    const left = await fs.promises.readdir(targetAbs).catch(() => null)
    if (left !== null && left.length === 0) await fs.promises.rmdir(targetAbs).catch(() => undefined)
    const folderMeta = targetAbs + '.meta'
    if (journal.createdTargetMeta !== null && !(await present(targetAbs)) && (await present(folderMeta)) && (await sha256File(folderMeta)) === journal.createdTargetMeta) {
      await fs.promises.rm(folderMeta, { force: true }).catch(() => undefined)
    }
  }
}

/** Rolls back commits that were cut off. Returns the undo keys of the delivery folders that could not be restored. */
export async function recoverInterruptedWrites(projectDir: string, parentAbs: string, retry: RetryPolicy = DEFAULT_RETRY, hooks: WriterHooks = {}): Promise<Set<string>> {
  const blocked = new Set<string>()
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(parentAbs, { withFileTypes: true })
  } catch {
    return blocked
  }
  for (const e of entries) {
    const named = /^\.modelwright-undo-(?:([0-9a-f]{8})-)?[0-9a-f]{8}~$/.exec(e.name)
    if (!e.isDirectory() || named === null) continue
    const undo = path.join(parentAbs, e.name)
    if (activeUndo.has(path.resolve(undo).toLowerCase())) continue
    const key = named[1] ?? null
    const block = (): void => {
      if (key !== null) blocked.add(key)
    }
    let journal: UndoJournal | null
    try {
      journal = parseJournal(await fs.promises.readFile(path.join(undo, JOURNAL), 'utf8'))
    } catch {
      journal = null
    }
    if (journal === null) {
      // a folder without a finished journal was made before anything in the project changed
      const names = await fs.promises.readdir(undo).catch(() => null)
      if (names?.every((name) => UNFINISHED_JOURNAL.test(name)) === true) await removeTree(undo).catch(() => undefined)
      else block()
      continue
    }
    const targetRel = normalizeAssetsRelative(journal.target)
    if (targetRel === null || (key !== null && key !== undoKeyOf(targetRel))) {
      block()
      continue
    }
    const targetAbs = path.join(path.resolve(projectDir), ...targetRel.split('/'))
    if (path.dirname(targetAbs).toLowerCase() !== path.resolve(parentAbs).toLowerCase()) {
      block()
      continue
    }
    const targetKind = await entryKind(targetAbs)
    if (targetKind !== 'folder' && targetKind !== 'missing') {
      block()
      continue
    }
    if (journal.state === 'committing') {
      const undoId = path.resolve(undo).toLowerCase()
      try {
        if (!undoneThisRun.has(undoId)) {
          await rollBack(targetAbs, undo, journal, retry)
          undoneThisRun.add(undoId)
        }
      } catch {
        blocked.add(undoKeyOf(targetRel))
        continue
      }
      if (!(await retireUndo(undo, journal, retry, hooks))) {
        blocked.add(undoKeyOf(targetRel))
        continue
      }
      undoneThisRun.delete(undoId)
    }
    await removeUndo(undo, retry)
  }
  return blocked
}

const undoneThisRun = new Set<string>()

/** Marks the journal `undone` or removes it. False: neither worked, the delivery folder stays blocked. */
async function retireUndo(undo: string, journal: UndoJournal, retry: RetryPolicy, hooks: WriterHooks): Promise<boolean> {
  const file = path.join(undo, JOURNAL)
  try {
    await (hooks.writeJournal ?? writeFileAtomic)(file, JSON.stringify({ ...journal, state: 'undone' }))
    return true
  } catch {
    await removeUndo(undo, retry)
    return present(file).then(
      (there) => !there,
      () => false
    )
  }
}

/** `untouched`: nothing changed. `restored`: all put back. `unrestored`: uncertain. */
export type WriteState = 'untouched' | 'restored' | 'unrestored'

export function writeStateOf(thrown: unknown): WriteState | null {
  if (!(thrown instanceof AppFailure)) return null
  const state = detailsOf(thrown.error)['writeState']
  if (state === 'untouched' || state === 'restored' || state === 'unrestored') return state
  return thrown.error.kind === 'validation' ? 'untouched' : null
}

async function removeUndo(undo: string, retry: RetryPolicy): Promise<void> {
  const names = await fs.promises.readdir(undo).catch(() => [] as string[])
  const once = { attempts: 3, delayMs: retry.delayMs }
  let others = true
  for (const name of names) {
    if (name === JOURNAL) continue
    const file = path.join(undo, name)
    await fs.promises.chmod(file, 0o666).catch(() => undefined)
    await removeWithRetry(file, once).catch(() => {
      others = false
    })
  }
  if (!others) return
  await fs.promises.chmod(path.join(undo, JOURNAL), 0o666).catch(() => undefined)
  await removeWithRetry(undo, once).catch(() => undefined)
}

/** Replaced in tests. */
export interface WriterHooks {
  writeJournal?: (file: string, text: string) => Promise<void>
}

export function createDeliveryWriter(retry: RetryPolicy = DEFAULT_RETRY, hooks: WriterHooks = {}): WriteDelivery {
  const writeJournal = hooks.writeJournal ?? writeFileAtomic
  return async (plan: DeliveryWritePlan): Promise<DeliveryWriteResult> => {
    const projectDir = path.resolve(plan.projectDir)
    const targetRel = normalizeAssetsRelative(plan.targetDir)
    if (targetRel === null || targetRel === 'Assets') {
      throw new AppFailure(
        appError('validation', `The destination folder must be inside Assets/: ${plan.targetDir}`, {
          messageZh: `目标文件夹必须位于 Assets/ 之内：${plan.targetDir}`,
          messageJa: `送信先フォルダーは Assets/ 内にしてください：${plan.targetDir}`
        })
      )
    }
    const targetAbs = path.join(projectDir, ...targetRel.split('/'))
    const rel = (abs: string): string => toPosix(path.relative(projectDir, abs))

    for (const name of plan.removeFiles) assertSafeFileName(name)
    for (const f of plan.files) {
      assertSafeFileName(f.name)
      const metaAbs = path.join(targetAbs, f.name + '.meta')
      if (metaAbs.length > MAX_ABSOLUTE_PATH) {
        throw new AppFailure(
          appError('io', `Path too long for Windows (${metaAbs.length} characters): ${rel(metaAbs)}. Shorten the project path or the asset name.`, {
            messageZh: `路径过长（${metaAbs.length} 个字符），超出 Windows 限制：${rel(metaAbs)}。请缩短项目路径或资产名称。`,
            messageJa: `パスが長すぎて Windows の上限を超えています（${metaAbs.length} 文字）：${rel(metaAbs)}。プロジェクトのパスかアセット名を短くしてください。`,
            details: { file: rel(metaAbs), length: metaAbs.length, writeState: 'untouched' }
          })
        )
      }
    }
    const owned = new Map(plan.owned.map((o) => [o.name.toLowerCase(), o]))
    const stillOurs = (abs: string, name: string): Promise<boolean> => stillHolds(abs, owned.get(name.toLowerCase()))
    const folderChanged = (name: string): AppFailure =>
      new AppFailure(
        appError('io', `"${name}" was changed or added while sending, so nothing was written. Send again.`, {
          messageZh: `发送过程中「${name}」被修改或新增，本次未写入。请重新发送。`,
          messageJa: `送信中に「${name}」が変更または追加されたため、書き込みませんでした。もう一度送信してください。`,
          retryable: true,
          details: { code: 'folder_changed', file: name, folder: targetRel }
        })
      )
    const keptStale: string[] = []

    const metaIfAbsent = async (absFile: string, content: string): Promise<void> => {
      try {
        await fs.promises.writeFile(absFile + '.meta', content, { encoding: 'utf8', flag: 'wx' })
      } catch (e) {
        if (errnoCode(e) !== 'EEXIST') throw e
      }
    }

    /** The meta goes first, Unity would assign a random GUID. */
    const ensureFolder = async (abs: string): Promise<void> => {
      await metaIfAbsent(abs, metaFolder(unityGuid('folder', rel(abs))))
      await fs.promises.mkdir(abs, { recursive: true })
    }

    const parentAbs = path.dirname(targetAbs)
    const tag = randomBytes(4).toString('hex')
    const staging = path.join(parentAbs, `${STAGING_PREFIX}${tag}~`)
    const targetKey = undoKeyOf(targetRel)
    const undo = path.join(parentAbs, `${UNDO_PREFIX}${targetKey}-${tag}~`)
    const undoKey = path.resolve(undo).toLowerCase()
    const journal: UndoJournal = { version: 1, target: targetRel, state: 'committing', backups: [], placing: [], placed: [], createdMetas: [], movedStale: [], createdTarget: false, createdTargetMeta: null }
    const saveJournal = (state: UndoJournal['state'] = 'committing'): Promise<void> => writeJournal(path.join(undo, JOURNAL), JSON.stringify({ ...journal, state }))
    let committing = false
    let committed = false
    let rolledBack = false
    let retired = false
    let current = targetAbs
    try {
      const folders = ancestorsInsideAssets(projectDir, targetAbs)
      await fs.promises.mkdir(path.join(projectDir, 'Assets'), { recursive: true })
      for (const dir of folders.slice(0, -1)) {
        current = dir
        await ensureFolder(dir)
      }
      const blocked = await recoverInterruptedWrites(projectDir, parentAbs, retry)
      if (blocked.has(targetKey)) {
        throw new AppFailure(
          appError('io', `The last write to this folder was interrupted and the original files are not restored yet: ${targetRel}. Close the program that is using them, then send again.`, {
            messageZh: `上一次写入该文件夹时中断，原文件尚未恢复：${targetRel}。请关闭占用文件的程序后再发送。`,
            messageJa: `このフォルダーへの前回の書き込みが中断され、元のファイルがまだ復元されていません：${targetRel}。ファイルを使用しているプログラムを閉じてから、もう一度送信してください。`,
            retryable: true,
            details: { code: 'folder_recovery_pending', folder: targetRel }
          })
        )
      }
      await removeStaleStaging(parentAbs)

      // 1. stage every file, the sidecar records their digests
      current = staging
      await fs.promises.mkdir(staging, { recursive: true })
      const digests: ManifestFile[] = []
      const staged = new Map<string, string>()
      for (const f of plan.files) {
        current = path.join(staging, f.name)
        if (f.source === null) {
          const text = serializeSidecar({ ...plan.sidecar, files: digests })
          await fs.promises.writeFile(current, text, 'utf8')
          staged.set(f.name, sha256Of(text))
        } else {
          await fs.promises.copyFile(f.source, current)
          const sha256 = await sha256File(current)
          digests.push({ name: f.name, sha256 })
          staged.set(f.name, sha256)
        }
      }

      // 1b. every file to be replaced or removed has to be unchanged
      for (const f of plan.files) {
        const dest = path.join(targetAbs, f.name)
        current = dest
        if ((await present(dest)) && !(await stillOurs(dest, f.name))) throw folderChanged(f.name)
      }
      const removable: string[] = []
      for (const name of plan.removeFiles) {
        const victim = path.join(targetAbs, name)
        current = victim
        if (!(await present(victim))) continue
        if (await stillOurs(victim, name)) removable.push(name)
        else keptStale.push(rel(victim))
      }

      // 2. undo folder and journal
      current = undo
      activeUndo.add(undoKey)
      await fs.promises.mkdir(undo, { recursive: true })
      journal.createdTarget = !(await present(targetAbs))
      const folderMetaText = metaFolder(unityGuid('folder', rel(targetAbs)))
      if (journal.createdTarget && !(await present(targetAbs + '.meta'))) journal.createdTargetMeta = sha256Of(folderMetaText)
      await saveJournal()
      committing = true

      // 3. the delivery folder itself
      current = targetAbs
      await ensureFolder(targetAbs)

      // 4. meta first, asset second, sidecar last. Replaced files are copied aside first.
      for (const f of plan.files) {
        const dest = path.join(targetAbs, f.name)
        const meta = dest + '.meta'
        current = dest
        const guid = unityGuid(plan.assetId, `${f.role}:${f.name}`, plan.copyKey)
        // model, side and animation files keep the meta Unity wrote
        const metaText = isTextureRole(f.role) ? metaTextureV12(guid, f.role, plan.sidecar.textures.find((t) => t.file === f.name)!.maxSize, f.hasAlpha) : f.role === 'sidecar' ? metaGuidOnly(guid) : null
        const hadMeta = await present(meta)
        if (await present(dest)) {
          if (!(await stillOurs(dest, f.name))) throw folderChanged(f.name)
          const saved = path.join(undo, f.name)
          await fs.promises.copyFile(dest, saved)
          const digest = await sha256File(dest)
          if ((await sha256File(saved)) !== digest) throw new Error(`the saved copy of ${f.name} differs from it`)
          journal.backups.push({ name: f.name, sha256: digest })
        }
        const newMeta = metaText !== null && !hadMeta
        if (newMeta) journal.createdMetas.push({ name: f.name + '.meta', sha256: sha256Of(metaText) })
        journal.placing.push(f.name)
        journal.placed?.push({ name: f.name, sha256: staged.get(f.name) as string })
        await saveJournal()
        if (newMeta) {
          try {
            await fs.promises.writeFile(meta, metaText, { encoding: 'utf8', flag: 'wx' })
          } catch (e) {
            if (errnoCode(e) !== 'EEXIST') throw e
            // Unity wrote one first
            journal.createdMetas = journal.createdMetas.filter((m) => m.name !== f.name + '.meta')
            await saveJournal()
          }
        }
        await renameWithRetry(path.join(staging, f.name), dest, retry)
      }

      // 5. move stale files aside, changed ones stay with their .meta
      for (const name of removable) {
        const asset = path.join(targetAbs, name)
        if ((await present(asset)) && !(await stillOurs(asset, name))) {
          keptStale.push(rel(asset))
          continue
        }
        for (const victimName of [name, name + '.meta']) {
          const victim = path.join(targetAbs, victimName)
          current = victim
          if (!(await present(victim))) continue
          journal.movedStale.push({ name: victimName, sha256: await sha256File(victim) })
          await saveJournal()
          await renameWithRetry(victim, path.join(undo, victimName), retry)
        }
      }
      current = undo
      await saveJournal('done')
      committed = true
      return { keptStale }
    } catch (e) {
      if (committing && !committed) {
        try {
          await rollBack(targetAbs, undo, journal, retry)
          rolledBack = true
          undoneThisRun.add(undoKey)
          retired = await retireUndo(undo, journal, retry, hooks)
          if (retired) undoneThisRun.delete(undoKey)
        } catch {
          // the undo folder stays for the next write or editor connection
        }
      }
      const failure = ioFailure(e, { en: 'Could not write to the Unity project', zh: '无法写入 Unity 项目', ja: 'Unity プロジェクトに書き込めませんでした' }, rel(current))
      const writeState: WriteState = !committing ? 'untouched' : rolledBack ? 'restored' : 'unrestored'
      throw new AppFailure({ ...failure.error, details: { ...detailsOf(failure.error), writeState } }, { cause: e })
    } finally {
      await removeWithRetry(staging, { attempts: 3, delayMs: retry.delayMs }).catch(() => undefined)
      if (committed || retired || !committing) await removeUndo(undo, retry)
      activeUndo.delete(undoKey)
    }
  }
}
