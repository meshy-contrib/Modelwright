// Seq rule of `jobs:event`: events are buffered while `jobs:snapshot` is in flight, then those newer than the snapshot
// are applied in order. An event carries the whole job, so an older one for the same job or batch is dropped.

import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { AppError, AssetId, BatchId, JobId } from '@shared/common'
import type { BatchSummary, Job, JobEvent, JobResolution, JobSnapshot } from '@shared/domain/job'
import { batchKindOf, isJobSettled } from '@shared/domain/job'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'

interface JobsState {
  status: LoadStatus
  error: AppError | null
  jobs: Record<string, Job>
  /** Newest first. */
  order: JobId[]
  batches: Record<string, BatchSummary>
  /** Batches of post-processing or delivery jobs. */
  runs: Record<string, BatchSummary>
  load: () => Promise<void>
  applyEvent: (event: JobEvent) => void
  /** A real cancel or just "stop waiting", see `Job.stopMode`. */
  stop: (jobId: JobId) => Promise<Job>
  resume: (jobId: JobId) => Promise<Job>
  abandon: (jobId: JobId) => Promise<Job>
  resolve: (jobId: JobId, resolution: JobResolution) => Promise<Job>
  /** `null` = every settled job. A failed job with an unsaved download stays unless `discardUnsaved`. */
  remove: (jobIds: JobId[] | null, discardUnsaved?: boolean) => Promise<{ removed: JobId[]; unsaved: JobId[] }>
  stopBatch: (batchId: BatchId) => Promise<void>
  resumeBatch: (batchId: BatchId, budgetCapCredits: number | null) => Promise<void>
}

export type JobTransitionListener = (job: Job, previous: Job | undefined) => void

export type BatchTransitionListener = (batch: BatchSummary, previous: BatchSummary | undefined) => void

const initial = {
  status: 'idle' as LoadStatus,
  error: null,
  jobs: {} as Record<string, Job>,
  order: [] as JobId[],
  batches: {} as Record<string, BatchSummary>,
  runs: {} as Record<string, BatchSummary>
}

/** seq of the snapshot, -1 = none yet */
let baseSeq = -1
const entitySeq = new Map<string, number>()
/** null once events are applied live */
let buffer: JobEvent[] | null = []
let loadRequest = 0
const transitionListeners = new Set<JobTransitionListener>()
const batchListeners = new Set<BatchTransitionListener>()

/** Above this the snapshot is not coming: keep the newest events. */
const BUFFER_LIMIT = 2000

function newestFirst(jobs: Record<string, Job>): JobId[] {
  return Object.values(jobs)
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
    .map((job) => job.id)
}

function mapOf(batch: BatchSummary): 'batches' | 'runs' {
  return batchKindOf(batch) === 'generate' ? 'batches' : 'runs'
}

function fromSnapshot(snapshot: JobSnapshot): Pick<JobsState, 'jobs' | 'order' | 'batches' | 'runs'> {
  const jobs: Record<string, Job> = {}
  for (const job of snapshot.jobs) jobs[job.id] = job
  const batches: Record<string, BatchSummary> = {}
  const runs: Record<string, BatchSummary> = {}
  for (const batch of snapshot.batches) (mapOf(batch) === 'runs' ? runs : batches)[batch.id] = batch
  return { jobs, order: newestFirst(jobs), batches, runs }
}

function entityKey(event: JobEvent): string {
  return event.type === 'batch' ? event.batch.id : event.type === 'job' ? event.job.id : event.jobId
}

export const useJobsStore = create<JobsState>()((set, get) => {
  const applyNow = (event: JobEvent): void => {
    const key = entityKey(event)
    if (event.seq <= (entitySeq.get(key) ?? baseSeq)) return
    entitySeq.set(key, event.seq)
    const state = get()
    if (event.type === 'job') {
      const previous = state.jobs[event.job.id]
      const jobs = { ...state.jobs, [event.job.id]: event.job }
      set({ jobs, order: previous === undefined ? newestFirst(jobs) : state.order })
      for (const listener of [...transitionListeners]) {
        try {
          listener(event.job, previous)
        } catch (thrown) {
          console.error('[jobs] transition listener threw', thrown)
        }
      }
      return
    }
    if (event.type === 'removed') {
      if (state.jobs[event.jobId] === undefined) return
      const { [event.jobId]: _removed, ...jobs } = state.jobs
      set({ jobs, order: state.order.filter((id) => id !== event.jobId) })
      return
    }
    const map = mapOf(event.batch)
    const previous = state[map][event.batch.id]
    set(map === 'runs' ? { runs: { ...state.runs, [event.batch.id]: event.batch } } : { batches: { ...state.batches, [event.batch.id]: event.batch } })
    for (const listener of [...batchListeners]) {
      try {
        listener(event.batch, previous)
      } catch (thrown) {
        console.error('[jobs] batch listener threw', thrown)
      }
    }
  }

  const command =
    (channel: 'jobs:stop' | 'jobs:resume' | 'jobs:abandon') =>
    async (jobId: JobId): Promise<Job> =>
      (await invoke(channel, { jobId })).job

  return {
    ...initial,
    load: async () => {
      const request = ++loadRequest
      if (buffer === null) buffer = []
      set({ status: get().status === 'ready' ? 'ready' : 'loading', error: null })
      try {
        const snapshot = await invoke('jobs:snapshot')
        if (request !== loadRequest) return
        baseSeq = snapshot.seq
        entitySeq.clear()
        set({ ...fromSnapshot(snapshot), status: 'ready', error: null })
        const held = buffer ?? []
        buffer = null
        for (const event of held.sort((a, b) => a.seq - b.seq)) applyNow(event)
      } catch (thrown) {
        if (request !== loadRequest) return
        set({ status: 'error', error: asAppError(thrown) })
      }
    },
    applyEvent: (event) => {
      if (buffer !== null) {
        buffer.push(event)
        if (buffer.length > BUFFER_LIMIT) buffer.splice(0, buffer.length - BUFFER_LIMIT)
      } else applyNow(event)
    },
    stop: command('jobs:stop'),
    resume: command('jobs:resume'),
    abandon: command('jobs:abandon'),
    resolve: async (jobId, resolution) => (await invoke('jobs:resolve', { jobId, resolution })).job,
    remove: (jobIds, discardUnsaved = false) => invoke('jobs:remove', { jobIds, ...(discardUnsaved ? { discardUnsaved } : {}) }),
    stopBatch: async (batchId) => {
      await invoke('jobs:stopBatch', { batchId })
    },
    resumeBatch: async (batchId, budgetCapCredits) => {
      await invoke('jobs:resumeBatch', { batchId, budgetCapCredits })
    }
  }
})

