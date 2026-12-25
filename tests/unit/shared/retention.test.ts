// Tripo keeps API results 7 days from 2026-12-01; earlier tasks count as gone on that day.

import { describe, expect, it } from 'vitest'
import type { Job, JobStep } from '@shared/domain/job'
import type { TaskHandle } from '@shared/domain/provider'
import {
  TRIPO_RETENTION_FROM_MS,
  expiryPassed,
  expiryText,
  expiryUrgency,
  handleExpired,
  handleExpiry,
  pendingCloudResult,
  providerTaskExpiry,
  tripoTaskExpiry
} from '@shared/domain/retention'

const DAY = 24 * 60 * 60 * 1000

const handle = (patch: Partial<TaskHandle> = {}): TaskHandle => ({ provider: 'tripo', op: 'image_to_3d', taskId: 'task-a', region: 'cn', expiresAt: null, data: {}, ...patch })

describe('Tripo retention', () => {
  it('starts on 2026-12-01 00:00 Beijing time', () => {
    expect(new Date(TRIPO_RETENTION_FROM_MS).toISOString()).toBe('2026-11-30T16:00:00.000Z')
  })

  it('expires old tasks at the start and later ones after 7 days', () => {
    expect(tripoTaskExpiry(Date.parse('2026-10-01T00:00:00Z'))).toBe('2026-11-30T16:00:00.000Z')
    expect(tripoTaskExpiry(Date.parse('2026-11-28T00:00:00Z'))).toBe('2026-12-05T00:00:00.000Z')
    expect(tripoTaskExpiry(Date.parse('2026-12-10T08:30:00Z'))).toBe('2026-12-17T08:30:00.000Z')
    expect(tripoTaskExpiry(null)).toBe('2026-11-30T16:00:00.000Z')
    expect(tripoTaskExpiry(Number.NaN)).toBe('2026-11-30T16:00:00.000Z')
  })

  it('covers Tripo 3D and image tasks only', () => {
    expect(providerTaskExpiry('tripo', 0)).not.toBeNull()
    expect(providerTaskExpiry('tripo-image', 0)).not.toBeNull()
    expect(providerTaskExpiry('meshy', 0)).toBeNull()
    expect(providerTaskExpiry('hunyuan', 0)).toBeNull()
    expect(providerTaskExpiry('demo', 0)).toBeNull()
  })
})

describe('handle expiry', () => {
  it('keeps the expiry a handle carries', () => {
    expect(handleExpiry(handle({ provider: 'meshy', expiresAt: '2026-11-20T00:00:00.000Z' }))).toBe('2026-11-20T00:00:00.000Z')
    expect(handleExpiry(handle({ expiresAt: '2027-01-01T00:00:00.000Z', data: { startedAt: 0 } }))).toBe('2027-01-01T00:00:00.000Z')
  })

  it('derives a missing Tripo expiry from the creation time', () => {
    const made = Date.parse('2026-12-03T00:00:00Z')
    expect(handleExpiry(handle({ data: { startedAt: made } }))).toBe(new Date(made + 7 * DAY).toISOString())
    expect(handleExpiry(handle())).toBe('2026-11-30T16:00:00.000Z')
    expect(handleExpiry(handle({ provider: 'meshy' }))).toBeNull()
  })

  it('expires a handle at its deadline or within the margin', () => {
    const h = handle({ expiresAt: '2026-12-05T00:00:00.000Z' })
    const at = Date.parse('2026-12-05T00:00:00.000Z')
    expect(handleExpired(h, at - 1)).toBe(false)
    expect(handleExpired(h, at)).toBe(true)
    expect(handleExpired(h, at - 30_000, 60_000)).toBe(true)
    expect(handleExpired(handle({ expiresAt: 'soon' }), 0)).toBe(true)
    expect(handleExpired(handle({ provider: 'meshy' }), Date.parse('2099-01-01T00:00:00Z'))).toBe(false)
    expect(expiryPassed(null, Date.parse('2099-01-01T00:00:00Z'))).toBe(false)
  })

  it('grades the urgency and formats the date', () => {
    const at = '2026-12-05T00:00:00.000Z'
    expect(expiryUrgency(at, Date.parse(at) + 1)).toBe('passed')
    expect(expiryUrgency(at, Date.parse(at) - DAY)).toBe('soon')
    expect(expiryUrgency(at, Date.parse(at) - 3 * DAY)).toBe('later')
    expect(expiryText(null)).toBe('?')
    expect(expiryText('bad')).toBe('?')
    expect(expiryText(at)).toMatch(/^2026-12-0[45] \d\d:\d\d$/)
  })
})

describe('pendingCloudResult', () => {
  const step = (index: number, patch: Partial<JobStep>): JobStep => ({
    id: `s${index}`,
    index,
    kind: 'download',
    op: null,
    status: 'pending',
    progress: null,
    progressEstimated: false,
    stage: null,
    queuePosition: null,
    bytes: null,
    handle: null,
    taskStatus: null,
    submittedAt: null,
    pendingSubmitAt: null,
    cost: { estimated: null, actual: null },
    outputVersionId: null,
    deliveryId: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    ...patch
  })
  const job = (status: Job['status'], steps: JobStep[]): Job => ({ status, steps }) as unknown as Job
  const made = handle({ data: { startedAt: Date.parse('2026-12-03T00:00:00Z') } })

  it('reports a finished task whose download failed', () => {
    const steps = [step(0, { kind: 'generate', op: 'image_to_3d', status: 'succeeded', handle: made, taskStatus: 'succeeded' }), step(1, { status: 'failed' })]
    expect(pendingCloudResult(job('failed', steps))).toEqual({ provider: 'tripo', finished: true, expiresAt: '2026-12-10T00:00:00.000Z' })
  })

  it('reports a lost or stopped task as unfinished', () => {
    const steps = [step(0, { kind: 'rig', op: 'rig', status: 'running', handle: made, taskStatus: 'lost' }), step(1, {})]
    expect(pendingCloudResult(job('needs_attention', steps))).toMatchObject({ finished: false })
    expect(pendingCloudResult(job('waiting_stopped', [step(0, { kind: 'rig', op: 'rig', status: 'waiting_stopped', handle: made }), step(1, {})]))).toMatchObject({ finished: false })
    // paused after the first stage
    expect(pendingCloudResult(job('waiting_stopped', [step(0, { kind: 'generate', op: 'text_to_3d', handle: made, taskStatus: 'running' }), step(1, {})]))).toMatchObject({ finished: false })
  })

  it('returns null when no result is waiting', () => {
    const saved = [step(0, { kind: 'generate', op: 'image_to_3d', status: 'succeeded', handle: made }), step(1, { status: 'succeeded' }), step(2, { kind: 'texture', op: 'texture', status: 'failed', handle: null })]
    expect(pendingCloudResult(job('failed', saved))).toBeNull()
    const refused = [step(0, { kind: 'generate', op: 'image_to_3d', status: 'failed', handle: made, taskStatus: 'failed' }), step(1, {})]
    expect(pendingCloudResult(job('failed', refused))).toBeNull()
    const downloadFailed = [step(0, { kind: 'generate', op: 'image_to_3d', status: 'succeeded', handle: made }), step(1, { status: 'failed' })]
    expect(pendingCloudResult(job('running', downloadFailed))).toBeNull()
    expect(pendingCloudResult(job('cancelled', downloadFailed))).toBeNull()
    expect(pendingCloudResult(job('succeeded', downloadFailed))).toBeNull()
  })
})
