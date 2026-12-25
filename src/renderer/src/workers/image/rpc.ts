// Wire protocol between the image-prep client and its worker, types only. A `call` gets any number of `progress`
// messages and one `result`. Calls run one after the other, `cancel` may arrive at any time.

import type { ImagePrepApi } from '../image.api'
import type { WireError } from './errors'

export type PrepStage =
  | 'decode'
  | 'model'
  | 'session'
  | 'inference'
  | 'flood'
  | 'refine'
  | 'frame'
  | 'encode'
  | 'measure'

export interface PrepProgress {
  stage: PrepStage
  /** 0..1 over the whole call, null = indeterminate. */
  fraction: number | null
}

export type WorkerMethod = keyof ImagePrepApi

export interface CallMessage {
  t: 'call'
  id: number
  method: WorkerMethod
  args: unknown[]
}

export interface CancelMessage {
  t: 'cancel'
  id: number
}

export type ToWorker = CallMessage | CancelMessage

export interface ResultMessage {
  t: 'result'
  id: number
  ok: true
  value: unknown
  /** Images and masks still held by the worker. */
  live: number
}

export interface FailureMessage {
  t: 'result'
  id: number
  ok: false
  error: WireError
  live: number
}

export interface ProgressMessage {
  t: 'progress'
  id: number
  progress: PrepProgress
}

export type FromWorker = ResultMessage | FailureMessage | ProgressMessage
