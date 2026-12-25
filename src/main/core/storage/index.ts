// Places the app uses on this PC, clearing the caches and erasing everything:
//   library   asset library root, chosen by the user
//   data      <userData>/data: database, settings.json, secrets.json
//   logs      <userData>/logs
//   temp      <userData>/temp, emptied at every start
//   profile   the rest of <userData>: Chromium caches and local storage
//   bridge    ~/.modelwright: discovery file for the Unity plugin
import { realpathSync } from 'node:fs'
import { lstat, mkdir, readdir, rmdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BRIDGE_DISCOVERY_DIR } from '@shared/bridge/protocol'
import type { StorageKey, StorageLocation } from '@shared/ipc/contract'
import type { AppPaths } from '@main/settings/types'
import { dataFileName, dataFolderEntryName } from '@main/settings/paths'
import { MOVE_MARKER, OWNED_ENTRIES, libraryEntryName } from '../library/paths'
import { entryKind, removeTree as removeWithoutFollowing } from '@main/fsRemove'
import { isInside, sameOrInside } from '@main/pathInside'
import { comparablePath } from './holds'
import { dataFolderOnDisk } from './identity'

export { comparablePath, createScratchHolds } from './holds'
export type { ScratchHolds } from './holds'

/** Early versions wrote assembly GLBs here, in `os.tmpdir()`. */
export const LEGACY_ASSEMBLY_TEMP = 'modelwright-assembly'
export const ASSEMBLY_SCRATCH = 'assembly'
/** Left at start-up because a queued import job can name a file in them; `sweepLeftoversAtStart` cleans up later. */
export const SCRATCH_KEPT_AT_START: readonly string[] = [ASSEMBLY_SCRATCH]

export interface ScratchInUse {
  paths: readonly string[]
}

const NOTHING_IN_USE: ScratchInUse = { paths: [] }

export interface StoragePlace {
  key: StorageKey
  path: string
  except?: string[]
}

export interface StorageDeps {
  paths: AppPaths
  libraryRoot: () => string
  /** Run on its own data folder (M3D_USER_DATA): shared places and libraries outside it are left out. */
  isolated?: boolean
  bridgeDir?: string
  /** Download cache of the updater in versions up to 0.1.37, for an installed copy. */
  oldUpdateCache?: string | null
  homedir?: () => string
  tmpdir?: () => string
  inUse?: () => ScratchInUse
}

export function storagePlaces(deps: StorageDeps): StoragePlace[] {
  const home = (deps.homedir ?? os.homedir)()
  const { paths } = deps
  const places: StoragePlace[] = [
    { key: 'library', path: deps.libraryRoot() },
    { key: 'data', path: paths.data },
    { key: 'logs', path: paths.logs },
    { key: 'temp', path: paths.temp },
    { key: 'profile', path: paths.userData, except: [paths.data, paths.logs, paths.temp, deps.libraryRoot()] }
  ]
  // an isolated run has its discovery file in `profile`
  if (deps.isolated === true) return places
  places.push({ key: 'bridge', path: deps.bridgeDir ?? path.join(home, BRIDGE_DISCOVERY_DIR) })
  return places
}

function neverRemoved(target: string, home: string): 'drive' | 'home' | null {
  const resolved = path.resolve(target)
  if (path.parse(resolved).root === resolved) return 'drive'
  return sameOrInside(resolved, home) ? 'home' : null
}

function ownsLibrary(deps: StorageDeps, root: string): boolean {
  if (deps.isolated !== true) return true
  if (!isInside(deps.paths.userData, root)) return false
  // compare real paths too, the root can be a link
  try {
    const realRoot = realpathSync.native(root)
    const realData = realpathSync.native(deps.paths.userData)
    return isInside(realData, realRoot)
  } catch {
    return true
  }
}

async function measurePlace(place: StoragePlace): Promise<StorageLocation> {
  const skip = new Set((place.except ?? []).map((entry) => path.resolve(entry).toLowerCase()))
  let bytes = 0
  let files = 0
  let exists = true
  try {
    const info = await stat(place.path)
    if (!info.isDirectory()) {
      return { key: place.key, path: place.path, exists: true, bytes: info.size, files: 1 }
    }
  } catch {
    exists = false
  }
  if (exists) {
    const walk = async (dir: string): Promise<void> => {
      let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }>
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          if (skip.has(path.resolve(full).toLowerCase())) continue
          await walk(full)
        } else if (entry.isFile()) {
          try {
            bytes += (await stat(full)).size
            files += 1
          } catch {
            // vanished meanwhile
          }
        }
      }
    }
    await walk(place.path)
  }
  return { key: place.key, path: place.path, exists, bytes, files }
}

