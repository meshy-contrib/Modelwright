// Masks secret values. Providers echo keys in errors ("Incorrect API key provided: sk-…"). API keys are replaced
// everywhere, the proxy password and keys below DATA_MIN_LENGTH ("ollama") in error texts and log lines.

import { AppFailure } from '@shared/common'
import type { AppError } from '@shared/common'

const MIN_LENGTH = 6
const DATA_MIN_LENGTH = 16
const MASK = '••••'

const known = new Map<string, string>()
/** Replaced in error texts and log lines, data keeps them. */
const textOnly = new Map<string, string>()

function maskOf(value: string): string {
  const shown = Math.min(4, Math.floor(value.length / 4))
  return shown > 0 ? `${MASK}${value.slice(-shown)}` : MASK
}

export function rememberSecret(value: string, where: 'everywhere' | 'text' = 'everywhere'): void {
  if (value.length < MIN_LENGTH) return
  const table = where === 'text' || value.length < DATA_MIN_LENGTH ? textOnly : known
  const mask = maskOf(value)
  table.set(value, mask)
  try {
    const encoded = encodeURIComponent(value)
    if (encoded !== value) table.set(encoded, mask)
  } catch {
    // a lone surrogate cannot be URL-encoded
  }
}

export function forgetSecrets(): void {
  known.clear()
  textOnly.clear()
}

function replaceIn(text: string, table: ReadonlyMap<string, string>): string {
  let out = text
  for (const [value, mask] of table) {
    if (out.includes(value)) out = out.split(value).join(mask)
  }
  return out
}

export function scrubSecrets(text: string): string {
  if ((known.size === 0 && textOnly.size === 0) || text.length < MIN_LENGTH) return text
  return replaceIn(replaceIn(text, known), textOnly)
}

function scrubData(text: string): string {
  if (known.size === 0 || text.length < MIN_LENGTH) return text
  return replaceIn(text, known)
}

const MAX_DEPTH = 24

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function walk(value: unknown, depth: number, scrub: (text: string) => string): unknown {
  if (typeof value === 'string') return scrub(value)
  if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) return value
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i]
      const next = walk(item, depth + 1, scrub)
      if (next !== item) {
        copy ??= value.slice()
        copy[i] = next
      }
    }
    return copy ?? value
  }
  if (!isPlainObject(value)) return value
  let copy: Record<string, unknown> | null = null
  for (const key of Object.keys(value)) {
    const item = value[key]
    const next = walk(item, depth + 1, scrub)
    if (next !== item) {
      copy ??= { ...value }
      copy[key] = next
    }
  }
  return copy ?? value
}

/** Copy-on-write: a value without secrets comes back as the same reference. */
export function scrubSecretsDeep<T>(value: T): T {
  if (known.size === 0) return value
  return walk(value, 0, scrubData) as T
}

export function scrubAppError(error: AppError): AppError {
  if (known.size === 0 && textOnly.size === 0) return error
  return walk(error, 0, scrubSecrets) as AppError
}

/** Edits in place where possible (class, stack and cause stay) and returns it. */
export function scrubThrown(thrown: unknown): unknown {
  if (known.size === 0 && textOnly.size === 0) return thrown
  if (thrown instanceof AppFailure) {
    const clean = scrubAppError(thrown.error)
    if (clean !== thrown.error) {
      ;(thrown as { error: AppError }).error = clean
      thrown.message = clean.message
    }
    return thrown
  }
  if (thrown instanceof Error) {
    const message = scrubSecrets(thrown.message)
    if (message !== thrown.message) thrown.message = message
    return thrown
  }
  if (typeof thrown === 'string') return scrubSecrets(thrown)
  return thrown
}

export function scrubbing<T extends object>(target: T): T {
  const wrapped = new Map<PropertyKey, unknown>()
  return new Proxy(target, {
    get(obj, key, receiver) {
      const value: unknown = Reflect.get(obj, key, receiver)
      if (typeof value !== 'function') return value
      let fn = wrapped.get(key)
      if (fn === undefined) {
        const original = value as (...args: unknown[]) => unknown
        fn = (...args: unknown[]): unknown => {
          let result: unknown
          try {
            result = original.apply(obj, args)
          } catch (thrown) {
            throw scrubThrown(thrown)
          }
          if (result instanceof Promise) {
            return result.then(
              (resolved: unknown) => scrubSecretsDeep(resolved),
              (thrown: unknown) => {
                throw scrubThrown(thrown)
              }
            )
          }
          return scrubSecretsDeep(result)
        }
        wrapped.set(key, fn)
      }
      return fn
    }
  })
}
