// On Windows, `fs.rmSync(path, { recursive: true })` in Electron 44 follows directory junctions and deletes the files
// at their target (plain Node does not). This walks the tree with lstat and removes links as links.

import { chmodSync, lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { chmod, lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { errnoCode } from '@shared/common'
import { samePath } from './pathInside'

/** `unlink` also removes junctions and directory links, `rmdir` is for those it rejects. */
function removeLinkSync(target: string): void {
  try {
    unlinkSync(target)
  } catch (thrown) {
    const code = errnoCode(thrown)
    if (code === 'ENOENT') return
    if (code === 'EPERM' || code === 'EISDIR') rmdirSync(target)
    else throw thrown
  }
}

function removeFileSync(target: string): void {
  try {
    unlinkSync(target)
  } catch (thrown) {
    const code = errnoCode(thrown)
    if (code === 'ENOENT') return
    if (code !== 'EPERM') throw thrown
    // read-only file
    chmodSync(target, 0o666)
    unlinkSync(target)
  }
}

export function removeTreeSync(target: string): void {
  let info
  try {
    info = lstatSync(target)
  } catch (thrown) {
    if (errnoCode(thrown) === 'ENOENT') return
    throw thrown
  }
  if (info.isSymbolicLink()) return removeLinkSync(target)
  if (!info.isDirectory()) return removeFileSync(target)
  for (const name of readdirSync(target)) removeTreeSync(path.join(target, name))
  try {
    rmdirSync(target)
  } catch (thrown) {
    if (errnoCode(thrown) !== 'ENOENT') throw thrown
  }
}

async function removeLink(target: string): Promise<void> {
  try {
    await unlink(target)
  } catch (thrown) {
    const code = errnoCode(thrown)
    if (code === 'ENOENT') return
    if (code === 'EPERM' || code === 'EISDIR') await rmdir(target)
    else throw thrown
  }
}

async function removeFile(target: string): Promise<void> {
  try {
    await unlink(target)
  } catch (thrown) {
    const code = errnoCode(thrown)
    if (code === 'ENOENT') return
    if (code !== 'EPERM') throw thrown
    await chmod(target, 0o666)
    await unlink(target)
  }
}

async function removeOnce(target: string): Promise<void> {
  let info
  try {
    info = await lstat(target)
  } catch (thrown) {
    if (errnoCode(thrown) === 'ENOENT') return
    throw thrown
  }
  if (info.isSymbolicLink()) return removeLink(target)
  if (!info.isDirectory()) return removeFile(target)
  for (const name of await readdir(target)) await removeOnce(path.join(target, name))
  try {
    await rmdir(target)
  } catch (thrown) {
    if (errnoCode(thrown) !== 'ENOENT') throw thrown
  }
}

const RETRY_CODES: ReadonlySet<string> = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM'])

/** `maxRetries` more attempts, `retryDelay` ms × attempt apart. */
export async function removeTree(target: string, options: { maxRetries?: number; retryDelay?: number } = {}): Promise<void> {
  const retries = Math.max(0, options.maxRetries ?? 0)
  for (let attempt = 0; ; attempt++) {
    try {
      await removeOnce(target)
      return
    } catch (thrown) {
      const code = errnoCode(thrown)
      if (attempt >= retries || code === null || !RETRY_CODES.has(code)) throw thrown
      await new Promise((resolve) => setTimeout(resolve, (options.retryDelay ?? 100) * (attempt + 1)))
    }
  }
}

/** `link`: symlink or junction. `redirected`: resolves outside its parent without being a link (mount point). */
export type EntryKind = 'missing' | 'link' | 'redirected' | 'folder' | 'file'

export function entryKindSync(target: string): EntryKind {
  let info
  try {
    info = lstatSync(target)
  } catch (thrown) {
    return errnoCode(thrown) === 'ENOENT' ? 'missing' : 'redirected'
  }
  if (info.isSymbolicLink()) return 'link'
  if (!info.isDirectory()) return 'file'
  try {
    return samePath(realpathSync.native(target), path.join(realpathSync.native(path.dirname(target)), path.basename(target))) ? 'folder' : 'redirected'
  } catch {
    return 'redirected'
  }
}

export async function entryKind(target: string): Promise<EntryKind> {
  let info
  try {
    info = await lstat(target)
  } catch (thrown) {
    return errnoCode(thrown) === 'ENOENT' ? 'missing' : 'redirected'
  }
  if (info.isSymbolicLink()) return 'link'
  if (!info.isDirectory()) return 'file'
  try {
    const [real, parent] = await Promise.all([realpath(target), realpath(path.dirname(target))])
    return samePath(real, path.join(parent, path.basename(target))) ? 'folder' : 'redirected'
  } catch {
    return 'redirected'
  }
}
