import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { BatchId, JobId } from '@shared/common'
import { retrySpend, spendAhead } from '@shared/domain/job'
import type { BatchRequest, JobStep } from '@shared/domain/job'
import { settle } from './helpers/clock'
import { deferred } from './helpers/cloud'
import { PROJECT, RIG, TEXTURE, World, generate, oneClick } from './helpers/world'
import type { Run } from './helpers/world'

let world: World

beforeEach(() => {
  world = new World()
})

afterEach(() => {
  const errors = world.errorLogs()
  world.dispose()
  expect(errors).toEqual([])
})

const batchOf = (count: number): BatchRequest => ({ name: 'Chairs', items: Array.from({ length: count }, () => generate()), styleLock: null, budgetCapCredits: null })

describe('stopping a job', () => {
  it('submits no second stage while a cancel request is open', async () => {
    world.cloud.cancel = 'pending_only'
    world.cloud.cancelGate = deferred()
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    const image = world.library.addImage('chair')
    const run = await world.boot()
    const created = await run.engine.create(generate())
    await world.until(() => run.job(created.id).steps[0]?.taskStatus === 'running')

    const stopped = run.engine.stopJob(created.id)
    await settle()
    expect(world.cloud.cancelCalls).toEqual(['task_1'])
    // a new job makes the scheduler run
    await run.engine.create(generate({ input: { mode: 'image', imageId: image.id } }))
    world.cloud.cancelGate.resolve()
    expect((await stopped).status).toBe('waiting_stopped')
    await world.advance(5 * 60_000)
    expect(run.job(created.id).status).toBe('waiting_stopped')
    expect(world.cloud.sent('advance')).toHaveLength(0)
  })

  it('cancels every running item of a stopped batch', async () => {
    world.cloud.cancel = 'any'
    world.cloud.cancelGate = deferred()
    const run = await world.boot()
    const { batchId, jobIds } = await run.engine.createBatch(batchOf(2))
    await world.until(() => jobIds.every((id) => run.job(id).steps[0]?.handle != null))

    const stopped = run.engine.stopBatch(batchId)
    await settle()
    await run.engine.create(generate())
    world.cloud.cancelGate.resolve()
    await stopped
    await world.advance(5 * 60_000)
    expect(jobIds.map((id) => run.job(id).status)).toEqual(['cancelled', 'cancelled'])
  })

  it('holds a resumed item of a stopped batch after a restart', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    let run = await world.boot()
    const { batchId, jobIds } = await run.engine.createBatch(batchOf(1))
    const [id] = jobIds
    if (id === undefined) throw new Error('no job')
    await world.until(() => run.job(id).steps[0]?.handle != null)
    await run.engine.stopBatch(batchId)
    await run.engine.resume(id)
    run.crash()
    run = await world.boot()
    await world.untilStatus(run, id, 'queued')
    expect((await run.engine.stopJob(id)).status).toBe('waiting_stopped')

    await run.engine.resumeBatch(batchId, null)
    await run.engine.resume(id)
    await world.untilStatus(run, id, 'succeeded')
    expect(world.cloud.sent('advance')).toHaveLength(1)
  })

  it('saves and cancels a held item that waits for its download', async () => {
    const run = await world.boot()
    vi.spyOn(world.library, 'commitVersion').mockRejectedValueOnce(new AppFailure(appError('io', 'The disk is full')))
    const { batchId, jobIds } = await run.engine.createBatch(batchOf(1))
    const [id] = jobIds
    if (id === undefined) throw new Error('no job')
    await world.untilStatus(run, id, 'failed')
    // four downloads take every slot
    world.cloud.collectGate = deferred()
    world.cloud.poolLimits = { gen: 4, post: 1 }
    for (let i = 0; i < 4; i++) await run.engine.create(generate())
    await world.until(() => world.cloud.collectCalls.length === 5)
    await run.engine.retry(id)
    await run.engine.stopBatch(batchId)
    expect(run.job(id)).toMatchObject({ status: 'queued', held: true })

    await run.engine.stopJob(id)
    expect(run.job(id)).toMatchObject({ status: 'queued', held: false })
    run.crash()
    world.cloud.collectGate = null
    const second = await world.boot()
    const job = await world.untilStatus(second, id, 'cancelled', 'succeeded')
    expect(job).toMatchObject({ status: 'cancelled', versionIds: [expect.any(String)] })
  })

  it('still cancels after a restart during the download', async () => {
    world.cloud.collectGate = deferred()
    const first = await world.boot()
    const created = await first.engine.create(generate({ chain: [TEXTURE] }))
    await world.until(() => world.cloud.collectCalls.length === 1)
    void first.engine.stopJob(created.id).catch(() => undefined)
    await settle()
    first.crash()

    world.cloud.collectGate = null
    const second = await world.boot()
    const job = await world.untilStatus(second, created.id, 'cancelled', 'succeeded', 'failed')
    expect(job.status).toBe('cancelled')
    expect(job.versionIds).toHaveLength(1)
    expect(world.cloud.sent().map((r) => r.op)).toEqual(['text_to_3d'])
  })

  it('frees the slot when the first stage of a stopped task finishes', async () => {
    world.cloud.poolLimits = { gen: 1, post: 1 }
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    const image = world.library.addImage('chair')
    const run = await world.boot()
    const created = await run.engine.create(generate())
    await world.until(() => run.job(created.id).steps[0]?.handle != null)
    expect((await run.engine.stopJob(created.id)).status).toBe('waiting_stopped')

    const next = await run.engine.create(generate({ input: { mode: 'image', imageId: image.id } }))
    await world.untilStatus(run, next.id, 'succeeded')
    expect(run.job(created.id).status).toBe('waiting_stopped')

    await run.engine.resume(created.id)
    await world.untilStatus(run, created.id, 'succeeded')
    expect(world.cloud.sent('advance')).toHaveLength(1)
  })

  it('pauses a stopped task after its first stage and prices what is left', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    world.cloud.stageCredits = 12
    const run = await world.boot()
    const { id } = await run.engine.create(generate({ chain: [RIG] }))
    await world.until(() => run.job(id).steps[0]?.handle != null)
    const stopped = await run.engine.stopJob(id)
    expect(stopped.steps[0]?.status).toBe('waiting_stopped')
    expect(spendAhead(stopped).amount).toBe(8 + 25)

    await world.until(() => run.job(id).steps[0]?.status === 'pending')
    run.crash()
    const again = await world.boot()
    await world.advance(5 * 60_000)
    const paused = again.job(id)
    expect(paused).toMatchObject({ status: 'waiting_stopped', cost: { actualCredits: 12 }, steps: [{ status: 'pending' }, {}, {}, {}, {}] })
    expect(spendAhead(paused).amount).toBe(8 + 25)
    expect(world.cloud.sent('advance')).toHaveLength(0)

    await again.engine.resume(id)
    await world.untilStatus(again, id, 'succeeded')
    expect(world.cloud.sent('advance')).toHaveLength(1)
  })
})

