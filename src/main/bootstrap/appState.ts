// Small key-value state of the app: window place, last folder of each dialog, confirmed Unity projects.

import type { Db, Migration } from '../db/types'

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'app shell key-value state',
    sql: 'CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL) WITHOUT ROWID'
  }
]

const migrated = new WeakSet<Db>()

function ensure(db: Db): void {
  if (migrated.has(db)) return
  db.migrate('app', MIGRATIONS)
  migrated.add(db)
}

export function getAppState(db: Db, key: string): string | null {
  ensure(db)
  const row = db.get<{ value: string }>('SELECT value FROM app_state WHERE key = ?', key)
  return typeof row?.value === 'string' ? row.value : null
}

export function setAppState(db: Db, key: string, value: string): void {
  ensure(db)
  db.run(
    'INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    key,
    value,
    new Date().toISOString()
  )
}

export type DialogKind = 'image' | 'model' | 'folder'

export const lastFolderKey = (kind: DialogKind): string => `dialog.lastFolder.${kind}`
