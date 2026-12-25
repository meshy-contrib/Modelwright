// Client of the mesh worker: one request at a time, FIFO.
// Running WASM cannot be interrupted: a timeout or abort kills the process and starts a new one.

import type { SkeletonInput } from '@shared/motion/rigGraph'
import type { AssemblyResult } from '@shared/mesh/assembly'
import type { NeuronAnalysis } from '@shared/mesh/neuronRig'
import { AppFailure, appError, toAppError } from '@shared/common'
import type { AppError, Logger } from '@shared/common'
import type { QualityReport } from '@shared/domain/asset'
import type { PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import type { AssembleRequest, ConvertLocalRequest, InspectRequest, MeshCallOptions, MeshService, MeshWorkerFactory, MeshWorkerMessage, MeshWorkerProcess, MeshWorkerRequest, NeuronAnalyzeRequest, PartGeometryRequest, PostProcessRequest, UnityPackRequest, UnityPackResult } from './types'
import type { PartMeshReport } from '@shared/mesh/partsReport'

export interface MeshServiceDeps {
  log: Logger
  workerFactory: MeshWorkerFactory
  timings?: {
    /** Default 10 min. */
    callTimeoutMs?: number
    /** Until `ready`. Default 30 s. */
    startTimeoutMs?: number
    /** Before a failed start is retried. Default 500 ms. */
    retryDelayMs?: number
    /** Wait for the killed worker to exit. Default 2 s. */
    stopGraceMs?: number
  }
}

const DEFAULT_CALL_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_START_TIMEOUT_MS = 30 * 1000
const DEFAULT_RETRY_DELAY_MS = 500
const DEFAULT_STOP_GRACE_MS = 2000
const MAX_FAILED_STARTS = 3
/** Id of start-up errors, request ids start at 1. */
const STARTUP_ERROR_ID = 0

type ResultMessage = Extract<MeshWorkerMessage, { type: 'result' }>
type ResultKind = ResultMessage['kind']
type ResultMap = { [K in ResultKind]: Extract<ResultMessage, { kind: K }>['value'] }

interface Pending {
  request: MeshWorkerRequest
  resolve: (value: ResultMessage['value']) => void
  reject: (failure: AppFailure) => void
  onProgress: ((progress: PostProcessProgress) => void) | null
  timeoutMs: number
  timer: ReturnType<typeof setTimeout> | null
  signal: AbortSignal | null
  onAbort: (() => void) | null
}

interface WorkerHandle {
  process: MeshWorkerProcess
  ready: boolean
  retired: boolean
  startupError: AppError | null
  startTimer: ReturnType<typeof setTimeout> | null
  exited: Promise<void>
  markExited: () => void
}

const cancelled = (): AppFailure => new AppFailure(appError('cancelled', 'Local mesh processing was canceled', { messageZh: '已取消本地网格处理', messageJa: 'ローカルのメッシュ処理をキャンセルしました' }))

export function createMeshService(deps: MeshServiceDeps): MeshService {
  const log = deps.log.child('mesh')
  const callTimeoutMs = deps.timings?.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
  const startTimeoutMs = deps.timings?.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
  const retryDelayMs = deps.timings?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  const stopGraceMs = deps.timings?.stopGraceMs ?? DEFAULT_STOP_GRACE_MS

  let state: 'stopped' | 'starting' | 'ready' = 'stopped'
  let failedStarts = 0
  let current: WorkerHandle | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let nextId = 1
  let inFlight: Pending | null = null
  const queue: Pending[] = []
  let startWaiters: Array<{ resolve: () => void; reject: (failure: AppFailure) => void }> = []

  const unavailable = (reason: AppError): AppFailure =>
    new AppFailure(
      appError('unsupported', 'Local mesh processing is unavailable: its process could not start', {
        messageZh: '本地网格处理不可用：处理进程无法启动',
        messageJa: 'ローカルのメッシュ処理を利用できません：処理プロセスを起動できませんでした',
        details: { cause: reason.message }
      })
    )

  function settleStart(failure: AppFailure | null): void {
    const waiters = startWaiters
    startWaiters = []
    for (const waiter of waiters) {
      if (failure === null) waiter.resolve()
      else waiter.reject(failure)
    }
  }

  function release(pending: Pending): void {
    if (pending.timer !== null) clearTimeout(pending.timer)
    pending.timer = null
    if (pending.signal !== null && pending.onAbort !== null) pending.signal.removeEventListener('abort', pending.onAbort)
    pending.onAbort = null
  }

  function retire(handle: WorkerHandle): void {
    handle.retired = true
    if (handle.startTimer !== null) clearTimeout(handle.startTimer)
    handle.startTimer = null
    if (current === handle) current = null
    try {
      handle.process.kill()
    } catch (cause) {
      log.warn('killing the mesh worker failed', toAppError(cause).message)
    }
  }

  function startFailed(reason: AppError): void {
    failedStarts++
    log.warn(`mesh worker failed to start (${failedStarts}/${MAX_FAILED_STARTS})`, reason.message)
    if (failedStarts >= MAX_FAILED_STARTS) {
      state = 'stopped'
      log.error('mesh worker is unavailable', reason.message)
      const failure = unavailable(reason)
      settleStart(failure)
      for (const pending of queue.splice(0)) {
        release(pending)
        pending.reject(failure)
      }
      return
    }
    state = 'starting'
    retryTimer = setTimeout(() => {
      retryTimer = null
      spawn()
    }, retryDelayMs)
  }

  function spawn(): void {
    state = 'starting'
    let child: MeshWorkerProcess
    try {
      child = deps.workerFactory()
    } catch (cause) {
      startFailed(toAppError(cause))
      return
    }
    let markExited: () => void = () => {}
    const exited = new Promise<void>((resolve) => {
      markExited = resolve
    })
    const handle: WorkerHandle = { process: child, ready: false, retired: false, startupError: null, startTimer: null, exited, markExited }
    current = handle
    handle.startTimer = setTimeout(() => {
      retire(handle)
      startFailed(handle.startupError ?? appError('timeout', `The mesh worker did not become ready within ${startTimeoutMs} ms`))
    }, startTimeoutMs)
    child.onMessage((message) => {
      if (!handle.retired) onMessage(handle, message)
    })
    child.onExit((code) => {
      handle.markExited()
      if (handle.retired) return
      handle.retired = true
      if (handle.startTimer !== null) clearTimeout(handle.startTimer)
      handle.startTimer = null
      if (current === handle) current = null
      onUnexpectedExit(handle, code)
    })
  }

  function onUnexpectedExit(handle: WorkerHandle, code: number | null): void {
    if (!handle.ready) {
      startFailed(handle.startupError ?? appError('internal', `The mesh worker exited with code ${String(code)} before it was ready`))
      return
    }
    log.warn(`mesh worker exited unexpectedly (code ${String(code)}); restarting`)
    const pending = inFlight
    inFlight = null
    if (pending !== null) {
      release(pending)
      pending.reject(
        new AppFailure(
          appError('internal', 'Local mesh processing stopped unexpectedly', {
            messageZh: '本地网格处理意外中断',
            messageJa: 'ローカルのメッシュ処理が予期せず中断されました',
            retryable: true
          })
        )
      )
    }
    spawn()
  }

  function onMessage(handle: WorkerHandle, message: MeshWorkerMessage): void {
    switch (message.type) {
      case 'ready': {
        handle.ready = true
        if (handle.startTimer !== null) clearTimeout(handle.startTimer)
        handle.startTimer = null
        state = 'ready'
        failedStarts = 0
        log.info('mesh worker ready')
        settleStart(null)
        pump()
        return
      }
      case 'progress': {
        if (inFlight !== null && inFlight.request.id === message.id && inFlight.onProgress !== null) {
          try {
            inFlight.onProgress(message.progress)
          } catch (cause) {
            log.warn('mesh progress listener threw', toAppError(cause).message)
          }
        }
        return
      }
      case 'result': {
        const pending = inFlight
        if (pending === null || pending.request.id !== message.id) return
        inFlight = null
        release(pending)
        pending.resolve(message.value)
        pump()
        return
      }
      case 'error': {
        if (message.id === STARTUP_ERROR_ID) {
          // exit or the start timeout follows
          if (!handle.ready) handle.startupError = message.error
          return
        }
        const pending = inFlight
        if (pending === null || pending.request.id !== message.id) return
        inFlight = null
        release(pending)
        pending.reject(new AppFailure(message.error))
        pump()
        return
      }
    }
  }

  function killForRequest(pending: Pending, failure: AppFailure): void {
    if (inFlight !== pending) return
    inFlight = null
    release(pending)
    pending.reject(failure)
    if (current !== null) retire(current)
    spawn()
  }

  function pump(): void {
    if (state !== 'ready' || inFlight !== null || current === null) return
    const pending = queue.shift()
    if (pending === undefined) return
    inFlight = pending
    // counted from the send
    pending.timer = setTimeout(() => {
      log.warn(`mesh request ${pending.request.type} timed out after ${pending.timeoutMs} ms; restarting the worker`)
      killForRequest(
        pending,
        new AppFailure(
          appError('timeout', 'Local mesh processing timed out', {
            messageZh: '本地网格处理超时',
            messageJa: 'ローカルのメッシュ処理がタイムアウトしました',
            retryable: true
          })
        )
      )
    }, pending.timeoutMs)
    try {
      current.process.postMessage(pending.request)
    } catch (cause) {
      // process gone, exit event still to come
      log.warn('posting to the mesh worker failed', toAppError(cause).message)
      const handle = current
      retire(handle)
      onUnexpectedExit(handle, null)
    }
  }

  function enqueue<K extends ResultKind>(
    build: (id: number) => MeshWorkerRequest,
    options: MeshCallOptions | undefined,
    onProgress: ((progress: PostProcessProgress) => void) | null
  ): Promise<ResultMap[K]> {
    const signal = options?.signal ?? null
    if (signal?.aborted) return Promise.reject(cancelled())
    return new Promise<ResultMap[K]>((resolve, reject) => {
      const pending: Pending = {
        request: build(nextId++),
        resolve: (value) => resolve(value as ResultMap[K]),
        reject,
        onProgress,
        timeoutMs: options?.timeoutMs ?? callTimeoutMs,
        timer: null,
        signal,
        onAbort: null
      }
      if (signal !== null) {
        pending.onAbort = () => {
          if (inFlight === pending) {
            log.info(`mesh request ${pending.request.type} aborted; restarting the worker`)
            killForRequest(pending, cancelled())
            return
          }
          const index = queue.indexOf(pending)
          if (index === -1) return
          queue.splice(index, 1)
          release(pending)
          reject(cancelled())
        }
        signal.addEventListener('abort', pending.onAbort, { once: true })
      }
      queue.push(pending)
      if (state === 'stopped') {
        service.start().catch(() => {})
      } else {
        pump()
      }
    })
  }

  const service: MeshService = {
    start() {
      if (state === 'ready') return Promise.resolve()
      const waiting = new Promise<void>((resolve, reject) => startWaiters.push({ resolve, reject }))
      if (state === 'stopped') {
        failedStarts = 0
        spawn()
      }
      return waiting
    },

    async stop() {
      if (retryTimer !== null) clearTimeout(retryTimer)
      retryTimer = null
      const handle = current
      if (handle !== null) retire(handle)
      state = 'stopped'
      const failure = cancelled()
      const pending = inFlight
      inFlight = null
      if (pending !== null) {
        release(pending)
        pending.reject(failure)
      }
      for (const queued of queue.splice(0)) {
        release(queued)
        queued.reject(failure)
      }
      settleStart(failure)
      if (handle !== null) {
        // let the process release its files
        let timer: ReturnType<typeof setTimeout> | null = null
        await Promise.race([
          handle.exited,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, stopGraceMs)
          })
        ])
        if (timer !== null) clearTimeout(timer)
      }
    },

    inspect(request: InspectRequest, options?: MeshCallOptions): Promise<QualityReport> {
      return enqueue<'inspect'>((id) => ({ id, type: 'inspect', request }), options, null)
    },

    postProcess(request: PostProcessRequest, onProgress?: (p: PostProcessProgress) => void, options?: MeshCallOptions): Promise<PostProcessResult> {
      return enqueue<'postProcess'>((id) => ({ id, type: 'postProcess', request }), options, onProgress ?? null)
    },

    convertLocal(request: ConvertLocalRequest, options?: MeshCallOptions): Promise<{ files: string[] }> {
      return enqueue<'convertLocal'>((id) => ({ id, type: 'convertLocal', request }), options, null)
    },

    packForUnity(request: UnityPackRequest, options?: MeshCallOptions): Promise<UnityPackResult> {
      return enqueue<'packForUnity'>((id) => ({ id, type: 'packForUnity', request }), options, null)
    },

    neuronAnalyze(request: NeuronAnalyzeRequest, options?: MeshCallOptions): Promise<NeuronAnalysis> {
      return enqueue<'neuronAnalyze'>((id) => ({ id, type: 'neuronAnalyze', request }), options, null)
    },

    partGeometry(request: PartGeometryRequest, options?: MeshCallOptions): Promise<PartMeshReport> {
      return enqueue<'partGeometry'>((id) => ({ id, type: 'partGeometry', request }), options, null)
    },
    assemble(request: AssembleRequest, options?: MeshCallOptions): Promise<AssemblyResult> {
      return enqueue<'assemble'>((id) => ({ id, type: 'assemble', request }), options, null)
    },
    skeleton(path: string, options?: MeshCallOptions): Promise<SkeletonInput | null> {
      return enqueue<'skeleton'>((id) => ({ id, type: 'skeleton', path }), options, null)
    }
  }
  return service
}