describe('ordering a two-stage task with a rig', () => {
  // 20 credits in two stages, and 25 for the rig
  const priceOf = ({ kind, op }: { kind: string; op: string }): number => (op === 'rig' ? 25 : kind === 'advance' ? 8 : 12)
  const ordered = (): number => world.cloud.sent().reduce((sum, sent) => sum + priceOf(sent), 0)
  const request = generate({ chain: [RIG] })

  let run: Run
  let id: JobId
  /** Credits agreed to so far, by the prices shown. */
  let agreed: number

  const step = (): JobStep => run.job(id).steps[0]!

  /** Ten minutes with a restart in between order no more than the last price shown. */
  const pass = async (): Promise<void> => {
    await world.advance(5 * 60_000)
    run.crash()
    run = await world.boot()
    await world.advance(5 * 60_000)
    expect(ordered()).toBeLessThanOrEqual(agreed)
  }
  const click = async (price: number, work: () => Promise<unknown>): Promise<void> => {
    agreed += price
    await work()
    await pass()
  }
  const stop = async (): Promise<void> => {
    await run.engine.stopJob(id)
    agreed = ordered()
    await pass()
  }
  const resume = (): Promise<void> => click(spendAhead(run.job(id)).amount, () => run.engine.resume(id))
  const finished = (): void => {
    expect(run.job(id).status).toBe('succeeded')
    // every price shown was exact
    expect(ordered()).toBe(agreed)
  }

  beforeEach(async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    world.cloud.stageCredits = 12
    run = await world.boot()
    agreed = 45
  })

  const create = async (): Promise<void> => {
    const job = await run.engine.create(request)
    expect(job.cost.estimate?.amount).toBe(agreed)
    id = job.id
  }

  it.each([['the first stage', 'task_1'], ['the second stage', 'task_2'], ['the rig', 'task_3']])('waits for a priced click after a stop during %s', async (_stage, taskId) => {
    await create()
    await world.until(() => run.job(id).steps.some((s) => s.handle?.taskId === taskId))
    await stop()
    expect(run.job(id).status).toBe('waiting_stopped')
    await resume()
    finished()
    expect(agreed).toBe(45)
  })

  it('stays stopped when the app closes during the cancel request', async () => {
    await create()
    await world.until(() => step().handle !== null)
    world.cloud.cancel = 'pending_only'
    world.cloud.cancelGate = deferred()
    void run.engine.stopJob(id)
    await settle()
    agreed = ordered()
    await pass()
    expect(step()).toMatchObject({ status: 'pending', cost: { ahead: 8 } })
    await resume()
    finished()
  })

  it('goes back to the finished stage when the second one is cancelled', async () => {
    world.cloud.cancel = 'pending_only'
    await create()
    await world.until(() => step().handle?.taskId === 'task_2')
    await stop()
    expect(run.job(id)).toMatchObject({ status: 'waiting_stopped', cost: { actualCredits: 12 }, steps: [{ status: 'pending', cost: { ahead: 8 } }, {}, {}, {}, {}] })
    await resume()
    finished()
  })

  it('orders nothing more after the task is given up', async () => {
    await create()
    await world.until(() => step().handle !== null)
    await stop()
    await click(0, () => run.engine.abandon(id))
    expect(run.job(id)).toMatchObject({ status: 'cancelled', steps: [{ status: 'cancelled' }, {}, {}, {}, {}] })
  })

  it('waits for a priced retry when the second stage is refused', async () => {
    world.cloud.creations = [{ type: 'ok' }, { type: 'reject', error: appError('provider', 'The service is down', { retryable: true }) }]
    await create()
    await world.untilStatus(run, id, 'failed')
    agreed = ordered()
    await pass()
    await click(retrySpend(run.job(id)).amount, () => run.engine.retry(id))
    finished()
  })

  it('names the price of the second stage when credits run out', async () => {
    world.cloud.creations = [{ type: 'ok' }, { type: 'reject', error: appError('insufficient_credits', 'Not enough credits') }]
    await create()
    const { attention } = await world.untilStatus(run, id, 'needs_attention')
    await pass()
    if (attention?.type !== 'insufficient_credits') throw new Error('no question')
    expect(attention.needed).toBe(8)
    await click(8, () => run.engine.resolve(id, { type: 'insufficient_credits', action: 'retry' }))
    finished()
  })

  it('waits for an answer when the second stage may exist already', async () => {
    world.cloud.creations = [{ type: 'ok' }, { type: 'indeterminate' }]
    await create()
    await world.untilStatus(run, id, 'needs_attention')
    await pass()
    await click(step().cost.ahead ?? 0, () => run.engine.resolve(id, { type: 'submit_indeterminate', action: 'resubmit' }))
    finished()
  })

  it('retries a failed second stage at its own price', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2, result: 'failed' }
    await create()
    await world.untilStatus(run, id, 'failed')
    agreed = ordered()
    await pass()
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    await click(retrySpend(run.job(id)).amount, () => run.engine.retry(id))
    finished()
    expect(agreed).toBe(12 + 8 + 8 + 25)
  })

  describe('in a stopped batch', () => {
    let batchId: BatchId
    let other: JobId

    const createBatch = async (): Promise<void> => {
      const batch = await run.engine.createBatch({ ...batchOf(0), items: [request, request] })
      batchId = batch.batchId
      ;[id, other] = batch.jobIds as [JobId, JobId]
    }
    const stopBatch = async (): Promise<void> => {
      await run.engine.stopBatch(batchId)
      agreed = ordered()
      await pass()
    }

    it('continues the item that is resumed', async () => {
      await createBatch()
      await world.until(() => [id, other].every((item) => run.job(item).steps[0]?.handle != null))
      await stopBatch()
      await resume()
      finished()
      expect(run.job(other).status).toBe('waiting_stopped')
    })

    it('continues the item that is retried', async () => {
      world.cloud.creations = [{ type: 'reject', error: appError('provider', 'The service is down', { retryable: true }) }]
      await createBatch()
      await world.untilStatus(run, id, 'failed')
      await stopBatch()
      await click(retrySpend(run.job(id)).amount, () => run.engine.retry(id))
      finished()
      expect(run.job(other).status).toBe('waiting_stopped')
    })

    it('orders the step of an answered question and no other', async () => {
      world.cloud.creations = [{ type: 'reject', error: appError('insufficient_credits', 'Not enough credits') }]
      await createBatch()
      const { attention } = await world.untilStatus(run, id, 'needs_attention')
      await stopBatch()
      if (attention?.type !== 'insufficient_credits') throw new Error('no question')
      expect(attention.needed).toBe(20)
      await click(20, () => run.engine.resolve(id, { type: 'insufficient_credits', action: 'retry' }))
      expect(ordered()).toBe(agreed)
      expect(run.job(id)).toMatchObject({ status: 'queued', held: true })
    })

    it('orders nothing when the batch is stopped again during a resume', async () => {
      await createBatch()
      await world.until(() => [id, other].every((item) => run.job(item).steps[0]?.cost.ahead === undefined && run.job(item).steps[0]?.handle != null))
      const gate = (world.cloud.collectGate = deferred())
      await run.engine.stopBatch(batchId)
      await world.until(() => world.cloud.collectCalls.length === 2)
      const resumed = run.engine.resume(id)
      await settle()
      await run.engine.stopBatch(batchId)
      agreed = ordered()
      gate.resolve()
      await resumed
      await pass()
      expect(run.job(id)).toMatchObject({ status: 'queued', held: true })
    })

    it('orders nothing when the batch is stopped again during a retry', async () => {
      world.cloud.behaviours.text_to_3d = { stages: 2, result: 'failed' }
      await createBatch()
      await world.untilStatus(run, id, 'failed')
      const gate = (world.cloud.pollGate = deferred())
      const retried = run.engine.retry(id)
      await settle()
      await run.engine.stopBatch(batchId)
      agreed = ordered()
      gate.resolve()
      await retried
      await pass()
      expect(run.job(id)).toMatchObject({ status: 'queued', held: true })
    })
  })
})

