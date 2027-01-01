// Looks in the account's task list for the task an unanswered creation may have made.
// `submittedAt` is on this PC's clock, `created_at` on Meshy's; the `Date` header gives the offset.

import type { MeshyTask } from './schema'

const NEAR_BEFORE_MS = 2 * 60_000
/** A creation POST can take 10 minutes; Meshy stamps `created_at` on receipt. */
const NEAR_AFTER_MS = 15 * 60_000
const WIDE_MS = 24 * 3600_000
/** A new task takes a while to show up in the list. */
const SETTLED_MS = 10 * 60_000
export const MAX_CANDIDATES = 20

export interface ReconcileEcho {
  field: 'prompt' | 'texture_prompt'
  value: string
}

export function taskInput(task: MeshyTask, field: string): string | null {
  const legacy = field === 'texture_prompt' ? 'text_style_prompt' : field
  const value = task.input?.[field] ?? task.input?.[legacy] ?? task[field] ?? task[legacy]
  return typeof value === 'string' ? value : null
}

export interface ReconcileEvidence {
  tasks: readonly MeshyTask[]
  /** The list was read back to `reconcileHorizon` without gaps. */
  covered: boolean
  /** This PC's clock. */
  submittedMs: number
  localNowMs: number
  /** `Date` header of the list answer, null = unreadable. */
  serverNowMs: number | null
  excluded: ReadonlySet<string>
  wantedStage: 'preview' | 'refine' | null
  echo: ReconcileEcho | null
  /** Row that names the task this submission builds on. */
  grounds?: (task: MeshyTask) => boolean
}

export type ReconcileVerdict =
  | { result: 'ambiguous'; tasks: MeshyTask[] }
  | { result: 'not_created' }

/** Submission time on Meshy's clock. */
function reconcileAnchor(submittedMs: number, localNowMs: number, serverNowMs: number | null): number {
  return serverNowMs === null ? submittedMs : submittedMs + (serverNowMs - localNowMs)
}

export function reconcileHorizon(submittedMs: number, localNowMs: number, serverNowMs: number | null): number {
  return Math.min(submittedMs, reconcileAnchor(submittedMs, localNowMs, serverNowMs)) - WIDE_MS
}

export function serverTimeOf(headers: Headers): number | null {
  const raw = headers.get('date')
  if (raw === null) return null
  const at = Date.parse(raw)
  return Number.isNaN(at) ? null : at
}

export function judgeReconcile(evidence: ReconcileEvidence): ReconcileVerdict {
  const { echo, wantedStage } = evidence
  const anchor = reconcileAnchor(evidence.submittedMs, evidence.localNowMs, evidence.serverNowMs)
  const horizon = reconcileHorizon(evidence.submittedMs, evidence.localNowMs, evidence.serverNowMs)
  const offset = evidence.serverNowMs === null ? null : evidence.serverNowMs - evidence.localNowMs
  const clockTrusted = offset !== null && Math.abs(offset) <= NEAR_BEFORE_MS

  const eligible = evidence.tasks.filter((task) => {
    if (evidence.excluded.has(task.id)) return false
    if (wantedStage !== null) {
      const marker = `${task.type ?? ''} ${taskInput(task, 'mode') ?? ''}`.toLowerCase()
      if (/preview|refine/.test(marker) && !marker.includes(wantedStage)) return false
    }
    if (echo !== null) {
      const echoed = taskInput(task, echo.field)
      if (echoed !== null && echoed.length > 0 && echoed !== echo.value) return false
    }
    return true
  })

  const createdAt = (task: MeshyTask): number | null => (typeof task.created_at === 'number' ? task.created_at : null)
  const proves = (task: MeshyTask): boolean => echo !== null && taskInput(task, echo.field) === echo.value
  const near = eligible.filter((task) => {
    const at = createdAt(task)
    return at !== null && at >= anchor - NEAR_BEFORE_MS && at <= anchor + NEAR_AFTER_MS
  })
  const wide = eligible.filter((task) => {
    const at = createdAt(task)
    return at === null || at >= horizon
  })

  const grounds = evidence.grounds
  const grounded = grounds === undefined ? [] : (clockTrusted ? near : wide).filter((task) => createdAt(task) !== null && grounds(task))
  const pool = [...new Set([...grounded, ...(near.length > 0 ? near : wide)])]
  if (pool.length > 0) {
    const distance = (task: MeshyTask): number => Math.abs((createdAt(task) ?? anchor) - anchor)
    const rank = (task: MeshyTask): number => (grounded.includes(task) ? 0 : proves(task) ? 1 : 2)
    return { result: 'ambiguous', tasks: [...pool].sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b)).slice(0, MAX_CANDIDATES) }
  }

  const settled = evidence.localNowMs - evidence.submittedMs >= SETTLED_MS
  if (evidence.covered && evidence.serverNowMs !== null && settled) return { result: 'not_created' }
  return { result: 'ambiguous', tasks: [] }
}
