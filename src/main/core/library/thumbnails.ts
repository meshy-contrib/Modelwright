// commitVersion / requestThumbnails -> onThumbnailNeeded -> renderer -> setThumbnail | thumbnailFailed
// `thumb_rev`: 0 = no thumbnail, else the cache-buster. `thumb_error`: last failed render.

import { abortError } from '@shared/common'
import type { AppFailure, AssetId, VersionId } from '@shared/common'
import { VERSION_FILES, assetUrl, versionDir } from '@shared/domain/asset'
import { isWebp } from '@shared/imageHeader'
import type { ThumbnailRequest } from '@shared/ipc/contract'
import type { Emitter, LibraryContext } from './context'
import { createEmitter } from './context'
import { invalid, io, notFound, versionNotFound } from './errors'
import { removeFile, sha256Hex, statOrNull, writeFileAtomicInExistingDir } from './fsx'

const THUMBNAIL_SIZE = 512
/** Unanswered requests are repeated after this, e.g. after a window reload. */
const REQUEST_STALE_MS = 2 * 60_000

type Outcome = 'stored' | 'failed'

interface RequestRow {
  id: VersionId
  asset_id: AssetId
  model_path: string
  model_format: 'glb' | 'fbx' | 'obj'
  has_stats: number
  thumb_rev: number
  turntable_rev: number
  thumb_error: string | null
}

const REQUEST_COLUMNS = 'id, asset_id, model_path, model_format, stats IS NOT NULL AS has_stats, thumb_rev, turntable_rev, thumb_error'
/** No picture yet, or an FBX / OBJ without statistics. */
const NEEDS_REQUEST = "(thumb_rev = 0 OR (stats IS NULL AND model_format <> 'glb'))"

function wantsFacts(row: { has_stats: number; model_format: string }): boolean {
  return row.has_stats === 0 && row.model_format !== 'glb'
}

export interface Thumbnails {
  onNeeded(listener: (request: ThumbnailRequest) => void): () => void
  requestFor(versionId: VersionId): void
  requestMany(versionIds: VersionId[] | null): number
  set(versionId: VersionId, thumbnail: Uint8Array, turntable: Uint8Array | null): Promise<void>
  failed(versionId: VersionId, message: string): Promise<void>
  wait(versionId: VersionId, timeoutMs: number, signal?: AbortSignal): Promise<'stored' | 'failed' | 'timeout'>
  forget(versionIds: VersionId[]): void
}

