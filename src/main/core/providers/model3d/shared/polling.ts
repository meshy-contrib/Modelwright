import type { TaskHandle, TaskSnapshot, TaskStatus } from '@shared/domain/provider'

export function blankSnapshot(handle: TaskHandle, status: TaskStatus): TaskSnapshot {
  return {
    handle,
    status,
    progress: null,
    progressEstimated: false,
    stage: null,
    queuePosition: null,
    creditsUsed: null,
    needsAdvance: false,
    lostReason: null,
    outputs: [],
    error: null,
    nextPollMs: null,
    info: {}
  }
}

export function pollIntervalForAge(ageMs: number): number {
  if (ageMs < 60_000) return 2000
  if (ageMs < 300_000) return 3000
  return 5000
}

/** base · 2^(attempt−1), capped, plus up to 25 % jitter; `attempt` starts at 1. */
export function backoffDelayMs(attempt: number, baseMs = 1000, capMs = 30_000, random: () => number = Math.random): number {
  const raw = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1))
  return Math.round(raw + raw * 0.25 * random())
}

/** 95 · (1 − e^(−t/τ)), τ = half the typical duration: about 82 % at the typical time. */
export function estimatedProgress(elapsedMs: number, typicalSeconds: number | null): number | null {
  if (typicalSeconds === null || !(typicalSeconds > 0)) return null
  const tau = (typicalSeconds * 1000) / 2
  const p = 95 * (1 - Math.exp(-Math.max(0, elapsedMs) / tau))
  return Math.round(Math.min(95, Math.max(0, p)))
}

/** Unreadable polls in a row before a task counts as `lost`. */
export const LOST_AFTER_STRIKES = 5

function strikesOf(handle: TaskHandle): number {
  const n = handle.data['strikes']
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** A new task id can lag behind in the provider's index. */
export function addStrike(handle: TaskHandle): { handle: TaskHandle; lost: boolean } {
  const strikes = strikesOf(handle) + 1
  return { handle: { ...handle, data: { ...handle.data, strikes } }, lost: strikes >= LOST_AFTER_STRIKES }
}

export function clearStrikes(handle: TaskHandle): TaskHandle {
  return strikesOf(handle) === 0 ? handle : { ...handle, data: { ...handle.data, strikes: 0 } }
}
