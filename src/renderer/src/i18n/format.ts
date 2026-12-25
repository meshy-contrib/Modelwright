import { useMemo } from 'react'
import type { IsoDateTime, Locale, Vec3 } from '@shared/common'
import type { CostEstimate, CostUnit } from '@shared/domain/provider'
import { i18n, useLocale } from './core'

const numberFormats = new Map<string, Intl.NumberFormat>()

function numberFormat(locale: Locale, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let format = numberFormats.get(key)
  if (format === undefined) {
    format = new Intl.NumberFormat(locale, options)
    numberFormats.set(key, format)
  }
  return format
}

function word(locale: Locale, key: string, values?: Record<string, string | number>): string {
  return i18n.getFixedT(locale, 'common')(`format.${key}`, values ?? {})
}

export function formatNumber(value: number, locale: Locale, maximumFractionDigits?: number): string {
  if (!Number.isFinite(value)) return '—'
  const digits = maximumFractionDigits ?? (Number.isInteger(value) ? 0 : 2)
  return numberFormat(locale, { maximumFractionDigits: digits }).format(value)
}

/** `25K` / `2.5万`, written out below ten thousand (`2,132`). */
function formatCompact(value: number, locale: Locale): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) < 10_000) return formatNumber(value, locale, 0)
  return numberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

function formatPercent(value: number, locale: Locale, approximate = false): string {
  if (!Number.isFinite(value)) return '—'
  const text = numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(value / 100)
  return approximate ? word(locale, 'approx', { value: text }) : text
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** `293992` -> `287 KB`, binary multiples as in Explorer. */
function formatBytes(bytes: number, locale: Locale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit++
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${numberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${BYTE_UNITS[unit] ?? 'B'}`
}

/**
 * Whole seconds, rounded down.
 *   `text`   `45 秒` · `1 分 20 秒` · `2 小时 5 分`   /   `45s` · `1m 20s` · `2h 5m`
 *   `clock`  `0:45` · `1:20` · `2:05:00`
 */
function formatDuration(ms: number, locale: Locale, style: 'text' | 'clock' = 'text'): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (style === 'clock') {
    const ss = String(s).padStart(2, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
  }
  if (h > 0) return word(locale, m > 0 ? 'duration.hm' : 'duration.h', { h, m })
  if (m > 0) return word(locale, s > 0 ? 'duration.ms' : 'duration.m', { m, s })
  return word(locale, 'duration.s', { s })
}

/** A bare `¥` reads as yen in Japanese: zh `¥1.20`, en `CN¥1.20`, ja `CNY 1.20`. */
function moneyFormat(locale: Locale, unit: 'CNY' | 'USD'): Intl.NumberFormat {
  const currencyDisplay = unit === 'CNY' && locale === 'ja' ? 'code' : unit === 'CNY' && locale === 'en' ? 'symbol' : 'narrowSymbol'
  return numberFormat(locale, { style: 'currency', currency: unit, currencyDisplay, maximumFractionDigits: 2 })
}

function formatCredits(amount: number, locale: Locale, unit: CostUnit = 'credits'): string {
  if (!Number.isFinite(amount)) return '—'
  if (unit === 'CNY' || unit === 'USD') return moneyFormat(locale, unit).format(amount)
  return word(locale, amount === 1 ? 'creditsOne' : 'credits', { amount: formatNumber(amount, locale, Number.isInteger(amount) ? 0 : 1) })
}

function formatCostEstimate(cost: CostEstimate, locale: Locale): string {
  if (cost.basis === 'unknown') return '—'
  if (cost.max > cost.min) {
    if (cost.unit === 'CNY' || cost.unit === 'USD') return `≈ ${moneyFormat(locale, cost.unit).formatRange(cost.min, cost.max)}`
    const low = formatNumber(cost.min, locale, Number.isInteger(cost.min) ? 0 : 1)
    return `≈ ${low}–${formatCredits(cost.max, locale, cost.unit)}`
  }
  return `≈ ${formatCredits(cost.amount, locale, cost.unit)}`
}

function formatMeters(meters: number, locale: Locale): string {
  if (!Number.isFinite(meters)) return '—'
  const abs = Math.abs(meters)
  if (abs >= 1) return `${formatNumber(meters, locale, 2)} m`
  if (abs >= 0.01) return `${formatNumber(meters * 100, locale, 1)} cm`
  return `${formatNumber(meters * 1000, locale, 1)} mm`
}

function formatDimensions(size: Vec3, locale: Locale): string {
  const format = numberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${size.map((v) => format.format(v)).join(' × ')} m`
}

export function formatDateTime(iso: IsoDateTime): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `刚刚` · `5 分钟前` · `3 小时前` · `2 天前`, then the date. */
function formatRelativeTime(iso: IsoDateTime, locale: Locale, nowMs: number = Date.now()): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '—'
  const seconds = Math.max(0, Math.round((nowMs - then) / 1000))
  if (seconds < 60) return word(locale, 'ago.now')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return word(locale, 'ago.minutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return word(locale, 'ago.hours', { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 7) return word(locale, 'ago.days', { count: days })
  return formatDateTime(iso).slice(0, 10)
}

/** `甲、乙` / `A, B` */
function joinList(items: readonly string[], locale: Locale): string {
  return items.join(locale === 'en' ? ', ' : '、')
}

/** `甲；乙` / `A; B` */
function joinClauses(items: readonly string[], locale: Locale): string {
  return items.join(locale === 'en' ? '; ' : '；')
}

export interface Formatters {
  locale: Locale
  list: (items: readonly string[]) => string
  clauses: (items: readonly string[]) => string
  number: (value: number, maximumFractionDigits?: number) => string
  compact: (value: number) => string
  percent: (value: number, approximate?: boolean) => string
  bytes: (bytes: number) => string
  duration: (ms: number, style?: 'text' | 'clock') => string
  credits: (amount: number, unit?: CostUnit) => string
  costEstimate: (cost: CostEstimate) => string
  meters: (meters: number) => string
  dimensions: (size: Vec3) => string
  dateTime: (iso: IsoDateTime) => string
  relativeTime: (iso: IsoDateTime, nowMs?: number) => string
}

function formattersFor(locale: Locale): Formatters {
  return {
    locale,
    list: (items) => joinList(items, locale),
    clauses: (items) => joinClauses(items, locale),
    number: (value, digits) => formatNumber(value, locale, digits),
    compact: (value) => formatCompact(value, locale),
    percent: (value, approximate) => formatPercent(value, locale, approximate),
    bytes: (bytes) => formatBytes(bytes, locale),
    duration: (ms, style) => formatDuration(ms, locale, style),
    credits: (amount, unit) => formatCredits(amount, locale, unit),
    costEstimate: (cost) => formatCostEstimate(cost, locale),
    meters: (meters) => formatMeters(meters, locale),
    dimensions: (size) => formatDimensions(size, locale),
    dateTime: formatDateTime,
    relativeTime: (iso, nowMs) => formatRelativeTime(iso, locale, nowMs)
  }
}

export function useFormat(): Formatters {
  const locale = useLocale()
  return useMemo(() => formattersFor(locale), [locale])
}
