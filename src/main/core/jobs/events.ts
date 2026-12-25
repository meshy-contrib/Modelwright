// Event hub: whole-job payloads with an increasing sequence number, at most one event per job and 100 ms.
// Status changes go out at once, a trailing timer emits the last state of a burst.

import type { Clock, JobId, Logger } from '@shared/common'
import type { BatchSummary, Job, JobEvent } from '@shared/domain/job'
import type { JobStore } from './types'

export const EVENT_WINDOW_MS = 100
const SEQ_BLOCK = 500

export interface EventHub {
  job(jobId: JobId, immediate: boolean): void
  removed(jobId: JobId): void
  batch(batch: BatchSummary): void
  onEvent(listener: (event: JobEvent) => void): () => void
  seq(): number
  dispose(): void
}

interface Pending {
  lastAt: number
  dirty: boolean
  timer: AbortController | null
}

export interface EventHubDeps {
  clock: Clock
  log: Logger
  store: Pick<JobStore, 'lastSeq' | 'saveSeq'>
  prepare(jobId: JobId): Job | null
}

export function createEventHub(deps: EventHubDeps): EventHub {
  const listeners = new Set<(event: JobEvent) => void>()
  const pending = new Map<JobId, Pending>()
  let seq = deps.store.lastSeq()
  let reserved = seq
  let disposed = false

  const nextSeq = (): number => {
    seq += 1
    if (seq > reserved) {
      reserved = seq + SEQ_BLOCK
      deps.store.saveSeq(reserved)
    }
    return seq
  }

  const publish = (event: JobEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch (error) {
        deps.log.warn('A job event listener threw', error)
      }
    }
  }

  const emitJob = (jobId: JobId, entry: Pending): void => {
    entry.dirty = false
    const job = deps.prepare(jobId)
    if (job === null) return
    entry.lastAt = deps.clock.now()
    // a copy: the engine keeps mutating the job object
    publish({ seq: nextSeq(), type: 'job', job: structuredClone(job) })
  }

  const arm = (jobId: JobId, entry: Pending, delayMs: number): void => {
    const timer = new AbortController()
    entry.timer = timer
    deps.clock.sleep(delayMs, timer.signal).then(
      () => {
        if (entry.timer !== timer) return
        entry.timer = null
        if (!entry.dirty || disposed) return
        const wait = EVENT_WINDOW_MS - (deps.clock.now() - entry.lastAt)
        if (wait > 0) arm(jobId, entry, wait)
        else emitGuarded(jobId, entry)
      },
      () => undefined
    )
  }

  const emitGuarded = (jobId: JobId, entry: Pending): void => {
    try {
      emitJob(jobId, entry)
    } catch (error) {
      deps.log.error('Could not persist / emit a job event', error)
    }
  }

  return {
    job(jobId, immediate) {
      if (disposed) return
      let entry = pending.get(jobId)
      if (entry === undefined) {
        entry = { lastAt: Number.NEGATIVE_INFINITY, dirty: false, timer: null }
        pending.set(jobId, entry)
      }
      entry.dirty = true
      const elapsed = deps.clock.now() - entry.lastAt
      if (immediate || elapsed >= EVENT_WINDOW_MS) {
        emitJob(jobId, entry)
        return
      }
      if (entry.timer === null) arm(jobId, entry, EVENT_WINDOW_MS - elapsed)
    },

    removed(jobId) {
      const entry = pending.get(jobId)
      entry?.timer?.abort()
      pending.delete(jobId)
      if (disposed) return
      publish({ seq: nextSeq(), type: 'removed', jobId })
    },

    batch(batch) {
      if (disposed) return
      publish({ seq: nextSeq(), type: 'batch', batch: structuredClone(batch) })
    },

    onEvent(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    seq: () => seq,

    dispose() {
      if (disposed) return
      disposed = true
      for (const entry of pending.values()) entry.timer?.abort()
      pending.clear()
      try {
        deps.store.saveSeq(seq)
      } catch (error) {
        deps.log.warn('Could not persist the event sequence number', error)
      }
    }
  }
}
