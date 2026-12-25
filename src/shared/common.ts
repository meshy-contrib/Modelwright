/** ISO-8601 UTC, e.g. "2026-10-04T09:12:33.120Z". */
export type IsoDateTime = string

/** zh-CN is the source, en and ja are translated from it. */
export type Locale = 'zh-CN' | 'en' | 'ja'

export const LOCALES = ['zh-CN', 'en', 'ja'] as const satisfies readonly Locale[]

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** UI language for a system, browser or installer tag ("ja-JP", "zh-Hans-CN"); anything unknown is English. */
export function localeOfTag(tag: string | null | undefined): Locale {
  const lower = (tag ?? '').trim().toLowerCase()
  if (lower.startsWith('zh') || lower === '2052' || lower === '1028') return 'zh-CN'
  if (lower.startsWith('ja') || lower === '1041') return 'ja'
  return 'en'
}

export interface LocalizedText {
  zh: string
  en: string
  ja: string
}

/** Older records have no Japanese. */
export type StoredText = Omit<LocalizedText, 'ja'> & { ja?: string }

/** XYZ, metres unless stated. */
export type Vec3 = [number, number, number]

export function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n))
}

/** Quaternion XYZW. */
export type Quat = [number, number, number, number]

/** Pixel rectangle, origin top-left. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Axis-aligned bounding box in metres, glTF space (+Y up, +Z forward). */
export interface Bounds3 {
  min: Vec3
  max: Vec3
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export type JsonObject = { [key: string]: JsonValue }

/** Objects merge key by key, arrays and scalars are replaced whole. */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

// ids

/** asset, version, job, image, delivery, batch, parts plan, folder */
const ID_PREFIXES = ['ast', 'ver', 'job', 'img', 'dlv', 'bat', 'pln', 'fld'] as const

export type IdPrefix = (typeof ID_PREFIXES)[number]

/** `<prefix>_<20 base32 chars>`. The first 9 encode the creation time in ms, so ids sort by creation. */
export type Id<P extends IdPrefix> = `${P}_${string}`

export type AssetId = Id<'ast'>
export type VersionId = Id<'ver'>
export type JobId = Id<'job'>
export type ImageId = Id<'img'>
export type DeliveryId = Id<'dlv'>
export type BatchId = Id<'bat'>
export type PlanId = Id<'pln'>
export type FolderId = Id<'fld'>

export interface IdGenerator {
  next<P extends IdPrefix>(prefix: P): Id<P>
}

// Crockford base32, lowercase (no i, l, o, u).
const B32 = '0123456789abcdefghjkmnpqrstvwxyz'
const ID_BODY_LENGTH = 20
const ID_TIME_CHARS = 9 // 45 bits of milliseconds, good until the year 3084
const ID_RE = /^(ast|ver|job|img|dlv|bat|pln|fld)_[0-9a-hjkmnp-tv-z]{20}$/

function randomBytes(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

export function newId<P extends IdPrefix>(
  prefix: P,
  nowMs: number = Date.now(),
  random: (n: number) => Uint8Array = randomBytes
): Id<P> {
  let t = Math.max(0, Math.floor(nowMs))
  let time = ''
  for (let i = 0; i < ID_TIME_CHARS; i++) {
    time = B32.charAt(t % 32) + time
    t = Math.floor(t / 32)
  }
  const bytes = random(ID_BODY_LENGTH - ID_TIME_CHARS)
  let rand = ''
  for (let i = 0; i < ID_BODY_LENGTH - ID_TIME_CHARS; i++) rand += B32.charAt((bytes[i] ?? 0) & 31)
  return `${prefix}_${time}${rand}` as Id<P>
}

export const defaultIdGenerator: IdGenerator = { next: (prefix) => newId(prefix) }

export function isId<P extends IdPrefix>(prefix: P, value: unknown): value is Id<P> {
  return typeof value === 'string' && value.startsWith(prefix + '_') && ID_RE.test(value)
}

/** Last six characters (random part), used in engine folder names. */
export function shortId(id: Id<IdPrefix>): string {
  return id.slice(-6)
}

// errors

/**
 * rate_limited: request rate (Tripo 1007, plain 429), pauses all submissions to the provider.
 * concurrency_limited: the provider's task pool is full (Tripo 2000, Meshy NoMoreConcurrentTasks).
 * submit_indeterminate: a billed creation request may or may not have been accepted.
 */
export type ErrorKind =
  | 'auth'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'concurrency_limited'
  | 'invalid_input'
  | 'content_policy'
  | 'not_found'
  | 'expired'
  | 'provider'
  | 'network'
  | 'timeout'
  | 'submit_indeterminate'
  | 'validation'
  | 'io'
  | 'cancelled'
  | 'internal'
  | 'unsupported'

const ERROR_KINDS = [
  'auth',
  'insufficient_credits',
  'rate_limited',
  'concurrency_limited',
  'invalid_input',
  'content_policy',
  'not_found',
  'expired',
  'provider',
  'network',
  'timeout',
  'submit_indeterminate',
  'validation',
  'io',
  'cancelled',
  'internal',
  'unsupported'
] as const satisfies readonly ErrorKind[]

export interface ProviderErrorInfo {
  provider: string
  /** As received: Tripo 2010, Tencent "AuthFailure.SignatureExpire", Meshy task_error.code. */
  code: string | null
  httpStatus: number | null
  requestId: string | null
  message: string | null
}

export interface AppError {
  kind: ErrorKind
  message: string
  messageZh?: string
  messageJa?: string
  retryable: boolean
  retryAfterMs?: number
  provider?: ProviderErrorInfo
  details?: JsonValue
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

const DEFAULT_RETRYABLE: Record<ErrorKind, boolean> = {
  auth: false,
  insufficient_credits: false,
  rate_limited: true,
  concurrency_limited: true,
  invalid_input: false,
  content_policy: false,
  not_found: false,
  expired: false,
  provider: true,
  network: true,
  timeout: true,
  submit_indeterminate: false,
  validation: false,
  io: false,
  cancelled: false,
  internal: false,
  unsupported: false
}

export function appError(kind: ErrorKind, message: string, extra: Partial<Omit<AppError, 'kind' | 'message'>> = {}): AppError {
  return { kind, message, retryable: DEFAULT_RETRYABLE[kind], ...extra }
}

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false
  const v = value as { kind?: unknown; message?: unknown; retryable?: unknown }
  return (
    typeof v.kind === 'string' &&
    (ERROR_KINDS as readonly string[]).includes(v.kind) &&
    typeof v.message === 'string' &&
    typeof v.retryable === 'boolean'
  )
}

export class AppFailure extends Error {
  readonly error: AppError
  constructor(error: AppError, options?: { cause?: unknown }) {
    super(error.message, options)
    this.name = 'AppFailure'
    this.error = error
  }
}

export function failure(
  kind: ErrorKind,
  message: string,
  messageZh: string,
  messageJa: string,
  extra: Partial<Omit<AppError, 'kind' | 'message'>> = {}
): AppFailure {
  return new AppFailure(appError(kind, message, { messageZh, messageJa, ...extra }))
}

/** `error.details` when it is an object, else an empty one. */
export function detailsOf(error: AppError): JsonObject {
  const details = error.details
  return typeof details === 'object' && details !== null && !Array.isArray(details) ? details : {}
}

export function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

/** AbortError becomes `cancelled`, unknown values `internal`. */
export function toAppError(thrown: unknown): AppError {
  if (thrown instanceof AppFailure) return thrown.error
  if (isAppError(thrown)) return thrown
  if (thrown instanceof Error) {
    if (thrown.name === 'AbortError') return appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' })
    return appError('internal', thrown.message || thrown.name)
  }
  return appError('internal', String(thrown))
}

export function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown)
}

