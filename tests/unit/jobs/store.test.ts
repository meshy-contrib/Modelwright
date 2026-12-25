import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@shared/common'
import type { BatchSummary, Job } from '@shared/domain/job'
import type { ResolvedCloudRequest, TaskHandle } from '@shared/domain/provider'
import { newStep } from '@main/core/jobs/model'
import { newRunState } from '@main/core/jobs/runState'
import { createJobStore } from '@main/core/jobs/store'
import type { JobStore, StepPlan } from '@main/core/jobs/types'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { PARAMS } from './helpers/cloud'
import { generate } from './helpers/world'

let db: Db
let store: JobStore

const REQUEST: ResolvedCloudRequest = { op: 'text_to_3d', provider: 'tripo', prompt: 'a chair', negativePrompt: null, params: PARAMS }
const PLANS: StepPlan[] = [
  { kind: 'generate', cloud: { request: REQUEST }, estimatedCredits: 20 },
  { kind: 'download', cloud: null, estimatedCredits: null },
  { kind: 'deliver', cloud: null, estimatedCredits: null }
]

function handle(taskId: string): TaskHandle {
  return { provider: 'tripo', op: 'text_to_3d', taskId, region: 'cn', expiresAt: null, data: { stage: 1 } }
}

let clock = Date.parse('2026-10-04T08:00:00.000Z')

function makeJob(patch: Partial<Job> = {}): Job {
  clock += 1000
  return {
    id: newId('job', clock),
    kind: 'generate',
    request: generate(),
    status: 'queued',
    held: false,
    title: 'Wooden Chair',
    thumbnailUrl: null,
    provider: 'tripo',
    batchId: null,
    assetId: null,
    versionIds: [],
    steps: PLANS.map((plan, i) => newStep(`s${i}`, i, plan)),
    currentStep: 0,
    progress: 0,
    stopMode: 'cancel',
    cost: { estimate: null, actualCredits: null },
    attention: null,
    error: null,
    createdAt: new Date(clock).toISOString(),
    startedAt: null,
    finishedAt: null,
    ...patch
  }
}

beforeEach(() => {
  db = openDb(':memory:')
  store = createJobStore(db)
})

afterEach(() => {
  db.close()
})

function reopen(): JobStore {
  return createJobStore(db)
}

describe('jobs and steps', () => {
  it('stores a job with its steps and plans', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    const again = reopen()
    expect(again.get(job.id)).toEqual(job)
    expect(again.stepPlan(job.id, 's0')).toEqual(PLANS[0])
    expect(again.stepPlan(job.id, 's1')).toEqual(PLANS[1])
    expect(again.stepPlan(job.id, 'nope')).toBeNull()
    expect(again.get('job_00000000000000000000')).toBeNull()
  })

  it('drops the held flag of a job that is not queued', () => {
    const job = makeJob({ status: 'waiting_stopped', held: true })
    store.insert(job, PLANS)
    expect(reopen().get(job.id)?.held).toBe(false)
  })

  it('saves only what changed', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    const writes = (): number => Number(db.get('SELECT total_changes() AS n')?.['n'])

    const step = job.steps[0]
    if (step === undefined) throw new Error('no step')
    job.status = 'running'
    step.status = 'running'
    step.handle = handle('task_1')
    step.taskStatus = 'queued'
    store.save(job)
    expect(reopen().get(job.id)).toEqual(job)

    const before = writes()
    store.save(job)
    expect(writes()).toBe(before)
    step.progress = 40
    store.save(job)
    expect(writes()).toBe(before + 1)
    expect(reopen().get(job.id)?.steps[0]?.progress).toBe(40)
  })

  it('loads unsettled jobs and the newest settled ones', () => {
    const jobs = [makeJob({ status: 'succeeded' }), makeJob({ status: 'failed' }), makeJob(), makeJob({ status: 'cancelled' }), makeJob({ status: 'waiting_stopped' })]
    for (const job of jobs) store.insert(job, PLANS)
    const ids = (limit: number): string[] => reopen().loadActive(limit).map((j) => j.id)
    expect(ids(0)).toEqual([jobs[2]?.id, jobs[4]?.id])
    expect(ids(1)).toEqual([jobs[2]?.id, jobs[3]?.id, jobs[4]?.id])
    expect(ids(10)).toEqual(jobs.map((j) => j.id))
  })

  it('loads settled jobs of a batch that is still running', () => {
    const batchId = newId('bat')
    const done = makeJob({ status: 'succeeded', batchId })
    const filler = makeJob({ status: 'succeeded' })
    const waiting = makeJob({ batchId, held: true })
    for (const job of [done, filler, waiting]) store.insert(job, PLANS)
    expect(reopen().loadActive(0).map((j) => j.id)).toEqual([done.id, waiting.id])
  })

  it('removes jobs with their rows and empty batches', () => {
    const batchId = newId('bat')
    const summary: BatchSummary = {
      id: batchId,
      name: 'Props',
      styleLock: null,
      total: 2,
      counts: { queued: 0, running: 0, waiting_stopped: 0, needs_attention: 0, succeeded: 2, failed: 0, cancelled: 0 },
      estimatedCredits: 40,
      actualCredits: 40,
      budgetCapCredits: null,
      held: 0,
      budgetStopped: false,
      createdAt: new Date(clock).toISOString()
    }
    store.insertBatch(summary)
    const a = makeJob({ status: 'succeeded', batchId })
    const b = makeJob({ status: 'succeeded', batchId })
    store.insert(a, PLANS)
    store.insert(b, PLANS)
    store.saveRunState(a.id, newRunState(null))
    store.saveJournal(a.id, 's0', { request: REQUEST, region: null, submittedAt: a.createdAt })
    store.saveBatch({ ...summary, name: 'Renamed' })
    expect(store.batches()).toEqual([{ ...summary, name: 'Renamed' }])

    store.remove([a.id])
    expect(store.get(a.id)).toBeNull()
    expect(store.runState(a.id)).toBeNull()
    expect(store.journal(a.id, 's0')).toBeNull()
    expect(store.batches()).toHaveLength(1)
    store.remove([b.id])
    expect(store.batches()).toHaveLength(0)
    for (const table of ['jobs', 'job_steps', 'job_journal', 'job_run_state', 'job_batches']) {
      expect(Number(db.get(`SELECT COUNT(*) AS n FROM ${table}`)?.['n'])).toBe(0)
    }
  })
})

