import type { AssetId, DeliveryId, VersionId } from '@shared/common'
import { DELIVERED_STATUSES } from '@shared/domain/engine'
import type { Delivery } from '@shared/domain/engine'
import path from 'node:path'
import type { Db, Migration } from '../../db/types'
import { normalizeProjectPath, physicalProjectKey, projectKey } from './paths'

/** Append only. */
const UNITY_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'deliveries',
    sql: `
      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        project_key TEXT NOT NULL,
        status TEXT NOT NULL,
        target_dir TEXT,
        copy_key TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS deliveries_project ON deliveries (project_key, created_at);
      CREATE INDEX IF NOT EXISTS deliveries_asset ON deliveries (asset_id, created_at);
    `
  },
  {
    // import ledger (./importLedger.ts)
    version: 2,
    name: 'import_commands',
    sql: `
      CREATE TABLE IF NOT EXISTS import_commands (
        command_id TEXT PRIMARY KEY,
        delivery_id TEXT NOT NULL,
        project_key TEXT NOT NULL,
        folder TEXT NOT NULL,
        session_id TEXT NOT NULL,
        state TEXT NOT NULL,
        ack TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS import_commands_open ON import_commands (project_key, folder, state);
    `
  },
  {
    // physical_key: folder on disk when the record was made. with_ledger: made by a build with the import ledger.
    // import_legacy_checked: record of an earlier build whose folder has been looked at.
    version: 3,
    name: 'delivery_identity',
    sql: `
      ALTER TABLE deliveries ADD COLUMN physical_key TEXT;
      ALTER TABLE deliveries ADD COLUMN with_ledger INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS deliveries_physical ON deliveries (physical_key, created_at);
      CREATE TABLE IF NOT EXISTS import_legacy_checked (
        delivery_id TEXT PRIMARY KEY,
        outcome TEXT NOT NULL,
        at TEXT NOT NULL
      );
    `
  }
]

interface Row {
  json: string
  copy_key: string
}

function defaultSpelling(projectPath: string): string {
  return path.isAbsolute(projectPath) ? normalizeProjectPath(projectPath) : projectPath
}

export interface DeliveryStore {
  save(delivery: Delivery, copyKey: string): void
  get(id: DeliveryId): Delivery | null
  /** "" for the first copy or when unknown */
  copyKeyOf(id: DeliveryId): string
  list(filter: { projectPath: string | null; assetId: AssetId | null; offset: number; limit: number }): { deliveries: Delivery[]; total: number }
  since(projectPath: string, sinceIso: string): Delivery[]
  deliveredAssetIds(projectPath: string): Set<string>
  ofVersion(versionId: VersionId): Delivery[]
  targetDirs(projectPath: string, assetId: AssetId): string[]
  ofProjectAsset(projectPath: string, assetId: AssetId): Delivery[]
  lastDeliveryAt(projectPath: string): string | null
  /** Unchecked deliveries of an earlier build whose import command an editor may still have. */
  possiblyHeldByEarlierBuild(): Delivery[]
  /** Folder on disk when the record was made, null for records of earlier builds. */
  physicalKeyOf(id: DeliveryId): string | null
  moveIdentity(fromPath: string, toPath: string): void
  unfinished(): Delivery[]
  waitingOfJob(jobId: string): Delivery[]
}

