// Finds candidates for an unanswered creation: usage rows of the same task type from the submission's window
// (server clock), whose `input` echo fits the body that was sent.
// Tripo has no "list my tasks" call and usage rows can lag, so an empty result is inconclusive.

import type { JsonObject, JsonValue } from '@shared/common'
import type { SubmitCandidate, TaskHandle } from '@shared/domain/provider'
import type { ProviderContext, ReconcileOutcome } from '../types'
import { apiRead } from './client'
import type { TripoEndpoint } from './client'
import type { WireRequest } from './body'
import { snapshotFromTask } from './task'
import { taskCreatedMs, taskSchema, usageSchema } from './wire'
import type { TripoTask, TripoUsageRow } from './wire'

const CLOCK_SLACK_MS = 120_000
const USAGE_PAGE = 100
const USAGE_MAX_PAGES = 3
const MAX_CANDIDATES = 25

const IDENTIFYING_KEYS: readonly string[] = ['prompt', 'input', 'inputs', 'texture_prompt', 'animation', 'animations']
/** Compared by value, "7" equals 7. */
const SEED_KEYS: readonly string[] = ['model_seed', 'texture_seed', 'image_seed']
/** Options the server can round or rename. A difference makes a task `similar`. */
const SUPPORTING_KEYS: readonly string[] = [
  'model',
  'negative_prompt',
  'face_limit',
  'format',
  'rig_type',
  'spec',
  'out_format',
  'quad',
  'smart_low_poly',
  'generate_parts',
  'texture',
  'pbr',
  'texture_quality',
  'geometry_quality'
]

function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if ((typeof a === 'number' && typeof b === 'string') || (typeof a === 'string' && typeof b === 'number')) {
    const na = numeric(a)
    return na !== null && na === numeric(b)
  }
  // formats and tiers can come back in another letter case
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase() && /^[A-Za-z0-9]{2,5}$/.test(a)
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return ka.length === kb.length && ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** Maps V2 field names and wrapped references to the V3 spelling. */
function echoValue(echo: Record<string, unknown>, key: string): unknown {
  if (key === 'model') return echo['model'] ?? echo['model_version']
  if (key === 'input') {
    const raw = echo['input'] ?? echo['original_model_task_id'] ?? echo['draft_model_task_id'] ?? echo['file']
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      const o = raw as Record<string, unknown>
      return o['file_token'] ?? o['url'] ?? o['task_id']
    }
    return raw
  }
  return echo[key]
}

/**
 * `match`: all shared fields equal, at least one identifying. `similar`: only an option differs.
 * `mismatch`: an identifying field or a seed differs. `unknown`: nothing to identify the request by.
 */
function compareEcho(sent: JsonObject, echo: Record<string, unknown> | null | undefined): 'match' | 'similar' | 'mismatch' | 'unknown' {
  if (!echo) return 'unknown'
  const differs = (key: string): boolean | null => {
    const ours: JsonValue | undefined = sent[key]
    const theirs = echoValue(echo, key)
    if (ours === undefined || theirs === undefined || theirs === null) return null
    return !deepEqual(ours, theirs)
  }
  let identified = false
  for (const key of IDENTIFYING_KEYS) {
    const verdict = differs(key)
    if (verdict === true) return 'mismatch'
    if (verdict === false) identified = true
  }
  for (const key of SEED_KEYS) if (differs(key) === true) return 'mismatch'
  if (!identified) return 'unknown'
  return SUPPORTING_KEYS.some((key) => differs(key) === true) ? 'similar' : 'match'
}

function isOwnReference(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '' && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value.trim())
  if (Array.isArray(value)) return value.length > 0 && value.every(isOwnReference)
  if (value !== null && typeof value === 'object') {
    const values = Object.values(value as Record<string, unknown>)
    return values.length > 0 && values.every(isOwnReference)
  }
  return false
}

function groundsAttribution(sent: JsonObject, echo: Record<string, unknown> | null | undefined): boolean {
  if (!echo) return false
  for (const key of ['input', 'inputs']) {
    const ours: JsonValue | undefined = sent[key]
    const theirs = echoValue(echo, key)
    if (ours === undefined || theirs === undefined || theirs === null) continue
    if (isOwnReference(ours) && deepEqual(ours, theirs)) return true
  }
  return false
}

function summaryOf(task: TripoTask): string | null {
  const echo = task.input
  if (!echo) return null
  const prompt = echo['prompt']
  if (typeof prompt === 'string' && prompt !== '') return prompt.slice(0, 200)
  const input = echoValue(echo, 'input')
  if (typeof input === 'string' && input !== '') return input.slice(0, 200)
  return null
}

interface Window {
  from: number
  to: number
}

