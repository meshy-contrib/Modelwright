// One JSON value out of model text. Reasoning tags, code fences and trailing commas are removed; every balanced
// object / array is a candidate.

import { isRecord } from '@shared/common'

export type ExtractedJson = { ok: true; value: unknown } | { ok: false; reason: string }

const MAX_UNCLOSED_OPENERS = 64
const MAX_BLOCKS = 64

function tryParse(text: string): ExtractedJson {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (thrown) {
    return { ok: false, reason: thrown instanceof Error ? thrown.message : String(thrown) }
  }
}

/** Index of the bracket that closes the one at `start`, honouring strings and escapes; -1 = unclosed. */
function closingIndex(text: string, start: number): number {
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text.charAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') stack.push('}')
    else if (ch === '[') stack.push(']')
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return -1
      if (stack.length === 0) return i
    }
  }
  return -1
}

/** Top-level balanced `{…}` / `[…]` in order. After an unclosed opener the scan resumes right behind it. */
function balancedBlocks(text: string): string[] {
  const blocks: string[] = []
  let from = 0
  let misses = 0
  while (from < text.length && misses < MAX_UNCLOSED_OPENERS && blocks.length < MAX_BLOCKS) {
    const brace = text.indexOf('{', from)
    const bracket = text.indexOf('[', from)
    const start = brace < 0 ? bracket : bracket < 0 ? brace : Math.min(brace, bracket)
    if (start < 0) break
    const end = closingIndex(text, start)
    if (end < 0) {
      misses++
      from = start + 1
    } else {
      blocks.push(text.slice(start, end + 1))
      from = end + 1
    }
  }
  return blocks
}

function dropTrailingCommas(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === ',') {
      const rest = text.slice(i + 1)
      if (/^\s*[}\]]/.test(rest)) continue
    }
    out += ch
  }
  return out
}

/** Removes `<think>…</think>` (DeepSeek, Qwen). Unpaired tags stay. */
export function withoutThinkTags(text: string): string {
  let out = ''
  let from = 0
  let open = -1
  for (const tag of text.matchAll(/<(\/?)think>/gi)) {
    if (tag[1] === '') {
      if (open < 0) open = tag.index
    } else if (open >= 0) {
      out += text.slice(from, open)
      from = tag.index + tag[0].length
      open = -1
    }
  }
  return out + text.slice(from)
}

export function canonicalJson(value: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted)
    if (typeof v === 'object' && v !== null) {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(v as Record<string, unknown>).sort()) out[key] = sorted((v as Record<string, unknown>)[key])
      return out
    }
    return v
  }
  return JSON.stringify(sorted(value)) ?? 'undefined'
}

/** The whole answer when it is JSON, else every part of it that parses. `reason` tells why there is none. */
function jsonValuesIn(raw: string): { values: unknown[]; reason: string } {
  const text = withoutThinkTags(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).trim()
  if (text.length === 0) return { values: [], reason: 'The answer was empty' }
  const direct = tryParse(text)
  if (direct.ok) return { values: [direct.value], reason: '' }

  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text)
  const candidates = [fence?.[1]?.trim(), ...balancedBlocks(text)].filter((c): c is string => typeof c === 'string' && c.length > 0)
  const values = candidates.flatMap((candidate) => {
    const strict = tryParse(candidate)
    const result = strict.ok ? strict : tryParse(dropTrailingCommas(candidate))
    return result.ok ? [result.value] : []
  })
  return { values, reason: candidates.length === 0 ? 'No JSON object found in the answer' : direct.reason }
}

export function acceptedJsonValues(raw: string, accept: (value: unknown) => boolean): unknown[] {
  const accepted = jsonValuesIn(raw).values.filter((value) => accept(value))
  return [...new Map(accepted.map((value) => [canonicalJson(value), value])).values()]
}

/** Prose may contain braces too, so every candidate is tried. Without an `accept` match the last object wins. */
export function extractJson(raw: string, accept?: (value: unknown) => boolean): ExtractedJson {
  const { values, reason } = jsonValuesIn(raw)
  if (values.length === 0) return { ok: false, reason }
  const match = values.findIndex((value) => accept?.(value) === true)
  return { ok: true, value: match >= 0 ? values[match] : (values.filter(isRecord).at(-1) ?? values[0]) }
}
