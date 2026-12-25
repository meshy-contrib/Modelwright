import type { ReactNode } from 'react'
import { ListChecks, RotateCw, TriangleAlert, X } from 'lucide-react'
import type { Job } from '@shared/domain/job'
import { CostLabel, ErrorCallout, Thumb } from '@/features/common'
import { JobProgress, JobStatusBadge, ResumeJobButton, RetryJobButton, StopJobButton, focusStep, jobElapsedMs, stepProgress, stoppedNote, useAttentionSummary, useJobActions, useStepLabel, useStepNotice } from '@/features/queue'
import { useNow } from '@/hooks'
import { i18n, useFormat, useTranslation } from '@/i18n'
import { isJobActive, openQueue } from '@/stores'
import { Button, IconButton, Progress, Spinner, cn } from '@/ui'

export interface JobOverlayProps {
  job: Job
  /** Card over the dimmed stage, slim card over the job's own model, or a pill while another asset is shown. */
  mode: 'full' | 'docked' | 'elsewhere'
  compact?: boolean
  onShow?: () => void
  onDismiss: () => void
}

/** Stage inside a local step ("生成 LOD"), null when it would repeat the step's label. */
function useStageText(job: Job): string | null {
  const { t } = useTranslation('workspace')
  const stepLabel = useStepLabel()
  const step = focusStep(job)
  const stage = step?.stage ?? null
  if (step === null || stage === null || !i18n.exists(`workspace:job.stage.${stage}`)) return null
  const text = t(`job.stage.${stage}`)
  return stepLabel(step).includes(text) ? null : text
}

function Facts({ job }: { job: Job }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const running = job.status === 'running'
  const now = useNow(1000, running)
  const elapsed = jobElapsedMs(job, running ? now : Date.now())
  const stepIndex = job.currentStep !== null ? job.currentStep + 1 : null
  const local = job.provider === null && job.cost.estimate === null && job.cost.actualCredits === null
  // the demo engine is free
  const estimate = job.cost.estimate
  const free = estimate !== null && estimate.basis === 'list_price' && estimate.max === 0 && (job.cost.actualCredits ?? 0) === 0
  const facts: ReactNode[] = []
  if (running && stepIndex !== null && job.steps.length > 1) facts.push(<span key="step">{t('common:job.stepOf', { index: stepIndex, total: job.steps.length })}</span>)
  if (elapsed !== null) {
    facts.push(
      <span key="elapsed" className="tabular-nums">
        {t('queue:row.elapsed', { time: f.duration(elapsed, 'clock') })}
      </span>
    )
  }
  facts.push(
    local ? (
      <span key="cost">{t('job.free')}</span>
    ) : free ? (
      <span key="cost">
        {t('common:cost.free')}
      </span>
    ) : (
      <CostLabel key="cost" estimate={estimate} actualCredits={job.cost.actualCredits} />
    )
  )
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
      {facts}
    </p>
  )
}

function Body({ job, onDismiss }: { job: Job; onDismiss: () => void }) {
  const { t } = useTranslation('workspace')
  const { run, pending } = useJobActions()
  const attentionSummary = useAttentionSummary()
  const stage = useStageText(job)
  const stepNotice = useStepNotice()
  const busy = pending[job.id]

  if (job.status === 'failed') {
    return (
      <ErrorCallout
        compact
        error={job.error ?? { kind: 'internal', message: 'The job failed', retryable: true }}
        title={t('job.failed')}
        onDismiss={onDismiss}
        action={
          <>
            <Button size="sm" variant="ghost" leadingIcon={<ListChecks aria-hidden />} onClick={() => openQueue(job.id)}>
              {t('job.viewQueue')}
            </Button>
            <RetryJobButton job={job} variant="outline" leadingIcon={<RotateCw aria-hidden />} />
          </>
        }
      />
    )
  }

  if (job.status === 'needs_attention' && job.attention !== null) {
    const { label, detail } = attentionSummary(job.attention)
    return (
      <div className="flex flex-col gap-2.5">
        <p className="flex items-start gap-2 text-base text-fg">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {label} · {detail}
        </p>
        <JobProgress job={job} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="ghost" loading={busy === 'abandon'} onClick={() => run('abandon', job)}>
            {t('queue:action.abandonJob')}
          </Button>
          <Button size="sm" variant="primary" onClick={() => run('resolve', job)}>
            {t('queue:action.resolve')}
          </Button>
        </div>
      </div>
    )
  }

  if (job.status === 'waiting_stopped') {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-sm text-muted">{t(`queue:${stoppedNote(job)}`)}</p>
        <JobProgress job={job} />
        <Facts job={job} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="ghost" loading={busy === 'abandon'} onClick={() => run('abandon', job)}>
            {t('queue:action.abandonJob')}
          </Button>
          <ResumeJobButton job={job} variant="primary" />
        </div>
      </div>
    )
  }

  // queued or running
  const waiting = job.status === 'queued'
  const focused = waiting ? null : focusStep(job)
  const ahead = focused?.queuePosition ?? null
  const notice = focused === null ? null : stepNotice(focused)
  const below = notice ?? stage ?? (ahead !== null && ahead > 0 ? t('common:job.queuePosition', { count: ahead }) : null)
  return (
    <div className="flex flex-col gap-2.5">
      {waiting && job.held ? (
        <p className="text-sm text-muted">
          {t('job.held')}
        </p>
      ) : waiting ? (
        <Progress variant="indeterminate" size="sm" label={t('job.queued')} />
      ) : (
        <JobProgress job={job} size="md" />
      )}
      {below !== null && !waiting && (
        <p className="-mt-1 text-xs text-subtle">
          {below}
        </p>
      )}
      <div className="flex items-end justify-between gap-3">
        <Facts job={job} />
        <StopJobButton job={job} variant="outline" className="shrink-0" />
      </div>
      {job.status === 'running' && job.stopMode === 'none' && <p className="text-xs text-subtle">{t('job.cannotCancel')}</p>}
    </div>
  )
}

