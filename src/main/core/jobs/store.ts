// JobStore over the shared Db (migration owner `jobs`). Jobs, steps, run states and batches are stored as JSON.
// `job_task_ids` (every provider task id a step held) and `job_charges` (ledger.ts) are kept when the job is removed.

import { isRecord } from '@shared/common'
import type { JobId } from '@shared/common'
import { isJobSettled } from '@shared/domain/job'
import type { BatchSummary, Job, JobStep } from '@shared/domain/job'
import type { Db, Migration } from '../../db/types'
import { storedChainFigurePartial } from '../providers/model3d/meshy'
import { chargeOf, knownCredits } from './ledger'
import type { ChargeRecord } from './ledger'
import { newStep, stepKey } from './model'
import type { JobRunState, JobStore, StepJournal, StepPlan } from './types'

const JOB_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'jobs-init',
    sql: `
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        ord INTEGER NOT NULL,
        status TEXT NOT NULL,
        settled INTEGER NOT NULL,
        held INTEGER NOT NULL,
        batch_id TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT,
        data TEXT NOT NULL
      );
      CREATE INDEX jobs_by_settled ON jobs (settled, ord);
      CREATE INDEX jobs_by_batch ON jobs (batch_id);
      CREATE TABLE job_steps (
        job_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        data TEXT NOT NULL,
        plan TEXT NOT NULL,
        PRIMARY KEY (job_id, step_id)
      );
      CREATE TABLE job_journal (
        job_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (job_id, step_id)
      );
      CREATE TABLE job_run_state (
        job_id TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE job_batches (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE TABLE job_task_ids (
        task_id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        step_id TEXT NOT NULL
      );
      CREATE TABLE job_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    name: 'jobs-charge-ledger',
    sql: `
      CREATE TABLE job_charges (
        job_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        batch_id TEXT,
        data TEXT NOT NULL,
        PRIMARY KEY (job_id, step_id, attempt)
      );
      CREATE INDEX job_charges_by_batch ON job_charges (batch_id);
      CREATE INDEX job_charges_by_job ON job_charges (job_id);
    `
  }
]

const PHASES: ReadonlySet<string> = new Set(['none', 'pending', 'open', 'billed', 'refunded'])

function isCharge(value: unknown): value is ChargeRecord {
  return (
    isRecord(value) &&
    typeof value['jobId'] === 'string' &&
    typeof value['stepId'] === 'string' &&
    typeof value['attempt'] === 'number' &&
    typeof value['phase'] === 'string' &&
    PHASES.has(value['phase']) &&
    (value['credits'] === null || typeof value['credits'] === 'number')
  )
}

/**
 * Ledger row of a step stored by an older version. A Tripo rig with `checkTaskId` may carry the 0 of its free
 * pre-check (read as unknown), a Meshy refine or apply may hold a subtotal without the `partial` flag.
 */
function seedChargeOf(job: Job, step: JobStep, at: string): ChargeRecord | null {
  const record = chargeOf(job, step, at)
  if (record === null || (record.phase === 'none' && record.credits === null)) return null
  if (record.credits === 0 && typeof step.handle?.data['checkTaskId'] === 'string') return { ...record, credits: null }
  if (record.partial !== true && step.handle !== null && storedChainFigurePartial(step.handle, record.credits)) return { ...record, partial: true }
  return record
}

type JobHead = Omit<Job, 'steps'>

interface JobRow {
  id: string
  data: string
}

interface StepRow {
  step_id: string
  idx: number
  data: string
  plan: string
}

function parse(text: unknown): unknown {
  if (typeof text !== 'string') return null
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return null
  }
}

// rows are written here only: the guards check the discriminating fields
function isJobHead(value: unknown): value is JobHead {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['status'] === 'string' && isRecord(value['request'])
}

function isJobStep(value: unknown): value is JobStep {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['kind'] === 'string' && isRecord(value['cost'])
}

function isStepPlan(value: unknown): value is StepPlan {
  return isRecord(value) && typeof value['kind'] === 'string' && 'cloud' in value
}

function isJournal(value: unknown): value is StepJournal {
  return isRecord(value) && isRecord(value['request']) && typeof value['submittedAt'] === 'string'
}

function isRunState(value: unknown): value is JobRunState {
  return isRecord(value) && isRecord(value['images']) && isRecord(value['models'])
}

function isBatch(value: unknown): value is BatchSummary {
  return isRecord(value) && typeof value['id'] === 'string' && isRecord(value['counts'])
}

export function createJobStore(db: Db): JobStore {
  db.migrate('jobs', JOB_MIGRATIONS)

  // last JSON written per row, updated after the transaction committed
  const headCache = new Map<string, string>()
  const stepCache = new Map<string, string>()
  const knownTaskIds = new Set<string>()

  const headOf = (job: Job): JobHead => {
    const { steps: _steps, ...head } = job
    return head
  }

  const nextOrd = (): number => {
    const row = db.get<{ ord: number | null }>('SELECT MAX(ord) AS ord FROM jobs')
    return (row?.ord ?? 0) + 1
  }

  const writeHead = (job: Job, json: string): void => {
    db.run(
      'UPDATE jobs SET status = ?, settled = ?, held = ?, batch_id = ?, finished_at = ?, data = ? WHERE id = ?',
      job.status,
      isJobSettled(job.status) ? 1 : 0,
      job.held ? 1 : 0,
      job.batchId,
      job.finishedAt,
      json,
      job.id
    )
  }

  const recordTaskId = (jobId: string, step: JobStep): void => {
    const taskId = step.handle?.taskId
    if (taskId === undefined || knownTaskIds.has(taskId)) return
    db.run('INSERT OR IGNORE INTO job_task_ids (task_id, job_id, step_id) VALUES (?, ?, ?)', taskId, jobId, step.id)
  }

  const readSteps = (jobId: string): JobStep[] => {
    const rows = db.all<StepRow>('SELECT step_id, idx, data, plan FROM job_steps WHERE job_id = ? ORDER BY idx', jobId)
    const steps: JobStep[] = []
    rows.forEach((row, position) => {
      const step = parse(row.data)
      if (!isJobStep(step)) return
      // `insertSteps` renumbers the idx column before the job is saved
      step.index = position
      steps.push(step)
      stepCache.set(stepKey(jobId, step.id), JSON.stringify(step))
    })
    return steps
  }

  const assemble = (row: JobRow): Job | null => {
    const head = parse(row.data)
    if (!isJobHead(head)) return null
    // older versions kept the flag in other states, where it blocks scheduling
    return { ...head, held: head.held && head.status === 'queued', steps: readSteps(row.id) }
  }

  // charge ledger
  const chargeKey = (jobId: string, stepId: string, attempt: number): string => `${jobId}/${stepId}/${attempt}`

  const insertCharge = (record: ChargeRecord, replace: boolean): boolean => {
    const result = db.run(
      replace
        ? 'INSERT INTO job_charges (job_id, step_id, attempt, batch_id, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (job_id, step_id, attempt) DO UPDATE SET batch_id = excluded.batch_id, data = excluded.data'
        : 'INSERT OR IGNORE INTO job_charges (job_id, step_id, attempt, batch_id, data) VALUES (?, ?, ?, ?, ?)',
      record.jobId,
      record.stepId,
      record.attempt,
      record.batchId,
      JSON.stringify(record)
    )
    return Number(result.changes) > 0
  }

  /**
   * Enters the jobs of earlier builds into the ledger (attempt 0), in one transaction with the flag. What a batch
   * summary counts beyond its remaining jobs becomes an extra row.
   */
  const seedLedger = (): void => {
    if (db.get<{ value: string }>('SELECT value FROM job_meta WHERE key = ?', 'charges_seeded') !== undefined) return
    try {
      seedOnce()
    } catch {
      // rolled back, tried again at the next start
    }
    headCache.clear()
    stepCache.clear()
  }
  const seedOnce = (): void => {
    db.transaction(() => {
      const seeded: ChargeRecord[] = []
      for (const row of db.all<JobRow>('SELECT id, data FROM jobs ORDER BY ord')) {
        const job = assemble(row)
        if (job === null) continue
        for (const step of job.steps) {
          const record = seedChargeOf(job, step, step.finishedAt ?? step.submittedAt ?? job.createdAt)
          if (record === null) continue
          const written = insertCharge(record, false)
          seeded.push(record)
          // `chargesOfJob` (engine.ts) reads the current attempt from the step
          if (written && (record.credits !== step.cost.actual || (record.partial === true && step.cost.partial !== true))) {
            const cost: JobStep['cost'] = { estimated: step.cost.estimated, actual: record.credits, ...(record.partial === true ? { partial: true as const } : {}) }
            db.run('UPDATE job_steps SET data = ? WHERE job_id = ? AND step_id = ?', JSON.stringify({ ...step, cost }), job.id, step.id)
          }
        }
      }
      for (const row of db.all<{ data: string }>('SELECT data FROM job_batches')) {
        const batch = parse(row.data)
        if (!isBatch(batch) || typeof batch.actualCredits !== 'number') continue
        const carried = batch.actualCredits - (knownCredits(seeded.filter((r) => r.batchId === batch.id)) ?? 0)
        if (carried <= 0) continue
        insertCharge({ jobId: `legacy:${batch.id}`, stepId: 'removed', attempt: 0, batchId: batch.id, provider: null, credits: carried, estimated: null, phase: 'billed', taskId: null, at: batch.createdAt }, false)
      }
      db.run('INSERT INTO job_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', 'charges_seeded', '1')
    })
  }
  seedLedger()

  /** Read once: this store is the only writer. */
  interface LedgerCache {
    all: Map<string, ChargeRecord>
    byJob: Map<string, Set<string>>
    byBatch: Map<string, Set<string>>
  }
  let cache: LedgerCache | null = null
  const index = (into: Map<string, Set<string>>, id: string, key: string): void => {
    const keys = into.get(id)
    if (keys === undefined) into.set(id, new Set([key]))
    else keys.add(key)
  }
  const putCharge = (ledgerCache: LedgerCache, record: ChargeRecord): void => {
    const key = chargeKey(record.jobId, record.stepId, record.attempt)
    const before = ledgerCache.all.get(key)
    if (before?.batchId != null && before.batchId !== record.batchId) ledgerCache.byBatch.get(before.batchId)?.delete(key)
    ledgerCache.all.set(key, record)
    index(ledgerCache.byJob, record.jobId, key)
    if (record.batchId !== null) index(ledgerCache.byBatch, record.batchId, key)
  }
  const ledger = (): LedgerCache => {
    if (cache !== null) return cache
    const read: LedgerCache = { all: new Map(), byJob: new Map(), byBatch: new Map() }
    for (const row of db.all<{ data: string }>('SELECT data FROM job_charges')) {
      const record = parse(row.data)
      if (isCharge(record)) putCharge(read, record)
    }
    cache = read
    return read
  }

  const chargeToWrite = (job: Job, step: JobStep): ChargeRecord | null => {
    const record = chargeOf(job, step, step.finishedAt ?? step.submittedAt ?? step.startedAt ?? job.createdAt)
    if (record === null) return null
    const before = ledger().all.get(chargeKey(record.jobId, record.stepId, record.attempt))
    if (before === undefined && record.phase === 'none' && record.credits === null) return null
    if (before !== undefined && JSON.stringify({ ...before, at: '' }) === JSON.stringify({ ...record, at: '' })) return null
    return record
  }

  const store: JobStore = {
    insert(job, plans) {
      const headJson = JSON.stringify(headOf(job))
      db.transaction(() => {
        db.run(
          'INSERT INTO jobs (id, ord, status, settled, held, batch_id, created_at, finished_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          job.id,
          nextOrd(),
          job.status,
          isJobSettled(job.status) ? 1 : 0,
          job.held ? 1 : 0,
          job.batchId,
          job.createdAt,
          job.finishedAt,
          headJson
        )
        job.steps.forEach((step, i) => {
          db.run(
            'INSERT INTO job_steps (job_id, step_id, idx, data, plan) VALUES (?, ?, ?, ?, ?)',
            job.id,
            step.id,
            step.index,
            JSON.stringify(step),
            JSON.stringify(plans[i])
          )
        })
      })
      headCache.set(job.id, headJson)
      for (const step of job.steps) stepCache.set(stepKey(job.id, step.id), JSON.stringify(step))
    },

    save(job) {
      const headJson = JSON.stringify(headOf(job))
      const headChanged = headCache.get(job.id) !== headJson
      const changed: Array<{ step: JobStep; json: string }> = []
      for (const step of job.steps) {
        const json = JSON.stringify(step)
        if (stepCache.get(stepKey(job.id, step.id)) !== json) changed.push({ step, json })
      }
      if (!headChanged && changed.length === 0) return
      const charged: ChargeRecord[] = []
      for (const { step } of changed) {
        const record = chargeToWrite(job, step)
        if (record !== null) charged.push(record)
      }
      db.transaction(() => {
        if (headChanged) writeHead(job, headJson)
        for (const { step, json } of changed) {
          db.run('UPDATE job_steps SET idx = ?, data = ? WHERE job_id = ? AND step_id = ?', step.index, json, job.id, step.id)
          recordTaskId(job.id, step)
        }
        for (const record of charged) insertCharge(record, true)
      })
      headCache.set(job.id, headJson)
      for (const { step, json } of changed) {
        stepCache.set(stepKey(job.id, step.id), json)
        if (step.handle !== null) knownTaskIds.add(step.handle.taskId)
      }
      for (const record of charged) putCharge(ledger(), record)
    },

    get(jobId) {
      const row = db.get<JobRow>('SELECT id, data FROM jobs WHERE id = ?', jobId)
      return row === undefined ? null : assemble(row)
    },

    stepPlan(jobId, stepId) {
      const row = db.get<{ plan: string }>('SELECT plan FROM job_steps WHERE job_id = ? AND step_id = ?', jobId, stepId)
      const plan = parse(row?.plan)
      return isStepPlan(plan) ? plan : null
    },

    insertSteps(jobId, beforeStepId, plans) {
      const rows = db.all<StepRow>('SELECT step_id, idx, data, plan FROM job_steps WHERE job_id = ? ORDER BY idx', jobId)
      const position = rows.findIndex((r) => r.step_id === beforeStepId)
      let nextNumber = 0
      for (const row of rows) {
        const n = Number(row.step_id.slice(1))
        if (Number.isInteger(n) && n >= nextNumber) nextNumber = n + 1
      }
      const created = plans.map((plan, i) => newStep(`s${nextNumber + i}`, position + i, plan))
      db.transaction(() => {
        // from the end, where the new idx values are still free
        for (let i = rows.length - 1; i >= position; i--) {
          const row = rows[i]
          if (row === undefined) continue
          db.run('UPDATE job_steps SET idx = ? WHERE job_id = ? AND step_id = ?', i + plans.length, jobId, row.step_id)
        }
        created.forEach((step, i) => {
          db.run(
            'INSERT INTO job_steps (job_id, step_id, idx, data, plan) VALUES (?, ?, ?, ?, ?)',
            jobId,
            step.id,
            step.index,
            JSON.stringify(step),
            JSON.stringify(plans[i])
          )
        })
      })
      for (const step of created) stepCache.set(stepKey(jobId, step.id), JSON.stringify(step))
      return created
    },

    saveRunState(jobId, state) {
      db.run(
        'INSERT INTO job_run_state (job_id, data) VALUES (?, ?) ON CONFLICT (job_id) DO UPDATE SET data = excluded.data',
        jobId,
        JSON.stringify(state)
      )
    },

    runState(jobId) {
      const row = db.get<{ data: string }>('SELECT data FROM job_run_state WHERE job_id = ?', jobId)
      const state = parse(row?.data)
      return isRunState(state) ? state : null
    },

    saveJournal(jobId, stepId, journal) {
      db.run(
        'INSERT INTO job_journal (job_id, step_id, data) VALUES (?, ?, ?) ON CONFLICT (job_id, step_id) DO UPDATE SET data = excluded.data',
        jobId,
        stepId,
        JSON.stringify(journal)
      )
    },

    journal(jobId, stepId) {
      const row = db.get<{ data: string }>('SELECT data FROM job_journal WHERE job_id = ? AND step_id = ?', jobId, stepId)
      const journal = parse(row?.data)
      return isJournal(journal) ? journal : null
    },

    loadActive(settledLimit) {
      // plus the settled siblings of working batches, whose summary and budget need them
      const rows = db.all<JobRow>(
        `SELECT id, data FROM jobs
          WHERE settled = 0
             OR id IN (SELECT id FROM jobs WHERE settled = 1 ORDER BY ord DESC LIMIT ?)
             OR batch_id IN (SELECT batch_id FROM jobs WHERE settled = 0 AND batch_id IS NOT NULL)
          ORDER BY ord`,
        settledLimit
      )
      const jobs: Job[] = []
      for (const row of rows) {
        const job = assemble(row)
        if (job !== null) {
          jobs.push(job)
          headCache.set(job.id, JSON.stringify(headOf(job)))
        }
      }
      return jobs
    },

    batchJobIds(batchId) {
      return db.all<{ id: JobId }>('SELECT id FROM jobs WHERE batch_id = ? ORDER BY ord', batchId).map((row) => row.id)
    },

    remove(jobIds) {
      if (jobIds.length === 0) return
      db.transaction(() => {
        for (const id of jobIds) {
          db.run('DELETE FROM job_steps WHERE job_id = ?', id)
          db.run('DELETE FROM job_journal WHERE job_id = ?', id)
          db.run('DELETE FROM job_run_state WHERE job_id = ?', id)
          db.run('DELETE FROM jobs WHERE id = ?', id)
        }
        db.run('DELETE FROM job_batches WHERE id NOT IN (SELECT DISTINCT batch_id FROM jobs WHERE batch_id IS NOT NULL)')
      })
      for (const id of jobIds) {
        headCache.delete(id)
        const prefix = `${id}/`
        for (const key of [...stepCache.keys()]) {
          if (key.startsWith(prefix)) stepCache.delete(key)
        }
      }
    },

    insertBatch(batch) {
      db.run('INSERT INTO job_batches (id, created_at, data) VALUES (?, ?, ?)', batch.id, batch.createdAt, JSON.stringify(batch))
    },

    saveBatch(batch) {
      db.run('UPDATE job_batches SET data = ? WHERE id = ?', JSON.stringify(batch), batch.id)
    },

    batches() {
      const rows = db.all<{ data: string }>('SELECT data FROM job_batches ORDER BY created_at, id')
      const batches: BatchSummary[] = []
      for (const row of rows) {
        const batch = parse(row.data)
        if (isBatch(batch)) batches.push(batch)
      }
      return batches
    },

    charges(scope) {
      const ledgerCache = ledger()
      const keys = 'jobId' in scope ? ledgerCache.byJob.get(scope.jobId) : ledgerCache.byBatch.get(scope.batchId)
      const out: ChargeRecord[] = []
      for (const key of keys ?? []) {
        const record = ledgerCache.all.get(key)
        if (record !== undefined) out.push(record)
      }
      return out
    },

    ownedTaskIds() {
      const rows = db.all<{ task_id: string }>('SELECT task_id FROM job_task_ids')
      return rows.map((r) => r.task_id)
    },

    lastSeq() {
      const row = db.get<{ value: string }>("SELECT value FROM job_meta WHERE key = 'seq'")
      const seq = Number(row?.value ?? 0)
      return Number.isFinite(seq) ? seq : 0
    },

    saveSeq(seq) {
      db.run(
        "INSERT INTO job_meta (key, value) VALUES ('seq', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        String(seq)
      )
    }
  }

  return store
}