export async function measureAll(deps: StorageDeps): Promise<StorageLocation[]> {
  const places = storagePlaces(deps)
  return Promise.all(places.map(measurePlace))
}

async function removeTree(target: string): Promise<void> {
  await removeWithoutFollowing(target, { maxRetries: 3, retryDelay: 100 })
}

/** `kept` = held or inside something held, `above` = contains something held, `free` = neither. */
function keepVerdict(target: string, keep: readonly string[]): 'kept' | 'above' | 'free' {
  const own = comparablePath(target)
  let above = false
  for (const held of keep) {
    if (own === held || own.startsWith(held + path.sep)) return 'kept'
    if (held.startsWith(own + path.sep)) above = true
  }
  return above ? 'above' : 'free'
}

/** Empties a folder but keeps it and everything in `keep`. A linked folder is replaced by a real one. */
async function emptyDir(dir: string, keep: readonly string[]): Promise<void> {
  const kind = await entryKind(dir)
  if (kind === 'redirected' || kind === 'file') return
  if (kind === 'link') {
    if (keepVerdict(dir, keep) !== 'free') return
    await removeTree(dir).catch(() => undefined)
    await mkdir(dir, { recursive: true }).catch(() => undefined)
    return
  }
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry)
    const verdict = keepVerdict(full, keep)
    if (verdict === 'kept') continue
    if (verdict === 'above') {
      if ((await entryKind(full)) === 'folder') await emptyDir(full, keep)
      continue
    }
    try {
      await removeTree(full)
    } catch {
      // held open: goes at the next start
    }
  }
}

function inUseNow(deps: StorageDeps): { paths: string[] } {
  const inUse = deps.inUse?.() ?? NOTHING_IN_USE
  return { paths: inUse.paths.map(comparablePath) }
}

export async function clearScratch(deps: StorageDeps, clearBrowserCache: () => Promise<void>): Promise<{ freedBytes: number }> {
  const places = storagePlaces(deps)
  const before = await Promise.all(places.map(measurePlace))
  const inUse = inUseNow(deps)
  await emptyDir(deps.paths.temp, inUse.paths)
  // the system temp folder is shared with other installations
  if (deps.isolated !== true) await removeTree(path.join((deps.tmpdir ?? os.tmpdir)(), LEGACY_ASSEMBLY_TEMP)).catch(() => undefined)
  try {
    await clearBrowserCache()
  } catch {
    // the session can be gone already
  }
  const after = await Promise.all(places.map(measurePlace))
  // per place: Chromium creates new cache files at once
  return { freedBytes: before.reduce((total, place, i) => total + Math.max(0, place.bytes - after[i]!.bytes), 0) }
}

export async function sweepLeftoversAtStart(deps: StorageDeps): Promise<void> {
  const inUse = inUseNow(deps)
  for (const name of SCRATCH_KEPT_AT_START) await emptyDir(path.join(deps.paths.temp, name), inUse.paths)
  if (deps.oldUpdateCache) await removeTree(deps.oldUpdateCache).catch(() => undefined)
}

export interface EraseResult {
  failed: string[]
  /**
   * `not-owned` = another installation's, `drive` / `home` = protected folder, `foreign` = library folder with other
   * files in it, `link` = resolves elsewhere without being a link (mount point).
   */
  kept: Array<{ path: string; reason: 'not-owned' | 'drive' | 'home' | 'foreign' | 'link' }>
}

/**
 * Removes the data folder, the library's own entries, the rest of the profile and the empty bridge folder. Runs after
 * the database is closed and the bridge has stopped. Links are removed, their targets stay.
 */
