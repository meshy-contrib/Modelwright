// Queue rules: groups, allowed actions, progress.

import type { AssetId, BatchId, VersionId } from '@shared/common'
import { clamp } from '@shared/common'
import type { DeliveryOptions } from '@shared/domain/engine'
import { BATCH_NAME_MAX, batchKindOf, batchRefOf, hasBilledStepAhead } from '@shared/domain/job'
import type { BatchKind, BatchSummary, Job, JobStatus, JobStep } from '@shared/domain/job'
import type { PlatformId } from '@shared/domain/preset'
import type { Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'

// groups

export const QUEUE_GROUPS = ['attention', 'running', 'waiting', 'finished'] as const
export type QueueGroup = (typeof QUEUE_GROUPS)[number]

/** `waiting` = queued or held, `attention` = `needs_attention` or `waiting_stopped`, `finished` = settled. */
export function jobGroup(job: Job): QueueGroup {
  switch (job.status) {
    case 'running':
      return 'running'
    case 'queued':
      return 'waiting'
    case 'needs_attention':
    case 'waiting_stopped':
      return 'attention'
    case 'succeeded':
    case 'failed':
    case 'cancelled':
      return 'finished'
  }
}

// actions

export type JobAction = 'stop' | 'resume' | 'abandon' | 'retry' | 'resolve' | 'remove' | 'open'

export function jobActions(job: Job): JobAction[] {
  const actions: JobAction[] = []
  switch (job.status) {
    case 'queued':
      actions.push('stop')
      break
    case 'running':
      // `none`: the step is finishing
      if (job.stopMode !== 'none') actions.push('stop')
      break
    case 'waiting_stopped':
      actions.push('resume', 'abandon')
      break
    case 'needs_attention':
      if (job.attention !== null) actions.push('resolve')
      actions.push('abandon')
      break
    case 'failed':
      actions.push('retry', 'remove')
      break
    case 'succeeded':
    case 'cancelled':
      actions.push('remove')
      break
  }
  if (job.assetId !== null) actions.push('open')
  return actions
}

export function canRun(job: Job, action: JobAction): boolean {
  return jobActions(job).includes(action)
}

/** `stop_waiting`: the cloud task keeps running and may still be billed. */
export function stopKind(job: Job): 'cancel' | 'stop_waiting' {
  return job.status === 'running' && job.stopMode === 'stop_waiting' ? 'stop_waiting' : 'cancel'
}

/** After "stop waiting", until the result of the cloud task is downloaded. */
export function runsOnInCloud(job: Job): boolean {
  return job.steps.some((step) => step.status === 'waiting_stopped')
}

/** Note of a job after "stop waiting". */
export function stoppedNote(job: Job): string {
  const step = focusStep(job)
  if (step?.status === 'waiting_stopped') return step.cost.ahead === undefined ? 'row.waitingStopped' : 'row.waitingStoppedFirst'
  return step?.handle == null ? 'row.waitingStoppedDone' : 'row.waitingStoppedStage'
}

/** The last version of the job; `versionId` null = current version. */
export function resultTarget(job: Job): { assetId: AssetId; versionId: VersionId | null } | null {
  return job.assetId === null ? null : { assetId: job.assetId, versionId: job.versionIds[job.versionIds.length - 1] ?? null }
}

// steps and progress

/** Running or next step, the step a question is about, or the failed one. */
export function focusStep(job: Job): JobStep | null {
  if (job.attention !== null) {
    const asked = job.steps.find((step) => step.id === job.attention?.stepId)
    if (asked !== undefined) return asked
  }
  if (job.currentStep !== null) return job.steps[job.currentStep] ?? null
  return job.steps.find((step) => step.status === 'failed') ?? null
}

export type StepProgress = { variant: 'determinate' | 'estimated'; value: number } | { variant: 'indeterminate'; value: null }

export function stepProgress(step: JobStep): StepProgress {
  if (step.progress !== null && Number.isFinite(step.progress)) {
    return { variant: step.progressEstimated ? 'estimated' : 'determinate', value: clamp(step.progress, 0, 100) }
  }
  if (step.bytes !== null && step.bytes.total !== null && step.bytes.total > 0) {
    return { variant: 'determinate', value: clamp((step.bytes.done / step.bytes.total) * 100, 0, 100) }
  }
  return { variant: 'indeterminate', value: null }
}

export function jobElapsedMs(job: Job, nowMs: number): number | null {
  if (job.startedAt === null) return null
  const start = Date.parse(job.startedAt)
  const end = job.finishedAt !== null ? Date.parse(job.finishedAt) : nowMs
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  return Math.max(0, end - start)
}

export type JobGlyph = 'text' | 'image' | 'multiview' | 'modelOp' | 'postprocess' | 'deliver' | 'import'

export function jobGlyph(job: Job): JobGlyph {
  return job.request.kind === 'generate' ? job.request.input.mode : job.request.kind
}

// delivery facts of a job

export function deliverProjectPath(job: Job): string | null {
  const request = job.request
  switch (request.kind) {
    case 'deliver':
      return request.stage.projectPath
    case 'generate':
    case 'modelOp':
    case 'postprocess':
      return request.deliver?.projectPath ?? null
    case 'import':
      return null
  }
}

export function deliverOptions(job: Job): DeliveryOptions | null {
  const request = job.request
  switch (request.kind) {
    case 'deliver':
      return request.stage.options
    case 'generate':
    case 'modelOp':
    case 'postprocess':
      return request.deliver?.options ?? null
    case 'import':
      return null
  }
}

export function deliverVersionId(job: Job): VersionId | null {
  const produced = job.versionIds[job.versionIds.length - 1]
  if (produced !== undefined) return produced
  const request = job.request
  return request.kind === 'deliver' || request.kind === 'modelOp' || request.kind === 'postprocess' ? request.versionId : null
}

// batches and sections

export type QueueEntry =
  | { kind: 'job'; key: string; job: Job }
  | { kind: 'batch'; key: string; batchId: BatchId; groupKind: BatchKind; batch: BatchSummary | null; jobs: Job[] }

export interface QueueSection {
  group: QueueGroup
  entries: QueueEntry[]
}

function batchIndex(job: Job): number {
  return batchRefOf(job.request)?.index ?? Number.MAX_SAFE_INTEGER
}

/** Falls back to the jobs until main's summary has arrived. */
export function groupKindOf(batch: BatchSummary | null, jobs: readonly Job[]): BatchKind {
  if (batch !== null) return batchKindOf(batch)
  const kind = jobs[0]?.kind
  return kind === 'postprocess' || kind === 'deliver' ? kind : 'generate'
}

/** attention > running > waiting > finished; a reached budget cap counts as attention. */
function batchGroup(jobs: readonly Job[], batch: BatchSummary | null): QueueGroup {
  const groups = new Set(jobs.map(jobGroup))
  if (groups.has('attention') || batch?.budgetStopped === true) return 'attention'
  if (groups.has('running')) return 'running'
  if (groups.has('waiting')) return 'waiting'
  return 'finished'
}

function countByStatus(jobs: readonly Job[]): Record<JobStatus, number> {
  const counts: Record<JobStatus, number> = { queued: 0, running: 0, waiting_stopped: 0, needs_attention: 0, succeeded: 0, failed: 0, cancelled: 0 }
  for (const job of jobs) counts[job.status]++
  return counts
}

/** Newest first, empty groups left out. */
export function buildQueue(jobs: readonly Job[], batches: Readonly<Record<string, BatchSummary>>): QueueSection[] {
  const sections = new Map<QueueGroup, QueueEntry[]>()
  const push = (group: QueueGroup, entry: QueueEntry): void => {
    const list = sections.get(group)
    if (list === undefined) sections.set(group, [entry])
    else list.push(entry)
  }
  const batchJobs = new Map<BatchId, Job[]>()
  for (const job of jobs) {
    if (job.batchId === null) continue
    const list = batchJobs.get(job.batchId)
    if (list === undefined) batchJobs.set(job.batchId, [job])
    else list.push(job)
  }
  const placed = new Set<BatchId>()
  for (const job of jobs) {
    if (job.batchId === null) {
      push(jobGroup(job), { kind: 'job', key: job.id, job })
      continue
    }
    // a batch sits where its newest job is
    if (placed.has(job.batchId)) continue
    placed.add(job.batchId)
    const members = [...(batchJobs.get(job.batchId) ?? [])].sort((a, b) => batchIndex(a) - batchIndex(b) || (a.createdAt < b.createdAt ? -1 : 1))
    const batch = batches[job.batchId] ?? null
    push(batchGroup(members, batch), { kind: 'batch', key: job.batchId, batchId: job.batchId, groupKind: groupKindOf(batch, members), batch, jobs: members })
  }
  return QUEUE_GROUPS.flatMap((group) => {
    const entries = sections.get(group)
    return entries === undefined ? [] : [{ group, entries }]
  })
}

export interface GroupFacts {
  total: number
  settled: number
  running: number
  queued: number
  held: number
  /** `needs_attention` + `waiting_stopped`. */
  attention: number
  failed: number
}

export function groupFacts(batch: BatchSummary | null, jobs: readonly Job[]): GroupFacts {
  const counts = batch?.counts ?? countByStatus(jobs)
  const held = batch?.held ?? jobs.filter((job) => job.status === 'queued' && job.held).length
  const total = batch?.total ?? jobs.length
  const open = counts.queued + counts.running + counts.waiting_stopped + counts.needs_attention
  return {
    total,
    // jobs removed from the list count as settled too
    settled: Math.max(counts.succeeded + counts.failed + counts.cancelled, total - open),
    running: counts.running,
    queued: Math.max(0, counts.queued - held),
    held,
    attention: counts.needs_attention + counts.waiting_stopped,
    failed: counts.failed
  }
}

/** Running local steps of a run are left to finish; waiting jobs and cloud work count. */
export function groupCanStop(kind: BatchKind, facts: GroupFacts, jobs: readonly Job[]): boolean {
  if (facts.queued > 0) return true
  if (kind === 'generate') return facts.running > 0
  return jobs.some((job) => job.status === 'running' && hasBilledStepAhead(job))
}

/** True when stopping reaches a cloud task, running or about to be created. */
export function groupStopAsks(kind: BatchKind, jobs: readonly Job[]): boolean {
  return kind === 'generate' || jobs.some((job) => job.status === 'running' && hasBilledStepAhead(job))
}

export interface RunSubject {
  /** null = no preset, or jobs differ */
  platform: PlatformId | null
  /** Absolute path; null = none, or jobs differ. */
  projectPath: string | null
}

export function runSubject(jobs: readonly Job[]): RunSubject {
  const same = <T>(values: Array<T | null>): T | null => {
    const [first] = values
    return first !== undefined && first !== null && values.every((value) => value === first) ? first : null
  }
  return {
    platform: same(jobs.map((job) => (job.request.kind === 'postprocess' ? (job.request.stage.preset?.platform ?? null) : null))),
    projectPath: same(jobs.map((job) => (job.request.kind === 'deliver' ? job.request.stage.projectPath : null)))
  }
}

export function batchNameOf(title: string): string {
  const characters = [...title]
  return characters.length <= BATCH_NAME_MAX ? title : `${characters.slice(0, BATCH_NAME_MAX - 1).join('')}…`
}

export function projectFolderName(projectPath: string): string {
  const parts = projectPath.split(/[\\/]+/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? projectPath
}

// how a batch ended

export function batchIsOver(batch: Pick<BatchSummary, 'counts'>): boolean {
  const { queued, running, waiting_stopped: stopped, needs_attention: asking } = batch.counts
  return queued + running + stopped + asking === 0
}

export interface BatchOutcome {
  /** For post-processing: made a new version. */
  done: number
  unsuccessful: number
  firstFailed: Job | null
}

/** `jobs` may be incomplete, the totals come from the summary. */
export function batchOutcome(batch: BatchSummary, jobs: readonly Job[]): BatchOutcome {
  const ended = batch.counts.succeeded + batch.counts.failed + batch.counts.cancelled
  let done = batch.counts.succeeded
  // a skipped post-processing step ends `succeeded` without a version
  if (batchKindOf(batch) === 'postprocess') {
    done -= jobs.filter((job) => job.status === 'succeeded' && !job.steps.some((step) => step.kind === 'postprocess' && step.outputVersionId !== null)).length
  }
  done = Math.max(0, done)
  return { done, unsuccessful: Math.max(0, ended - done), firstFailed: jobs.find((job) => job.status === 'failed') ?? null }
}

// insufficient credits

export interface CreditFacts {
  /** Price of what the step still orders. */
  needed: number | null
  available: number | null
}

/** Drops unknown numbers and a cost of 0. `balance`: read after the job stopped. */
export function creditFacts(attention: { needed: number | null; available: number | null }, balance?: number | null): CreditFacts {
  const needed = attention.needed !== null && Number.isFinite(attention.needed) && attention.needed > 0 ? attention.needed : null
  const held = balance ?? attention.available
  return { needed, available: held !== null && Number.isFinite(held) ? held : null }
}

export interface TopUpTarget {
  /** Provider of the blocked step; may differ from the job's. */
  provider: Model3dProviderId | null
  /** Console of the account's region, else the provider's home page. */
  url: string | null
  /** The step uses the wallet of the region in effect (each Tripo region has one). */
  sameWallet: boolean
}

/** Older questions lack provider and region. */
export function topUpTarget(
  job: Pick<Job, 'provider'>,
  attention: { provider?: Model3dProviderId; region?: string | null },
  catalog: Pick<Model3dProviderCatalog, 'homepage' | 'regions'> | undefined,
  regionInEffect: string | null
): TopUpTarget {
  const provider = attention.provider ?? job.provider
  const region = attention.region ?? regionInEffect
  const console = catalog?.regions.find((r) => r.id === region)?.console
  return {
    provider,
    url: console ?? catalog?.homepage ?? null,
    sameWallet: attention.region === undefined || attention.region === null || attention.region === regionInEffect
  }
}

/** Meshy answers 402 to most creations on the Free plan, even with enough credits. */
export function refusedDespiteBalance(attention: { needed: number | null; available: number | null }): boolean {
  const { needed, available } = creditFacts(attention)
  return needed !== null && available !== null && available >= needed
}

export function creditSummaryVariant(facts: CreditFacts): 'both' | 'needed' | 'available' | 'none' {
  if (facts.needed !== null) return facts.available !== null ? 'both' : 'needed'
  return facts.available !== null ? 'available' : 'none'
}

const LOST_REASONS = ['missed', 'unknown', 'no_output', 'timeout'] as const
export function isLostReason(reason: string): reason is (typeof LOST_REASONS)[number] {
  return (LOST_REASONS as readonly string[]).includes(reason)
}
