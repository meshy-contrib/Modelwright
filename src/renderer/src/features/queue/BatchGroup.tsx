import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, Layers, Send, SlidersHorizontal } from 'lucide-react'
import type { BatchId, JobId } from '@shared/common'
import type { BatchKind, BatchSummary, Job } from '@shared/domain/job'
import { useFormat, useTranslation } from '@/i18n'
import { Button, Callout, Progress, cn } from '@/ui'
import { JobRow } from './JobRow'
import { useJobActions } from './actions'
import { canRun, groupCanStop, groupFacts, runSubject } from './model'
import type { QueueGroup } from './model'
import { retryQuoteOf } from './retry'
import { useRunTitle } from './runTitle'
import { waitCountsDown } from './wait'

export interface BatchGroupProps {
  batchId: BatchId
  kind: BatchKind
  /** null before the first `batch` event */
  batch: BatchSummary | null
  jobs: Job[]
  group: QueueGroup
  now: number
  focusJobId: JobId | null
  onFocused: () => void
}

const ICON: Record<BatchKind, ReactNode> = {
  generate: <Layers aria-hidden className="size-4 shrink-0 text-accent-text" />,
  postprocess: <SlidersHorizontal aria-hidden className="size-4 shrink-0 text-accent-text" />,
  deliver: <Send aria-hidden className="size-4 shrink-0 text-accent-text" />
}

/** One batch or run: progress, cost against its cap, actions, and its jobs (folded while none needs a look). */
export function BatchGroup({ batchId, kind, batch, jobs, group, now, focusJobId, onFocused }: BatchGroupProps) {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const { stopBatch, resumeBatch, retryJobs, pending } = useJobActions()
  const holdsFocus = focusJobId !== null && jobs.some((job) => job.id === focusJobId)
  const [open, setOpen] = useState(group === 'attention' || group === 'running')
  useEffect(() => {
    if (holdsFocus) setOpen(true)
  }, [focusJobId, holdsFocus])

  const facts = groupFacts(batch, jobs)
  const canStop = groupCanStop(kind, facts, jobs)
  const canResume = facts.held > 0
  const failed = jobs.filter((job) => canRun(job, 'retry'))
  const retryQuote = retryQuoteOf(failed)
  const retrying = failed.some((job) => pending[job.id] === 'retry')

  const used = batch?.actualCredits ?? null
  const estimated = batch?.estimatedCredits ?? null
  const unreported = batch?.unreported === true
  const cost: string[] = []
  if (unreported) {
    if (used !== null && estimated !== null) cost.push(t('batch.costPartial', { used: f.credits(used), estimated: f.credits(estimated) }))
    else if (used !== null) cost.push(t('batch.costPartialOnly', { used: f.credits(used) }))
    else if (estimated !== null) cost.push(t('batch.costNotReported', { estimated: f.credits(estimated) }))
    else cost.push(tc('cost.unreported'))
  } else if ((used ?? 0) !== 0 || (estimated ?? 0) !== 0) {
    if (used !== null && estimated !== null) cost.push(t('batch.cost', { used: f.credits(used), estimated: f.credits(estimated) }))
    else if (used !== null) cost.push(t('batch.costUsedOnly', { used: f.credits(used) }))
    else if (estimated !== null) cost.push(`≈ ${f.credits(estimated)}`)
  }
  if (batch !== null && batch.budgetCapCredits !== null) cost.push(t('batch.cap', { cap: f.credits(batch.budgetCapCredits) }))

  // a run is named by its work ("后处理 · 20 个资产 · 移动端·低端机")
  const run = kind !== 'generate'
  const runTitle = useRunTitle()
  const name = kind !== 'generate' ? runTitle(kind, facts.total, runSubject(jobs)) : (batch?.name ?? t('batch.fallbackName'))

  const line: Array<{ id: string; text: string; tone?: string }> = [{ id: 'progress', text: t('batch.progress', { done: f.number(facts.settled), total: f.number(facts.total) }) }]
  const n = (count: number): { count: number; formatted: string } => ({ count, formatted: f.number(count) })
  if (facts.failed > 0) line.push({ id: 'failed', text: t('batch.failed', n(facts.failed)), tone: 'text-danger' })
  if (facts.attention > 0) line.push({ id: 'attention', text: t('summary.attention', n(facts.attention)), tone: 'text-warning' })
  if (facts.held > 0) line.push({ id: 'held', text: t('batch.held', n(facts.held)) })
  if (facts.running > 0) line.push({ id: 'running', text: t('summary.running', n(facts.running)) })
  if (facts.queued > 0) line.push({ id: 'queued', text: t('summary.queued', n(facts.queued)) })

  return (
    <section className="flex flex-col rounded-md border border-line bg-panel">
      <div className="flex flex-col gap-1.5 p-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <button
            type="button"
            aria-expanded={open}
            aria-label={t('batch.toggleLabel', { action: t(open ? (run ? 'run.collapse' : 'batch.collapse') : run ? 'run.expand' : 'batch.expand'), name })}
            className="-m-1 flex max-w-[calc(100%+8px)] min-w-0 flex-auto cursor-default items-center gap-2 rounded-sm p-1 text-left"
            onClick={() => setOpen(!open)}
          >
            <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-subtle transition-transform duration-150', open && 'rotate-90')} />
            {ICON[kind]}
            <span className="min-w-0 truncate text-base text-fg" title={name}>
              {name}
            </span>
          </button>
          {(failed.length > 0 || canResume || canStop) && (
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {failed.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={retrying}
                  onClick={() => retryJobs(failed)}
                >
                  {retryQuote.estimate !== null
                    ? t('action.withCost', { action: t('action.retryFailed', { count: failed.length }), cost: f.costEstimate(retryQuote.estimate) })
                    : t('action.retryFailed', { count: failed.length })}
                </Button>
              )}
              {canResume && (
                <Button size="sm" variant="secondary" onClick={() => resumeBatch(batchId)}>
                  {t(run ? 'run.resume' : 'batch.resume')}
                </Button>
              )}
              {canStop && (
                <Button size="sm" variant="outline" onClick={() => stopBatch(batchId)}>
                  {t(run ? 'run.stop' : 'batch.stop')}
                </Button>
              )}
            </div>
          )}
        </div>
        <Progress
          size="xs"
          value={facts.settled}
          max={Math.max(facts.total, 1)}
          tone={facts.attention > 0 ? 'warning' : facts.failed > 0 && facts.settled === facts.total ? 'danger' : 'accent'}
          aria-label={name}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
          <span className="flex min-w-0 flex-wrap text-muted tabular-nums">
            {line.map((part, index) => (
              <span key={part.id} className={cn('whitespace-pre', part.tone)}>
                {part.text}
                {index < line.length - 1 && <span className="text-subtle"> · </span>}
              </span>
            ))}
          </span>
          {cost.length > 0 && (
            <span className="ml-auto text-subtle tabular-nums">{cost.join(' · ')}</span>
          )}
        </div>
        {batch?.budgetStopped === true && batch.budgetCapCredits !== null && (
          <Callout tone="warning" compact>
            {t('batch.budgetStopped', { cap: f.credits(batch.budgetCapCredits), ...n(facts.held) })}
          </Callout>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-1 border-t border-line p-1.5">
          {jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              nested
              kept={facts.settled < facts.total}
              now={job.status === 'running' || waitCountsDown(job) ? now : 0}
              focused={job.id === focusJobId}
              onFocused={onFocused}
            />
          ))}
        </div>
      )}
    </section>
  )
}
