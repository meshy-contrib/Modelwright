import type { AppError, ErrorKind } from '@shared/common'
import { AppFailure, appError, toAppError } from '@shared/common'
import { IpcError } from '@/ipc/client'
import { ViewerError } from '@/viewer/types'

export function asAppError(thrown: unknown): AppError {
  if (thrown instanceof IpcError) return thrown.error
  if (thrown instanceof ViewerError) return appError('validation', thrown.text.en, { messageZh: thrown.text.zh, messageJa: thrown.text.ja })
  return toAppError(thrown)
}

export function isErrorKind(thrown: unknown, kind: ErrorKind): boolean {
  return asAppError(thrown).kind === kind
}

/** For a sentence that is already in the UI language. */
export function userFailure(text: string): AppFailure {
  return new AppFailure(appError('validation', text, { messageZh: text, messageJa: text }))
}