async function usageRows(ctx: ProviderContext, ep: TripoEndpoint, windowOf: (serverNowMs: number | null) => Window): Promise<{ rows: TripoUsageRow[]; window: Window }> {
  const rows: TripoUsageRow[] = []
  let window = windowOf(null)
  for (let page = 0; page < USAGE_MAX_PAGES; page++) {
    const { data, serverNowMs } = await apiRead(ctx, ep, {
      method: 'GET',
      path: `/account/usage?limit=${USAGE_PAGE}&offset=${page * USAGE_PAGE}`,
      schema: usageSchema,
      attempts: 3
    })
    if (page === 0) window = windowOf(serverNowMs)
    const list = Array.isArray(data) ? data : (data.items ?? data.list ?? data.usage ?? [])
    rows.push(...list)
    // newest first (assumed): stop once a page reaches back past the window
    const reachesBack = list.some((row) => {
      const created = taskCreatedMs(row)
      return created !== null && created < window.from
    })
    if (list.length < USAGE_PAGE || reachesBack) break
  }
  return { rows, window }
}

const VERDICT_RANK: Record<ReturnType<typeof compareEcho>, number> = { match: 3, similar: 2, unknown: 1, mismatch: 0 }

/**
 * `wire` = the body that was sent, `alternativeBodies` = the same with a replaced upload token;
 * `createTimeoutMs` sets the far end of the window.
 */
export async function reconcileTripo(
  ctx: ProviderContext,
  ep: TripoEndpoint,
  wire: WireRequest,
  submittedAt: string,
  excludeTaskIds: readonly string[],
  makeHandle: (taskId: string, startedAtMs: number) => TaskHandle,
  alternativeBodies: readonly JsonObject[] = [],
  createTimeoutMs = 60_000
): Promise<ReconcileOutcome> {
  const submittedMs = Date.parse(submittedAt)
  const localNow = ctx.clock.now()
  const { rows, window } = await usageRows(ctx, ep, (serverNowMs) => {
    // `submittedAt` is on the local clock, rows are on the server's
    const skew = serverNowMs === null ? 0 : serverNowMs - localNow
    const sent = (Number.isFinite(submittedMs) ? submittedMs : localNow) + skew
    return { from: sent - CLOCK_SLACK_MS, to: sent + createTimeoutMs + CLOCK_SLACK_MS }
  })
  const inWindow = (created: number | null): boolean => created === null || (created >= window.from && created <= window.to)

  const excluded = new Set(excludeTaskIds)
  const wanted = wire.taskType.toLowerCase()
  const seen = new Set<string>()
  const rowsOfType = rows.filter((row) => {
    if (excluded.has(row.task_id) || seen.has(row.task_id)) return false
    seen.add(row.task_id)
    if ((row.type ?? '').toLowerCase() !== wanted) return false
    return inWindow(taskCreatedMs(row))
  })

  const matched: Array<SubmitCandidate & { grounded: boolean }> = []
  const possible: SubmitCandidate[] = []
  for (const row of rowsOfType.slice(0, MAX_CANDIDATES)) {
    const { data: task } = await apiRead(ctx, ep, { method: 'GET', path: `/tasks/${encodeURIComponent(row.task_id)}`, schema: taskSchema, attempts: 3 })
    const created = taskCreatedMs(task) ?? taskCreatedMs(row)
    if (!inWindow(created)) continue
    const judged = [wire.body, ...alternativeBodies].map((body) => ({ body, verdict: compareEcho(body, task.input) }))
    const best = judged.reduce((a, b) => (VERDICT_RANK[b.verdict] > VERDICT_RANK[a.verdict] ? b : a))
    if (best.verdict === 'mismatch') continue
    const handle = makeHandle(row.task_id, created ?? (Number.isFinite(submittedMs) ? submittedMs : localNow))
    const snapshot = snapshotFromTask(handle, { ...task, task_id: row.task_id }, localNow)
    const candidate: SubmitCandidate = {
      handle: snapshot.handle,
      createdAt: created === null ? null : new Date(created).toISOString(),
      status: snapshot.status,
      creditsUsed: snapshot.creditsUsed ?? (typeof row.credits_consumed === 'number' ? row.credits_consumed : null),
      summary: summaryOf(task)
    }
    if (best.verdict === 'match') {
      const grounded = created !== null && judged.some((j) => j.verdict === 'match' && groundsAttribution(j.body, task.input))
      matched.push({ ...candidate, grounded })
    } else possible.push(candidate)
  }

  const strip = ({ grounded: _grounded, ...candidate }: SubmitCandidate & { grounded: boolean }): SubmitCandidate => candidate
  const ordered = [...matched.filter((m) => m.grounded), ...matched.filter((m) => !m.grounded)].map(strip)
  return { result: 'ambiguous', candidates: matched.length > 1 ? ordered : [...ordered, ...possible] }
}