export async function eraseAll(deps: StorageDeps): Promise<EraseResult> {
  const failed: string[] = []
  const kept: EraseResult['kept'] = []
  const home = (deps.homedir ?? os.homedir)()
  const attempt = async (target: string): Promise<void> => {
    const never = neverRemoved(target, home)
    if (never !== null) {
      kept.push({ path: target, reason: never })
      return
    }
    try {
      await removeTree(target)
    } catch {
      failed.push(target)
    }
  }
  if (deps.isolated === true && dataFolderOnDisk(deps.paths.userData).kind !== 'app') {
    kept.push({ path: deps.paths.userData, reason: 'not-owned' })
    const named = deps.libraryRoot()
    if (!sameOrInside(deps.paths.userData, named)) kept.push({ path: named, reason: 'not-owned' })
    return { failed, kept }
  }

  /** Removes `ast_…` folders and `img_…` files. In a Unity project `Assets` is `assets` too. */
  const eraseLibrary = async (root: string): Promise<void> => {
    for (const entry of OWNED_ENTRIES) {
      const folder = path.join(root, entry)
      const kind = await entryKind(folder)
      if (kind === 'link') {
        await attempt(folder)
        continue
      }
      if (kind === 'redirected') {
        kept.push({ path: folder, reason: 'link' })
        continue
      }
      let names: string[]
      try {
        names = await readdir(folder)
      } catch {
        // missing, or no folder
        continue
      }
      let foreign = 0
      for (const name of names) {
        if (libraryEntryName(entry, name)) await attempt(path.join(folder, name))
        else foreign++
      }
      if (foreign > 0) kept.push({ path: folder, reason: 'foreign' })
      else if ((await readdir(folder).catch(() => ['?'])).length === 0) await attempt(folder)
    }
    if (await lstat(path.join(root, MOVE_MARKER)).then(() => true, () => false)) await attempt(path.join(root, MOVE_MARKER))
    try {
      if ((await readdir(root)).length === 0) await attempt(root)
    } catch {
      // missing
    }
  }

  const takeOwn = async (folder: string, own: (name: string) => boolean, isRoot = false): Promise<boolean> => {
    const kind = isRoot ? 'folder' : await entryKind(folder)
    if (kind === 'link') {
      await attempt(folder)
      return false
    }
    if (kind === 'redirected') {
      kept.push({ path: folder, reason: 'link' })
      return true
    }
    let names: string[]
    try {
      names = await readdir(folder)
    } catch {
      return false
    }
    let foreign = false
    for (const name of names) {
      if (own(name)) await attempt(path.join(folder, name))
      else foreign = true
    }
    return foreign
  }

  const { userData, data, logs, temp, defaultLibraryRoot } = deps.paths
  const root = deps.libraryRoot()
  // the data folder (keys, database, settings) goes before the library, which can take minutes
  if (deps.isolated === true) {
    const dataForeign = await takeOwn(data, dataFileName)
    if (dataForeign) kept.push({ path: data, reason: 'foreign' })
    else await rmdir(data).catch(() => undefined)
    if (ownsLibrary(deps, root)) await eraseLibrary(root)
    else kept.push({ path: root, reason: 'not-owned' })
    if (ownsLibrary(deps, defaultLibraryRoot) && path.resolve(defaultLibraryRoot) !== path.resolve(root)) await eraseLibrary(defaultLibraryRoot)
    const foreign = await takeOwn(userData, (name) => dataFolderEntryName(name) && !(dataForeign && name.toLowerCase() === 'data'), true)
    if (foreign || dataForeign) kept.push({ path: userData, reason: 'foreign' })
    else if ((await readdir(userData).catch(() => ['?'])).length === 0) await attempt(userData)
    return { failed, kept }
  }

  // a protected folder stays, a linked one goes as a link
  const asOne = neverRemoved(userData, home) !== null || (await entryKind(userData)) === 'link'
  if (!asOne) for (const folder of [data, logs, temp]) await attempt(folder)
  await eraseLibrary(root)
  if (asOne) {
    await attempt(userData)
  } else {
    // one by one, Chromium still holds some of them
    for (const name of await readdir(userData).catch((): string[] => [])) await attempt(path.join(userData, name))
    await rmdir(userData).catch(() => undefined)
  }
  // other running copies keep their discovery file here: remove only an empty folder
  const bridgeDir = deps.bridgeDir ?? path.join(home, BRIDGE_DISCOVERY_DIR)
  await rmdir(bridgeDir).catch(() => undefined)
  await attempt(path.join((deps.tmpdir ?? os.tmpdir)(), LEGACY_ASSEMBLY_TEMP))
  return { failed, kept }
}
