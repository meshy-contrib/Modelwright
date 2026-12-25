import { memo, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Ban,
  Circle,
  CircleCheck,
  CirclePause,
  CircleSlash,
  CircleX,
  Copy,
  Ellipsis,
  FileInput,
  Image as ImageIcon,
  Images,
  ListTree,
  Send,
  SlidersHorizontal,
  SquareArrowOutUpRight,
  Trash2,
  Type,
  WandSparkles,
  X
} from 'lucide-react'
import type { Job, JobStep, JobStepStatus } from '@shared/domain/job'
import { isJobSettled } from '@shared/domain/job'
import { CostLabel, ErrorCallout, ProviderBadge, Thumb } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import type { Formatters } from '@/i18n'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, Spinner, cn, toast } from '@/ui'
import { CloudKeptLine } from './CloudKept'
import { JobNotices } from './JobNotices'
import { JobOutcome } from './JobOutcome'
import { JobProgress, useStepLabel, useStepNotice } from './JobProgress'
import { JobStatusBadge } from './JobStatusBadge'
import { ResumeJobButton } from './ResumeJobButton'
import { RetryJobButton } from './RetryJobButton'
import { StopJobButton } from './StopJobButton'
import { useJobActions } from './actions'
import { useAttentionSummary } from './attention'
import { focusStep, jobActions, jobElapsedMs, jobGlyph, runsOnInCloud, stepProgress, stoppedNote } from './model'
import type { JobGlyph } from './model'
import { useWaitText } from './wait'

const GLYPH: Record<JobGlyph, ReactNode> = {
  text: <Type aria-hidden strokeWidth={1.5} />,
  image: <ImageIcon aria-hidden strokeWidth={1.5} />,
  multiview: <Images aria-hidden strokeWidth={1.5} />,
  modelOp: <WandSparkles aria-hidden strokeWidth={1.5} />,
  postprocess: <SlidersHorizontal aria-hidden strokeWidth={1.5} />,
  deliver: <Send aria-hidden strokeWidth={1.5} />,
  import: <FileInput aria-hidden strokeWidth={1.5} />
}

const STEP_ICON: Record<JobStepStatus, ReactNode> = {
  pending: <Circle aria-hidden className="text-subtle" />,
  running: <Spinner size="sm" className="text-accent-text" />,
  waiting_stopped: <CirclePause aria-hidden className="text-warning" />,
  succeeded: <CircleCheck aria-hidden className="text-success" />,
  failed: <CircleX aria-hidden className="text-danger" />,
  skipped: <CircleSlash aria-hidden className="text-subtle" />,
  cancelled: <Ban aria-hidden className="text-subtle" />
}

function stepDuration(step: JobStep, f: Formatters): string | null {
  if (step.startedAt === null || step.finishedAt === null) return null
  const ms = Date.parse(step.finishedAt) - Date.parse(step.startedAt)
  return Number.isFinite(ms) && ms >= 0 ? f.duration(ms) : null
}

function StepList({ job }: { job: Job }) {
  const { t } = useTranslation('common')
  const f = useFormat()
  const stepLabel = useStepLabel()
  return (
    <ol className="mt-0.5 flex flex-col gap-1 border-t border-line pt-2">
      {job.steps.map((step) => {
        const credits = step.cost.actual ?? null
        const right = step.status === 'succeeded' ? stepDuration(step, f) : step.status === 'pending' ? null : t(`job.stepStatus.${step.status}`)
        return (
          <li key={step.id} className="flex items-center gap-2 text-sm">
            <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">{STEP_ICON[step.status]}</span>
            <span className={cn('min-w-0 flex-1 truncate', step.status === 'pending' || step.status === 'skipped' ? 'text-subtle' : 'text-muted')}>{stepLabel(step)}</span>
            {credits !== null && credits > 0 && <span className="shrink-0 text-xs text-subtle tabular-nums">{f.credits(credits, job.cost.estimate?.unit)}</span>}
            {right !== null && <span className="shrink-0 text-xs text-subtle tabular-nums">{right}</span>}
          </li>
        )
      })}
    </ol>
  )
}

