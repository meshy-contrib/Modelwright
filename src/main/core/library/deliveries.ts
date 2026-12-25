// Read-only view of the `deliveries` table, which core/unity/store.ts creates after the library has started.
// A delivery counts once its files reached the project.

import type { AssetId } from '@shared/common'
import { DELIVERED_STATUSES } from '@shared/domain/engine'
import type { Db } from '@main/db/types'

const IN_PROJECT = DELIVERED_STATUSES.map((status) => `'${status}'`).join(', ')
const PROJECT_NAMES_MAX = 8

export const DELIVERED_EXISTS = `EXISTS (SELECT 1 FROM deliveries d WHERE d.asset_id = a.id AND d.status IN (${IN_PROJECT}))`

export interface DeliveryCounts {
  available(): boolean
  count(assetId: AssetId): number
  /** project names, most recent delivery first, at most `PROJECT_NAMES_MAX` */
  projects(assetId: AssetId): string[]
  /** true when the count changed since the last call (first call: since the library started) */
  changed(assetId: AssetId): boolean
}

export function createDeliveryCounts(db: Db): DeliveryCounts {
  let table = false
  const available = (): boolean => {
    if (!table) table = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'deliveries'")?.n === 1
    return table
  }
  const count = (assetId: AssetId): number =>
    available() ? (db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM deliveries WHERE asset_id = ? AND status IN (${IN_PROJECT})`, assetId)?.n ?? 0) : 0

  const known = new Map<string, number>()
  if (available()) {
    for (const row of db.all<{ asset_id: string; n: number }>(`SELECT asset_id, COUNT(*) AS n FROM deliveries WHERE status IN (${IN_PROJECT}) GROUP BY asset_id`)) {
      known.set(row.asset_id, row.n)
    }
  }

  const projects = (assetId: AssetId): string[] => {
    if (!available()) return []
    // the project's name is in the record's JSON
    const rows = db.all<{ name: string | null }>(
      `SELECT json_extract(json, '$.projectName') AS name, MAX(updated_at) AS at FROM deliveries
        WHERE asset_id = ? AND status IN (${IN_PROJECT}) AND json_valid(json)
        GROUP BY project_key ORDER BY at DESC, project_key LIMIT ${PROJECT_NAMES_MAX}`,
      assetId
    )
    return rows.flatMap((row) => (typeof row.name === 'string' && row.name !== '' ? [row.name] : []))
  }

  return {
    available,
    count,
    projects,
    changed(assetId) {
      const now = count(assetId)
      if ((known.get(assetId) ?? 0) === now) return false
      known.set(assetId, now)
      return true
    }
  }
}
