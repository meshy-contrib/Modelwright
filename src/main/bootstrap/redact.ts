import { scrubSecrets } from '../secrets/scrub'

const REDACTED = '[redacted]'

/** Compared lower-case, without `-` and `_`. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'xapikey',
  'apikey',
  'xgoogapikey',
  'secret',
  'secretid',
  'secretkey',
  'clientsecret',
  'password',
  'passwd',
  'token',
  'accesstoken',
  'refreshtoken',
  'xtctoken'
])

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[-_]/g, '')

// order matters: header pairs, bare tokens, URL queries
const TEXT_RULES: ReadonlyArray<[RegExp, string]> = [
  // `Authorization: Bearer abc`, `"x-api-key": "abc"`, `api_key=abc`
  [
    /\b(proxy-authorization|authorization|x-api-key|x-goog-api-key|api[-_]?key|secret[-_]?(?:id|key)|password|access[-_]?token)(["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic|TC3-HMAC-SHA256)\s+)?[^\s"',;&}]+/gi,
    `$1$2${REDACTED}`
  ],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${REDACTED}`],
  // Tripo `tsk_`, Meshy `msy_`, OpenAI-style `sk-`, Tencent SecretId `AKID`, Google `AIza`
  [/\b(tsk_|msy_|sk-|AKID|AIza)[A-Za-z0-9_-]{8,}/g, `$1${REDACTED}`],
  // a URL keeps scheme, host and path
  [/\b((?:https?|wss?):\/\/)[^\s"'<>/@]*@/gi, '$1'],
  [/\b((?:https?|wss?):\/\/[^\s"'<>?#]+)\?[^\s"'<>#]*/gi, `$1?${REDACTED}`]
]

export function redactText(text: string): string {
  let out = scrubSecrets(text)
  for (const [pattern, replacement] of TEXT_RULES) out = out.replace(pattern, replacement)
  return out
}

const MAX_DEPTH = 6
const MAX_ITEMS = 50
const MAX_STRING = 4000

export function redact(value: unknown): unknown {
  return walk(value, 0, new WeakSet<object>())
}

function walk(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    const text = redactText(value)
    return text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}… (+${text.length - MAX_STRING} chars)` : text
  }
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'function') return '[function]'
  if (typeof value === 'symbol') return value.toString()
  if (typeof value !== 'object' || value === null) return value
  if (value instanceof Error) {
    const out: Record<string, unknown> = { name: value.name, message: redactText(value.message) }
    if (value.stack) out['stack'] = redactText(value.stack)
    const code = (value as { code?: unknown }).code
    if (typeof code === 'string' || typeof code === 'number') out['code'] = code
    return out
  }
  if (ArrayBuffer.isView(value)) return `[${value.byteLength} bytes]`
  if (value instanceof ArrayBuffer) return `[${value.byteLength} bytes]`
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
  if (seen.has(value)) return '[circular]'
  if (depth >= MAX_DEPTH) return '[…]'
  seen.add(value)
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item) => walk(item, depth + 1, seen))
    if (value.length > MAX_ITEMS) items.push(`… (+${value.length - MAX_ITEMS} items)`)
    return items
  }
  if (value instanceof Map) return walk(Object.fromEntries([...value.entries()].map(([k, v]) => [String(k), v])), depth, seen)
  if (value instanceof Set) return walk([...value.values()], depth, seen)
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [key, child] of Object.entries(value)) {
    if (count++ >= MAX_ITEMS) {
      out['…'] = `(+${Object.keys(value).length - MAX_ITEMS} keys)`
      break
    }
    out[key] = SECRET_KEYS.has(normalizeKey(key)) && child !== null && child !== undefined ? REDACTED : walk(child, depth + 1, seen)
  }
  return out
}
