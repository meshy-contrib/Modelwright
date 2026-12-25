// Paths that may need deleting after a crash: `staged` = version folder or image being written, `remove` = the rows are
// deleted, the files still there. The orphan sweep works from this list alone: unknown folders in a library root can
// belong to another install.

import { statSync } from 'node:fs'
import path from 'node:path'
import { isId } from '@shared/common'
import type { AssetId, ImageId, IsoDateTime, VersionId } from '@shared/common'
import type { Db } from '@main/db/types'
import { samePath } from '@main/pathInside'

export type JournalKind = 'staged' | 'remove'

/** `id` is `<volume>:<file id>`, null when the file system has none. A copied folder gets a new one. */
export interface RootIdentity {
  path: string
  id: string | null
}

/** `path` is library-relative with forward slashes. `root` is null in notes of older versions. */
export interface JournalEntry {
  path: string
  kind: JournalKind
  root: RootIdentity | null
}

export type JournalTarget =
  | { kind: 'version'; assetId: AssetId; versionId: VersionId }
  | { kind: 'asset'; assetId: AssetId }
  | { kind: 'image'; imageId: ImageId }

/** `assets/<assetId>/<versionId>`, `assets/<assetId>` or `inputs/<imageId>.<ext>`, else null. */
export function journalTarget(relPath: string): JournalTarget | null {
  const parts = relPath.split('/')
  if (parts[0] === 'assets' && isId('ast', parts[1])) {
    if (parts.length === 2) return { kind: 'asset', assetId: parts[1] }
    if (parts.length === 3 && isId('ver', parts[2])) return { kind: 'version', assetId: parts[1], versionId: parts[2] }
    return null
  }
  if (parts[0] === 'inputs' && parts.length === 2) {
    const match = /^(img_[0-9a-z]{20})\.(png|jpg|webp)$/.exec(parts[1] ?? '')
    if (match && isId('img', match[1])) return { kind: 'image', imageId: match[1] }
  }
  return null
}

export function rootIdentityOf(root: string): RootIdentity {
  const resolved = path.resolve(root)
  try {
    const info = statSync(resolved, { bigint: true })
    // ino is 0 on some network shares
    return { path: resolved, id: info.isDirectory() && info.ino !== 0n ? `${info.dev}:${info.ino}` : null }
  } catch {
    return { path: resolved, id: null }
  }
}

/** Same path, and same folder id where both have one. */
function sameRoot(noted: RootIdentity, current: RootIdentity): boolean {
  if (!samePath(noted.path, current.path)) return false
  return noted.id === current.id
}

export interface Journal {
  /** Call before the files exist (`staged`) or in the transaction that deletes the rows (`remove`). */
  record(relPath: string, kind: JournalKind): void
  erase(relPath: string): void
  release(relPath: string): void
  close(relPath: string): void
  /** Notes this process is not working on, of any folder. */
  stale(): JournalEntry[]
  belongsHere(entry: JournalEntry): boolean
  rebind(from: RootIdentity, to: RootIdentity): void
}

export function createJournal(db: Db, nowIso: () => IsoDateTime, here: () => RootIdentity): Journal {
  // paths in flight in this process
  const live = new Set<string>()
  const rows = (): Array<{ path: string; kind: string; root: string | null; root_id: string | null }> =>
    db.all('SELECT path, kind, root, root_id FROM library_journal ORDER BY created_at, path')
  return {
    record(relPath, kind) {
      const root = here()
      db.run(
        'INSERT INTO library_journal (path, kind, created_at, root, root_id) VALUES (?, ?, ?, ?, ?) ' +
          'ON CONFLICT (path) DO UPDATE SET kind = excluded.kind, created_at = excluded.created_at, root = excluded.root, root_id = excluded.root_id',
        relPath,
        kind,
        nowIso(),
        root.path,
        root.id
      )
      live.add(relPath)
    },
    erase(relPath) {
      db.run('DELETE FROM library_journal WHERE path = ?', relPath)
    },
    release(relPath) {
      live.delete(relPath)
    },
    close(relPath) {
      db.run('DELETE FROM library_journal WHERE path = ?', relPath)
      live.delete(relPath)
    },
    stale() {
      return rows()
        .filter((row) => !live.has(row.path))
        .map((row) => ({
          path: row.path,
          kind: row.kind === 'remove' ? 'remove' : 'staged',
          root: row.root === null ? null : { path: row.root, id: row.root_id }
        }))
    },
    belongsHere(entry) {
      if (entry.root === null) return entry.kind === 'staged'
      return sameRoot(entry.root, here())
    },
    rebind(from, to) {
      db.transaction(() => {
        for (const row of rows()) {
          if (row.root === null || !sameRoot({ path: row.root, id: row.root_id }, from)) continue
          db.run('UPDATE library_journal SET root = ?, root_id = ? WHERE path = ?', to.path, to.id, row.path)
        }
      })
    }
  }
}
