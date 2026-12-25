// How long a provider keeps a cloud task: its result files, and its id as the source of a later task.
// Tripo keeps API results for 7 days from 2026-12-01 on (`files_expire_at`: 00:00 UTC, 8 days after the creation
// date, 2026-12-09 for older tasks). Meshy (3 days below Enterprise) and Hunyuan (24 h) put the expiry on the handle.

import type { AppError, IsoDateTime } from '../common'
import type { Job } from './job'
import type { ImageProviderId, Model3dProviderId, TaskHandle } from './provider'

const DAY_MS = 24 * 60 * 60 * 1000

const TRIPO_RETENTION_MS = 7 * DAY_MS
/** Start of Tripo's 7-day rule. */
export const TRIPO_RETENTION_FROM_MS = Date.parse('2026-12-01T00:00:00+08:00')

/** Creation + 7 days, 2026-12-01 at the earliest. The task's own `files_expire_at` is later. */
export function tripoTaskExpiry(createdMs: number | null): IsoDateTime {
  const created = createdMs !== null && Number.isFinite(createdMs) ? createdMs : 0
  return new Date(Math.max(created + TRIPO_RETENTION_MS, TRIPO_RETENTION_FROM_MS)).toISOString()
}

function isTripoProvider(provider: Model3dProviderId | ImageProviderId | string): boolean {
  return provider === 'tripo' || provider === 'tripo-image'
}

export function providerTaskExpiry(provider: Model3dProviderId | ImageProviderId | string, createdMs: number | null): IsoDateTime | null {
  return isTripoProvider(provider) ? tripoTaskExpiry(createdMs) : null
}

function startedAtOf(handle: TaskHandle): number | null {
  const started = handle.data['startedAt']
  return typeof started === 'number' && Number.isFinite(started) ? started : null
}

export function handleExpiry(handle: TaskHandle): IsoDateTime | null {
  if (handle.expiresAt !== null) return handle.expiresAt
  return providerTaskExpiry(handle.provider, startedAtOf(handle))
}

export function handleExpired(handle: TaskHandle, nowMs: number, marginMs = 0): boolean {
  return expiryPassed(handleExpiry(handle), nowMs, marginMs)
}

export function expiryPassed(expiresAt: IsoDateTime | null, nowMs: number, marginMs = 0): boolean {
  if (expiresAt === null) return false
  const at = Date.parse(expiresAt)
  return !Number.isFinite(at) || at <= nowMs + marginMs
}

/** `soon` = within `soonMs`, 2 days by default. */
export function expiryUrgency(expiresAt: IsoDateTime, nowMs: number, soonMs = 2 * DAY_MS): 'passed' | 'soon' | 'later' {
  if (expiryPassed(expiresAt, nowMs)) return 'passed'
  return Date.parse(expiresAt) - nowMs <= soonMs ? 'soon' : 'later'
}

export interface PendingCloudResult {
  provider: Model3dProviderId
  finished: boolean
  expiresAt: IsoDateTime | null
}

/** A finished task that was not downloaded, or one a stopped job still waits for. */
export function pendingCloudResult(job: Job): PendingCloudResult | null {
  if (job.status !== 'failed' && job.status !== 'needs_attention' && job.status !== 'waiting_stopped') return null
  for (const step of job.steps) {
    const handle = step.handle
    if (handle === null || step.op === null) continue
    const finished = step.status === 'succeeded' || step.taskStatus === 'succeeded'
    if (finished) {
      const download = job.steps[step.index + 1]
      if (download === undefined || download.kind !== 'download' || download.status === 'succeeded' || download.status === 'skipped') continue
    } else if (step.status !== 'running' && step.status !== 'waiting_stopped' && !(step.status === 'pending' && job.status === 'waiting_stopped')) {
      continue
    }
    return { provider: handle.provider, finished, expiresAt: handleExpiry(handle) }
  }
  return null
}

export function expiryText(expiresAt: IsoDateTime | null): string {
  if (expiresAt === null) return '?'
  const at = new Date(expiresAt)
  if (!Number.isFinite(at.getTime())) return '?'
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
}

/** `gone` = the provider answered not found or expired, `unsure` = the read failed, `local` = disk or database. */
export function retentionEvidence(error: AppError): 'gone' | 'unsure' | 'local' {
  switch (error.kind) {
    case 'not_found':
    case 'expired':
      return 'gone'
    case 'network':
    case 'timeout':
    case 'rate_limited':
    case 'concurrency_limited':
    case 'provider':
    case 'submit_indeterminate':
      return 'unsure'
    default:
      return 'local'
  }
}
