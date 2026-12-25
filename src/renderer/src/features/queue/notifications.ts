// Toasts about jobs. Jobs of a batch are summed up in one toast when the batch ends.

import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import type { BatchId, IsoDateTime, JobId } from '@shared/common'
import { batchKindOf } from '@shared/domain/job'
import type { BatchSummary, Job, JobNotice } from '@shared/domain/job'
import { expiryUrgency, pendingCloudResult } from '@shared/domain/retention'
import { useWorkspace } from '@/features/workspace/store'
import { currentLocale, errorMessage, formatDateTime, formatNumber, translate, useLocale } from '@/i18n'
import { enginePath, workspacePath } from '@/lib/paths'
import { findProject, onJobTransition, openQueue, useEngineStore, useJobsStore, useUiStore } from '@/stores'
import { onBatchTransition, selectJobsOfBatch } from '@/stores/jobs'
import { registerReset } from '@/stores/registry'
import { toast } from '@/ui'
import { useJobActions } from './actions'
import { useAttentionSummary } from './attention'
import { noticeSentence } from './JobNotices'
import { batchIsOver, batchOutcome, projectFolderName, resultTarget, runSubject } from './model'

export function announceJobCreated(job: Job): void {
  toast.success(translate('queue:notify.created'), {
    id: `job-created-${job.id}`,
    description: job.title,
    action: { label: translate('queue:notify.view'), onClick: () => openQueue(job.id) }
  })
}

const shownInPlace = new Map<BatchId | JobId, number>()

registerReset(() => shownInPlace.clear())

