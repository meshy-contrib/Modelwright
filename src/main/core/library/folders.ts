// Folders exist in the database only. `folder_id` NULL = 未归类.
// Migration 7 creates 「通用」 (`system = 'general'`, a NULL name shows the UI label).

import type { AssetId, FolderId, ImageId } from '@shared/common'
import type { Folder, FolderList, FolderPatch, FolderSystemKind } from '@shared/domain/asset'
import { assetUrl } from '@shared/domain/asset'
import { uniqueSlug } from '@shared/naming'
import type { LibraryContext } from './context'
import { invalid, notFound } from './errors'
import { thumbnailUrl } from './rows'

const FOLDER_NAME_MAX = 60
const PART_OF = 'part-of:'

interface FolderRow {
  id: FolderId
  name: string | null
  slug: string
  system: FolderSystemKind | null
  seed_asset_id: AssetId | null
  cover_image_id: ImageId | null
  created_at: string
  updated_at: string
  count: number
}

const FOLDER_SELECT = `SELECT f.id, f.name, f.slug, f.system, f.seed_asset_id, f.cover_image_id, f.created_at, f.updated_at,
  (SELECT COUNT(*) FROM assets a WHERE a.folder_id = f.id AND a.deleted_at IS NULL) AS count
FROM folders f`
const FOLDER_ORDER = `ORDER BY CASE WHEN f.system = 'general' THEN 0 ELSE 1 END, f.sort, f.created_at, f.id`

export interface FolderStore {
  listFolders(): FolderList
  getFolder(folderId: FolderId): Folder | null
  createFolder(input: { name: string; coverImageId?: ImageId | null }): Promise<Folder>
  updateFolder(folderId: FolderId, patch: FolderPatch): Promise<Folder>
  /** Its assets go back to the inbox. */
  deleteFolder(folderId: FolderId): Promise<void>
  /** null = the inbox. Unknown assets are skipped. */
  moveToFolder(assetIds: AssetId[], folderId: FolderId | null): Promise<{ moved: AssetId[] }>
  reorderFolders(folderIds: FolderId[]): Promise<void>
  /**
   * `explicit` undefined: the folder of the asset in the `part-of:` tag, created if needed. A deleted `explicit` folder
   * gives null. `touched` = other assets whose row changed.
   */
  folderForNewAsset(tags: readonly string[], explicit: FolderId | null | undefined): { folderId: FolderId | null; touched: AssetId[] }
}

function partOfTarget(tags: readonly string[]): AssetId | null {
  const tag = tags.find((entry) => entry.startsWith(PART_OF) && entry.length > PART_OF.length)
  return tag === undefined ? null : (tag.slice(PART_OF.length) as AssetId)
}