export function JobOverlay({ job, mode, compact = false, onShow, onDismiss }: JobOverlayProps) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const stepLabel = useStepLabel()
  if (job.status === 'succeeded' || job.status === 'cancelled') return null
  const moving = isJobActive(job)
  const caption = moving ? t(`job.title.${job.kind}`) : t(`common:job.kind.${job.kind}`)

  if (mode === 'docked' && compact && moving) {
    const step = focusStep(job)
    const progress = step === null || job.status !== 'running' ? null : stepProgress(step)
    return (
      <div
        role="status"
        aria-label={caption}
        className="pointer-events-auto flex h-8 max-w-full items-center gap-2 rounded-full border border-line-strong/70 bg-panel/85 pr-1 pl-3 text-sm shadow-toolbar backdrop-blur-md"
      >
        <Spinner size="sm" className="shrink-0 text-accent-text" />
        <span className="min-w-0 truncate text-fg">{job.status === 'queued' || step === null ? t('job.queued') : stepLabel(step)}</span>
        {progress !== null && progress.value !== null && <span className="shrink-0 text-muted tabular-nums">{f.percent(progress.value, progress.variant === 'estimated')}</span>}
        <StopJobButton job={job} variant="ghost" className="h-6 shrink-0 px-2" />
        <IconButton label={t('job.dismiss')} size="xs" tooltip={false} onClick={onDismiss}>
          <X aria-hidden />
        </IconButton>
      </div>
    )
  }

  if (mode === 'elsewhere') {
    return (
      <div
        role="status"
        className="pointer-events-auto flex h-8 max-w-full items-center gap-2 rounded-full border border-line-strong/70 bg-panel/85 pr-1 pl-3 text-sm shadow-toolbar backdrop-blur-md"
      >
        {moving ? <Spinner size="sm" className="text-accent-text" /> : <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />}
        <span className="min-w-0 truncate text-fg">{job.title}</span>
        <JobStatusBadge job={job} />
        {onShow !== undefined && (
          <Button size="sm" variant="ghost" className="h-6 px-2" onClick={onShow}>
            {t('job.show')}
          </Button>
        )}
        <IconButton label={t('job.dismiss')} size="xs" tooltip={false} onClick={onDismiss}>
          <X aria-hidden />
        </IconButton>
      </div>
    )
  }

  const card = (
    <section
      aria-label={caption}
      className={cn(
        'pointer-events-auto flex w-full flex-col gap-3 rounded-lg border border-line-strong/80 bg-panel/90 shadow-overlay backdrop-blur-md',
        mode === 'full' ? 'max-w-[400px] p-4' : 'p-3'
      )}
    >
      <header className="flex items-center gap-2.5">
        {mode === 'full' && <Thumb src={job.thumbnailUrl} size={36} fit="cover" />}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs text-subtle">
            {caption}
          </span>
          <h3 className="truncate text-md font-semibold text-fg" title={job.title}>
            {job.title}
          </h3>
        </div>
        {job.status !== 'running' && job.status !== 'failed' && <JobStatusBadge job={job} />}
        {(!moving || mode === 'docked') && job.status !== 'failed' && (
          <IconButton label={t('job.dismiss')} size="xs" onClick={onDismiss}>
            <X aria-hidden />
          </IconButton>
        )}
      </header>
      <Body job={job} onDismiss={onDismiss} />
    </section>
  )

  if (mode === 'docked') return card
  return (
    <div className="pointer-events-auto absolute inset-0 z-10 flex items-center justify-center bg-raised/70 p-6 backdrop-blur-[2px]">
      {card}
    </div>
  )
}
