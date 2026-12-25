import { AppFailure, appError } from '@shared/common'
import type { AppError, ErrorKind } from '@shared/common'
import type { PrepErrorCode, WireError } from '@/workers/image/errors'

const KIND: Record<PrepErrorCode, ErrorKind> = {
  cancelled: 'cancelled',
  unknown_handle: 'validation',
  unsupported_format: 'unsupported',
  decode_failed: 'validation',
  too_large: 'validation',
  invalid_argument: 'validation',
  matting_unavailable: 'internal',
  no_subject: 'validation',
  encode_failed: 'validation',
  worker_crashed: 'internal',
  internal: 'internal'
}

const RETRYABLE: readonly PrepErrorCode[] = ['matting_unavailable', 'worker_crashed']

export class PrepError extends AppFailure {
  readonly code: PrepErrorCode

  constructor(wire: WireError) {
    super(
      appError(KIND[wire.code], wire.text.en, {
        messageZh: wire.text.zh,
        messageJa: wire.text.ja,
        retryable: RETRYABLE.includes(wire.code),
        details: { source: 'imageprep', code: wire.code, detail: wire.detail }
      })
    )
    this.name = 'PrepError'
    this.code = wire.code
  }
}

export function isPrepError(thrown: unknown, code?: PrepErrorCode): thrown is PrepError {
  return thrown instanceof PrepError && (code === undefined || thrown.code === code)
}

/** For a picture that was not taken in: the advice of `no_subject` is about the editor, which cannot open it. */
export function noSubjectError(): AppError {
  return appError('validation', 'No subject was found. Use another picture.', { messageZh: '未识别到主体，请更换图片。', messageJa: '被写体が見つかりません。別の画像を使ってください。' })
}

export function cancelledError(): PrepError {
  return new PrepError({ code: 'cancelled', text: { zh: '已取消', en: 'Canceled', ja: 'キャンセルしました' }, detail: null })
}

export function crashedError(detail: string): PrepError {
  return new PrepError({ code: 'worker_crashed', text: { zh: '图片处理进程异常退出，请重试', en: 'Image processing stopped unexpectedly. Try again', ja: '画像処理プロセスが予期せず終了しました。もう一度お試しください' }, detail })
}
