// State of the running call. Calls are serial, so one module-level slot holds it.

import { cancelled } from './errors'
import type { PrepProgress, PrepStage } from './rpc'

interface Job {
  id: number
  created: string[]
  report: (p: PrepProgress) => void
}

let current: Job | null = null
const cancelRequests = new Set<number>()

export function beginJob(id: number, report: (p: PrepProgress) => void): Job {
  current = { id, created: [], report }
  return current
}

export function endJob(): void {
  if (current) cancelRequests.delete(current.id)
  current = null
}

export function requestCancel(id: number): void {
  cancelRequests.add(id)
}

export function isCancelRequested(id: number): boolean {
  return cancelRequests.has(id)
}

export function trackCreated(handleId: string): void {
  current?.created.push(handleId)
}

export function progress(stage: PrepStage, fraction: number | null): void {
  current?.report({ stage, fraction })
}

// a macrotask, lets a queued `cancel` message arrive
const channel = new MessageChannel()
const waiters: Array<() => void> = []
channel.port1.onmessage = (): void => {
  waiters.shift()?.()
}
function hop(): Promise<void> {
  return new Promise((resolve) => {
    waiters.push(resolve)
    channel.port2.postMessage(0)
  })
}

/** Yields to the event loop, then throws `cancelled` if the call was aborted. */
export async function checkpoint(): Promise<void> {
  await hop()
  throwIfCancelled()
}

export function throwIfCancelled(): void {
  if (current && cancelRequests.has(current.id)) throw cancelled()
}
