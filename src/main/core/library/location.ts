// After a portable edition was copied or moved, its settings can still name the library at the old place.
// The library page then asks which one to use.

import path from 'node:path'
import { isId } from '@shared/common'
import type { LibraryLocationQuestion } from '@shared/domain/settings'
import { samePath } from '@main/pathInside'
import type { LibraryContext } from './context'
import { listDir, statOrNull } from './fsx'
import { at } from './paths'

/** Asset folders written by another install, which this database does not list. */
export async function foreignAssets(ctx: LibraryContext, root: string): Promise<number> {
  const known = new Set(ctx.db.all<{ id: string }>('SELECT id FROM assets').map((row) => row.id))
  return (await listDir(path.join(root, 'assets'))).filter((e) => e.isDirectory && isId('ast', e.name) && !known.has(e.name)).length
}

/** null when there is nothing to ask. */
export async function locationQuestion(ctx: LibraryContext, home: string | null): Promise<LibraryLocationQuestion | null> {
  const settings = ctx.deps.settings.get()
  if (settings.libraryLocation !== 'unconfirmed' || home === null) return null
  const current = ctx.root()
  if (samePath(current, home)) return null
  const models = ctx.db.all<{ model_path: string }>('SELECT model_path FROM versions')
  const sizeAt = async (root: string, rel: string): Promise<number | null> => {
    const info = await statOrNull(at(root, rel)).catch(() => null)
    return info?.isFile === true ? info.size : null
  }
  const reachable = (await statOrNull(current).catch(() => null))?.isDirectory === true
  let both = 0
  let differing = 0
  let onlyCurrent = 0
  let onlyHome = 0
  let missing = 0
  for (const { model_path } of models) {
    const [here, there] = await Promise.all([reachable ? sizeAt(current, model_path) : Promise.resolve(null), sizeAt(home, model_path)])
    if (here !== null && there !== null) {
      both++
      if (here !== there) differing++
    } else if (here !== null) onlyCurrent++
    else if (there !== null) onlyHome++
    else missing++
  }
  if (both + onlyHome === 0) return null
  return {
    current: { path: current, reachable, foreignAssets: reachable ? await foreignAssets(ctx, current).catch(() => 0) : 0 },
    home: { path: home, foreignAssets: await foreignAssets(ctx, home).catch(() => 0) },
    total: models.length,
    both,
    differing,
    onlyCurrent,
    onlyHome,
    missing
  }
}
