import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { toAppError } from '@shared/common'
import type { AppError } from '@shared/common'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { createConceptImageService, createOpenAiCompatImageProvider } from '@main/core/providers/image'
import type { ConceptImageServiceDeps } from '@main/core/providers/image'
import { createTripoImageProvider } from '@main/core/providers/image/tripo-image'
import { createImageTaskStore } from '@main/core/providers/image/tasks'
import type { ImageTaskInsert, ImageTaskStore } from '@main/core/providers/image/tasks'
import { editRequest, fakeClock, generateRequest, imageContext, json, makeRef, runOf, scratch, scriptedFetch, silentLog } from './helpers'

let dir: string
let cleanup: () => Promise<void>
let db: Db
let tasks: ImageTaskStore
beforeEach(async () => {
  ;({ dir, cleanup } = await scratch())
  db = openDb(join(dir, 'test.db'))
  tasks = createImageTaskStore(db)
})
afterEach(async () => {
  db.close()
  await cleanup()
})

function row(requestId: string): ImageTaskInsert {
  return {
    requestId,
    provider: 'tripo-image',
    model: 'seedream_v5',
    template: 'text_to_concept',
    region: 'cn',
    keyFingerprint: null,
    request: generateRequest({ requestId }),
    prompt: 'a barrel',
    createdAt: '2026-12-01T00:00:00.000Z'
  }
}

describe('image task ledger', () => {
  it('reopens the rows of an earlier run at start', () => {
    tasks.insert(row('unsent'))
    tasks.insert(row('picked-up'))
    tasks.setRemote('picked-up', 'task-1', 'cn')
    tasks.setResuming('picked-up')
    expect(tasks.sweepAtStart().sort()).toEqual(['picked-up', 'unsent'])
    expect(tasks.get('unsent')?.status).toBe('unknown')
    expect(tasks.get('picked-up')?.status).toBe('running')
  })

  it('keeps a task dismissed when its run ends afterwards', async () => {
    const { fetch } = scriptedFetch([(call) => new Promise<Response>((_, reject) => call.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))])
    const service = createConceptImageService({
      providers: {
        image: () => createOpenAiCompatImageProvider(),
        imageContext: (_id, signal) => imageContext({ fetch, tempDir: dir, signal })
      },
      library: {} as ConceptImageServiceDeps['library'],
      director: {} as ConceptImageServiceDeps['director'],
      tasks,
      clock: fakeClock(),
      log: silentLog
    })
    const run = service.generate(generateRequest(), (progress) => {
      if (progress.stage === 'generating') setTimeout(() => service.dismissTask('req-1'))
    })
    await expect(run).rejects.toMatchObject({ error: { kind: 'cancelled' } })
    expect(tasks.get('req-1')).toMatchObject({ status: 'failed', error: { messageZh: '已放弃该任务' } })
  })
})

describe('tripo image creation', () => {
  it('stops when an uploaded reference gets no file token', async () => {
    const { fetch, calls } = scriptedFetch([json({ code: 0, data: {} })])
    const request = editRequest({ provider: 'tripo-image', model: 'seedream_v5' })
    const error = await createTripoImageProvider()
      .run(runOf(request, [await makeRef(dir, 'ref.png')]), dir, imageContext({ fetch, tempDir: dir }))
      .then((): AppError | null => null, toAppError)
    expect(error).toMatchObject({ kind: 'provider', retryable: true })
    expect(calls).toHaveLength(1)
  })

  it('is indeterminate when the answer breaks off', async () => {
    const { fetch } = scriptedFetch([() => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('terminated')) }), { status: 200 }), json({})])
    const request = generateRequest({ provider: 'tripo-image', model: 'seedream_v5' })
    const error = await createTripoImageProvider()
      .run(runOf(request), dir, imageContext({ fetch, tempDir: dir }))
      .then((): AppError | null => null, toAppError)
    expect(error).toMatchObject({ kind: 'submit_indeterminate', retryable: false })
  })
})
