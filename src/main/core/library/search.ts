//  assets_fts     FTS5 trigram index, terms of three or more characters.
//  assets_folded  text lower-cased in JS for shorter terms (most Chinese words). SQLite's `lower()` folds ASCII only.

import type { AssetId } from '@shared/common'
import type { Db } from '@main/db/types'
import { parseJson } from './rows'

/** One field per line, search terms contain no whitespace. */
function foldSearchText(name: string, slug: string, prompt: string | null, tags: readonly string[]): string {
  return [name, slug, prompt ?? '', ...tags].join('\n').toLowerCase()
}

export function foldSearchTerm(term: string): string {
  return term.toLowerCase()
}

export function reindexAsset(db: Db, assetId: AssetId): void {
  db.run('DELETE FROM assets_fts WHERE asset_id = ?', assetId)
  db.run('DELETE FROM assets_folded WHERE asset_id = ?', assetId)
  const row = db.get<{ name: string; slug: string; prompt: string | null; tags: string }>(
    'SELECT name, slug, prompt, tags FROM assets WHERE id = ?',
    assetId
  )
  if (!row) return
  const tags = parseJson<string[]>(row.tags, []).filter((tag): tag is string => typeof tag === 'string')
  db.run(
    'INSERT INTO assets_fts (asset_id, name, slug, prompt, tags) VALUES (?, ?, ?, ?, ?)',
    assetId,
    row.name,
    row.slug,
    row.prompt ?? '',
    tags.join('\n')
  )
  db.run('INSERT INTO assets_folded (asset_id, text) VALUES (?, ?)', assetId, foldSearchText(row.name, row.slug, row.prompt, tags))
}

export function unindexAsset(db: Db, assetId: AssetId): void {
  db.run('DELETE FROM assets_fts WHERE asset_id = ?', assetId)
  db.run('DELETE FROM assets_folded WHERE asset_id = ?', assetId)
}

export function repairSearchIndex(db: Db): void {
  db.transaction(() => {
    db.run('DELETE FROM assets_fts WHERE asset_id NOT IN (SELECT id FROM assets)')
    db.run('DELETE FROM assets_folded WHERE asset_id NOT IN (SELECT id FROM assets)')
    const missing = db.all<{ id: AssetId }>(
      'SELECT id FROM assets WHERE id NOT IN (SELECT asset_id FROM assets_fts) OR id NOT IN (SELECT asset_id FROM assets_folded)'
    )
    for (const { id } of missing) reindexAsset(db, id)
  })
}
