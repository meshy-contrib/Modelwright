// `inputs/<imageId>.<ext>`. Store order: journal note, file, then the row in one transaction.

import { mkdir, readFile, rename } from 'node:fs/promises'
import path from 'node:path'
import { errnoCode } from '@shared/common'
import type { ImageId } from '@shared/common'
import { inputImagePath } from '@shared/domain/asset'
import type { ImageMime, ImageOrigin, ImagePrepSummary, InputImage, InputImageKind, TaskResultIdentity } from '@shared/domain/image'
import { extensionForMime, readImageHeader } from '@shared/imageHeader'
import type { ImageHeader } from '@shared/imageHeader'
import type { StoreImageRequest } from '@shared/ipc/contract'
import type { LibraryContext } from './context'
import { invalid, io } from './errors'
import { copyFileAtomic, removeFile, sha256Hex, statOrNull, writeFileAtomic } from './fsx'
import type { ImageRow } from './rows'
import { jsonOrNull, toInputImage } from './rows'
import { TASK_RESULT_KEY, TASK_RESULT_REQUEST } from './schema'

export interface AdoptImageInput {
  kind: InputImageKind
  path: string
  mime: ImageMime
  origin: ImageOrigin
  prep: ImagePrepSummary | null
}

type ConceptOrigin = Extract<ImageOrigin, { type: 'concept' }>

export interface AdoptTaskResultInput extends AdoptImageInput {
  origin: ConceptOrigin & { collect: TaskResultIdentity }
}

/** `conflict` = same identity with other bytes or another task, the stored image is returned. */
export interface TaskResultAdoption {
  image: InputImage
  outcome: 'stored' | 'reused' | 'conflict'
}

export interface ImageStore {
  storeImage(request: StoreImageRequest): Promise<InputImage>
  adoptImageFile(input: AdoptImageInput): Promise<InputImage>
  /** At most one image per request and key (unique index). */
  adoptTaskResult(input: AdoptTaskResultInput): Promise<TaskResultAdoption>
  /** Oldest first. */
  taskResults(requestId: string): InputImage[]
  getImage(imageId: ImageId): InputImage | null
  getImages(ids: ImageId[]): InputImage[]
  listImages(kind: InputImageKind | null, offset: number, limit: number): { images: InputImage[]; total: number }
  deleteImages(ids: ImageId[]): Promise<{ deleted: ImageId[]; kept: ImageId[] }>
}

function identityOf(origin: ImageOrigin): TaskResultIdentity | null {
  return origin.type === 'concept' && origin.collect !== undefined ? origin.collect : null
}

function requireHeader(bytes: Uint8Array): ImageHeader {
  const header = readImageHeader(bytes)
  if (!header) throw invalid('This image format is not supported. Use PNG, JPG or WebP.', '不支持该图片格式，仅支持 PNG / JPG / WebP', 'この画像形式には対応していません。PNG / JPG / WebP を使用してください。')
  return header
}

