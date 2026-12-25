// Calls run one after the other, since masks are mutable. A cancelled call stops at its next checkpoint and releases
// the handles it created.

import { api } from './image/api'
import { cancelled, toWireError } from './image/errors'
import { beginJob, endJob, isCancelRequested, requestCancel } from './image/job'
import type { CallMessage, FromWorker, ToWorker, WorkerMethod } from './image/rpc'
import { liveCount, releaseHandle } from './image/store'

const scope = self as unknown as DedicatedWorkerGlobalScope
const methods = api as unknown as Record<WorkerMethod, (...args: unknown[]) => Promise<unknown>>

const queue: CallMessage[] = []
let pumping = false
/** Ids increase, everything up to this one has been answered. */
let answered = 0

function post(message: FromWorker, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer)
}

function transferables(value: unknown, out: Transferable[] = [], depth = 0): Transferable[] {
  if (value instanceof ImageBitmap) out.push(value)
  else if (ArrayBuffer.isView(value)) {
    // a view into a larger buffer would transfer all of it
    if (value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && !out.includes(value.buffer)) out.push(value.buffer)
  } else if (value instanceof ArrayBuffer) out.push(value)
  else if (value !== null && typeof value === 'object' && depth < 4) for (const v of Object.values(value)) transferables(v, out, depth + 1)
  return out
}

function discard(value: unknown, depth = 0): void {
  if (value instanceof ImageBitmap) value.close()
  else if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && depth < 4) for (const v of Object.values(value)) discard(v, depth + 1)
}

async function run(call: CallMessage): Promise<void> {
  const job = beginJob(call.id, (progress) => post({ t: 'progress', id: call.id, progress }))
  try {
    if (isCancelRequested(call.id)) throw cancelled()
    const value = await methods[call.method](...call.args)
    if (isCancelRequested(call.id)) {
      discard(value)
      throw cancelled()
    }
    post({ t: 'result', id: call.id, ok: true, value, live: liveCount() }, transferables(value))
  } catch (thrown) {
    const error = toWireError(thrown)
    for (const id of job.created) releaseHandle(id)
    post({ t: 'result', id: call.id, ok: false, error, live: liveCount() })
  } finally {
    answered = Math.max(answered, call.id)
    endJob()
  }
}

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (let call = queue.shift(); call; call = queue.shift()) await run(call)
  } finally {
    pumping = false
  }
}

scope.onmessage = (event: MessageEvent<ToWorker>): void => {
  const message = event.data
  if (message.t === 'cancel') {
    if (message.id > answered) requestCancel(message.id)
    return
  }
  if (message.t === 'call') {
    queue.push(message)
    void pump()
  }
}
