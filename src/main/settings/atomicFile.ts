// Atomic small-file writes: temp file, flush, rename. On Windows a rename fails with EPERM / EBUSY / EACCES while an
// antivirus or the search indexer holds the target open, so it is retried.

import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { mkdir, open, rm } from 'node:fs/promises'
import path from 'node:path'
import { isBusyError, renameWithRetry } from '../core/library/fsx'

const RENAME_ATTEMPTS = 6

/** Blocks the thread. Spins where Atomics.wait is not allowed. */
export function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const until = Date.now() + ms
    while (Date.now() < until) {
      // spin
    }
  }
}

function tempName(file: string): string {
  return `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
}

export async function writeFileAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = tempName(file)
  try {
    const handle = await open(tmp, 'w')
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await renameWithRetry(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

export function writeFileAtomicSync(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = tempName(file)
  try {
    const fd = openSync(tmp, 'w')
    try {
      writeSync(fd, text, null, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(tmp, file)
        return
      } catch (error) {
        if (attempt >= RENAME_ATTEMPTS || !isBusyError(error)) throw error
        sleepSync(25 * attempt)
      }
    }
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}
