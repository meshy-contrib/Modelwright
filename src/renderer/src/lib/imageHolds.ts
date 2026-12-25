// The library keeps one record per picture content, so several drafts can show the same stored picture. Each screen
// registers what it holds, and a picture is deleted once no screen holds it.

import type { ImageId } from '@shared/common'
import { invoke } from '@/ipc/client'

export type ImageHolder = () => Iterable<ImageId | null | undefined>

const holders = new Map<string, ImageHolder>()

export function registerImageHolder(name: string, holder: ImageHolder): void {
  holders.set(name, holder)
}

function heldImages(except?: string): Set<ImageId> {
  const held = new Set<ImageId>()
  for (const [name, holder] of holders) {
    if (name === except) continue
    for (const id of holder()) if (id !== null && id !== undefined) held.add(id)
  }
  return held
}

export function unheldImages(ids: readonly ImageId[], by?: string): ImageId[] {
  if (ids.length === 0) return []
  const held = heldImages(by)
  return [...new Set(ids)].filter((id) => !held.has(id))
}

export function releaseImages(ids: readonly ImageId[], options: { by?: string } = {}): ImageId[] {
  const free = unheldImages(ids, options.by)
  if (free.length > 0) void invoke('images:delete', { ids: free }).catch(() => undefined)
  return free
}
