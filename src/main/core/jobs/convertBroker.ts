// FBX to GLB conversion in the app window: the viewer's loader and GLB writer need a DOM and a canvas.
// `jobs:convertNeeded` announces a token, the first `jobs:convertClaim` gets the task, `jobs:convertRenew` keeps the
// claim alive, `jobs:convertDone` or `jobs:convertFailed` settles it.

import { randomBytes } from 'node:crypto'
import { AppFailure, appError } from '@shared/common'
import type { ConvertReport, ConvertTask } from '@shared/ipc/contract'

export interface ConvertResult {
  glb: Uint8Array
  report: ConvertReport
}

export interface ConvertBrokerOptions {
  claimTimeoutMs?: number
  leaseMs?: number
  maxMs?: number
  now?: () => number
}

export interface ConvertBroker {
  convert(task: Omit<ConvertTask, 'token'>, signal: AbortSignal): Promise<ConvertResult>
  pending(): string[]
  claim(token: string, senderId: number): ConvertTask | null
  renew(token: string, senderId: number): boolean
  done(token: string, senderId: number, result: ConvertResult): void
  failed(token: string, senderId: number, message: string): void
  onNeeded(listener: (token: string) => void): () => void
  dispose(): void
}

interface Entry {
  task: ConvertTask
  claimedBy: number | null
  renewedAt: number
  startedAt: number
  resolve: (result: ConvertResult) => void
  reject: (error: unknown) => void
}

const failure = (kind: 'timeout' | 'internal' | 'validation' | 'cancelled', message: string, messageZh: string, messageJa: string, retryable: boolean, details?: { reason: string }): AppFailure =>
  new AppFailure(appError(kind, message, { messageZh, messageJa, retryable, ...(details === undefined ? {} : { details }) }))

export function createConvertBroker(options: ConvertBrokerOptions = {}): ConvertBroker {
  const claimTimeoutMs = options.claimTimeoutMs ?? 60_000
  const leaseMs = options.leaseMs ?? 120_000
  const maxMs = options.maxMs ?? 20 * 60_000
  const now = options.now ?? (() => Date.now())
  const entries = new Map<string, Entry>()
  const listeners = new Set<(token: string) => void>()

  const settle = (token: string): Entry | null => {
    const entry = entries.get(token) ?? null
    entries.delete(token)
    return entry
  }

  // watchdog: claim timeout, lease, total time
  const watchdog = setInterval(() => {
    const t = now()
    for (const [token, entry] of [...entries]) {
      if (entry.claimedBy === null && t - entry.startedAt > claimTimeoutMs) {
        settle(token)?.reject(failure('timeout', 'The model conversion could not start. Retry this step.', '模型转换无法开始，请重试此步骤', 'モデルの変換を開始できませんでした。このステップを再試行してください。', true, { reason: 'convert_unclaimed' }))
      } else if (entry.claimedBy !== null && t - entry.renewedAt > leaseMs) {
        settle(token)?.reject(failure('timeout', 'The model conversion was interrupted. Retry this step.', '模型转换中断，请重试此步骤', 'モデルの変換が中断されました。このステップを再試行してください。', true, { reason: 'convert_lost' }))
      } else if (t - entry.startedAt > maxMs) {
        settle(token)?.reject(failure('timeout', 'The model conversion took too long. Retry this step.', '模型转换超时，请重试此步骤', 'モデルの変換がタイムアウトしました。このステップを再試行してください。', true, { reason: 'convert_too_long' }))
      }
    }
  }, 2_000)
  watchdog.unref?.()

  const owned = (token: string, senderId: number): Entry | null => {
    const entry = entries.get(token)
    return entry !== undefined && entry.claimedBy === senderId ? entry : null
  }

  return {
    convert(task, signal) {
      if (signal.aborted) return Promise.reject(failure('cancelled', 'Stopped', '已停止', '停止しました', false))
      const token = `cvt_${randomBytes(12).toString('base64url')}`
      return new Promise<ConvertResult>((resolve, reject) => {
        const onAbort = (): void => {
          if (settle(token) !== null) reject(failure('cancelled', 'Stopped', '已停止', '停止しました', false))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        const done = <T>(fn: (value: T) => void) => (value: T): void => {
          signal.removeEventListener('abort', onAbort)
          fn(value)
        }
        entries.set(token, { task: { ...task, token }, claimedBy: null, renewedAt: now(), startedAt: now(), resolve: done(resolve), reject: done(reject) })
        for (const listener of listeners) listener(token)
      })
    },
    pending() {
      return [...entries.entries()].filter(([, entry]) => entry.claimedBy === null).map(([token]) => token)
    },
    claim(token, senderId) {
      const entry = entries.get(token)
      if (entry === undefined || entry.claimedBy !== null) return null
      entry.claimedBy = senderId
      entry.renewedAt = now()
      return entry.task
    },
    renew(token, senderId) {
      const entry = owned(token, senderId)
      if (entry === null) return false
      entry.renewedAt = now()
      return true
    },
    done(token, senderId, result) {
      if (owned(token, senderId) === null) {
        throw failure('validation', 'This conversion has already ended', '该转换已结束', 'この変換はすでに終了しています', false, { reason: 'convert_stale' })
      }
      settle(token)?.resolve(result)
    },
    failed(token, senderId, message) {
      if (owned(token, senderId) === null) return
      settle(token)?.reject(failure('validation', `The model could not be converted to GLB: ${message}`, `模型转换为 GLB 失败：${message}`, `モデルを GLB に変換できませんでした：${message}`, true, { reason: 'convert_failed' }))
    },
    onNeeded(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      clearInterval(watchdog)
      for (const token of [...entries.keys()]) settle(token)?.reject(failure('cancelled', 'The app is shutting down', '应用正在退出', 'アプリを終了しています', true))
      listeners.clear()
    }
  }
}
