// Job actions of the queue drawer, the stop buttons and the pages, with the questions asked before them.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import type { BatchId, JobId } from '@shared/common'
import type { Job } from '@shared/domain/job'
import { useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { closeQueue, useJob, useJobsStore, useSettingsStore, useUiStore } from '@/stores'
import { toast } from '@/ui'
import { selectBatch, selectJobsOfBatch } from '@/stores/jobs'
import { AttentionDialog } from './AttentionDialog'
import { ResumeBatchDialog, StopBatchDialog } from './BatchDialogs'
import { RetryDialog } from './RetryDialog'
import { AbandonDialog, RemoveUnsavedDialog, StopDialog } from './StopDialogs'
import { canRun, groupKindOf, groupStopAsks, resultTarget } from './model'
import type { JobAction } from './model'
import { retryAcks, retryAsksFirst, retryQuote, retryQuoteOf, sendRetry } from './retry'

export type SendJobAction = (job: Job, action: Exclude<JobAction, 'open'>, call: () => Promise<unknown>) => Promise<void>

export interface JobActionsApi {
  run: (action: JobAction, job: Job) => void
  stopBatch: (batchId: BatchId) => void
  resumeBatch: (batchId: BatchId) => void
  retryJobs: (jobs: readonly Job[]) => void
  clearFinished: () => void
  pending: Readonly<Record<string, JobAction>>
  clearing: boolean
}

type DialogState =
  /** `removeUnsaved`: failed job whose downloaded result is not in the library yet. */
  | { kind: 'stop' | 'abandon' | 'attention' | 'removeUnsaved'; jobId: JobId }
  | { kind: 'stopBatch' | 'resumeBatch'; batchId: BatchId }
  /** `asked`: retry cost by job id, as reported by main. */
  | { kind: 'retry'; jobIds: JobId[]; asked: Record<string, number> }
  | null

const DIALOG_ACTION = { stop: 'stop', abandon: 'abandon', attention: 'resolve', removeUnsaved: 'remove' } as const satisfies Record<string, JobAction>

const JobActionsContext = createContext<JobActionsApi | null>(null)

const ignore = (): void => undefined

/** How long a dialog waits for the queue drawer to open. */
const DRAWER_WAIT_MS = 1000

// Waits until an opening queue drawer has taken the focus.
function afterQueueDrawer(show: () => void): void {
  const panel = (): Element | null => document.querySelector('[data-queue-drawer]')
  if (!useUiStore.getState().queueOpen || panel() !== null) {
    show()
    return
  }
  const started = Date.now()
  const check = (): void => {
    const drawer = panel()
    const waiting = useUiStore.getState().queueOpen && (drawer === null || !drawer.contains(document.activeElement))
    if (waiting && Date.now() - started < DRAWER_WAIT_MS) setTimeout(check, 16)
    else show()
  }
  setTimeout(check, 16)
}

export function useJobActions(): JobActionsApi {
  const api = useContext(JobActionsContext)
  if (api === null) throw new Error('useJobActions() needs <JobActionsProvider> above it (the app shell mounts one)')
  return api
}

export function JobActionsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('queue')
  const navigate = useNavigate()
  const [pending, setPending] = useState<Record<string, JobAction>>({})
  const [clearing, setClearing] = useState(false)
  const [dialog, setDialog] = useState<DialogState>(null)
  const close = useCallback(() => setDialog(null), [])
  const raise = useCallback((next: NonNullable<DialogState>): void => afterQueueDrawer(() => setDialog(next)), [])

  const send = useCallback<SendJobAction>(
    async (job, action, call) => {
      setPending((current) => ({ ...current, [job.id]: action }))
      try {
        await call()
      } catch (thrown) {
        presentError(thrown, { title: t(`failed.${action}`), id: `job-${action}-${job.id}` })
        throw thrown
      } finally {
        setPending((current) => {
          const { [job.id]: _done, ...rest } = current
          return rest
        })
      }
    },
    [t]
  )

  const retrying = useRef(new Set<JobId>())

  const retryJobs = useCallback(
    (jobs: readonly Job[], confirmed: { asked: Record<string, number> } | null = null): void => {
      const open = jobs.filter((job) => canRun(job, 'retry') && !retrying.current.has(job.id))
      if (open.length === 0) return
      // settings not loaded: ask for any cost
      const limit = useSettingsStore.getState().settings?.defaults.confirmCostAboveCredits ?? 0
      if (confirmed === null && retryAsksFirst(retryQuoteOf(open), limit)) {
        raise({ kind: 'retry', jobIds: open.map((job) => job.id), asked: {} })
        return
      }
      const refused: Record<string, number> = {}
      const sends = open.map((job) => {
        retrying.current.add(job.id)
        const quote = retryQuote(job)
        const amount = Math.max(quote.amount, confirmed?.asked[job.id] ?? 0)
        const acks = confirmed !== null && amount > 0 ? retryAcks({ ...quote, amount }) : null
        return send(job, 'retry', async () => {
          const outcome = await sendRetry(job.id, acks)
          if (outcome.status === 'needs_confirmation') refused[job.id] = outcome.amount ?? amount
        })
          .catch(ignore)
          .finally(() => retrying.current.delete(job.id))
      })
      void Promise.all(sends).then(() => {
        const ids = open.map((job) => job.id).filter((id) => refused[id] !== undefined)
        if (ids.length > 0) raise({ kind: 'retry', jobIds: ids, asked: refused })
      })
    },
    [send]
  )

  const run = useCallback(
    (action: JobAction, job: Job): void => {
      if (!canRun(job, action)) return
      const jobs = useJobsStore.getState()
      switch (action) {
        case 'stop':
          if (job.status === 'queued') send(job, 'stop', () => jobs.stop(job.id)).catch(ignore)
          else raise({ kind: 'stop', jobId: job.id })
          break
        case 'abandon':
          raise({ kind: 'abandon', jobId: job.id })
          break
        case 'resolve':
          raise({ kind: 'attention', jobId: job.id })
          break
        case 'resume':
          send(job, 'resume', () => jobs.resume(job.id)).catch(ignore)
          break
        case 'retry':
          retryJobs([job])
          break
        case 'remove':
          send(job, 'remove', async () => {
            const { unsaved } = await jobs.remove([job.id])
            if (unsaved.includes(job.id)) raise({ kind: 'removeUnsaved', jobId: job.id })
          }).catch(ignore)
          break
        case 'open': {
          const target = resultTarget(job)
          if (target === null) break
          closeQueue()
          void navigate(workspacePath(target))
          break
        }
      }
    },
    [navigate, send, retryJobs, raise]
  )

  const clearFinished = useCallback((): void => {
    setClearing(true)
    useJobsStore
      .getState()
      .remove(null)
      .then(({ unsaved }) => {
        if (unsaved.length > 0) toast.info(t('clearKept', { count: unsaved.length }), { id: 'job-clear-kept' })
      })
      .catch((thrown: unknown) => presentError(thrown, { title: t('failed.clear'), id: 'job-clear' }))
      .finally(() => setClearing(false))
  }, [t])

  const stopBatch = useCallback(
    (batchId: BatchId): void => {
      const state = useJobsStore.getState()
      const members = selectJobsOfBatch(state, batchId)
      if (groupStopAsks(groupKindOf(selectBatch(state, batchId) ?? null, members), members)) raise({ kind: 'stopBatch', batchId })
      else state.stopBatch(batchId).catch((thrown: unknown) => presentError(thrown, { title: t('failed.stopRun'), id: `batch-stop-${batchId}` }))
    },
    [raise, t]
  )

  const resumeBatch = useCallback(
    (batchId: BatchId): void => {
      const state = useJobsStore.getState()
      if (groupKindOf(selectBatch(state, batchId) ?? null, selectJobsOfBatch(state, batchId)) === 'generate') raise({ kind: 'resumeBatch', batchId })
      else state.resumeBatch(batchId, null).catch((thrown: unknown) => presentError(thrown, { title: t('failed.resumeRun'), id: `batch-resume-${batchId}` }))
    },
    [raise, t]
  )

  const api = useMemo<JobActionsApi>(
    () => ({
      run,
      stopBatch,
      resumeBatch,
      retryJobs: (jobs) => retryJobs(jobs),
      clearFinished,
      pending,
      clearing
    }),
    [run, stopBatch, resumeBatch, retryJobs, clearFinished, pending, clearing]
  )

  return (
    <JobActionsContext value={api}>
      {children}
      {dialog !== null &&
        (dialog.kind === 'retry' ? (
          <RetryDialog
            jobIds={dialog.jobIds}
            asked={dialog.asked}
            onClose={close}
            onConfirm={(jobs) => {
              const asked = dialog.asked
              close()
              retryJobs(jobs, { asked })
            }}
          />
        ) : 'jobId' in dialog ? (
          <JobDialog dialog={dialog} close={close} send={send} />
        ) : (
          <BatchDialog dialog={dialog} close={close} />
        ))}
    </JobActionsContext>
  )
}

