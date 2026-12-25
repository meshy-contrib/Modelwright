// What may leave the app: URLs for the OS browser, folders for Explorer.

import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { sameOrInside } from '../pathInside'

export function safeExternalUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname === '' || url.username !== '' || url.password !== '') return null
  return url.href
}

/** Real path after junctions and symlinks, null when missing or outside `roots`. */
export async function resolveRevealPath(target: string, roots: readonly string[]): Promise<string | null> {
  if (!path.isAbsolute(target)) return null
  let real: string
  try {
    real = await realpath(target)
  } catch {
    return null
  }
  for (const root of roots) {
    if (!root || !path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot && sameOrInside(realRoot, real)) return real
  }
  return null
}