registerReset(() => {
  loadRequest++
  baseSeq = -1
  entitySeq.clear()
  buffer = []
  transitionListeners.clear()
  batchListeners.clear()
  useJobsStore.setState(initial)
})

export function onJobTransition(listener: JobTransitionListener): () => void {
  transitionListeners.add(listener)
  return () => {
    transitionListeners.delete(listener)
  }
}

export function onBatchTransition(listener: BatchTransitionListener): () => void {
  batchListeners.add(listener)
  return () => {
    batchListeners.delete(listener)
  }
}

// pure selectors

export function isJobActive(job: Job): boolean {
  return job.status === 'running' || (job.status === 'queued' && !job.held)
}

export function isJobWaitingForUser(job: Job): boolean {
  return job.status === 'needs_attention' || job.status === 'waiting_stopped'
}

export function selectJobList(state: Pick<JobsState, 'jobs' | 'order'>): Job[] {
  const list: Job[] = []
  for (const id of state.order) {
    const job = state.jobs[id]
    if (job !== undefined) list.push(job)
  }
  return list
}

export function selectBatch(state: Pick<JobsState, 'batches' | 'runs'>, batchId: BatchId | null | undefined): BatchSummary | undefined {
  return batchId ? (state.batches[batchId] ?? state.runs[batchId]) : undefined
}

function selectGroups(state: Pick<JobsState, 'batches' | 'runs'>): Record<string, BatchSummary> {
  return { ...state.batches, ...state.runs }
}

export function selectJobsOfBatch(state: Pick<JobsState, 'jobs' | 'order'>, batchId: BatchId): Job[] {
  return selectJobList(state).filter((job) => job.batchId === batchId)
}

export function selectRunningCount(state: Pick<JobsState, 'jobs'>): number {
  let n = 0
  for (const job of Object.values(state.jobs)) if (isJobActive(job)) n++
  return n
}

export function selectAttentionCount(state: Pick<JobsState, 'jobs'>): number {
  let n = 0
  for (const job of Object.values(state.jobs)) if (isJobWaitingForUser(job)) n++
  return n
}

export function selectJobsForAsset(state: Pick<JobsState, 'jobs' | 'order'>, assetId: AssetId): Job[] {
  return selectJobList(state).filter((job) => job.assetId === assetId)
}

export interface JobCounts {
  running: number
  queued: number
  /** Held back by a stopped batch or a budget cap. */
  held: number
  attention: number
  succeeded: number
  failed: number
  cancelled: number
}

export function selectJobCounts(state: Pick<JobsState, 'jobs'>): JobCounts {
  const counts: JobCounts = { running: 0, queued: 0, held: 0, attention: 0, succeeded: 0, failed: 0, cancelled: 0 }
  for (const job of Object.values(state.jobs)) {
    if (job.status === 'running') counts.running++
    else if (job.status === 'queued') counts[job.held ? 'held' : 'queued']++
    else if (job.status === 'needs_attention' || job.status === 'waiting_stopped') counts.attention++
    else counts[job.status]++
  }
  return counts
}

// hooks

export function useJobList(): Job[] {
  const jobs = useJobsStore((s) => s.jobs)
  const order = useJobsStore((s) => s.order)
  return useMemo(() => selectJobList({ jobs, order }), [jobs, order])
}

export function useJob(jobId: JobId | null | undefined): Job | undefined {
  return useJobsStore((s) => (jobId ? s.jobs[jobId] : undefined))
}

export function useRunningJobCount(): number {
  return useJobsStore(selectRunningCount)
}

export function useAttentionJobCount(): number {
  return useJobsStore(selectAttentionCount)
}

export function useJobCounts(): JobCounts {
  return useJobsStore(useShallow(selectJobCounts))
}

export function useJobsForAsset(assetId: AssetId | null | undefined): Job[] {
  return useJobsStore(useShallow((s) => (assetId ? selectJobsForAsset(s, assetId) : [])))
}

/** The unsettled job furthest along: running, then queued, then waiting. */
export function useActiveJobForAsset(assetId: AssetId | null | undefined): Job | undefined {
  const jobs = useJobsForAsset(assetId)
  return useMemo(() => {
    const open = jobs.filter((job) => !isJobSettled(job.status))
    return open.find((job) => job.status === 'running') ?? open.find((job) => job.status === 'queued') ?? open[0]
  }, [jobs])
}

export function useBatch(batchId: BatchId | null | undefined): BatchSummary | undefined {
  return useJobsStore((s) => selectBatch(s, batchId))
}

export function useQueueGroups(): Record<string, BatchSummary> {
  const batches = useJobsStore((s) => s.batches)
  const runs = useJobsStore((s) => s.runs)
  return useMemo(() => selectGroups({ batches, runs }), [batches, runs])
}