describe('retrying a job', () => {
  it('prices the second stage after the first one', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    world.cloud.stageCredits = 12
    world.cloud.creations = [{ type: 'ok' }, { type: 'reject', error: appError('provider', 'The service is down', { retryable: true }) }]
    const run = await world.boot()
    const { id } = await run.engine.create(generate())
    expect(retrySpend(await world.untilStatus(run, id, 'failed'))).toEqual({ stepIds: ['s0'], amount: 8 })
    await run.engine.retry(id)
    await world.untilStatus(run, id, 'succeeded')
    expect(world.cloud.sent('submit')).toHaveLength(1)
  })

  it('asks before a retry that costs more than the price shown', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2 }
    world.cloud.stageCredits = 12
    world.cloud.creations = [{ type: 'ok' }, { type: 'reject', error: appError('provider', 'The service is down', { retryable: true }) }]
    const run = await world.boot()
    const { id } = await run.engine.create(generate())
    expect(retrySpend(await world.untilStatus(run, id, 'failed')).amount).toBe(8)
    Object.assign(world.cloud.tasks.get('task_1')!.behaviour, { stages: 1, result: 'failed' })

    await expect(run.engine.retry(id)).rejects.toMatchObject({ error: { details: { checks: ['PF-ACC-03'], retry: { amount: 20 } } } })
    await world.advance(5 * 60_000)
    expect(world.cloud.sent('submit')).toHaveLength(1)
    expect(retrySpend(run.job(id)).amount).toBe(20)
    await run.engine.retry(id, { costAmount: 20, contentRights: false })
    await world.untilStatus(run, id, 'succeeded')
  })

  it('counts the time from the retry', async () => {
    const run = await world.boot()
    vi.spyOn(world.library, 'commitVersion').mockRejectedValueOnce(new AppFailure(appError('io', 'The disk is full')))
    const created = await run.engine.create(generate())
    const failed = await world.untilStatus(run, created.id, 'failed')
    await world.advance(3_600_000)
    await run.engine.retry(created.id)
    const job = await world.untilStatus(run, created.id, 'succeeded')
    const startOf = (at: string | null): number => Date.parse(at ?? '')
    expect(startOf(job.startedAt)).toBeGreaterThanOrEqual(startOf(failed.finishedAt) + 3_600_000)
    expect(startOf(job.steps[1]?.startedAt ?? null)).toBe(startOf(job.startedAt))
  })

  it('delivers to the new folder of a moved project', async () => {
    const run = await world.boot()
    vi.spyOn(world.unity, 'deliver').mockRejectedValueOnce(new AppFailure(appError('not_found', 'The folder does not exist')))
    const created = await run.engine.create(oneClick())
    await world.untilStatus(run, created.id, 'failed')
    run.engine.moveProject(PROJECT.toLowerCase(), 'E:/Games/Demo')
    await run.engine.retry(created.id)
    await world.untilStatus(run, created.id, 'succeeded')
    expect(world.unity.calls).toMatchObject([{ projectPath: 'E:/Games/Demo' }])
  })

  it('delivers an older job to the new folder of a moved project', async () => {
    const first = await world.boot()
    vi.spyOn(world.unity, 'deliver').mockRejectedValueOnce(new AppFailure(appError('not_found', 'The folder does not exist')))
    const created = await first.engine.create(oneClick())
    await world.untilStatus(first, created.id, 'failed')
    first.crash()
    // 200 newer jobs, the engine loads no more settled ones
    world.db.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
       INSERT INTO jobs SELECT id || i, ord + i, status, settled, held, batch_id, created_at, finished_at, replace(data, id, id || i) FROM jobs, n`
    )
    const run = await world.boot()
    expect(run.engine.snapshot().jobs.map((job) => job.id)).not.toContain(created.id)
    run.engine.moveProject(PROJECT, 'E:/Games/Demo')
    await run.engine.retry(created.id)
    await world.untilStatus(run, created.id, 'succeeded')
    expect(world.unity.calls).toMatchObject([{ projectPath: 'E:/Games/Demo' }])
  })

  it('saves a kept result as a new asset when the target asset is deleted', async () => {
    const run = await world.boot()
    const first = await run.engine.create(generate())
    const { assetId } = await world.untilStatus(run, first.id, 'succeeded')
    if (assetId === null) throw new Error('no asset')
    const commit = vi.spyOn(world.library, 'commitVersion')
    commit.mockRejectedValueOnce(new AppFailure(appError('io', 'The disk is full')))
    const created = await run.engine.create(generate({ targetAssetId: assetId }))
    await world.untilStatus(run, created.id, 'failed')

    commit.mockImplementationOnce(async () => {
      world.library.assets.delete(assetId)
      throw new AppFailure(appError('not_found', 'The asset was deleted'))
    })
    await run.engine.retry(created.id)
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.error).toBeNull()
    expect(job.assetId).not.toBe(assetId)
    expect(world.cloud.collectCalls).toHaveLength(2)
  })
})

describe('jobs that need attention', () => {
  it('continues without a rig when the rig task fails after a timeout', async () => {
    world.cloud.behaviours.rig = { durationMs: 40 * 60_000, result: 'failed', error: appError('provider', 'The model cannot be rigged', { retryable: false }) }
    const run = await world.boot()
    const created = await run.engine.create(generate({ chain: [RIG] }))
    const waiting = await world.untilStatus(run, created.id, 'needs_attention')
    expect(waiting.attention).toMatchObject({ type: 'task_lost', reason: 'timeout' })
    const job = await world.untilStatus(run, created.id, 'succeeded', 'failed')
    expect(job.status).toBe('succeeded')
    expect(job.notices).toMatchObject([{ type: 'rig_skipped' }])
    expect(job.steps.at(-1)).toMatchObject({ kind: 'thumbnail', status: 'succeeded' })
  })

  it('counts the first stage once when the second is submitted again', async () => {
    world.cloud.behaviours.text_to_3d = { stages: 2, credits: 30 }
    world.cloud.stageCredits = 20
    world.cloud.creations = [{ type: 'ok' }, { type: 'indeterminate' }]
    const run = await world.boot()
    const created = await run.engine.create(generate())
    const waiting = await world.untilStatus(run, created.id, 'needs_attention')
    expect(waiting.attention?.type).toBe('submit_indeterminate')
    expect(waiting.cost.actualCredits).toBe(20)

    await run.engine.resolve(created.id, { type: 'submit_indeterminate', action: 'resubmit' })
    const job = await world.untilStatus(run, created.id, 'succeeded')
    expect(job.cost).toMatchObject({ actualCredits: 30, unreported: true })
  })
})