export function createThumbnails(ctx: LibraryContext): Thumbnails {
  const { db } = ctx
  const needed: Emitter<ThumbnailRequest> = createEmitter(ctx.log, 'onThumbnailNeeded')
  const pending = new Map<VersionId, number>()
  /** Versions answered without the requested facts. */
  const factless = new Set<VersionId>()
  const waiters = new Map<VersionId, Set<(outcome: Outcome) => void>>()

  const settle = (versionId: VersionId, outcome: Outcome): void => {
    pending.delete(versionId)
    const set = waiters.get(versionId)
    if (!set) return
    waiters.delete(versionId)
    for (const resolve of [...set]) resolve(outcome)
  }

  const emit = (row: RequestRow): void => {
    pending.set(row.id, ctx.clock.now())
    needed.emit({
      assetId: row.asset_id,
      versionId: row.id,
      modelUrl: assetUrl(row.model_path),
      format: row.model_format,
      size: THUMBNAIL_SIZE,
      // facts only: keep the 36-frame sheet
      turntable: row.thumb_rev === 0 || row.turntable_rev === 0,
      wantFacts: wantsFacts(row)
    })
  }

  return {
    onNeeded: (listener) => needed.on(listener),

    requestFor(versionId) {
      const row = db.get<RequestRow>(`SELECT ${REQUEST_COLUMNS} FROM versions WHERE id = ? AND ${NEEDS_REQUEST}`, versionId)
      if (row) emit(row)
    },

    requestMany(versionIds) {
      if (versionIds === null) {
        const all = db.all<RequestRow>(`SELECT ${REQUEST_COLUMNS} FROM versions WHERE ${NEEDS_REQUEST} ORDER BY created_at DESC, id DESC`)
        for (const row of all) emit(row)
        return all.length
      }
      const rows = db.all<RequestRow>(
        `SELECT ${REQUEST_COLUMNS} FROM versions WHERE ${NEEDS_REQUEST} AND id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, id DESC`,
        JSON.stringify([...new Set(versionIds)])
      )
      const now = ctx.clock.now()
      let queued = 0
      for (const row of rows) {
        if (row.thumb_rev === 0 ? row.thumb_error !== null : factless.has(row.id)) continue
        const asked = pending.get(row.id)
        if (asked !== undefined && now - asked < REQUEST_STALE_MS) continue
        emit(row)
        queued++
      }
      return queued
    },

    async set(versionId, thumbnail, turntable) {
      ctx.assertWritable()
      const row = db.get<{ asset_id: AssetId; thumb_rev: number; turntable_rev: number }>(
        'SELECT asset_id, thumb_rev, turntable_rev FROM versions WHERE id = ?',
        versionId
      )
      if (!row) throw versionNotFound()
      if (!isWebp(thumbnail) || (turntable !== null && !isWebp(turntable))) {
        throw invalid('Thumbnails must be WebP images', '缩略图必须是 WebP 格式', 'サムネイルは WebP 形式にしてください')
      }
      const dirRel = versionDir(row.asset_id, versionId)
      const dirAbs = ctx.abs(dirRel)
      // the version may be deleted meanwhile, the write does not create folders
      const missingFolder = (): AppFailure => notFound('The folder of this version is missing', '该版本的文件夹不存在', 'このバージョンのフォルダーが見つかりません')
      if (!(await statOrNull(dirAbs))?.isDirectory) throw missingFolder()
      const thumbRel = `${dirRel}/${VERSION_FILES.thumbnail}`
      const turnRel = `${dirRel}/${VERSION_FILES.turntable}`
      try {
        await io('Writing the thumbnail', async () => {
          await writeFileAtomicInExistingDir(ctx.abs(thumbRel), thumbnail)
          if (turntable !== null) await writeFileAtomicInExistingDir(ctx.abs(turnRel), turntable)
        })
      } catch (error) {
        const folder = await statOrNull(dirAbs).catch(() => undefined)
        if (folder !== undefined && !folder?.isDirectory) throw missingFolder()
        throw error
      }

      // strictly increasing, the URL has to change every time
      const rev = Math.max(ctx.clock.now(), row.thumb_rev + 1, row.turntable_rev + 1)
      const upsert =
        'INSERT INTO files (version_id, path, seq, role, format, bytes, sha256, label) ' +
        'VALUES (?, ?, (SELECT COALESCE(MAX(seq), -1) + 1 FROM files WHERE version_id = ?), ?, ?, ?, ?, NULL) ' +
        'ON CONFLICT (version_id, path) DO UPDATE SET bytes = excluded.bytes, sha256 = excluded.sha256'
      const stillThere = db.transaction(() => {
        if (!db.get('SELECT 1 AS x FROM versions WHERE id = ?', versionId)) return false
        db.run(upsert, versionId, thumbRel, versionId, 'thumbnail', 'webp', thumbnail.byteLength, sha256Hex(thumbnail))
        if (turntable !== null) {
          db.run(upsert, versionId, turnRel, versionId, 'turntable', 'webp', turntable.byteLength, sha256Hex(turntable))
          db.run('UPDATE versions SET thumb_rev = ?, turntable_rev = ?, thumb_error = NULL WHERE id = ?', rev, rev, versionId)
        } else {
          db.run('UPDATE versions SET thumb_rev = ?, thumb_error = NULL WHERE id = ?', rev, versionId)
        }
        return true
      })
      if (!stillThere) {
        await removeFile(ctx.abs(thumbRel)).catch(() => undefined)
        await removeFile(ctx.abs(turnRel)).catch(() => undefined)
        settle(versionId, 'failed')
        throw versionNotFound()
      }
      // `library:setThumbnail` stores the facts before this call
      const facts = db.get<{ has_stats: number; model_format: string }>(
        'SELECT stats IS NOT NULL AS has_stats, model_format FROM versions WHERE id = ?',
        versionId
      )
      if (facts && wantsFacts(facts)) {
        factless.add(versionId)
        ctx.log.warn('Thumbnail arrived without the requested model facts', { versionId })
      } else {
        factless.delete(versionId)
      }
      ctx.changed([row.asset_id], [versionId], 'thumbnail')
      settle(versionId, 'stored')
    },

    async failed(versionId, message) {
      const text = message.trim().slice(0, 2000) || 'Thumbnail rendering failed'
      const row = db.get<{ asset_id: AssetId; thumb_rev: number; thumb_error: string | null }>(
        'SELECT asset_id, thumb_rev, thumb_error FROM versions WHERE id = ?',
        versionId
      )
      const recorded = Number(db.run('UPDATE versions SET thumb_error = ? WHERE id = ? AND thumb_rev = 0', text, versionId).changes) > 0
      if (!recorded && row) factless.add(versionId)
      ctx.log.warn('Thumbnail rendering failed', { versionId, message: text })
      if (recorded && row && row.thumb_error !== text) ctx.changed([row.asset_id], [versionId], 'thumbnail')
      settle(versionId, 'failed')
    },

    wait(versionId, timeoutMs, signal) {
      if (signal?.aborted) return Promise.reject(abortError())
      const row = db.get<{ thumb_rev: number; thumb_error: string | null }>(
        'SELECT thumb_rev, thumb_error FROM versions WHERE id = ?',
        versionId
      )
      if (!row) return Promise.resolve('failed')
      if (row.thumb_rev > 0) return Promise.resolve('stored')
      // failed before anyone waited
      if (row.thumb_error !== null && !pending.has(versionId)) return Promise.resolve('failed')
      if (!(timeoutMs > 0)) return Promise.resolve('timeout')

      return new Promise((resolve, reject) => {
        const timer = new AbortController()
        const finish = (): void => {
          timer.abort()
          signal?.removeEventListener('abort', onAbort)
          const set = waiters.get(versionId)
          if (set) {
            set.delete(onOutcome)
            if (set.size === 0) waiters.delete(versionId)
          }
        }
        const onOutcome = (outcome: Outcome): void => {
          finish()
          resolve(outcome)
        }
        const onAbort = (): void => {
          finish()
          reject(abortError())
        }
        const set = waiters.get(versionId) ?? new Set<(outcome: Outcome) => void>()
        set.add(onOutcome)
        waiters.set(versionId, set)
        signal?.addEventListener('abort', onAbort, { once: true })
        ctx.clock.sleep(timeoutMs, timer.signal).then(
          () => {
            if (timer.signal.aborted) return
            finish()
            resolve('timeout')
          },
          () => undefined // cancelled, already settled
        )
      })
    },

    forget(versionIds) {
      for (const versionId of versionIds) {
        factless.delete(versionId)
        settle(versionId, 'failed')
      }
    }
  }
}
