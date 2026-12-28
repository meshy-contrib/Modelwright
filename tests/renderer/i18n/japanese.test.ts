import { describe, expect, it } from 'vitest'
import { localeOfTag } from '@shared/common'
import { LOCALES, LOCALE_NAMES, i18n, pickText } from '@/i18n'
import type { MessageTree } from '@/i18n'

const messages = (locale: string): Record<string, MessageTree> => i18n.getDataByLanguage(locale) as Record<string, MessageTree>
const namespaces = Object.keys(messages('zh-CN'))

function messageKeys(tree: MessageTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [prefix + key] : messageKeys(value, `${prefix}${key}.`)))
}

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g
const holes = (text: string): string => [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ''))].sort().join(',')

function at(tree: MessageTree, key: string): string {
  let node: string | MessageTree | undefined = tree
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined
  return typeof node === 'string' ? node : ''
}

describe('Japanese', () => {
  it('is one of the three interface languages', () => {
    expect([...LOCALES]).toEqual(['zh-CN', 'en', 'ja'])
    expect(LOCALE_NAMES.ja).toBe('日本語')
  })

  it('registers every namespace with every text', () => {
    expect(Object.keys(messages('ja')).sort()).toEqual([...namespaces].sort())
    for (const namespace of namespaces) {
      expect(messageKeys(messages('ja')[namespace]!).sort(), namespace).toEqual(messageKeys(messages('zh-CN')[namespace]!).sort())
    }
  })

  it('uses the placeholders of the Chinese or English text', () => {
    const off: string[] = []
    for (const namespace of namespaces) {
      for (const key of messageKeys(messages('zh-CN')[namespace]!)) {
        const [zh, en, ja] = ['zh-CN', 'en', 'ja'].map((locale) => holes(at(messages(locale)[namespace]!, key)))
        // a sentence may leave a placeholder out
        const [inZh, inEn] = [zh!.split(','), en!.split(',')]
        const misspelt = inZh.some((name) => !inEn.includes(name)) && inEn.some((name) => name !== '' && !inZh.includes(name))
        if (misspelt || (ja !== zh && ja !== en)) off.push(`${namespace}:${key}`)
      }
    }
    expect(off).toEqual([])
  })

  it('has its own texts in every namespace', () => {
    const t = i18n.getFixedT('ja', 'common')
    expect(t('nav.home')).toBe('ホーム')
    expect(t('action.cancel')).toBe('キャンセル')
    expect(t('nav.settings')).toBe('設定')
    for (const namespace of namespaces) {
      const ja = messages('ja')[namespace]!
      const keys = messageKeys(ja)
      for (const locale of ['zh-CN', 'en'] as const) {
        const same = keys.filter((key) => at(ja, key) === at(messages(locale)[namespace]!, key)).length
        expect(same / keys.length, `${namespace}: ${same} of ${keys.length} texts equal those in ${locale}`).toBeLessThan(0.15)
      }
    }
  })

  it('falls back to English for a label without Japanese', () => {
    expect(pickText({ zh: '木桶', en: 'Barrel', ja: '樽' }, 'ja')).toBe('樽')
    expect(pickText({ zh: '木桶', en: 'Barrel' }, 'ja')).toBe('Barrel')
    expect(pickText({ zh: '木桶', en: 'Barrel', ja: '樽' }, 'zh-CN')).toBe('木桶')
    expect(pickText({ zh: '木桶', en: 'Barrel', ja: '樽' }, 'en')).toBe('Barrel')
  })

  it('maps language tags to an interface language', () => {
    expect(localeOfTag('ja-JP')).toBe('ja')
    expect(localeOfTag('ja')).toBe('ja')
    expect(localeOfTag('1041')).toBe('ja')
    expect(localeOfTag('zh-Hans-CN')).toBe('zh-CN')
    expect(localeOfTag('zh-TW')).toBe('zh-CN')
    expect(localeOfTag('2052')).toBe('zh-CN')
    expect(localeOfTag('en-GB')).toBe('en')
    expect(localeOfTag('1033')).toBe('en')
    expect(localeOfTag('de-DE')).toBe('en')
    expect(localeOfTag('')).toBe('en')
    expect(localeOfTag(null)).toBe('en')
  })
})
