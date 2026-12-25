// The image-task ledger. A row exists before the billed call; `unknown` = may have been created and billed, `partial`
// = some views of a multiview task are stored.

import type { AppError, ImageId, IsoDateTime } from '@shared/common'
import type { ConceptImageRequest, ConceptTemplateId, ImageTaskCollection, ImageTaskRecord, ViewSlot } from '@shared/domain/image'
import type { ImageProviderId } from '@shared/domain/provider'
import type { Db, Migration } from '../../../db/types'

const IMAGE_TASK_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'image-tasks-init',
    sql: `
      CREATE TABLE image_tasks (
        request_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        template TEXT NOT NULL,
        region TEXT,
        key_fp TEXT,
        remote_task_id TEXT,
        status TEXT NOT NULL,
        request TEXT NOT NULL,
        prompt TEXT NOT NULL,
        result_image_ids TEXT NOT NULL DEFAULT '[]',
        views TEXT,
        cost TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT
      ) WITHOUT ROWID;
      CREATE INDEX image_tasks_open ON image_tasks (status, created_at);
      CREATE UNIQUE INDEX image_tasks_remote ON image_tasks (provider, remote_task_id) WHERE remote_task_id IS NOT NULL;
    `
  },
  {
    version: 2,
    name: 'image-tasks-partial-collection',
    // Adds the collection column; closed multiview rows with fewer than four views become `partial`.
    sql: `
      ALTER TABLE image_tasks ADD COLUMN collection TEXT;
      UPDATE image_tasks SET status = 'partial'
       WHERE status = 'succeeded'
         AND provider = 'tripo-image'
         AND template = 'multiview_native'
         AND remote_task_id IS NOT NULL
         AND views IS NOT NULL
         AND (CASE WHEN json_valid(views) THEN (SELECT COUNT(*) FROM json_each(image_tasks.views)) ELSE 4 END) < 4;
    `
  }
]

export interface ImageTaskInsert {
  requestId: string
  provider: ImageProviderId
  model: string
  template: ConceptTemplateId
  region: string | null
  keyFingerprint: string | null
  request: ConceptImageRequest
  prompt: string
  createdAt: IsoDateTime
}

export interface ImageTaskResultOutcome {
  status: 'succeeded' | 'partial'
  imageIds: ImageId[]
  views: Partial<Record<ViewSlot, ImageId>> | null
  collection?: ImageTaskCollection | null
}

export interface ImageTaskFailureOutcome {
  status: 'failed' | 'unknown' | 'partial'
  error: AppError
}

export type ImageTaskOutcome = ImageTaskResultOutcome | ImageTaskFailureOutcome

export interface ImageTaskStore {
  insert(row: ImageTaskInsert): void
  setRemote(requestId: string, remoteTaskId: string, region: string | null): void
  setResuming(requestId: string): void
  setCollection(requestId: string, collection: ImageTaskCollection): void
  finish(requestId: string, outcome: ImageTaskOutcome, finishedAt: IsoDateTime): void
  get(requestId: string): ImageTaskRecord | null
  /** Open rows newest first, then up to `finished` settled ones. */
  list(finished?: number): ImageTaskRecord[]
  /** Rows of a dead process become `unknown` without a remote id and `running` with one. Returns the ids touched. */
  sweepAtStart(): string[]
}

interface Row {
  request_id: string
  provider: string
  model: string
  template: string
  region: string | null
  key_fp: string | null
  remote_task_id: string | null
  status: string
  request: string
  prompt: string
  result_image_ids: string
  views: string | null
  error: string | null
  created_at: string
  finished_at: string | null
  collection: string | null
}

const OPEN: ReadonlySet<ImageTaskRecord['status']> = new Set(['running', 'resumed', 'partial', 'unknown'])

function parse<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export function createImageTaskStore(db: Db): ImageTaskStore {
  db.migrate('image_tasks', IMAGE_TASK_MIGRATIONS)

  const toRecord = (row: Row): ImageTaskRecord => {
    const status = row.status as ImageTaskRecord['status']
    return {
      requestId: row.request_id,
      provider: row.provider as ImageProviderId,
      model: row.model,
      template: row.template as ConceptTemplateId,
      region: row.region,
      keyFingerprint: row.key_fp,
      remoteTaskId: row.remote_task_id,
      status,
      open: OPEN.has(status),
      request: parse<ConceptImageRequest | null>(row.request, null),
      prompt: row.prompt,
      imageIds: parse<ImageId[]>(row.result_image_ids, []),
      views: parse<Partial<Record<ViewSlot, ImageId>> | null>(row.views, null),
      error: parse<AppError | null>(row.error, null),
      createdAt: row.created_at as IsoDateTime,
      finishedAt: (row.finished_at as IsoDateTime | null) ?? null,
      collection: parse<ImageTaskCollection | null>(row.collection, null)
    }
  }

  return {
    insert(row) {
      db.run(
        `INSERT INTO image_tasks (request_id, provider, model, template, region, key_fp, remote_task_id, status, request, prompt, result_image_ids, views, error, created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'running', ?, ?, '[]', NULL, NULL, ?, NULL)`,
        row.requestId,
        row.provider,
        row.model,
        row.template,
        row.region,
        row.keyFingerprint,
        JSON.stringify(row.request),
        row.prompt,
        row.createdAt
      )
    },
    setRemote(requestId, remoteTaskId, region) {
      db.run('UPDATE image_tasks SET remote_task_id = ?, region = COALESCE(?, region) WHERE request_id = ?', remoteTaskId, region, requestId)
    },
    setResuming(requestId) {
      db.run("UPDATE image_tasks SET status = 'resumed', finished_at = NULL WHERE request_id = ?", requestId)
    },
    setCollection(requestId, collection) {
      db.run('UPDATE image_tasks SET collection = ? WHERE request_id = ?', JSON.stringify(collection), requestId)
    },
    finish(requestId, outcome, finishedAt) {
      if ('imageIds' in outcome) {
        db.run(
          'UPDATE image_tasks SET status = ?, result_image_ids = ?, views = ?, collection = COALESCE(?, collection), error = NULL, finished_at = ? WHERE request_id = ?',
          outcome.status,
          JSON.stringify(outcome.imageIds),
          outcome.views === null ? null : JSON.stringify(outcome.views),
          outcome.collection === undefined || outcome.collection === null ? null : JSON.stringify(outcome.collection),
          finishedAt,
          requestId
        )
      } else {
        db.run('UPDATE image_tasks SET status = ?, error = ?, finished_at = ? WHERE request_id = ?', outcome.status, JSON.stringify(outcome.error), finishedAt, requestId)
      }
    },
    get(requestId) {
      const row = db.get<Row>('SELECT * FROM image_tasks WHERE request_id = ?', requestId)
      return row ? toRecord(row) : null
    },
    list(finished = 20) {
      const open = db.all<Row>("SELECT * FROM image_tasks WHERE status IN ('running', 'resumed', 'partial', 'unknown') ORDER BY created_at DESC")
      const settled = db.all<Row>("SELECT * FROM image_tasks WHERE status IN ('succeeded', 'failed') ORDER BY created_at DESC LIMIT ?", finished)
      return [...open, ...settled].map(toRecord)
    },
    sweepAtStart() {
      const rows = db.all<Row>("SELECT * FROM image_tasks WHERE status IN ('running', 'resumed')")
      const touched: string[] = []
      for (const row of rows) {
        touched.push(row.request_id)
        db.run('UPDATE image_tasks SET status = ? WHERE request_id = ?', row.remote_task_id === null ? 'unknown' : 'running', row.request_id)
      }
      return touched
    }
  }
}