/** No end toast while a screen shows the batch or job. Returns the function that ends that. */
function showInPlace(id: BatchId | JobId): () => void {
  shownInPlace.set(id, (shownInPlace.get(id) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (shownInPlace.get(id) ?? 1) - 1
    if (left > 0) shownInPlace.set(id, left)
    else shownInPlace.delete(id)
  }
}

export function showBatchInPlace(batchId: BatchId): () => void {
  return showInPlace(batchId)
}

/** Also closes the toast the job already has. */
export function showJobInPlace(jobId: JobId): () => void {
  toast.dismiss(`job-${jobId}`)
  return showInPlace(jobId)
}

// a batch that ends

export function batchToastId(batchId: BatchId): string {
  return `batch-${batchId}`
}

function projectNameOf(projectPath: string): string {
  return findProject(useEngineStore.getState().projects, projectPath)?.name ?? projectFolderName(projectPath)
}

function announceBatchEnd(batch: BatchSummary): void {
  const jobs = selectJobsOfBatch(useJobsStore.getState(), batch.id)
  const outcome = batchOutcome(batch, jobs)
  const kind = batchKindOf(batch)
  const count = { count: outcome.done, formatted: formatNumber(outcome.done, currentLocale()) }
  let done: string
  if (outcome.done === 0) done = translate(`queue:notify.batch.${kind}.none`)
  else if (kind === 'deliver') {
    const projectPath = runSubject(jobs).projectPath
    done = projectPath === null ? translate('queue:notify.batch.deliver.doneSomewhere', count) : translate('queue:notify.batch.deliver.done', { ...count, project: projectNameOf(projectPath) })
  } else done = translate(`queue:notify.batch.${kind}.done`, count)
  const words = [done, ...(outcome.unsuccessful > 0 ? [translate('queue:notify.batch.unsuccessful', { count: outcome.unsuccessful })] : [])].join(translate('queue:notify.batch.separator'))
  const title = kind === 'generate' ? translate('queue:notify.batch.generate.title', { name: batch.name }) : translate(`queue:notify.batch.${kind}.title`)
  const id = batchToastId(batch.id)
  if (outcome.unsuccessful === 0) toast.success(title, { id, description: words })
  else toast.warning(title, { id, description: words, duration: 8000, action: { label: translate('queue:notify.batch.view'), onClick: () => openQueue(outcome.firstFailed?.id ?? null) } })
}

/** False for a batch seen for the first time or over before. */
function batchJustEnded(batch: BatchSummary, previous: BatchSummary | undefined): boolean {
  return previous !== undefined && !batchIsOver(previous) && batchIsOver(batch)
}

function watchBatchEnds(): () => void {
  return onBatchTransition((batch, previous) => {
    if (!batchJustEnded(batch, previous)) return
    if (useUiStore.getState().queueOpen || shownInPlace.has(batch.id)) return
    announceBatchEnd(batch)
  })
}

/** `succeeded` / `failed` for single jobs, `attention` also for jobs of a batch. */
function jobAnnouncement(job: Pick<Job, 'status' | 'batchId'>, previous: Pick<Job, 'status'> | undefined): 'succeeded' | 'failed' | 'attention' | null {
  if (previous === undefined || previous.status === job.status) return null
  if (job.status === 'needs_attention') return 'attention'
  if (job.batchId !== null) return null
  return job.status === 'succeeded' || job.status === 'failed' ? job.status : null
}

function questionWithdrawn(job: Pick<Job, 'status'>, previous: Pick<Job, 'status'> | undefined): boolean {
  return previous?.status === 'needs_attention' && job.status !== 'needs_attention'
}

function newNotice(job: Pick<Job, 'notices' | 'batchId'>, previous: Pick<Job, 'notices'> | undefined): JobNotice | null {
  if (previous === undefined || job.batchId !== null) return null
  const notices = job.notices ?? []
  return notices.length > (previous.notices?.length ?? 0) ? (notices[notices.length - 1] ?? null) : null
}

const NOTICE_HEADLINE: Record<JobNotice['type'], string> = {
  rig_skipped: 'rigSkipped',
  stage_file_missing: 'stageFileMissing',
  stage_kept: 'stageKept',
  formats_skipped: 'formatsSkipped',
  textures_missing: 'texturesMissing',
  resubmitted: 'resubmitted',
  motions_skipped: 'motionsSkipped',
  motions_partial: 'motionsPartial',
  version_held_back: 'versionHeldBack'
}

/** Failed imports named in the open toast. */
let failedImports: Job[] = []

registerReset(() => {
  failedImports = []
})

const FAILED_IMPORTS_TOAST = 'import-failed'
const NAMED_IMPORTS = 5

/** One toast for all failed imports. Stays until it is closed or the queue opens. */
function announceFailedImport(job: Job): void {
  failedImports = [...failedImports.filter((other) => other.id !== job.id), job]
  const titles = failedImports.map((failed) => failed.title)
  const first = failedImports[0] ?? job
  toast.error(titles.length === 1 ? translate('queue:notify.failed', { title: job.title }) : translate('queue:notify.importsFailed', { count: titles.length }), {
    id: FAILED_IMPORTS_TOAST,
    description:
      titles.length > 1
        ? [...titles.slice(0, NAMED_IMPORTS), ...(titles.length > NAMED_IMPORTS ? ['…'] : [])].join(translate('queue:notice.formatSeparator'))
        : job.error !== null
          ? errorMessage(job.error, currentLocale())
          : undefined,
    duration: Infinity,
    onDismiss: () => {
      failedImports = []
    },
    action: { label: translate('queue:notify.view'), onClick: () => openQueue(first.id) }
  })
}

function closeFailedImportsWithQueue(): () => void {
  return useUiStore.subscribe(({ queueOpen }) => {
    if (!queueOpen || failedImports.length === 0) return
    failedImports = []
    toast.dismiss(FAILED_IMPORTS_TOAST)
  })
}

export function useJobNotifications(): void {
  const navigate = useNavigate()
  const { run } = useJobActions()
  const attentionSummary = useAttentionSummary()
  const locale = useLocale()

  useEffect(
    () =>
      onJobTransition((job, previous) => {
        if (questionWithdrawn(job, previous)) toast.dismiss(`job-${job.id}`)
        if (useUiStore.getState().queueOpen) return
        const notice = newNotice(job, previous)
        if (notice !== null) {
          const headline = notice.type === 'version_held_back' && notice.deliverySkipped === true ? 'versionHeldBack_delivery' : NOTICE_HEADLINE[notice.type]
          toast.warning(translate(`queue:notify.${headline}`, { title: job.title }), {
            id: `job-notice-${job.id}-${notice.stepId}`,
            description: noticeSentence(notice, (key, options) => translate(`queue:${key}`, options), locale),
            duration: 12000,
            action: { label: translate('queue:notify.view'), onClick: () => openQueue(job.id) }
          })
        }
        const what = jobAnnouncement(job, previous)
        if (what === null || shownInPlace.has(job.id)) return
        const id = `job-${job.id}`
        const title = job.title
        // the stage opens the result itself and has a card for a failure or a question
        const onStage = useWorkspace.getState().stageJobId === job.id
        if (onStage && what !== 'succeeded') return
        if (what === 'succeeded' && job.request.kind === 'deliver') {
          const { projectPath } = job.request.stage
          toast.success(translate('queue:notify.delivered', { title, project: projectNameOf(projectPath) }), {
            id,
            action: { label: translate('queue:notify.view'), onClick: () => void navigate(enginePath({ projectPath, view: 'history' })) }
          })
        } else if (what === 'succeeded') {
          const target = resultTarget(job)
          toast.success(translate('queue:notify.succeeded', { title }), {
            id,
            action: onStage
              ? undefined
              : target !== null
                ? { label: translate('queue:notify.open'), onClick: () => void navigate(workspacePath(target)) }
                : { label: translate('queue:notify.view'), onClick: () => openQueue(job.id) }
          })
        } else if (what === 'failed' && job.request.kind === 'import') {
          announceFailedImport(job)
        } else if (what === 'failed') {
          toast.error(translate('queue:notify.failed', { title }), {
            id,
            description: job.error !== null ? errorMessage(job.error, locale) : undefined,
            duration: 8000,
            action: { label: translate('queue:notify.view'), onClick: () => openQueue(job.id) }
          })
        } else {
          const reason = job.attention === null ? null : attentionSummary(job.attention)
          toast.warning(translate('queue:notify.attention', { title }), {
            id,
            description: reason === null ? undefined : `${reason.label} · ${reason.detail}`,
            duration: 12000,
            action: {
              label: translate('queue:notify.resolve'),
              onClick: () => {
                openQueue(job.id)
                const current = useJobsStore.getState().jobs[job.id]
                if (current !== undefined) run('resolve', current)
              }
            }
          })
        }
      }),
    [navigate, run, attentionSummary, locale]
  )

  useEffect(() => watchBatchEnds(), [])
  useEffect(() => closeFailedImportsWithQueue(), [])
  useEffect(() => remindRetention(), [])
}

// results the provider is about to drop

let retentionReminded = false

registerReset(() => {
  retentionReminded = false
})

/** Results still at the provider whose retention ends within two days, in one toast (Tripo keeps them 7 days). */
function remindRetention(): () => void {
  const check = (state: ReturnType<typeof useJobsStore.getState>): void => {
    if (retentionReminded || state.status !== 'ready') return
    retentionReminded = true
    const now = Date.now()
    const soon: Array<{ job: Job; expiresAt: IsoDateTime }> = []
    for (const job of Object.values(state.jobs)) {
      const expiresAt = pendingCloudResult(job)?.expiresAt ?? null
      if (expiresAt !== null && expiryUrgency(expiresAt, now) === 'soon') soon.push({ job, expiresAt })
    }
    soon.sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))
    const first = soon[0]
    if (first === undefined) return
    toast.warning(translate('queue:notify.keptSoon', { count: soon.length, date: formatDateTime(first.expiresAt) }), {
      id: 'job-kept-soon',
      description: translate('queue:notify.keptSoonBody'),
      duration: 15000,
      action: { label: translate('queue:notify.view'), onClick: () => openQueue(first.job.id) }
    })
  }
  check(useJobsStore.getState())
  return useJobsStore.subscribe(check)
}
