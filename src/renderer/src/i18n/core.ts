// Texts live in `common.ts` and in each feature's `i18n.ts` (`zh`, `en`, `ja`); the folder is the namespace.
// zh is the source language. All three have the same keys, so plurals use `_one` / `_other` in each.

import i18next from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import { LOCALES as ALL_LOCALES, localeOfTag, pickText as pickLocalized } from '@shared/common'
import type { Locale, StoredText } from '@shared/common'
import * as common from './common'

export interface MessageTree {
  [key: string]: string | MessageTree
}

interface FeatureMessages {
  zh: MessageTree
  en: MessageTree
  ja: MessageTree
}

export const LOCALES = ALL_LOCALES
const SOURCE_LOCALE: Locale = 'zh-CN'

export const LOCALE_NAMES: Record<Locale, string> = { 'zh-CN': '简体中文', en: 'English', ja: '日本語' }

const missingKeys = new Set<string>()

function initialLocale(): Locale {
  return typeof navigator === 'undefined' ? 'zh-CN' : localeOfTag(navigator.language)
}

export const i18n = i18next.createInstance()

void i18n.use(initReactI18next).init({
  resources: {},
  lng: initialLocale(),
  fallbackLng: { ja: ['en', SOURCE_LOCALE], default: [SOURCE_LOCALE] },
  supportedLngs: [...LOCALES],
  ns: [],
  defaultNS: 'common',
  fallbackNS: 'common',
  initAsync: false,
  returnNull: false,
  interpolation: { escapeValue: false }, // React escapes
  saveMissing: true,
  missingKeyHandler: (_lngs, ns, key) => {
    const id = `${ns}:${key}`
    if (missingKeys.has(id)) return
    missingKeys.add(id)
    console.warn(`[i18n] missing key ${id}`)
  },
  react: { useSuspense: false }
})

function registerMessages(namespace: string, messages: FeatureMessages): void {
  i18n.addResourceBundle('zh-CN', namespace, messages.zh)
  i18n.addResourceBundle('en', namespace, messages.en)
  i18n.addResourceBundle('ja', namespace, messages.ja)
}

registerMessages('common', common)

const featureModules = import.meta.glob<FeatureMessages>(['../features/*/i18n.ts', '../features/*/*/i18n.ts'], { eager: true })
for (const [file, messages] of Object.entries(featureModules)) registerMessages(file.split('/').at(-2)!, messages)

function toLocale(language: string | undefined): Locale {
  return language === 'en' ? 'en' : language === 'ja' ? 'ja' : 'zh-CN'
}

export function currentLocale(): Locale {
  return toLocale(i18n.language)
}

export function setLanguage(locale: Locale): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale
  if (currentLocale() !== locale) void i18n.changeLanguage(locale)
}

/** '' for nullish text. Inside components use `useText()`, which re-renders on a language switch. */
export function pickText(text: StoredText | null | undefined, locale: Locale = currentLocale()): string {
  if (text === null || text === undefined) return ''
  return pickLocalized(text, locale)
}

export function useLocale(): Locale {
  const { i18n: instance } = useTranslation()
  return toLocale(instance.language)
}

export function useText(): (text: StoredText | null | undefined) => string {
  const locale = useLocale()
  return (text) => pickText(text, locale)
}

export function translate(key: string, options?: Record<string, unknown>): string {
  return i18n.t(key, options ?? {})
}

export { useTranslation, Trans } from 'react-i18next'
