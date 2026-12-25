import type { JsonValue, LocalizedText } from '@shared/common'
import type { ParamIssue } from '@shared/domain/provider'

export class IssueLog {
  readonly issues: ParamIssue[] = []

  fixed(code: string, path: string, severity: ParamIssue['severity'], from: JsonValue, to: JsonValue, message: LocalizedText): void {
    this.issues.push({ code, severity, path, message, fix: { from, to } })
  }

  note(code: string, path: string, severity: ParamIssue['severity'], message: LocalizedText): void {
    this.issues.push({ code, severity, path, message, fix: null })
  }

  get ok(): boolean {
    return !this.issues.some((i) => i.severity === 'block')
  }
}

/** Unicode code points, which is how the providers count characters. */
export function charCount(value: string): number {
  let n = 0
  for (const _ of value) n++
  return n
}

export function truncateChars(value: string, max: number): string {
  const points = Array.from(value)
  if (points.length <= max) return value
  return points.slice(0, max).join('').trimEnd()
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values))
}