export function createFolderStore(ctx: LibraryContext): FolderStore {
  const { db } = ctx

  const slugTaken = (except: FolderId | null) => (candidate: string): boolean =>
    db.get('SELECT 1 AS x FROM folders WHERE lower(slug) = lower(?) AND id <> ? LIMIT 1', candidate, except ?? '') !== undefined

  const cleanName = (name: string): string => {
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      throw invalid(`A folder name must be 1-${FOLDER_NAME_MAX} characters`, `文件夹名称长度需在 1 到 ${FOLDER_NAME_MAX} 个字符之间`, `フォルダー名は 1〜${FOLDER_NAME_MAX} 文字で入力してください`)
    }
    return trimmed
  }

  const imageExists = (imageId: ImageId): boolean => db.get('SELECT 1 AS x FROM images WHERE id = ?', imageId) !== undefined

  /** Chosen cover, else a picture of the seed asset, else of the newest asset. */
  const coverUrlOf = (row: FolderRow): string | null => {
    if (row.cover_image_id !== null) {
      const image = db.get<{ path: string }>('SELECT path FROM images WHERE id = ?', row.cover_image_id)
      if (image) return assetUrl(image.path)
    }
    const candidate =
      (row.seed_asset_id !== null
        ? db.get<{ id: AssetId; current_version_id: string; thumb_rev: number }>(
            'SELECT a.id, a.current_version_id, v.thumb_rev FROM assets a JOIN versions v ON v.id = a.current_version_id WHERE a.id = ? AND a.deleted_at IS NULL',
            row.seed_asset_id
          )
        : undefined) ??
      db.get<{ id: AssetId; current_version_id: string; thumb_rev: number }>(
        'SELECT a.id, a.current_version_id, v.thumb_rev FROM assets a JOIN versions v ON v.id = a.current_version_id WHERE a.folder_id = ? AND a.deleted_at IS NULL ORDER BY a.created_at DESC LIMIT 1',
        row.id
      )
    if (!candidate) return null
    const image = db.get<{ path: string }>(
      `SELECT i.path FROM version_images vi JOIN images i ON i.id = vi.image_id
        WHERE vi.version_id IN (SELECT id FROM versions WHERE asset_id = ?)
        ORDER BY CASE i.kind WHEN 'concept' THEN 0 WHEN 'source' THEN 1 ELSE 2 END, i.created_at LIMIT 1`,
      candidate.id
    )
    if (image) return assetUrl(image.path)
    return thumbnailUrl(candidate.id, candidate.current_version_id as never, candidate.thumb_rev)
  }

  const toFolder = (row: FolderRow): Folder => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    system: row.system,
    coverImageId: row.cover_image_id,
    coverUrl: coverUrlOf(row),
    count: row.count,
    createdAt: row.created_at as Folder['createdAt'],
    updatedAt: row.updated_at as Folder['updatedAt']
  })

  const readFolder = (folderId: FolderId): FolderRow | undefined => db.get<FolderRow>(`${FOLDER_SELECT} WHERE f.id = ?`, folderId)

  const requireFolder = (folderId: FolderId): FolderRow => {
    const row = readFolder(folderId)
    if (!row) throw notFound('This folder does not exist or was deleted', '该文件夹不存在或已被删除', 'このフォルダーは存在しないか、削除されています')
    return row
  }

  const makeSeedFolder = (seed: { id: AssetId; name: string; slug: string }): FolderId => {
    const id = ctx.ids.next('fld')
    const now = ctx.nowIso()
    const slug = uniqueSlug(seed.slug, slugTaken(null))
    db.run(
      'INSERT INTO folders (id, name, slug, system, seed_asset_id, cover_image_id, sort, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, NULL, 0, ?, ?)',
      id,
      seed.name,
      slug,
      seed.id,
      now,
      now
    )
    return id
  }

  return {
    listFolders() {
      const folders = db.all<FolderRow>(`${FOLDER_SELECT} ${FOLDER_ORDER}`).map(toFolder)
      const inbox = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assets WHERE folder_id IS NULL AND deleted_at IS NULL')?.n ?? 0
      return { folders, inbox }
    },

    getFolder(folderId) {
      const row = readFolder(folderId)
      return row ? toFolder(row) : null
    },

    async createFolder(input) {
      const name = cleanName(input.name)
      const coverImageId = input.coverImageId ?? null
      if (coverImageId !== null && !imageExists(coverImageId)) throw notFound('The cover image does not exist', '封面图片不存在', 'カバー画像が存在しません')
      const id = ctx.ids.next('fld')
      const now = ctx.nowIso()
      db.transaction(() => {
        const slug = uniqueSlug(name, slugTaken(null))
        db.run(
          'INSERT INTO folders (id, name, slug, system, seed_asset_id, cover_image_id, sort, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)',
          id,
          name,
          slug,
          coverImageId,
          (db.get<{ n: number | null }>('SELECT MAX(sort) AS n FROM folders')?.n ?? 0) + 1,
          now,
          now
        )
      })
      ctx.changed([], [], 'folders')
      return toFolder(requireFolder(id))
    },

    async updateFolder(folderId, patch) {
      const row = requireFolder(folderId)
      let name = row.name
      let slug = row.slug
      if (patch.name !== undefined) {
        if (patch.name === null) {
          if (row.system === null) throw invalid('A folder needs a name', '文件夹名称不能为空', 'フォルダー名を入力してください')
          name = null
        } else {
          name = cleanName(patch.name)
          if (name !== row.name) slug = uniqueSlug(name, slugTaken(folderId))
        }
      }
      let cover = row.cover_image_id
      if (patch.coverImageId !== undefined) {
        if (patch.coverImageId !== null && !imageExists(patch.coverImageId)) throw notFound('The cover image does not exist', '封面图片不存在', 'カバー画像が存在しません')
        cover = patch.coverImageId
      }
      if (name === row.name && slug === row.slug && cover === row.cover_image_id) return toFolder(row)
      db.run('UPDATE folders SET name = ?, slug = ?, cover_image_id = ?, updated_at = ? WHERE id = ?', name, slug, cover, ctx.nowIso(), folderId)
      ctx.changed([], [], 'folders')
      return toFolder(requireFolder(folderId))
    },

    async deleteFolder(folderId) {
      const row = requireFolder(folderId)
      if (row.system !== null) throw invalid('A system folder cannot be deleted', '固定文件夹无法删除', '固定フォルダーは削除できません')
      const released = db.transaction(() => {
        const ids = db.all<{ id: AssetId }>('SELECT id FROM assets WHERE folder_id = ?', folderId).map((entry) => entry.id)
        db.run('UPDATE assets SET folder_id = NULL WHERE folder_id = ?', folderId)
        db.run('DELETE FROM folders WHERE id = ?', folderId)
        return ids
      })
      ctx.changed(released, [], 'folders')
    },

    async moveToFolder(assetIds, folderId) {
      if (folderId !== null) requireFolder(folderId)
      const ids = [...new Set(assetIds)]
      const moved = db.transaction(() =>
        ids.filter((id) => Number(db.run('UPDATE assets SET folder_id = ? WHERE id = ? AND folder_id IS NOT ?', folderId, id, folderId).changes) > 0)
      )
      if (moved.length > 0) ctx.changed(moved, [], 'updated')
      return { moved }
    },

    async reorderFolders(folderIds) {
      const wanted = [...new Set(folderIds)]
      db.transaction(() => {
        const rows = db.all<{ id: FolderId }>(`SELECT f.id FROM folders f WHERE f.system IS NULL ${FOLDER_ORDER}`).map((entry) => entry.id)
        const known = new Set(rows)
        const order = [...wanted.filter((id) => known.has(id)), ...rows.filter((id) => !wanted.includes(id))]
        const now = ctx.nowIso()
        order.forEach((id, index) => db.run('UPDATE folders SET sort = ?, updated_at = ? WHERE id = ?', index + 1, now, id))
      })
      ctx.changed([], [], 'folders')
    },

    folderForNewAsset(tags, explicit) {
      if (explicit !== undefined) {
        if (explicit !== null && !readFolder(explicit)) {
          ctx.log.warn('Folder of a new asset no longer exists, using the inbox', { folderId: explicit })
          return { folderId: null, touched: [] }
        }
        return { folderId: explicit, touched: [] }
      }
      const target = partOfTarget(tags)
      if (target === null) return { folderId: null, touched: [] }
      const seed = db.get<{ id: AssetId; name: string; slug: string; folder_id: FolderId | null }>(
        'SELECT id, name, slug, folder_id FROM assets WHERE id = ? AND deleted_at IS NULL',
        target
      )
      if (!seed) return { folderId: null, touched: [] }
      if (seed.folder_id !== null) return { folderId: seed.folder_id, touched: [] }
      const existing = db.get<{ id: FolderId }>('SELECT id FROM folders WHERE seed_asset_id = ?', seed.id)
      const folderId = existing?.id ?? makeSeedFolder(seed)
      db.run('UPDATE assets SET folder_id = ? WHERE id = ?', folderId, seed.id)
      return { folderId, touched: [seed.id] }
    }
  }
}
