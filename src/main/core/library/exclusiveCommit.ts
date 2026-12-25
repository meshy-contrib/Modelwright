// Puts a finished file under a free name. A hard link fails with EEXIST when the name is taken. Without hard links
// (FAT32, exFAT, some network shares) an empty file created with `wx` takes the name and is renamed over.
import { link, open, unlink } from 'node:fs/promises'
import { errnoCode } from '@shared/common'
import { renameWithRetry } from './fsx'

/** Waits out Windows sharing violations (a virus scanner on a new file). */
async function unlinkSoon(target: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await unlink(target)
      return
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT') return
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** (attempt - 1)))
    }
  }
}

/** Same volume. Throws `EEXIST` when `dest` is taken and leaves `from` as it was. */
export async function commitExclusive(from: string, dest: string): Promise<void> {
  let linked = false
  try {
    await link(from, dest)
    linked = true
  } catch (error) {
    if (errnoCode(error) === 'EEXIST') throw error
    // no hard links: the empty file takes the name
  }
  if (linked) {
    await unlinkSoon(from).catch(() => undefined)
    return
  }
  const handle = await open(dest, 'wx')
  await handle.close()
  try {
    await renameWithRetry(from, dest)
  } catch (error) {
    await unlink(dest).catch(() => undefined)
    throw error
  }
}

export function nameTaken(error: unknown): boolean {
  return errnoCode(error) === 'EEXIST'
}