/** The value at the path of a zod issue. */
export function valueAt(root: unknown, path: ReadonlyArray<PropertyKey>): unknown {
  let node = root
  for (const key of path) {
    if (typeof node !== 'object' || node === null) return undefined
    node = (node as Record<PropertyKey, unknown>)[key]
  }
  return node
}

/** The code of a file system error ("ENOENT"), else null. */
export function errnoCode(thrown: unknown): string | null {
  if (typeof thrown !== 'object' || thrown === null) return null
  const code = (thrown as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// injected utilities (types only)

/** Implementations redact Authorization, x-api-key and signed query strings. */
export interface Logger {
  debug(message: string, data?: unknown): void
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
  child(scope: string): Logger
}

export interface Clock {
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function pickText(text: StoredText, locale: Locale): string {
  if (locale === 'zh-CN') return text.zh
  if (locale === 'ja') return text.ja ?? text.en
  return text.en
}

/** A label without its note in brackets: `Meshy 7.1（最高细节）` -> `Meshy 7.1`. */
export function shortLabel(label: LocalizedText): LocalizedText {
  return { zh: label.zh.replace(/（.*/, ''), en: label.en.replace(/ \(.*/, ''), ja: label.ja.replace(/（.*/, '') }
}

export function errorText(error: AppError): LocalizedText {
  return { zh: error.messageZh ?? error.message, en: error.message, ja: error.messageJa ?? error.message }
}

export function text(zh: string, en: string, ja: string): LocalizedText {
  return { zh, en, ja }
}

export function sameText(text: string): LocalizedText {
  return { zh: text, en: text, ja: text }
}

/** ASCII PascalCase names for engine files; Chinese becomes pinyin (木桶 -> MuTong). */
export { suggestSlug, toSlug } from './naming'