export function createImageStore(ctx: LibraryContext): ImageStore {
  const { db } = ctx
  /** Stores in flight by `<kind>:<sha256>`. A second store of the same picture waits for the first. */
  const storing = new Map<string, Promise<InputImage>>()

  const register = (relPath: string, insertRow: () => InputImage): InputImage => {
    const image = db.transaction(() => {
      const inserted = insertRow()
      ctx.journal.erase(relPath)
      return inserted
    })
    ctx.journal.release(relPath)
    return image
  }

  const discard = async (relPath: string, abs: string): Promise<void> => {
    try {
      await removeFile(abs)
      ctx.journal.close(relPath)
    } catch {
      ctx.journal.release(relPath)
    }
  }

  const insert = (
    id: ImageId,
    kind: InputImageKind,
    relPath: string,
    header: { mime: ImageMime; width: number; height: number; hasAlpha: boolean },
    bytes: number,
    sha256: string,
    origin: ImageOrigin,
    prep: ImagePrepSummary | null
  ): InputImage => {
    const row: ImageRow = {
      id,
      kind,
      path: relPath,
      mime: header.mime,
      width: header.width,
      height: header.height,
      bytes,
      has_alpha: header.hasAlpha ? 1 : 0,
      sha256,
      origin: JSON.stringify(origin),
      prep: jsonOrNull(prep),
      created_at: ctx.nowIso()
    }
    db.run(
      'INSERT INTO images (id, kind, path, mime, width, height, bytes, has_alpha, sha256, origin, prep, created_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.id,
      row.kind,
      row.path,
      row.mime,
      row.width,
      row.height,
      row.bytes,
      row.has_alpha,
      row.sha256,
      row.origin,
      row.prep,
      row.created_at
    )
    return toInputImage(row)
  }

  const getImage = (imageId: ImageId): InputImage | null => {
    const row = db.get<ImageRow>('SELECT * FROM images WHERE id = ?', imageId)
    return row ? toInputImage(row) : null
  }

  /** Rename, or copy + remove across volumes. */
  const moveIn = (source: string, abs: string): Promise<void> =>
    io('Moving the image into the library', async () => {
      await mkdir(path.dirname(abs), { recursive: true })
      try {
        await rename(source, abs)
      } catch (error) {
        if (errnoCode(error) !== 'EXDEV') throw error
        await copyFileAtomic(source, abs, ctx.io.copyFile)
        await removeFile(source)
      }
    })

  const readAdoptable = async (input: AdoptImageInput): Promise<{ bytes: Buffer; header: ImageHeader }> => {
    const bytes = await io('Reading the image', () => readFile(input.path))
    if (bytes.byteLength === 0) throw invalid('The image is empty', '图片内容为空', '画像の内容が空です')
    const header = requireHeader(bytes)
    if (header.mime !== input.mime) ctx.log.warn('Adopted image type differs from the declared one', { declared: input.mime, actual: header.mime })
    return { bytes, header }
  }

  const holds = async (abs: string, sha256: string, length: number): Promise<boolean> => {
    const info = await statOrNull(abs)
    if (!info?.isFile || info.size !== length) return false
    try {
      return sha256Hex(await readFile(abs)) === sha256
    } catch {
      return false
    }
  }

  const findTaskResult = (identity: TaskResultIdentity): ImageRow | undefined =>
    db.get<ImageRow>(`SELECT * FROM images WHERE ${TASK_RESULT_REQUEST} = ? AND ${TASK_RESULT_KEY} = ?`, identity.requestId, identity.key)

  return {
    async storeImage(request) {
      ctx.assertWritable()
      const bytes = request.bytes
      if (bytes.byteLength === 0) throw invalid('The image is empty', '图片内容为空', '画像の内容が空です')
      const header = requireHeader(bytes)
      if (header.mime !== request.mime) {
        throw invalid(`The image is ${header.mime}, not ${request.mime}`, '图片的实际格式与声明的格式不一致', '画像の実際の形式が、指定された形式と一致しません')
      }
      // browsers apply the EXIF orientation: rotated photos report swapped sides
      const direct = header.width === request.width && header.height === request.height
      const rotated = header.width === request.height && header.height === request.width
      if (!direct && !rotated) {
        throw invalid(
          `The image is ${header.width}x${header.height}, not ${request.width}x${request.height}`,
          '图片的实际尺寸与声明的尺寸不一致',
          '画像の実際のサイズが、指定されたサイズと一致しません',
          { header: [header.width, header.height], claimed: [request.width, request.height] }
        )
      }

      const sha256 = sha256Hex(bytes)
      const key = `${request.kind}:${sha256}`
      for (let running = storing.get(key); running !== undefined; running = storing.get(key)) {
        try {
          return await running
        } catch {
          // the first store reported to its own caller
        }
      }

      const store = async (): Promise<InputImage> => {
        const existing = db.get<ImageRow>('SELECT * FROM images WHERE sha256 = ? AND kind = ? ORDER BY created_at LIMIT 1', sha256, request.kind)
        if (existing) {
          const abs = ctx.abs(existing.path)
          if (!(await holds(abs, existing.sha256, bytes.byteLength))) {
            if ((await statOrNull(abs))?.isFile) ctx.log.warn('Stored image was damaged, written again', { id: existing.id })
            await io('Writing the image', () => writeFileAtomic(abs, bytes))
          }
          return toInputImage(existing)
        }

        const id = ctx.ids.next('img')
        const relPath = inputImagePath(id, extensionForMime(header.mime))
        const abs = ctx.abs(relPath)
        ctx.journal.record(relPath, 'staged')
        try {
          await io('Writing the image', () => writeFileAtomic(abs, bytes))
          return register(relPath, () =>
            insert(
              id,
              request.kind,
              relPath,
              { mime: header.mime, width: request.width, height: request.height, hasAlpha: request.hasAlpha && header.alpha },
              bytes.byteLength,
              sha256,
              request.origin,
              request.prep
            )
          )
        } catch (error) {
          await discard(relPath, abs)
          throw error
        }
      }
      // no `await` between the loop above and this line
      const work = store()
      storing.set(key, work)
      try {
        return await work
      } finally {
        if (storing.get(key) === work) storing.delete(key)
      }
    },

    async adoptImageFile(input) {
      ctx.assertWritable()
      const { bytes, header } = await readAdoptable(input)

      const id = ctx.ids.next('img')
      const relPath = inputImagePath(id, extensionForMime(header.mime))
      const abs = ctx.abs(relPath)
      ctx.journal.record(relPath, 'staged')
      try {
        await moveIn(input.path, abs)
        return register(relPath, () =>
          insert(
            id,
            input.kind,
            relPath,
            { mime: header.mime, width: header.width, height: header.height, hasAlpha: header.alpha },
            bytes.byteLength,
            sha256Hex(bytes),
            input.origin,
            input.prep
          )
        )
      } catch (error) {
        await discard(relPath, abs)
        throw error
      }
    },

    async adoptTaskResult(input) {
      ctx.assertWritable()
      const identity = input.origin.collect
      const { bytes, header } = await readAdoptable(input)
      const sha256 = sha256Hex(bytes)

      const settle = (row: ImageRow): TaskResultAdoption => {
        const image = toInputImage(row)
        const theirs = identityOf(image.origin)
        const sameTask = theirs !== null && theirs.remoteTaskId === identity.remoteTaskId && image.origin.type === 'concept' && image.origin.provider === input.origin.provider
        return { image, outcome: sameTask && row.sha256 === sha256 ? 'reused' : 'conflict' }
      }
      const heal = async (row: ImageRow): Promise<void> => {
        const abs = ctx.abs(row.path)
        if (await holds(abs, row.sha256, bytes.byteLength)) return
        await moveIn(input.path, abs)
      }

      const existing = findTaskResult(identity)
      if (existing) {
        const result = settle(existing)
        if (result.outcome === 'reused') await heal(existing)
        return result
      }

      const id = ctx.ids.next('img')
      const relPath = inputImagePath(id, extensionForMime(header.mime))
      const abs = ctx.abs(relPath)
      ctx.journal.record(relPath, 'staged')
      try {
        await moveIn(input.path, abs)
        // another run can have stored it while the file moved
        const winner = findTaskResult(identity)
        if (winner) {
          await discard(relPath, abs)
          return settle(winner)
        }
        const image = register(relPath, () =>
          insert(
            id,
            input.kind,
            relPath,
            { mime: header.mime, width: header.width, height: header.height, hasAlpha: header.alpha },
            bytes.byteLength,
            sha256,
            input.origin,
            input.prep
          )
        )
        return { image, outcome: 'stored' }
      } catch (error) {
        await discard(relPath, abs)
        throw error
      }
    },

    taskResults(requestId) {
      return db.all<ImageRow>(`SELECT * FROM images WHERE ${TASK_RESULT_REQUEST} = ? ORDER BY created_at, id`, requestId).map(toInputImage)
    },

    getImage,

    getImages(ids) {
      const rows = db.all<ImageRow>('SELECT * FROM images WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify([...new Set(ids)]))
      const byId = new Map(rows.map((row) => [row.id, row]))
      return ids.flatMap((id) => {
        const row = byId.get(id)
        return row ? [toInputImage(row)] : []
      })
    },

    listImages(kind, offset, limit) {
      if (kind === null) {
        const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM images')?.n ?? 0
        const rows = db.all<ImageRow>('SELECT * FROM images ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', limit, offset)
        return { images: rows.map(toInputImage), total }
      }
      const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM images WHERE kind = ?', kind)?.n ?? 0
      const rows = db.all<ImageRow>('SELECT * FROM images WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', kind, limit, offset)
      return { images: rows.map(toInputImage), total }
    },

    async deleteImages(ids) {
      ctx.assertWritable()
      const deleted: ImageId[] = []
      const kept: ImageId[] = []
      const files: string[] = []
      // pictures of open jobs, a version references its images once committed
      const needed = new Set<ImageId>(ctx.deps.jobs()?.imagesInUse() ?? [])
      db.transaction(() => {
        for (const id of [...new Set(ids)]) {
          if (
            needed.has(id) ||
            db.get('SELECT 1 AS x FROM version_images WHERE image_id = ? LIMIT 1', id) ||
            db.get('SELECT 1 AS x FROM folders WHERE cover_image_id = ? LIMIT 1', id) ||
            db.get('SELECT 1 AS x FROM parts_plans WHERE instr(plan, ?) > 0 LIMIT 1', JSON.stringify(id))
          ) {
            kept.push(id)
            continue
          }
          const row = db.get<{ path: string }>('SELECT path FROM images WHERE id = ?', id)
          if (row) {
            db.run('DELETE FROM images WHERE id = ?', id)
            ctx.journal.record(row.path, 'remove')
            files.push(row.path)
          }
          deleted.push(id)
        }
      })
      for (const relPath of files) {
        try {
          await removeFile(ctx.abs(relPath))
          ctx.journal.close(relPath)
        } catch (error) {
          ctx.journal.release(relPath)
          ctx.log.warn('Could not remove an image file', { path: relPath, error })
        }
      }
      return { deleted, kept }
    }
  }
}
