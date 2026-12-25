import { AppFailure, appError, errnoCode, messageOf, toAppError } from '@shared/common'
import type { AppError, ErrorKind, JsonObject } from '@shared/common'

export function fail(kind: ErrorKind, message: string, messageZh: string, messageJa: string, details?: JsonObject): AppFailure {
  return new AppFailure(appError(kind, message, { messageZh, messageJa, ...(details === undefined ? {} : { details }) }))
}

export function toWorkerError(thrown: unknown): AppError {
  if (thrown instanceof AppFailure) return thrown.error
  const code = errnoCode(thrown)
  // not Node's own ERR_… codes
  if (code !== null && /^E[A-Z]+$/.test(code)) {
    return appError('io', messageOf(thrown), { messageZh: `文件读写失败（${code}）`, messageJa: `ファイルの読み書きに失敗しました（${code}）`, details: { code } })
  }
  const error = toAppError(thrown)
  return error.kind === 'internal' && error.messageZh === undefined ? { ...error, message: `Local mesh processing failed. The model may contain data that is not recognized (${error.message})`, messageZh: '本地网格处理出错，该模型可能包含无法识别的数据', messageJa: 'ローカルのメッシュ処理でエラーが発生しました。モデルに認識できないデータが含まれている可能性があります' } : error
}
