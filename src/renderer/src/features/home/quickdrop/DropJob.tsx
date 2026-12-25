import { CircleCheck, Image as ImageIcon, ListChecks, SquareArrowOutUpRight, TriangleAlert, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { isDeliveryTerminal } from '@shared/domain/engine'
import { isJobSettled } from '@shared/domain/job'
import { SampleBadge } from '@/features/assets/components'
import { CostLabel, ErrorCallout, ProviderBadge, Thumb } from '@/features/common'
import { JobNotices, JobOutcome, JobProgress, JobStatusBadge, ResumeJobButton, RetryJobButton, StopJobButton, canRun, resultTarget, stoppedNote, useAttentionSummary, useJobActions, useWaitText } from '@/features/queue'
import { useText, useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { openQueue, useEngineStore, useJob } from '@/stores'
import { Button, IconButton, cn } from '@/ui'
import { dropResult } from './result'
import { dismissDrop } from './store'
import type { DropItem } from './store'

export function DropJob({ item }: { item: DropItem }) {
  const { t } = useTranslation('home')
  const text = useText()
  const navigate = useNavigate()
  const { run, pending } = useJobActions()
  const waitText = useWaitText()
  const attentionSummary = useAttentionSummary()
  const live = useJob(item.jobId)
  // the `jobs:create` answer stands in until the queue has the job
  const job = live ?? (item.jobSeen ? null : item.job)

  const deliveryId = job?.steps.find((step) => step.kind === 'deliver')?.deliveryId ?? null
  const deliveries = useEngineStore((s) => s.deliveries)
  const delivery = deliveryId !== null ? deliveries.find((row) => row.id === deliveryId) : undefined
  const deliveriesStatus = useEngineStore((s) => s.deliveriesStatus)

  if (job === null) return null
  const settled = isJobSettled(job.status)
  const target = resultTarget(job)
  const attention = job.attention !== null ? attentionSummary(job.attention) : null
  const stepIndex = job.currentStep !== null ? job.currentStep + 1 : null
  const result = dropResult(job, deliveries, deliveriesStatus === 'ready' || deliveriesStatus === 'error')
  const estimate = settled && job.status !== 'succeeded' && job.cost.actualCredits === null ? null : job.cost.estimate
  const free = job.cost.estimate !== null && job.cost.estimate.basis !== 'unknown' && job.cost.estimate.max <= 0 && (job.cost.actualCredits ?? 0) <= 0
  const gaveUp = job.status === 'cancelled' && delivery !== undefined && delivery.status === 'cancelled' && delivery.decision !== null
  // one-click deliveries have no plan step that could show these
  const warnings = settled && delivery !== undefined && isDeliveryTerminal(delivery.status) ? delivery.warnings : []
  const waiting = job.status === 'queued' ? (job.held ? t('job.held') : (waitText(job, Date.now()) ?? t('job.queued'))) : waitText(job, Date.now())

  return (
    <article
      className={cn('flex gap-4 rounded-lg border bg-panel p-3.5', job.status === 'needs_attention' ? 'border-warning/40' : job.status === 'failed' ? 'border-danger/35' : 'border-line')}
    >
      <Thumb src={job.thumbnailUrl ?? item.prepared?.prepared.url} size={64} fit="contain" icon={<ImageIcon aria-hidden strokeWidth={1.5} />} className="rounded-md" />

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="min-w-0 truncate text-base font-semibold text-fg" title={job.title}>
            {job.title}
          </h3>
          {job.provider !== null && <ProviderBadge provider={job.provider} />}
          {job.provider === 'demo' && job.status === 'succeeded' && <SampleBadge />}
          <JobStatusBadge job={job} className="shrink-0" />
          {job.status === 'running' && stepIndex !== null && <span className="shrink-0 text-sm text-subtle tabular-nums">{t('common:job.stepOf', { index: stepIndex, total: job.steps.length })}</span>}
          <span className="flex-1" />
          {free ? (
            <span className="shrink-0 text-xs text-subtle">
              {t('common:cost.free')}
            </span>
          ) : (
            <CostLabel estimate={estimate} actualCredits={job.cost.actualCredits} settled={settled} unreported={job.cost.unreported === true} />
          )}
        </div>

        <JobProgress job={job} />

        {/* running jobs too: the picture is uploaded before the job waits for its slot */}
        {waiting !== null && (
          <p className="text-sm text-subtle">
            {waiting}
          </p>
        )}
        {attention !== null && (
          <p className="text-sm text-muted">
            {attention.label} · {attention.detail}
          </p>
        )}
        {job.status === 'waiting_stopped' && (
          <p className="text-sm text-muted">
            {t(`queue:${stoppedNote(job)}`)}
          </p>
        )}
        {job.status === 'failed' && job.error !== null && <ErrorCallout compact error={job.error} />}
        {job.status === 'cancelled' && (
          <p className="text-sm text-subtle">
            {t(gaveUp ? 'job.gaveUpDelivery' : 'job.cancelled')}
          </p>
        )}
        {job.status === 'succeeded' && (
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <CircleCheck aria-hidden className="size-3.5 shrink-0 text-success" />
            {result.kind === 'record' ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0">{t(`common:delivery.status.${result.delivery.status}`)}</span>
                <span className="shrink-0 text-subtle">·</span>
                <span className="min-w-0 truncate" title={result.delivery.targetDir ?? undefined}>
                  {result.delivery.targetDir !== null ? `${result.delivery.projectName}/${result.delivery.targetDir}` : result.delivery.projectName}
                </span>
                {!isDeliveryTerminal(result.delivery.status) && <span className="shrink-0 text-subtle">…</span>}
              </span>
            ) : (
              <span className="truncate">
                {t(`job.result.${result.kind}`)}
              </span>
            )}
          </p>
        )}
        <JobNotices job={job} />
        {settled && <JobOutcome job={job} />}
        {warnings.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-0.5">
            {warnings.map((warning, index) => (
              <li key={`${warning.code ?? 'other'}:${index}`} className="flex min-w-0 items-start gap-1.5 text-sm text-muted">
                <span className="flex h-[18px] shrink-0 items-center">
                  <TriangleAlert aria-hidden className="size-3.5 text-warning" />
                </span>
                <span className="min-w-0">{text(warning)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 self-center">
        {canRun(job, 'resolve') && (
          <Button size="sm" variant="primary" loading={pending[job.id] === 'resolve'} onClick={() => run('resolve', job)}>
            {t('job.resolve')}
          </Button>
        )}
        <ResumeJobButton job={job} />
        <RetryJobButton job={job} />
        {target !== null && (
          <Button size="sm" variant={job.status === 'succeeded' ? 'primary' : 'secondary'} leadingIcon={<SquareArrowOutUpRight aria-hidden />} onClick={() => void navigate(workspacePath(target))}>
            {t('job.open')}
          </Button>
        )}
        <StopJobButton job={job} variant="outline" />
        <Button size="sm" variant="ghost" leadingIcon={<ListChecks aria-hidden />} onClick={() => openQueue(job.id)}>
          {t('job.queue')}
        </Button>
        {settled && (
          <IconButton label={t('strip.dismiss')} size="sm" onClick={() => dismissDrop(item.id)}>
            <X aria-hidden />
          </IconButton>
        )}
      </div>
    </article>
  )
}