export interface JobRowProps {
  job: Job
  /** Current time in ms for elapsed time and back-off countdown, 0 = not ticking. */
  now: number
  focused?: boolean
  onFocused?: () => void
  nested?: boolean
  /** Its group is still running: main keeps finished rows, 移除 is hidden. */
  kept?: boolean
}

export const JobRow = memo(function JobRow({ job, now, focused = false, onFocused, nested = false, kept = false }: JobRowProps) {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const stepLabel = useStepLabel()
  const stepNotice = useStepNotice()
  const attentionSummary = useAttentionSummary()
  const waitText = useWaitText()
  const { run, pending } = useJobActions()
  const [showSteps, setShowSteps] = useState(false)
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!focused) return
    ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const timer = setTimeout(() => onFocused?.(), 2400)
    return () => clearTimeout(timer)
  }, [focused, onFocused])

  const actions = kept ? jobActions(job).filter((action) => action !== 'remove') : jobActions(job)
  const busy = pending[job.id]
  const settled = isJobSettled(job.status)
  const step = focusStep(job)
  const elapsed = jobElapsedMs(job, job.status === 'running' && now > 0 ? now : Date.now())
  const attention = job.status === 'needs_attention' && job.attention !== null ? attentionSummary(job.attention) : null
  const stepIndex = job.currentStep !== null ? job.currentStep + 1 : null
  // without a bar the status line names the step
  const paused = job.status === 'waiting_stopped' || job.status === 'needs_attention'
  const hasBar = step !== null && (job.status === 'running' || (paused && stepProgress(step).value !== null))
  const unreported = job.cost.unreported === true
  const estimate = settled && job.status !== 'succeeded' && job.cost.actualCredits === null ? null : job.cost.estimate

  const facts: string[] = []
  if (job.status === 'running' && stepIndex !== null) facts.push(tc('job.stepOf', { index: stepIndex, total: job.steps.length }))
  if (job.status === 'queued' && !job.held && step !== null && step.queuePosition !== null && step.queuePosition > 0) {
    facts.push(tc('job.queuePosition', { count: step.queuePosition }))
  }
  if (job.status === 'waiting_stopped' && step !== null && !hasBar) facts.push(stepLabel(step))
  if (attention !== null) facts.push(attention.label)
  if (job.status === 'failed' && step !== null) facts.push(stepLabel(step))
  // finished rows name the work: one asset can have several jobs
  if (job.status === 'succeeded' || job.status === 'cancelled') facts.push(job.request.kind === 'modelOp' ? tc(`op.${job.request.op.op}`) : tc(`job.kind.${job.kind}`))
  if (job.status === 'succeeded' && elapsed !== null) facts.push(t('row.took', { time: f.duration(elapsed) }))
  if (settled && job.finishedAt !== null) facts.push(f.relativeTime(job.finishedAt))

  const waiting = waitText(job, now > 0 ? now : Date.now())
  let note: string | null = null
  if (waiting !== null) note = waiting
  else if (job.status === 'waiting_stopped') note = t(stoppedNote(job))
  else if (attention !== null) note = attention.detail
  else if (job.status === 'running' && step !== null) note = stepNotice(step)

  const copyId = (): void => {
    navigator.clipboard.writeText(job.id).then(
      () => toast.success(t('row.idCopied')),
      () => undefined
    )
  }

  const openAsButton = (job.status === 'succeeded' || (job.status === 'waiting_stopped' && !runsOnInCloud(job))) && actions.includes('open')
  const showsCost = (estimate !== null && estimate.basis !== 'unknown') || job.cost.actualCredits !== null || unreported
  const hasBottomLine = showsCost || openAsButton || actions.some((action) => action === 'stop' || action === 'resume' || action === 'retry' || action === 'resolve')
  const removeButton = (inline: boolean): ReactNode =>
    actions.includes('remove') ? (
      <IconButton
        label={t('action.remove')}
        size={inline ? 'xs' : 'sm'}
        loading={busy === 'remove'}
        className={inline ? '-my-1 -mr-1' : undefined}
        onClick={() => run('remove', job)}
      >
        <X aria-hidden />
      </IconButton>
    ) : null

  return (
    <article
      ref={ref}
      className={cn(
        'flex gap-2.5 rounded-md border p-2.5 transition-shadow duration-300',
        nested ? 'border-transparent bg-raised/60' : 'border-line bg-raised',
        job.status === 'needs_attention' && 'border-warning/35',
        focused && 'shadow-[0_0_0_2px_var(--color-accent)]'
      )}
    >
      <Thumb src={job.thumbnailUrl} icon={GLYPH[jobGlyph(job)]} size={44} fit="cover" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h4 className="min-w-0 flex-1 truncate text-base text-fg" title={job.title}>
            {job.title}
          </h4>
          {job.provider !== null && <ProviderBadge provider={job.provider} />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={t('row.more')} size="xs" tooltip={false} className="-my-1 -mr-1">
                <Ellipsis aria-hidden />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem icon={<ListTree aria-hidden />} onSelect={() => setShowSteps(!showSteps)}>
                {t(showSteps ? 'row.hideSteps' : 'row.showSteps')}
              </DropdownMenuItem>
              {actions.includes('open') && (
                <DropdownMenuItem icon={<SquareArrowOutUpRight aria-hidden />} onSelect={() => run('open', job)}>
                  {t('action.openAsset')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem icon={<Copy aria-hidden />} onSelect={copyId}>
                {t('row.copyId')}
              </DropdownMenuItem>
              {(actions.includes('abandon') || actions.includes('remove')) && <DropdownMenuSeparator />}
              {actions.includes('abandon') && (
                <DropdownMenuItem danger icon={<X aria-hidden />} onSelect={() => run('abandon', job)}>
                  {t('action.abandonJob')}
                </DropdownMenuItem>
              )}
              {actions.includes('remove') && (
                <DropdownMenuItem icon={<Trash2 aria-hidden />} onSelect={() => run('remove', job)}>
                  {t('action.remove')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex min-h-[18px] items-center gap-1.5 text-sm text-muted">
          <JobStatusBadge job={job} className="shrink-0" />
          {facts.length > 0 && <span className="min-w-0 flex-1 truncate">· {facts.join(' · ')}</span>}
          {job.status === 'running' && elapsed !== null && (
            <span className="ml-auto shrink-0 text-subtle tabular-nums" title={t('row.elapsed', { time: f.duration(elapsed) })}>
              {f.duration(elapsed, 'clock')}
            </span>
          )}
          {!hasBottomLine && <span className="ml-auto flex shrink-0 items-center">{removeButton(true)}</span>}
        </div>

        <JobProgress job={job} />

        {note !== null && (
          <p className={cn('text-sm', job.status === 'needs_attention' ? 'text-muted' : 'text-subtle')}>{note}</p>
        )}

        {job.status === 'failed' && job.error !== null && <ErrorCallout compact error={job.error} />}

        <CloudKeptLine job={job} />

        <JobNotices job={job} />

        {settled && <JobOutcome job={job} />}

        {showSteps && <StepList job={job} />}

        {hasBottomLine && (
          <div className="flex min-h-7 flex-wrap items-center gap-1.5">
            <CostLabel estimate={estimate} actualCredits={job.cost.actualCredits} settled={settled} unreported={unreported} />
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {actions.includes('resolve') && (
                <Button size="sm" variant="primary" loading={busy === 'resolve'} onClick={() => run('resolve', job)}>
                  {t('action.resolve')}
                </Button>
              )}
              <ResumeJobButton job={job} />
              {actions.includes('abandon') && job.status === 'waiting_stopped' && (
                <Button size="sm" variant="ghost" loading={busy === 'abandon'} onClick={() => run('abandon', job)}>
                  {t('action.abandon')}
                </Button>
              )}
              <RetryJobButton job={job} />
              {openAsButton && (
                <Button size="sm" variant="secondary" onClick={() => run('open', job)}>
                  {t('action.open')}
                </Button>
              )}
              <StopJobButton job={job} variant="outline" />
              {removeButton(false)}
            </div>
          </div>
        )}
      </div>
    </article>
  )
})
