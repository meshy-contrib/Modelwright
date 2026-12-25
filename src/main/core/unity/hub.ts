// Project lists of Unity Hub and Tuanjie Hub. The formats are undocumented, so every field is optional.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { projectKey } from './paths'

export interface HubProjectHint {
  path: string
  title: string | null
  /** Epoch ms. */
  lastModified: number | null
}

const MAX_HUB_FILE_BYTES = 8 * 1024 * 1024

export function defaultHubConfigDirs(): string[] {
  const appData = process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return [path.join(appData, 'UnityHub'), path.join(appData, 'TuanjieHub')]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export function toHint(key: string | null, value: unknown): HubProjectHint | null {
  const v = asRecord(value)
  const rawPath = v !== null && typeof v['path'] === 'string' ? v['path'] : key
  if (typeof rawPath !== 'string' || rawPath.length === 0 || !path.isAbsolute(rawPath)) return null
  const lastModifiedRaw = v?.['lastModified']
  const lastModified =
    typeof lastModifiedRaw === 'number' && Number.isFinite(lastModifiedRaw)
      ? lastModifiedRaw
      : typeof lastModifiedRaw === 'string' && /^\d+$/.test(lastModifiedRaw)
        ? Number(lastModifiedRaw)
        : null
  return {
    path: path.normalize(rawPath),
    title: v !== null && typeof v['title'] === 'string' && v['title'].length > 0 ? v['title'] : null,
    lastModified
  }
}

/**
 * `{"schema_version":"v1","data":{"<projectPath>":{title, lastModified, path, version, isFavorite, …}}}`.
 * Also accepts the bare map and an array of entries.
 */
function parseHubProjects(text: string): HubProjectHint[] {
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return []
  }
  const root = asRecord(json)
  const data: unknown = Array.isArray(json) ? json : root !== null && 'data' in root ? root['data'] : json
  const out: HubProjectHint[] = []
  if (Array.isArray(data)) {
    for (const item of data) {
      const hint = toHint(null, item)
      if (hint !== null) out.push(hint)
    }
  } else {
    const map = asRecord(data)
    if (map === null) return []
    for (const [key, value] of Object.entries(map)) {
      const hint = toHint(key, value)
      if (hint !== null) out.push(hint)
    }
  }
  return out
}

const MAX_HUB_DB_BYTES = 64 * 1024 * 1024

/**
 * Newer Hubs move the list into `hub.db` (SQLite): `projects(path TEXT PRIMARY KEY, data TEXT, updated_at INTEGER)`,
 * `data` = JSON of the old entry. Any failure gives an empty list.
 */
function readHubDatabase(dir: string): HubProjectHint[] {
  const file = path.join(dir, 'hub.db')
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_HUB_DB_BYTES) return []
  } catch {
    return []
  }
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const rows = db.prepare('SELECT path, data FROM projects').all()
    const out: HubProjectHint[] = []
    for (const row of rows) {
      let data: unknown = null
      try {
        data = typeof row['data'] === 'string' ? JSON.parse(row['data']) : null
      } catch {
        data = null
      }
      const hint = toHint(typeof row['path'] === 'string' ? row['path'] : null, data)
      if (hint !== null) out.push(hint)
    }
    return out
  } catch {
    return []
  } finally {
    try {
      db?.close()
    } catch {
      // read-only handle
    }
  }
}

export interface HubReadOptions {
  /** `unity projects list --json`, null / absent = no CLI. */
  cli?: (() => Promise<HubProjectHint[]>) | null
}

/** Merges CLI, `hub.db` and `projects-v1.json`, newest first. The first source of a project gives its fields. */
export async function readHubProjects(hubConfigDirs: readonly string[], options: HubReadOptions = {}): Promise<HubProjectHint[]> {
  const byKey = new Map<string, HubProjectHint>()
  const take = (hints: readonly HubProjectHint[]): void => {
    for (const hint of hints) {
      const key = projectKey(hint.path)
      if (!byKey.has(key)) byKey.set(key, hint)
    }
  }
  if (options.cli) take(await options.cli().catch(() => []))
  for (const dir of hubConfigDirs) {
    take(readHubDatabase(dir))
    const file = path.join(dir, 'projects-v1.json')
    let text: string
    try {
      const stat = await fs.promises.stat(file)
      if (!stat.isFile() || stat.size > MAX_HUB_FILE_BYTES) continue
      text = await fs.promises.readFile(file, 'utf8')
    } catch {
      continue
    }
    take(parseHubProjects(text))
  }
  return [...byKey.values()].sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
}
