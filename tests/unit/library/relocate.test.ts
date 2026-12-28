import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { newId } from '@shared/common'
import type { Clock } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import type { AppSettings } from '@shared/domain/settings'
import { createLibrary } from '@main/core/library'
import type { LibraryIo } from '@main/core/library/context'
import { MOVE_MARKER } from '@main/core/library/relocate'
import type { Library } from '@main/core/library/types'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { testLogger } from '../infra/helpers'
import { addVersion, failureKind, listFiles } from './helpers'
import type { Harness } from './helpers'

const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false
  )

interface Mover extends Harness {
  /** The folder the setting names. */
  setting(): string
  oldRoot: string
  rock: AssetVersion
  rock2: AssetVersion
  tree: AssetVersion
  files: string[]
  /** The app started again on the same data. */
  restart(): Library
}

interface MoverOptions {
  io?: Partial<LibraryIo>
  /** The settings file cannot be written. */
  settingFails?: () => boolean
}

let open: Array<{ db: Db; base: string }> = []
afterEach(async () => {
  for (const { db, base } of open) {
    db.close()
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
  open = []
})

/** A library with two models, three versions, and a setting that can be changed. */
async function mover(options: MoverOptions = {}): Promise<Mover> {
  const base = await mkdtemp(path.join(tmpdir(), 'modelwright-move-'))
  const oldRoot = path.join(base, 'library')
  let root = oldRoot
  const db = openDb(path.join(base, 'data', 'modelwright.db'))
  open.push({ db, base })
  let now = Date.parse('2026-10-04T08:00:00.000Z')
  const clock: Clock = { now: () => now++, sleep: () => new Promise(() => undefined) }
  const log = testLogger()
  const changes: Harness['changes'] = []
  const start = (): Library => {
    const library = createLibrary({
      db,
      log,
      clock,
      ids: { next: (prefix) => newId(prefix, clock.now()) },
      settings: {
        get: () => ({ libraryRoot: root, language: 'zh-CN' }) as AppSettings,
        setLibraryRoot: async (next) => {
          if (options.settingFails?.() === true) throw Object.assign(new Error('EACCES: settings.json is read-only'), { code: 'EACCES' })
          root = next
          return { libraryRoot: root, language: 'zh-CN' } as AppSettings
        }
      },
      mesh: () => null,
      jobs: () => null,
      providers: () => null,
      io: options.io
    })
    library.onChanged((change) => changes.push(change))
    return library
  }
  const h: Harness = { base, libraryRoot: () => root, db, library: start(), clock, log, changes, dispose: async () => undefined }
  const rock = await addVersion(h, {
    name: 'Rock',
    files: [
      { name: 'Rock.glb', role: 'model', content: 'rock-v1' },
      { name: 'textures/Rock_BaseColor.png', role: 'texture', content: 'rock-colour' }
    ]
  })
  const rock2 = await addVersion(h, { assetId: rock.assetId, parentId: rock.id, files: [{ name: 'Rock.glb', role: 'model', content: 'rock-v2' }] })
  const tree = await addVersion(h, { name: 'Tree', files: [{ name: 'Tree.fbx', role: 'model', content: 'tree' }] })
  changes.length = 0
  const made: Mover = {
    ...h,
    setting: () => root,
    oldRoot,
    rock,
    rock2,
    tree,
    files: await listFiles(oldRoot),
    restart() {
      made.library = start()
      return made.library
    }
  }
  return made
}

const refusalOf = (run: Promise<void>): Promise<{ kind: string; messageZh?: string; details?: Record<string, unknown> } | null> =>
  run.then(
    () => null,
    (thrown: { error?: { kind: string; messageZh?: string; details?: Record<string, unknown> } }) => thrown.error ?? null
  )

describe('moving the library', () => {
  it('copies every file, changes the setting, and leaves nothing of the library in the old folder', async () => {
    const m = await mover()
    await mkdir(path.join(m.oldRoot, 'my-notes'), { recursive: true })
    await writeFile(path.join(m.oldRoot, 'my-notes', 'todo.txt'), 'not library data')
    const target = path.join(m.base, 'new place', '资产库')
    const before = m.library.getDetail(m.rock.assetId)

    await m.library.relocate(target, 'move')

    expect(m.setting()).toBe(target)
    expect(m.library.root).toBe(target)
    expect(await listFiles(target)).toEqual(m.files)
    expect(await readFile(m.library.abs(m.rock2.modelPath), 'utf8')).toBe('rock-v2')
    expect(m.library.getDetail(m.rock.assetId)).toEqual(before)
    expect(m.changes).toEqual([{ assetIds: [], versionIds: [], reason: 'relocated' }])
    expect(await exists(path.join(target, MOVE_MARKER))).toBe(false)
    // a file of the user's own stays where it was
    expect(await listFiles(m.oldRoot)).toEqual(['my-notes/todo.txt'])

    // new versions are written to the new place
    const added = await addVersion(m, { assetId: m.tree.assetId, parentId: m.tree.id })
    expect(m.library.abs(added.modelPath).startsWith(target)).toBe(true)
  })

  it('puts everything back when a copy fails part way', async () => {
    let copies = 0
    let failAt = 3
    const m = await mover({
      io: {
        async copyFile(src, dest) {
          copies++
          if (copies === failAt) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
          await copyFile(src, dest)
        }
      }
    })
    expect(m.files.length).toBeGreaterThan(failAt)
    const target = path.join(m.base, 'moved')

    copies = 0
    expect(await refusalOf(m.library.relocate(target, 'move'))).toMatchObject({ kind: 'io', details: { code: 'ENOSPC' } })
    expect(await exists(target)).toBe(false)
    expect(m.setting()).toBe(m.oldRoot)
    expect(m.library.root).toBe(m.oldRoot)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
    expect(m.changes).toEqual([])
    // and the library can be written to again
    const added = await addVersion(m, { assetId: m.tree.assetId, parentId: m.tree.id })
    expect(m.library.abs(added.modelPath).startsWith(m.oldRoot)).toBe(true)

    // a folder that was there before, with a file of the user's own, is left as it was found
    const occupied = path.join(m.base, 'occupied')
    await mkdir(occupied, { recursive: true })
    await writeFile(path.join(occupied, 'keep.txt'), 'mine')
    copies = 0
    failAt = 2
    expect(await failureKind(() => m.library.relocate(occupied, 'move'))).toBe('io')
    expect(await listFiles(occupied)).toEqual(['keep.txt'])

    failAt = -1
    const filesNow = await listFiles(m.oldRoot)
    await m.library.relocate(occupied, 'move')
    expect(m.library.root).toBe(occupied)
    expect(await listFiles(occupied)).toEqual([...filesNow, 'keep.txt'].sort())
    expect(await listFiles(m.oldRoot)).toEqual([])
  })

  it('puts everything back when a copy differs from its original', async () => {
    let damaged = true
    const m = await mover({
      io: {
        async copyFile(src, dest) {
          await copyFile(src, dest)
          if (damaged && src.endsWith('Tree.fbx')) await writeFile(dest, 'tre3')
        }
      }
    })
    const target = path.join(m.base, 'moved')
    const refusal = await refusalOf(m.library.relocate(target, 'move'))
    expect(refusal).toMatchObject({ kind: 'io', details: { file: `assets/${m.tree.assetId}/${m.tree.id}/Tree.fbx` } })
    expect(await exists(target)).toBe(false)
    expect(m.library.root).toBe(m.oldRoot)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
    damaged = false
    await m.library.relocate(target, 'move')
    expect(await listFiles(target)).toEqual(m.files)
  })

  it('puts everything back when the setting cannot be saved', async () => {
    let fails = true
    const m = await mover({ settingFails: () => fails })
    const target = path.join(m.base, 'moved')
    expect(await failureKind(() => m.library.relocate(target, 'move'))).toBe('io')
    expect(await exists(target)).toBe(false)
    expect(m.library.root).toBe(m.oldRoot)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
    fails = false
    await m.library.relocate(target, 'move')
    expect(m.library.root).toBe(target)
  })

  it('can be run again into the same folder after it was cut off', async () => {
    const m = await mover()
    const target = path.join(m.base, 'moved')
    // what a power cut leaves: the marker and part of the files
    await mkdir(path.join(target, 'assets', m.rock.assetId, m.rock.id), { recursive: true })
    await writeFile(path.join(target, 'assets', m.rock.assetId, m.rock.id, 'Rock.glb'), 'ro')
    await writeFile(path.join(target, MOVE_MARKER), 'x')

    // the half copy is not taken for the library
    const refusal = await refusalOf(m.library.relocate(target, 'switch'))
    expect(refusal).toMatchObject({ kind: 'validation', details: { reason: 'interrupted_move' } })
    expect(refusal?.messageZh).toContain('移动')
    expect(m.library.root).toBe(m.oldRoot)

    await m.library.relocate(target, 'move')
    expect(await listFiles(target)).toEqual(m.files)
    expect(await readFile(path.join(target, ...m.rock.modelPath.split('/')), 'utf8')).toBe('rock-v1')
    expect(m.library.root).toBe(target)
  })

  it('cut off right after the setting changed: the next start removes the marker and keeps the files', async () => {
    const m = await mover()
    await writeFile(path.join(m.oldRoot, MOVE_MARKER), 'x')
    await m.restart().sweepOrphans()
    expect(await exists(path.join(m.oldRoot, MOVE_MARKER))).toBe(false)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
  })

  it('is refused into a folder that holds library data, into a file, and into or around the library itself', async () => {
    const m = await mover()
    const taken = path.join(m.base, 'taken')
    await mkdir(path.join(taken, 'assets', 'ast_other'), { recursive: true })
    await writeFile(path.join(taken, 'assets', 'ast_other', 'model.glb'), 'x')
    expect(await failureKind(() => m.library.relocate(taken, 'move'))).toBe('validation')
    expect(await listFiles(taken)).toEqual(['assets/ast_other/model.glb'])

    const file = path.join(m.base, 'a-file')
    await writeFile(file, 'x')
    expect(await failureKind(() => m.library.relocate(file, 'move'))).toBe('validation')
    expect(await failureKind(() => m.library.relocate(path.join(m.oldRoot, 'inside'), 'move'))).toBe('validation')
    expect(await failureKind(() => m.library.relocate(m.base, 'move'))).toBe('validation')

    expect(m.library.root).toBe(m.oldRoot)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
  })
})

describe('switching to a folder that already holds the library', () => {
  it('changes the setting and copies or deletes nothing', async () => {
    const m = await mover()
    // moved by hand in Explorer
    const adopted = path.join(m.base, 'moved-by-hand')
    await cp(m.oldRoot, adopted, { recursive: true })
    const before = m.library.getDetail(m.rock.assetId)

    await m.library.relocate(adopted, 'switch')
    expect(m.setting()).toBe(adopted)
    expect(m.library.root).toBe(adopted)
    expect(m.changes).toEqual([{ assetIds: [], versionIds: [], reason: 'relocated' }])
    expect(await listFiles(adopted)).toEqual(m.files)
    expect(await listFiles(m.oldRoot)).toEqual(m.files)
    expect(m.library.getDetail(m.rock.assetId)).toEqual(before)
  })

  it('is refused for a folder with none of the models, and for one that does not exist', async () => {
    const m = await mover()
    const unrelated = path.join(m.base, 'unrelated')
    await mkdir(path.join(unrelated, 'assets'), { recursive: true })
    await writeFile(path.join(unrelated, 'holiday.jpg'), 'x')
    const refusal = await refusalOf(m.library.relocate(unrelated, 'switch'))
    expect(refusal?.kind).toBe('validation')
    // names the way to take the files along
    expect(refusal?.messageZh).toContain('移动')
    expect(await failureKind(() => m.library.relocate(path.join(m.base, 'nowhere'), 'switch'))).toBe('validation')
    expect(m.library.root).toBe(m.oldRoot)
    expect(m.setting()).toBe(m.oldRoot)
  })
})
