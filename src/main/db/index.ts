// node:sqlite. One connection, WAL, synchronous = NORMAL, foreign keys on, 5 s busy timeout.

import { existsSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { AppFailure, appError, messageOf } from '@shared/common'
import type { Db, Migration, SqlParam, SqlRunResult } from './types'

const STATEMENT_CACHE_LIMIT = 512

export function openDb(file: string): Db {
  const inMemory = file === ':memory:'
  let opened: DatabaseSync | null = null
  let raw: DatabaseSync
  try {
    if (!inMemory) mkdirSync(path.dirname(file), { recursive: true })
    raw = opened = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 })
    // an in-memory database stays in "memory" journal mode
    raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    raw.exec(
      'CREATE TABLE IF NOT EXISTS _migrations (' +
        'owner TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, applied_at TEXT NOT NULL, ' +
        'PRIMARY KEY (owner, version)) WITHOUT ROWID'
    )
  } catch (cause) {
    // SQLite opens lazily: a damaged file fails at the first statement, while the connection already holds it
    try {
      opened?.close()
    } catch {
      // report the original error
    }
    throw new AppFailure(
      appError('io', `Could not open the database. Check that the data folder can be written to: ${messageOf(cause)}`, {
        messageZh: '无法打开数据库文件，请检查数据目录是否可写',
        messageJa: 'データベースを開けませんでした。データフォルダーに書き込めるか確認してください',
        details: { file }
      }),
      { cause }
    )
  }

  const statements = new Map<string, StatementSync>()
  const newer = new Set<string>()
  let depth = 0
  let closed = false

  const prepare = (sql: string): StatementSync => {
    const hit = statements.get(sql)
    if (hit) return hit
    const statement = raw.prepare(sql)
    if (statements.size >= STATEMENT_CACHE_LIMIT) {
      // Map iterates in insertion order
      const oldest = statements.keys().next()
      if (!oldest.done) statements.delete(oldest.value)
    }
    statements.set(sql, statement)
    return statement
  }

  const transaction = <T>(fn: () => T): T => {
    if (depth > 0) {
      depth++
      try {
        const result = fn()
        refuseAsync(result)
        return result
      } finally {
        depth--
      }
    }
    raw.exec('BEGIN IMMEDIATE')
    depth = 1
    try {
      const result = fn()
      refuseAsync(result)
      raw.exec('COMMIT')
      return result
    } catch (error) {
      // SQLite may have rolled back already (e.g. on SQLITE_FULL)
      if (raw.isTransaction) {
        try {
          raw.exec('ROLLBACK')
        } catch {
          // report the original error
        }
      }
      throw error
    } finally {
      depth = 0
    }
  }

  const migrate = (owner: string, migrations: readonly Migration[]): void => {
    const ordered = [...migrations].sort((a, b) => a.version - b.version)
    ordered.forEach((m, i) => {
      if (!Number.isInteger(m.version) || m.version !== i + 1) {
        throw new AppFailure(
          appError('internal', `Migrations of "${owner}" must be numbered 1..n without gaps (found ${m.version} at position ${i + 1})`)
        )
      }
    })
    const row = prepare('SELECT COALESCE(MAX(version), 0) AS v FROM _migrations WHERE owner = ?').get(owner)
    const current = Number(row?.['v'] ?? 0)
    if (current > ordered.length) newer.add(owner)
    for (const m of ordered) {
      if (m.version <= current) continue
      try {
        transaction(() => {
          raw.exec(m.sql)
          prepare('INSERT INTO _migrations (owner, version, name, applied_at) VALUES (?, ?, ?, ?)').run(
            owner,
            m.version,
            m.name,
            new Date().toISOString()
          )
        })
      } catch (cause) {
        throw new AppFailure(
          appError('io', `Database migration ${owner}#${m.version} (${m.name}) failed: ${messageOf(cause)}`, {
            messageZh: '数据库升级失败',
            messageJa: 'データベースをアップグレードできませんでした',
            details: { owner, version: m.version, name: m.name }
          }),
          { cause }
        )
      }
    }
  }

  return {
    raw,
    exec: (sql) => raw.exec(sql),
    prepare,
    run: (sql: string, ...params: SqlParam[]): SqlRunResult => prepare(sql).run(...params),
    get: <T>(sql: string, ...params: SqlParam[]): T | undefined => prepare(sql).get(...params) as T | undefined,
    all: <T>(sql: string, ...params: SqlParam[]): T[] => prepare(sql).all(...params) as T[],
    transaction,
    migrate,
    newer: () => [...newer],
    close: () => {
      if (closed) return
      closed = true
      statements.clear()
      try {
        // fold the WAL back, so the data folder can be copied
        if (!inMemory) raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      } catch {
        // close anyway
      }
      raw.close()
    }
  }
}

/** An async callback returns at its first `await`, before its work is done. */
function refuseAsync(result: unknown): void {
  if (typeof result !== 'object' || result === null) return
  const then: unknown = (result as { then?: unknown }).then
  if (typeof then !== 'function') return
  ;(result as PromiseLike<unknown>).then(undefined, () => undefined)
  throw new AppFailure(appError('internal', 'A database transaction callback must be synchronous, but it returned a promise'))
}

/** SQLITE_CORRUPT (11) or SQLITE_NOTADB (26), also wrapped by `openDb`. */
function isDamagedDatabaseError(thrown: unknown): boolean {
  const cause: unknown = thrown instanceof AppFailure ? thrown.cause : thrown
  const errcode: unknown = typeof cause === 'object' && cause !== null ? (cause as { errcode?: unknown }).errcode : undefined
  if (typeof errcode !== 'number') return false
  // the low byte is the primary result code
  const primary = errcode & 0xff
  return primary === 11 || primary === 26
}

export interface OpenedDb {
  db: Db
  movedAside: string | null
}

/** A damaged page inside a table or an index lets the file open and fails at some later statement. */
function checkPages(db: Db): void {
  let rows: Array<Record<string, unknown>>
  try {
    rows = db.all('PRAGMA quick_check(1)')
  } catch (error) {
    db.close()
    throw error
  }
  const found = String(Object.values(rows[0] ?? {})[0] ?? 'ok')
  if (found === 'ok') return
  db.close()
  // the code of SQLITE_CORRUPT
  throw Object.assign(new Error(`database disk image is malformed: ${found}`), { errcode: 11 })
}

/** Moves a damaged file with its `-wal` / `-shm` to `<file>.damaged-<UTC timestamp>` and creates a new one. */
export function openDbWithRecovery(file: string, now: () => number = Date.now): OpenedDb {
  try {
    const db = openDb(file)
    if (file !== ':memory:') checkPages(db)
    return { db, movedAside: null }
  } catch (error) {
    if (file === ':memory:' || !isDamagedDatabaseError(error)) throw error
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    const aside = `${file}.damaged-${stamp}`
    try {
      // companions first: a leftover WAL would be replayed into the new database
      for (const suffix of ['-wal', '-shm']) {
        if (existsSync(file + suffix)) renameSync(file + suffix, aside + suffix)
      }
      renameSync(file, aside)
    } catch {
      throw error
    }
    return { db: openDb(file), movedAside: aside }
  }
}
