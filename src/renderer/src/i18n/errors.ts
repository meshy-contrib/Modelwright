import type { AppError, Locale } from '@shared/common'
import { currentLocale, i18n } from './core'

export interface ErrorText {
  title: string
  message: string
  detail: string | null
}

function fixed(locale: Locale): (key: string) => string {
  const t = i18n.getFixedT(locale, 'common')
  return (key) => t(key)
}

function errorTitle(error: AppError, locale: Locale = currentLocale()): string {
  return fixed(locale)(`error.kind.${error.kind}.title`)
}

export function errorMessage(error: AppError, locale: Locale = currentLocale()): string {
  if (locale === 'zh-CN') {
    if (error.messageZh !== undefined && error.messageZh !== '') return error.messageZh
    return fixed(locale)(`error.kind.${error.kind}.message`)
  }
  if (locale === 'ja' && error.messageJa !== undefined && error.messageJa !== '') return error.messageJa
  return error.message !== '' ? error.message : fixed(locale)(`error.kind.${error.kind}.message`)
}

function errorDetail(error: AppError, locale: Locale = currentLocale()): string | null {
  const t = fixed(locale)
  const lines: string[] = []
  const p = error.provider
  if (p !== undefined) {
    lines.push(`${t('error.provider.provider')}: ${p.provider}`)
    if (p.code !== null) lines.push(`${t('error.provider.code')}: ${p.code}`)
    if (p.httpStatus !== null) lines.push(`${t('error.provider.httpStatus')}: ${p.httpStatus}`)
    if (p.requestId !== null) lines.push(`${t('error.provider.requestId')}: ${p.requestId}`)
    if (p.message !== null && p.message !== '') lines.push(`${t('error.provider.message')}: ${p.message}`)
  }
  // the English sentence, as in the log
  if (locale === 'zh-CN' && error.message !== '' && error.message !== error.messageZh) lines.push(error.message)
  return lines.length > 0 ? lines.join('\n') : null
}

export function describeError(error: AppError, locale: Locale = currentLocale()): ErrorText {
  return { title: errorTitle(error, locale), message: errorMessage(error, locale), detail: errorDetail(error, locale) }
}
