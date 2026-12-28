// <userData>/data/modelwright.db, metadata only: model and image files live under the library root.
// Tables by owner: Library (assets, versions, files, images, FTS5 index), job engine (jobs, batches), Unity service
// (deliveries).

import type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementSync } from 'node:sqlite'

export type SqlParam = SQLInputValue
export type SqlRow = Record<string, SQLOutputValue>
export interface SqlRunResult {
  changes: number | bigint
  lastInsertRowid: number | bigint
}

export interface Migration {
  /** Per owner, starting at 1. */
  version: number
  name: string
  sql: string
}

export interface Db {
  readonly raw: DatabaseSync
  exec(sql: string): void
  /** Cached by SQL text. */
  prepare(sql: string): StatementSync
  run(sql: string, ...params: SqlParam[]): SqlRunResult
  get<T = SqlRow>(sql: string, ...params: SqlParam[]): T | undefined
  all<T = SqlRow>(sql: string, ...params: SqlParam[]): T[]
  /** BEGIN IMMEDIATE … COMMIT, rolls back on a throw. Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T
  /** Applies pending migrations in order, tracked per `owner` in `_migrations`. */
  migrate(owner: string, migrations: readonly Migration[]): void
  /** Owners with more migrations in the file than this version of the app has: a newer version wrote it. */
  newer(): string[]
  close(): void
}

