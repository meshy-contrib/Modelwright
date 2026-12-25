import type { AppError, ErrorKind, Locale } from '@shared/common'
import { currentLocale, describeError, translate } from '@/i18n'
import { toast } from '@/ui'
import { asAppError } from './errors'

/** Wrong input, an unsupported format or something missing: shown without the name of the error kind. */
export function isPlainMistake(error: AppError, locale: Locale = currentLocale()): boolean {
  if (error.kind !== 'validation' && !((error.kind === 'unsupported' || error.kind === 'not_found') && error.provider === undefined)) return false
  return locale !== 'ja' || (error.messageJa !== undefined && error.messageJa !== '')
}

export interface PresentErrorOptions {
  title?: string
  id?: string | number
  onRetry?: () => void
  /** Kinds without a toast, in addition to `cancelled`. */
  ignore?: readonly ErrorKind[]
}

export function presentError(thrown: unknown, options: PresentErrorOptions = {}): AppError {
  const error = asAppError(thrown)
  if (error.kind === 'cancelled' || options.ignore?.includes(error.kind)) return error
  const text = describeError(error)
  const mistake = isPlainMistake(error)
  const withKind = !mistake && options.title !== undefined && options.title !== text.title
  const separator = currentLocale() === 'en' ? ': ' : '：'
  const alone = mistake && options.title === undefined
  toast.error(alone ? text.message : (options.title ?? text.title), {
    id: options.id,
    description: alone ? undefined : withKind ? `${text.title}${separator}${text.message}` : text.message,
    duration: 8000,
    action:
      options.onRetry !== undefined && error.retryable
        ? { label: translate('common:action.retry'), onClick: options.onRetry }
        : undefined
  })
  return error
}
