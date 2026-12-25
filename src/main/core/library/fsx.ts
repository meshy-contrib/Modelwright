// On Windows, renaming over an open file or deleting a scanned folder fails briefly with EPERM / EBUSY.

import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, rmdir, stat, statfs, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { removeTree as removeWithoutFollowing } from '@main/fsRemove'
import { errnoCode } from '@shared/common'

export const PART_SUFFIX = '.part'

const RENAME_ATTEMPTS = 6

/** Held by an antivirus, the search indexer or another program. */
export function isBusyError(thrown: unknown): boolean {
  const code = errnoCode(thrown)
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function partPathFor(dest: string): string {
  return `${dest}.${randomBytes(4).toString('hex')}${PART_SUFFIX}`
}

/** `<name>.<8 hex digits>.part`, see `partPathFor`. */
export function isPartFile(name: string): boolean {
  return /\.[0-9a-f]{8}\.part$/.test(name)
}

export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS || !isBusyError(error)) throw error
      await delay(25 * 2 ** (attempt - 1))
    }
  }
}

export async function writeFileAtomic(dest: string, data: Uint8Array): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true })
  await writeFileAtomicInExistingDir(dest, data)
}

/** Fails with ENOENT when the folder is missing (its version may just have been deleted). */
export async function writeFileAtomicInExistingDir(dest: string, data: Uint8Array): Promise<void> {
  const part = partPathFor(dest)
  try {
    await writeFile(part, data)
    await renameWithRetry(part, dest)
  } catch (error) {
    await unlink(part).catch(() => undefined)
    throw error
  }
}

export async function copyFileAtomic(
  src: string,
  dest: string,
  copy: (src: string, dest: string) => Promise<void> = plainCopy
): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true })
  const part = partPathFor(dest)
  try {
    await copy(src, part)
    await renameWithRetry(part, dest)
  } catch (error) {
    await unlink(part).catch(() => undefined)
    throw error
  }
}

export function plainCopy(src: string, dest: string): Promise<void> {
  return copyFile(src, dest)
}

/** null when the file system gives no answer. */
export async function freeBytesOf(dir: string): Promise<number | null> {
  try {
    const info = await statfs(dir)
    return info.bavail * info.bsize
  } catch {
    return null
  }
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export function hashFile(file: string): Promise<{ bytes: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    let bytes = 0
    const stream = createReadStream(file)
    stream.on('data', (chunk: string | Buffer) => {
      bytes += chunk.length
      hash.update(chunk)
    })
    stream.on('error', reject)
    stream.on('end', () => resolve({ bytes, sha256: hash.digest('hex') }))
  })
}

export async function sameContent(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)])
  if (sa.size !== sb.size) return false
  const [ha, hb] = await Promise.all([hashFile(a), hashFile(b)])
  return ha.sha256 === hb.sha256
}

export async function removeTree(target: string): Promise<void> {
  await removeWithoutFollowing(target, { maxRetries: 8, retryDelay: 60 })
}

/** Returns whether the folder is gone. */
export async function removeEmptyDir(target: string): Promise<boolean> {
  try {
    await rmdir(target)
    return true
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT') return true
    if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'EPERM' || code === 'EBUSY' || code === 'ENOTDIR') return false
    throw error
  }
}

export async function removeFile(target: string): Promise<void> {
  await rm(target, { force: true, maxRetries: 8, retryDelay: 60 })
}

export async function statOrNull(target: string): Promise<{ isFile: boolean; isDirectory: boolean; size: number } | null> {
  try {
    const s = await stat(target)
    return { isFile: s.isFile(), isDirectory: s.isDirectory(), size: s.size }
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

export async function listDir(dir: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory() }))
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw error
  }
}

/** Relative paths with forward slashes. Symlinks and junctions are not followed. */
export async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const visit = async (abs: string, rel: string): Promise<void> => {
    for (const entry of await listDir(abs)) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory) await visit(path.join(abs, entry.name), childRel)
      else if (entry.isFile) out.push(childRel)
    }
  }
  await visit(dir, '')
  return out
}

export async function walkDirs(dir: string): Promise<string[]> {
  const out: string[] = []
  const visit = async (abs: string, rel: string): Promise<void> => {
    for (const entry of await listDir(abs)) {
      if (!entry.isDirectory) continue
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`
      out.push(childRel)
      await visit(path.join(abs, entry.name), childRel)
    }
  }
  await visit(dir, '')
  return out
}
