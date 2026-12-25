import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { openDb } from '@main/db'
import type { Db, Migration } from '@main/db/types'

const dirs: string[] = []
const open: Db[] = []

function tempFile(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'm3d-db-'))
  dirs.push(dir)
  return path.join(dir, 'nested', 'modelwright.db')
}

function track(db: Db): Db {
  open.push(db)
  return db
}

afterEach(() => {
  for (const db of open.splice(0)) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const V1: Migration = { version: 1, name: 'init', sql: 'CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT NOT NULL)' }
const V2: Migration = { version: 2, name: 'add-flag', sql: 'ALTER TABLE item ADD COLUMN flag INTEGER NOT NULL DEFAULT 0' }

describe('openDb', () => {
  it('creates the file with WAL, foreign keys and a busy timeout', () => {
    const db = track(openDb(tempFile()))
    expect(db.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal')
    expect(db.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys).toBe(1)
    expect(db.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout).toBe(5000)
    expect(db.get<{ synchronous: number }>('PRAGMA synchronous')?.synchronous).toBe(1)
  })

  it('reports a file that cannot be opened as io', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'm3d-db-'))
    dirs.push(dir)
    let thrown: unknown
    try {
      openDb(dir)
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppFailure)
    expect((thrown as AppFailure).error.kind).toBe('io')
  })

  it('runs, gets and lists rows with cached statements', () => {
    const db = track(openDb(':memory:'))
    db.migrate('test', [V1])
    const result = db.run('INSERT INTO item (name) VALUES (?)', 'a')
    expect(Number(result.changes)).toBe(1)
    expect(Number(result.lastInsertRowid)).toBe(1)
    db.run('INSERT INTO item (name) VALUES (?)', '多边形')
    expect(db.get<{ name: string }>('SELECT name FROM item WHERE id = ?', 2)?.name).toBe('多边形')
    expect(db.get('SELECT name FROM item WHERE id = ?', 99)).toBeUndefined()
    expect(db.all<{ id: number }>('SELECT id FROM item ORDER BY id').map((r) => r.id)).toEqual([1, 2])
    expect(db.prepare('SELECT 1')).toBe(db.prepare('SELECT 1'))
  })
})

describe('transaction', () => {
  it('commits on success and returns the value', () => {
    const db = track(openDb(':memory:'))
    db.migrate('test', [V1])
    const id = db.transaction(() => Number(db.run('INSERT INTO item (name) VALUES (?)', 'a').lastInsertRowid))
    expect(id).toBe(1)
    expect(db.raw.isTransaction).toBe(false)
    expect(db.all('SELECT * FROM item')).toHaveLength(1)
  })

  it('rolls back and rethrows on error', () => {
    const db = track(openDb(':memory:'))
    db.migrate('test', [V1])
    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO item (name) VALUES (?)', 'a')
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(db.raw.isTransaction).toBe(false)
    expect(db.all('SELECT * FROM item')).toHaveLength(0)
  })

  it('joins nested calls into the outer transaction', () => {
    const db = track(openDb(':memory:'))
    db.migrate('test', [V1])
    db.transaction(() => {
      db.run('INSERT INTO item (name) VALUES (?)', 'outer')
      db.transaction(() => {
        db.run('INSERT INTO item (name) VALUES (?)', 'inner')
        expect(db.raw.isTransaction).toBe(true)
      })
      expect(db.raw.isTransaction).toBe(true)
    })
    expect(db.all('SELECT * FROM item')).toHaveLength(2)
  })

  it('rolls back the outer transaction when a nested call throws', () => {
    const db = track(openDb(':memory:'))
    db.migrate('test', [V1])
    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO item (name) VALUES (?)', 'outer')
        db.transaction(() => {
          db.run('INSERT INTO item (name) VALUES (?)', 'inner')
          throw new Error('inner boom')
        })
      })
    ).toThrow('inner boom')
    expect(db.all('SELECT * FROM item')).toHaveLength(0)
    db.transaction(() => db.run('INSERT INTO item (name) VALUES (?)', 'again'))
    expect(db.all('SELECT * FROM item')).toHaveLength(1)
  })
})

describe('migrate', () => {
  it('applies each pending migration once per owner', () => {
    const file = tempFile()
    const db = track(openDb(file))
    db.migrate('library', [V1])
    db.run('INSERT INTO item (name) VALUES (?)', 'kept')
    db.migrate('library', [V1, V2])
    db.migrate('library', [V2, V1])
    db.migrate('jobs', [{ version: 1, name: 'jobs', sql: 'CREATE TABLE job (id TEXT PRIMARY KEY)' }])
    const rows = db.all<{ owner: string; version: number }>('SELECT owner, version FROM _migrations ORDER BY owner, version')
    expect(rows.map((r) => `${r.owner}#${r.version}`)).toEqual(['jobs#1', 'library#1', 'library#2'])
    expect(db.get<{ flag: number }>('SELECT flag FROM item')?.flag).toBe(0)
    db.close()

    const again = track(openDb(file))
    again.migrate('library', [V1, V2])
    expect(again.get<{ name: string }>('SELECT name FROM item')?.name).toBe('kept')
  })

  it('rolls back a failing migration and reports io', () => {
    const db = track(openDb(':memory:'))
    const bad: Migration = { version: 2, name: 'bad', sql: 'CREATE TABLE half (id INTEGER); CREATE TABLE item (id INTEGER)' }
    let thrown: unknown
    try {
      db.migrate('library', [V1, bad])
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppFailure)
    expect((thrown as AppFailure).error.kind).toBe('io')
    // DDL is transactional in SQLite
    expect(db.all<{ version: number }>('SELECT version FROM _migrations').map((r) => r.version)).toEqual([1])
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'half'")).toBeUndefined()
    expect(db.raw.isTransaction).toBe(false)
  })

  it('rejects version numbering with gaps', () => {
    const db = track(openDb(':memory:'))
    expect(() => db.migrate('x', [{ ...V1, version: 2 }])).toThrow(/numbered 1\.\.n/)
  })
})

describe('close', () => {
  it('folds the WAL into the database file', () => {
    const file = tempFile()
    const db = openDb(file)
    // SQLite itself removes the WAL with the last connection
    const other = track(openDb(file))
    db.migrate('test', [V1])
    db.run('INSERT INTO item (name) VALUES (?)', 'a')
    expect(statSync(`${file}-wal`).size).toBeGreaterThan(0)
    db.close()
    expect(statSync(`${file}-wal`).size).toBe(0)
    expect(other.all('SELECT * FROM item')).toHaveLength(1)
  })

  it('can be called twice and keeps the data', () => {
    const file = tempFile()
    const db = openDb(file)
    db.migrate('test', [V1])
    db.run('INSERT INTO item (name) VALUES (?)', 'a')
    db.close()
    db.close()
    const again = track(openDb(file))
    expect(again.all('SELECT * FROM item')).toHaveLength(1)
  })
})
