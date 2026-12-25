import type { LocalizedText } from '@shared/common'

export type PrepErrorCode =
  | 'cancelled'
  | 'unknown_handle'
  /** HEIC / HEIF, TIFF, PSD or unknown */
  | 'unsupported_format'
  | 'decode_failed'
  /** Over the 64 MB input cap. */
  | 'too_large'
  | 'invalid_argument'
  | 'matting_unavailable'
  | 'no_subject'
  | 'encode_failed'
  | 'worker_crashed'
  | 'internal'

export interface WireError {
  code: PrepErrorCode
  text: LocalizedText
  detail: string | null
}

export class PrepFailure extends Error {
  readonly code: PrepErrorCode
  readonly text: LocalizedText
  readonly detail: string | null

  constructor(code: PrepErrorCode, text: LocalizedText, detail: string | null = null) {
    super(text.en)
    this.name = 'PrepFailure'
    this.code = code
    this.text = text
    this.detail = detail
  }
}

export function cancelled(): PrepFailure {
  return new PrepFailure('cancelled', { zh: '已取消', en: 'Canceled', ja: 'キャンセル済み' })
}

export function unknownHandle(id: string): PrepFailure {
  return new PrepFailure('unknown_handle', { zh: '图片已失效，请重新加载', en: 'The image is no longer loaded. Load it again', ja: '画像が読み込まれていません。もう一度読み込んでください' }, id)
}

export function invalidArgument(detail: string): PrepFailure {
  return new PrepFailure('invalid_argument', { zh: '参数无效', en: 'Invalid argument', ja: 'パラメーターが無効です' }, detail)
}

export function toWireError(thrown: unknown): WireError {
  if (thrown instanceof PrepFailure) return { code: thrown.code, text: thrown.text, detail: thrown.detail }
  const detail = thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown)
  return { code: 'internal', text: { zh: '图片处理失败', en: 'Image processing failed', ja: '画像を処理できませんでした' }, detail }
}