function JobDialog({ dialog, close, send }: { dialog: Extract<DialogState, { jobId: JobId }>; close: () => void; send: SendJobAction }) {
  const job = useJob(dialog.jobId)
  const stale = job === undefined || !canRun(job, DIALOG_ACTION[dialog.kind])
  useEffect(() => {
    if (stale) close()
  }, [stale, close])
  if (job === undefined || stale) return null
  const jobs = useJobsStore.getState()
  switch (dialog.kind) {
    case 'stop':
      return <StopDialog job={job} onClose={close} onConfirm={() => send(job, 'stop', () => jobs.stop(job.id))} />
    case 'abandon':
      return <AbandonDialog onClose={close} onConfirm={() => send(job, 'abandon', () => jobs.abandon(job.id))} />
    case 'attention':
      return <AttentionDialog job={job} onClose={close} send={send} />
    case 'removeUnsaved':
      return <RemoveUnsavedDialog onClose={close} onConfirm={() => send(job, 'remove', () => jobs.remove([job.id], true))} />
  }
}

function BatchDialog({ dialog, close }: { dialog: Extract<DialogState, { batchId: BatchId }>; close: () => void }) {
  return dialog.kind === 'stopBatch' ? <StopBatchDialog batchId={dialog.batchId} onClose={close} /> : <ResumeBatchDialog batchId={dialog.batchId} onClose={close} />
}