describe('insertSteps', () => {
  it('inserts steps and renumbers the indexes', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    const convert: StepPlan = {
      kind: 'convert',
      cloud: {
        request: {
          op: 'convert',
          provider: 'tripo',
          source: { kind: 'previous' },
          format: 'fbx',
          quad: false,
          targetFaces: null,
          textureSize: null,
          textureFormat: 'png',
          pivotToBottomCenter: false,
          flattenBottom: false,
          scaleFactor: 1,
          forwardAxis: null,
          withAnimation: false,
          animateInPlace: false,
          packUv: false,
          bake: false,
          extra: {}
        }
      },
      estimatedCredits: 5
    }
    const created = store.insertSteps(job.id, 's2', [convert, { kind: 'download', cloud: null, estimatedCredits: null }])
    expect(created.map((s) => [s.id, s.index, s.kind, s.op, s.status, s.cost.estimated])).toEqual([
      ['s3', 2, 'convert', 'convert', 'pending', 5],
      ['s4', 3, 'download', null, 'pending', null]
    ])
    const stored = reopen().get(job.id)
    expect(stored?.steps.map((s) => [s.id, s.index])).toEqual([
      ['s0', 0],
      ['s1', 1],
      ['s3', 2],
      ['s4', 3],
      ['s2', 4]
    ])
    expect(store.stepPlan(job.id, 's3')).toEqual(convert)

    job.steps.splice(2, 0, ...created)
    job.steps.forEach((s, i) => {
      s.index = i
    })
    store.save(job)
    expect(reopen().get(job.id)).toEqual(job)
  })
})

describe('journal and run state', () => {
  it('keeps the latest journal entry per step', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    expect(store.journal(job.id, 's0')).toBeNull()
    store.saveJournal(job.id, 's0', { request: REQUEST, region: null, submittedAt: '2026-10-04T08:00:01.000Z' })
    store.saveJournal(job.id, 's0', { request: REQUEST, region: 'cn', submittedAt: '2026-10-04T08:00:09.000Z' })
    expect(reopen().journal(job.id, 's0')).toEqual({ request: REQUEST, region: 'cn', submittedAt: '2026-10-04T08:00:09.000Z' })
  })

  it('stores the run state with resolved inputs', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    expect(store.runState(job.id)).toBeNull()
    const state = newRunState('ver_00000000000000000000')
    state.stagedDir = 'D:/lib/assets/ast_x/ver_y'
    state.images['img_00000000000000000000'] = {
      kind: 'provider',
      ref: { provider: 'tripo', kind: 'token', value: 'tok_1', mime: 'image/png', bytes: 10, sha256: 'ab', expiresAt: null }
    }
    state.models['ver_00000000000000000000'] = { kind: 'task', handle: handle('task_9') }
    store.saveRunState(job.id, state)
    expect(reopen().runState(job.id)).toEqual(state)
  })

  it('keeps every task id after changes, removal and restart', () => {
    const job = makeJob()
    store.insert(job, PLANS)
    const step = job.steps[0]
    if (step === undefined) throw new Error('no step')
    step.handle = handle('task_1')
    store.save(job)
    step.handle = handle('task_2')
    store.save(job)
    step.handle = null
    store.save(job)
    expect(store.ownedTaskIds().sort()).toEqual(['task_1', 'task_2'])
    job.status = 'succeeded'
    store.save(job)
    store.remove([job.id])
    // versions keep the handles of their tasks
    expect(reopen().ownedTaskIds().sort()).toEqual(['task_1', 'task_2'])
  })

  it('stores the event sequence number', () => {
    expect(store.lastSeq()).toBe(0)
    store.saveSeq(41)
    store.saveSeq(1500)
    expect(reopen().lastSeq()).toBe(1500)
  })
})