export function createDeliveryStore(db: Db, spell: (projectPath: string) => string = defaultSpelling): DeliveryStore {
  db.migrate('unity', UNITY_MIGRATIONS)
  const written = DELIVERED_STATUSES.map((s) => `'${s}'`).join(', ')

  /** By folder on disk, records of earlier builds by path. */
  const ofProject = (projectPath: string): { clause: string; params: string[] } => ({
    clause: '(physical_key = ? OR (physical_key IS NULL AND project_key = ?))',
    params: [physicalProjectKey(projectPath), projectKey(projectPath)]
  })

  const decode = (row: Row | undefined): Delivery | null => {
    if (row === undefined) return null
    try {
      const delivery = JSON.parse(row.json) as Delivery
      return typeof delivery.projectPath === 'string' ? { ...delivery, projectPath: spell(delivery.projectPath) } : delivery
    } catch {
      return null
    }
  }

  const decodeAll = (rows: readonly Row[]): Delivery[] => rows.map(decode).filter((d) => d !== null)

  return {
    save(delivery, copyKey) {
      db.run(
        `INSERT INTO deliveries (id, asset_id, version_id, project_key, status, target_dir, copy_key, created_at, updated_at, json, physical_key, with_ledger)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           asset_id = excluded.asset_id, version_id = excluded.version_id, project_key = excluded.project_key,
           status = excluded.status, target_dir = excluded.target_dir, copy_key = excluded.copy_key,
           updated_at = excluded.updated_at, json = excluded.json`,
        delivery.id,
        delivery.assetId,
        delivery.versionId,
        projectKey(delivery.projectPath),
        delivery.status,
        delivery.targetDir,
        copyKey,
        delivery.createdAt,
        delivery.updatedAt,
        JSON.stringify(delivery),
        physicalProjectKey(delivery.projectPath)
      )
    },

    get(id) {
      return decode(db.get<Row>('SELECT json, copy_key FROM deliveries WHERE id = ?', id))
    },

    copyKeyOf(id) {
      return db.get<Row>('SELECT json, copy_key FROM deliveries WHERE id = ?', id)?.copy_key ?? ''
    },

    list(filter) {
      const where: string[] = []
      const params: string[] = []
      if (filter.projectPath !== null) {
        const own = ofProject(filter.projectPath)
        where.push(own.clause)
        params.push(...own.params)
      }
      if (filter.assetId !== null) {
        where.push('asset_id = ?')
        params.push(filter.assetId)
      }
      const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      const total = Number(db.get<{ n: number | bigint }>(`SELECT COUNT(*) AS n FROM deliveries ${clause}`, ...params)?.n ?? 0)
      const rows = db.all<Row>(
        `SELECT json, copy_key FROM deliveries ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        ...params,
        Math.min(Math.max(Math.trunc(filter.limit), 1), 500),
        Math.max(Math.trunc(filter.offset), 0)
      )
      return { deliveries: decodeAll(rows), total }
    },

    since(projectPath, sinceIso) {
      const own = ofProject(projectPath)
      const rows = db.all<Row>(`SELECT json, copy_key FROM deliveries WHERE ${own.clause} AND created_at >= ? ORDER BY created_at DESC, id DESC`, ...own.params, sinceIso)
      return decodeAll(rows)
    },

    physicalKeyOf(id) {
      return db.get<{ physical_key: string | null }>('SELECT physical_key FROM deliveries WHERE id = ?', id)?.physical_key ?? null
    },

    moveIdentity(fromPath, toPath) {
      db.run('UPDATE deliveries SET physical_key = ? WHERE physical_key = ? OR (physical_key IS NULL AND project_key = ?)', physicalProjectKey(toPath), physicalProjectKey(fromPath), projectKey(fromPath))
    },

    deliveredAssetIds(projectPath) {
      const own = ofProject(projectPath)
      const rows = db.all<{ asset_id: string }>(`SELECT DISTINCT asset_id FROM deliveries WHERE ${own.clause} AND status IN (${written})`, ...own.params)
      return new Set(rows.map((r) => r.asset_id))
    },

    ofVersion(versionId) {
      const rows = db.all<Row>(
        `SELECT json, copy_key FROM deliveries WHERE version_id = ? AND status IN (${written}) ORDER BY updated_at DESC, id DESC LIMIT 200`,
        versionId
      )
      return decodeAll(rows)
    },

    targetDirs(projectPath, assetId) {
      const own = ofProject(projectPath)
      const rows = db.all<{ target_dir: string | null }>(
        `SELECT target_dir FROM deliveries WHERE ${own.clause} AND asset_id = ? AND target_dir IS NOT NULL AND status IN (${written})
         ORDER BY updated_at DESC`,
        ...own.params,
        assetId
      )
      const out: string[] = []
      for (const r of rows) if (r.target_dir !== null && !out.includes(r.target_dir)) out.push(r.target_dir)
      return out
    },

    ofProjectAsset(projectPath, assetId) {
      const own = ofProject(projectPath)
      const rows = db.all<Row>(`SELECT json, copy_key FROM deliveries WHERE ${own.clause} AND asset_id = ? ORDER BY created_at ASC, id ASC`, ...own.params, assetId)
      return decodeAll(rows)
    },

    lastDeliveryAt(projectPath) {
      const own = ofProject(projectPath)
      const row = db.get<{ at: string | null }>(`SELECT MAX(updated_at) AS at FROM deliveries WHERE ${own.clause} AND status IN (${written})`, ...own.params)
      return row?.at ?? null
    },

    possiblyHeldByEarlierBuild() {
      const rows = db.all<Row>(
        `SELECT d.json, d.copy_key FROM deliveries d LEFT JOIN import_legacy_checked c ON c.delivery_id = d.id
         WHERE d.with_ledger = 0 AND c.delivery_id IS NULL AND d.status IN ('notified', 'deferred', 'written', 'failed')`
      )
      const waitEnded: ReadonlySet<string | undefined> = new Set(['editor_disconnected', 'wait_stopped', 'app_exited'])
      return decodeAll(rows).filter((d) => {
        if (d.serviceLevel !== 'B' || d.ack !== null) return false
        if (d.status === 'written') return d.warnings.some((w) => waitEnded.has(w.code))
        if (d.status === 'failed') return d.error?.kind === 'timeout'
        return d.status === 'notified' || d.status === 'deferred'
      })
    },

    unfinished() {
      const rows = db.all<Row>(
        `SELECT json, copy_key FROM deliveries WHERE status IN ('pending', 'preparing', 'writing', 'notified', 'deferred')`
      )
      return decodeAll(rows)
    },

    waitingOfJob(jobId) {
      const rows = db.all<Row>(`SELECT json, copy_key FROM deliveries WHERE status = 'needs_choice'`)
      return decodeAll(rows).filter((d) => d.jobId === jobId)
    }
  }
}
