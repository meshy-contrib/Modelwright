// Requests of one provider that fall due together share a `pollMany` call (Tripo `/tasks/list`).

import { abortError, failure } from '@shared/common'
import type { Clock, Logger } from '@shared/common'
import type { Model3dProviderId, TaskHandle, TaskSnapshot } from '@shared/domain/provider'
import type { Model3dProvider, ProviderContext } from '../providers/model3d/types'
import type { JobProviders } from './deps'

/** requests due this close together share a round trip */
const BATCH_SLACK_MS = 250
/** smallest documented provider cap */
const MAX_BATCH = 100

interface Waiter {
  handle: TaskHandle
  dueAt: number
  signal: AbortSignal
  resolve(snapshot: TaskSnapshot): void
  reject(error: unknown): void
  onAbort(): void
  settled: boolean
}

interface ProviderQueue {
  waiters: Waiter[]
  running: boolean
  wake: AbortController | null
}

export interface SharedPoller {
  request(provider: Model3dProviderId, handle: TaskHandle, delayMs: number, signal: AbortSignal): Promise<TaskSnapshot>
  dispose(): void
}

export interface PollerDeps {
  providers: JobProviders
  clock: Clock
  log: Logger
  lifetime: AbortSignal
}

export function createSharedPoller(deps: PollerDeps): SharedPoller {
  const queues = new Map<Model3dProviderId, ProviderQueue>()
  let disposed = false

  const settle = (waiter: Waiter, apply: () => void): void => {
    if (waiter.settled) return
    waiter.settled = true
    waiter.signal.removeEventListener('abort', waiter.onAbort)
    apply()
  }

  const pollGroup = async (adapter: Model3dProvider, ctx: ProviderContext, group: Waiter[]): Promise<void> => {
    if (adapter.pollMany !== undefined && group.length > 1) {
      for (let start = 0; start < group.length; start += MAX_BATCH) {
        const chunk = group.slice(start, start + MAX_BATCH)
        try {
          const snapshots = await adapter.pollMany(
            chunk.map((w) => w.handle),
            ctx
          )
          chunk.forEach((w, i) => {
            const snapshot = snapshots[i]
            if (snapshot === undefined) {
              settle(w, () => w.reject(failure('provider', 'The provider returned no status for this task', '服务商未返回该任务的状态', 'プロバイダーからこのタスクの状態が返されませんでした', { retryable: true })))
            } else {
              settle(w, () => w.resolve(snapshot))
            }
          })
        } catch (error) {
          for (const w of chunk) settle(w, () => w.reject(error))
        }
      }
      return
    }
    await Promise.all(
      group.map((w) =>
        adapter.poll(w.handle, ctx).then(
          (snapshot) => settle(w, () => w.resolve(snapshot)),
          (error: unknown) => settle(w, () => w.reject(error))
        )
      )
    )
  }

  const pollBatch = async (provider: Model3dProviderId, batch: Waiter[]): Promise<void> => {
    const live = batch.filter((w) => !w.settled)
    if (live.length === 0) return
    let adapter: Model3dProvider
    let ctx: ProviderContext
    try {
      adapter = deps.providers.model3d(provider)
      ctx = deps.providers.context(provider, deps.lifetime)
    } catch (error) {
      for (const w of live) settle(w, () => w.reject(error))
      return
    }
    // each region has its own host and key
    const regions = new Map<string | null, Waiter[]>()
    for (const w of live) {
      const group = regions.get(w.handle.region)
      if (group === undefined) regions.set(w.handle.region, [w])
      else group.push(w)
    }
    await Promise.all([...regions.values()].map((group) => pollGroup(adapter, ctx, group)))
  }

  const run = async (provider: Model3dProviderId, queue: ProviderQueue): Promise<void> => {
    queue.running = true
    try {
      while (!disposed) {
        queue.waiters = queue.waiters.filter((w) => !w.settled)
        if (queue.waiters.length === 0) return
        const now = deps.clock.now()
        let earliest = Number.POSITIVE_INFINITY
        for (const w of queue.waiters) earliest = Math.min(earliest, w.dueAt)
        if (earliest > now) {
          const wake = new AbortController()
          queue.wake = wake
          try {
            await deps.clock.sleep(earliest - now, wake.signal)
          } catch {
            // woken early: recompute what is due
          }
          queue.wake = null
          continue
        }
        const cutoff = now + BATCH_SLACK_MS
        const due = queue.waiters.filter((w) => w.dueAt <= cutoff)
        queue.waiters = queue.waiters.filter((w) => w.dueAt > cutoff)
        void pollBatch(provider, due).catch((error: unknown) => deps.log.error('Polling failed unexpectedly', error))
      }
    } finally {
      queue.running = false
    }
  }

  return {
    request(provider, handle, delayMs, signal) {
      return new Promise<TaskSnapshot>((resolve, reject) => {
        if (disposed || signal.aborted) {
          reject(abortError())
          return
        }
        let queue = queues.get(provider)
        if (queue === undefined) {
          queue = { waiters: [], running: false, wake: null }
          queues.set(provider, queue)
        }
        const waiter: Waiter = {
          handle,
          dueAt: deps.clock.now() + Math.max(0, delayMs),
          signal,
          resolve,
          reject,
          settled: false,
          onAbort: () => settle(waiter, () => reject(abortError()))
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
        queue.waiters.push(waiter)
        if (queue.running) queue.wake?.abort()
        else void run(provider, queue).catch((error: unknown) => deps.log.error('The poll loop stopped unexpectedly', error))
      })
    },

    dispose() {
      disposed = true
      for (const queue of queues.values()) {
        for (const w of queue.waiters) settle(w, () => w.reject(abortError()))
        queue.waiters = []
        queue.wake?.abort()
      }
    }
  }
}
