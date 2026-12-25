// Step 4 of the send dialog. The job covers queue, cloud conversion and questions, the delivery record covers the files
// (写入中 → 已通知编辑器 → 已导入).

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Ban, CircleCheck, CircleDashed, CircleX, Clock, LocateFixed, RotateCw, TriangleAlert } from 'lucide-react'
import type { AppError, JobId, VersionId } from '@shared/common'
import type { ConnectedEditor, Delivery, DeliveryOptions, DeliveryWarning, DeliveryWarningCode, FormatChoice, ServiceLevel, UnityProject } from '@shared/domain/engine'
import { DELIVERED_STATUSES } from '@shared/domain/engine'
import type { DeliverJobRequest, Job } from '@shared/domain/job'
import { AssetThumb, ErrorCallout, Thumb } from '@/features/common'
import { JobProgress, retryQuote, showJobInPlace, useJobActions } from '@/features/queue'
import { useFormat, useText, useTranslation } from '@/i18n'
import { openQueue, useEngineStore, useJob } from '@/stores'
import { Button, Callout, Spinner, cn } from '@/ui'
import { JobFormatQuestion } from '../components/JobFormatQuestion'
import { DeliveryStatusLabel, FormatBadge, LevelBadge } from '../components/badges'
import { givenUpQuestion, playgroundNextKey, pluginWarningsOf, sceneReceiptKey, warningOf } from '../model'
import { revealInUnity } from '../reveal'
import type { RevealOutcome } from '../reveal'
import { displayName, thumbnailOf } from './PlanList'
import type { ResolvedVersion } from './resolveVersions'

export interface SentItem {
  versionId: VersionId
  /** null = `jobs:create` failed */
  jobId: JobId | null
  job: Job | null
  error: AppError | null
  level: ServiceLevel
  targetDir: string
  formatChoice: FormatChoice | null
  /** Warnings already shown in the plan. */
  plannedCodes: readonly DeliveryWarningCode[]
}

/** Why a live import ended at "written". */
const UNCONFIRMED_CAUSES = ['import_not_done', 'import_unconfirmed', 'editor_quit', 'editor_disconnected', 'wait_stopped', 'app_exited'] as const satisfies readonly DeliveryWarningCode[]

function unconfirmedCause(delivery: Delivery | null): DeliveryWarning | null {
  if (delivery === null) return null
  for (const code of UNCONFIRMED_CAUSES) {
    const warning = warningOf(delivery.warnings, code)
    if (warning !== null) return warning
  }
  return null
}

export type ItemOutcome = 'running' | 'imported' | 'written' | 'question' | 'attention' | 'failed' | 'cancelled'

/** Record of the deliver step, else the newest one of the job. */
function deliveryOf(job: Job | null, deliveries: readonly Delivery[]): Delivery | null {
  if (job === null) return null
  const stepDelivery = [...job.steps].reverse().find((step) => step.kind === 'deliver' && step.deliveryId !== null)?.deliveryId ?? null
  if (stepDelivery !== null) {
    const hit = deliveries.find((delivery) => delivery.id === stepDelivery)
    if (hit !== undefined) return hit
  }
  return deliveries.find((delivery) => delivery.jobId === job.id) ?? null
}

export function resumedItem(job: Job & { request: DeliverJobRequest }, deliveries: readonly Delivery[], fallbackLevel: ServiceLevel): SentItem {
  const delivery = deliveryOf(job, deliveries)
  return {
    versionId: job.request.versionId,
    jobId: job.id,
    job,
    error: null,
    level: delivery?.serviceLevel ?? fallbackLevel,
    targetDir: delivery?.targetDir ?? '',
    formatChoice: job.request.formatChoice,
    plannedCodes: []
  }
}

function itemOutcome(job: Job | null, delivery: Delivery | null, error: AppError | null): ItemOutcome {
  if (job === null) return error !== null ? 'failed' : 'running'
  switch (job.status) {
    case 'failed':
      // Unity can confirm after the job timed out, e.g. when the editor leaves Play Mode
      return delivery !== null && delivery.status === 'imported' ? 'imported' : 'failed'
    case 'cancelled':
      return 'cancelled'
    case 'needs_attention':
      return job.attention?.type === 'format_choice' ? 'question' : 'attention'
    case 'waiting_stopped':
      return 'attention'
    case 'succeeded':
      return delivery !== null && delivery.status === 'imported' ? 'imported' : 'written'
    case 'queued':
    case 'running':
      return 'running'
  }
}

type StepState = 'todo' | 'active' | 'waiting' | 'done' | 'failed'

function stoppedBeforeDeliver(job: Job | null): boolean {
  return job !== null && job.steps.some((step) => step.kind !== 'deliver' && step.status !== 'succeeded' && step.status !== 'skipped')
}

const STEP_ICON: Record<StepState, ReactNode> = {
  todo: <CircleDashed aria-hidden className="text-subtle" />,
  active: <Spinner size="sm" className="text-accent-text" />,
  waiting: <Clock aria-hidden className="text-info" />,
  done: <CircleCheck aria-hidden className="text-success" />,
  failed: <CircleX aria-hidden className="text-danger" />
}

function Tracker({ steps }: { steps: Array<{ id: string; label: string; state: StepState }> }) {
  return (
    <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      {steps.map((step, index) => (
        <li key={step.id} className="flex items-center gap-1.5">
          {index > 0 && <span aria-hidden className={cn('h-px w-5', step.state === 'todo' ? 'bg-line-strong' : 'bg-success/50')} />}
          <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">{STEP_ICON[step.state]}</span>
          <span className={cn(step.state === 'todo' ? 'text-subtle' : step.state === 'failed' ? 'text-danger' : 'text-fg')}>{step.label}</span>
        </li>
      ))}
    </ol>
  )
}

interface ProgressRowProps {
  item: SentItem
  resolved: ResolvedVersion | undefined
  project: UnityProject | null
  editor: ConnectedEditor | null
  options: DeliveryOptions
  onOutcome: (versionId: VersionId, outcome: ItemOutcome) => void
  onRetryCreate: (versionId: VersionId) => void
}

function ProgressRow({ item, resolved, project, editor, options, onOutcome, onRetryCreate }: ProgressRowProps) {
  const { t } = useTranslation('send')
  const { t: te } = useTranslation('engine')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const live = useJob(item.jobId)
  const last = useRef<Job | null>(item.job)
  if (live !== undefined) last.current = live
  const job = live ?? last.current
  const delivery = useEngineStore((s) => deliveryOf(job, s.deliveries))
  const jobActions = useJobActions()
  const [revealing, setRevealing] = useState(false)
  const [revealed, setRevealed] = useState<RevealOutcome | null>(null)
  const [answered, setAnswered] = useState<FormatChoice | null>(item.formatChoice)

  const outcome = itemOutcome(job, delivery, item.error)
  useEffect(() => onOutcome(item.versionId, outcome), [item.versionId, outcome, onOutcome])
  useEffect(() => (item.jobId === null ? undefined : showJobInPlace(item.jobId)), [item.jobId])

  const recorded = delivery !== null && delivery.assetName !== '' ? delivery.assetName : (job?.title ?? null)
  const name = resolved !== undefined && resolved.asset !== null ? resolved.asset.name : (recorded ?? displayName(undefined, item.targetDir, t('plan.unnamed')))
  const thumbnail = thumbnailOf(resolved)
  const level = delivery?.serviceLevel ?? item.level
  // right after a retry the job still points at the failed record
  const stale = outcome === 'running' && delivery !== null && (delivery.status === 'failed' || delivery.status === 'cancelled')
  const status = delivery === null || stale ? null : delivery.status
  const targetDir = delivery?.targetDir ?? item.targetDir
  const ack = delivery?.ack ?? null
  const cause = outcome === 'written' ? unconfirmedCause(delivery) : null
  const upgrade = delivery?.pluginUpgrade ?? null

  // a send that runs again still lists the files of its first run
  const filesWritten = delivery !== null && status !== null && (DELIVERED_STATUSES.includes(status) || (delivery.files.length > 0 && status !== 'preparing' && status !== 'writing'))
  const jobRunning = job !== null && (job.status === 'running' || job.status === 'queued')
  const currentStep = job !== null && job.currentStep !== null ? (job.steps[job.currentStep] ?? null) : null
  const converting = job !== null && job.status === 'running' && currentStep !== null && currentStep.kind !== 'deliver'
  const upgrading = jobRunning && status === 'preparing' && currentStep !== null && currentStep.kind === 'deliver' && currentStep.stage === 'upgrading'
  const installing = jobRunning && answered === 'install-gltfast' && (status === 'preparing' || status === 'needs_choice') && project !== null && project.gltfImporter.id === 'none'

  let write: StepState = 'todo'
  if (filesWritten) write = 'done'
  else if (outcome === 'failed' && !stoppedBeforeDeliver(job)) write = 'failed'
  else if (job?.status === 'running' && !converting) write = 'active'

  const gaveUp = !stale && delivery !== null && givenUpQuestion(delivery) !== null
  const filesKept = gaveUp ? warningOf(delivery.warnings, 'abandoned_files_kept') : null
  const steps: Array<{ id: string; label: string; state: StepState }> = [{ id: 'write', label: installing ? t('progress.step.install') : t('progress.step.write'), state: write }]
  if (level === 'B') {
    // Unity got the files and answered "no glTF importer"
    const asked = status === 'needs_choice' && filesWritten
    // back to `written` at level B: Unity was notified, no receipt came
    const unconfirmed = status === 'written' && !jobRunning
    // failed in Unity, or given up at its question
    const notified = status === 'notified' || status === 'deferred' || status === 'imported' || asked || unconfirmed || ((status === 'failed' || gaveUp) && filesWritten)
    steps.push({ id: 'notify', label: t('progress.step.notify'), state: notified ? 'done' : status === 'written' && jobRunning ? 'active' : 'todo' })
    let importing: StepState = 'todo'
    if (status === 'imported') importing = 'done'
    else if (gaveUp) importing = 'todo'
    else if (status === 'deferred' || asked || unconfirmed) importing = 'waiting'
    else if (status === 'notified') importing = 'active'
    else if (outcome === 'failed' && filesWritten) importing = 'failed'
    steps.push({ id: 'import', label: status === 'deferred' || unconfirmed ? t('progress.step.importLater') : t('progress.step.import'), state: importing })
  } else {
    const imported = status === 'imported'
    const label = imported ? t('progress.step.import') : t(level === 'A1' ? 'progress.step.refreshA1' : 'progress.step.refreshA0')
    steps.push({ id: 'refresh', label, state: imported ? 'done' : status === 'written' ? 'waiting' : 'todo' })
  }

  // actions
  const retrying = job !== null && jobActions.pending[job.id] === 'retry'
  const retry = (): void => {
    if (job !== null) jobActions.run('retry', job)
  }
  const retryCost = job !== null ? retryQuote(job).estimate : null
  const retryLabel = retryCost !== null ? t('queue:action.withCost', { action: t('progress.retry'), cost: f.costEstimate(retryCost) }) : t('progress.retry')

  const reveal = (): void => {
    if (delivery === null || revealing) return
    setRevealing(true)
    void revealInUnity(delivery.id).then((result) => {
      setRevealed(result)
      setRevealing(false)
    })
  }

  let note: ReactNode = null
  if (item.jobId === null && item.error !== null) {
    note = <ErrorCallout compact error={item.error} title={t('progress.createFailed')} onRetry={() => onRetryCreate(item.versionId)} />
  } else if (job === null) {
    note = null
  } else if (outcome === 'question' && job.attention?.type === 'format_choice') {
    note = (
      <div className="rounded-md border border-warning/35 bg-warning/5 px-3 py-3">
        <JobFormatQuestion job={job} decision={job.attention.decision} project={project} connected={editor !== null} versionId={item.versionId} options={options} onAnswered={setAnswered} />
      </div>
    )
  } else if (outcome === 'attention') {
    note = (
      <Callout
        compact
        tone="warning"
        title={job.attention !== null ? t(`queue:attention.${job.attention.type}.label`) : tc('job.status.waiting_stopped')}
        action={
          <Button size="sm" variant="outline" onClick={() => openQueue(job.id)}>
            {t('progress.openQueue')}
          </Button>
        }
      >
        {t('progress.attention')}
      </Callout>
    )
  } else if (outcome === 'failed') {
    note = job.error !== null ? <ErrorCallout compact error={job.error} title={t('progress.failed')} onRetry={retry} retryLabel={retryLabel} /> : null
  } else if (gaveUp) {
    note = (
      <p className="text-sm text-muted">{filesKept !== null ? text(filesKept) : t('progress.gaveUp')}</p>
    )
  } else if (outcome === 'cancelled') {
    note = <p className="text-sm text-subtle">{t(filesWritten ? 'progress.cancelledWritten' : 'progress.cancelled')}</p>
  } else if (converting) {
    note = (
      <div className="flex flex-col gap-1.5">
        <JobProgress job={job} />
        <p className="text-sm text-subtle">{t('progress.converting')}</p>
      </div>
    )
  } else if (upgrading) {
    note = (
      <p className="text-sm text-muted">{t('progress.upgrading', { version: project?.plugin.bundledVersion ?? '' })}</p>
    )
  } else if (installing) {
    note = <p className="text-sm text-muted">{t('progress.installing')}</p>
  } else if (job.status === 'queued') {
    note = <p className="text-sm text-subtle">{t('progress.queued')}</p>
  } else if (status === 'deferred') {
    note = <p className="text-sm text-muted">{t('progress.deferred')}</p>
  } else if (outcome === 'imported' && ack !== null) {
    const facts = [t('progress.triangles', { n: f.number(ack.triangles) })]
    if (ack.measuredSize !== null) facts.push(f.dimensions(ack.measuredSize))
    facts.push(te(sceneReceiptKey(ack, delivery?.options.playground === true)))
    const next = playgroundNextKey(ack, delivery?.options.playground === true)
    note = (
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            {ack.prefabPath !== null && (
              <span className="truncate font-mono text-sm text-fg" title={ack.prefabPath} data-selectable>
                {ack.prefabPath}
              </span>
            )}
            <span className="truncate text-sm text-muted">{facts.join(' · ')}</span>
          </div>
          {ack.prefabPath !== null && (
            <Button size="sm" variant="outline" leadingIcon={<LocateFixed aria-hidden />} loading={revealing} disabled={editor === null} onClick={reveal}>
              {te('history.reveal')}
            </Button>
          )}
        </div>
        {next !== null && (
          <p className="text-sm text-fg">{te(next)}</p>
        )}
        {revealed !== null && revealed.kind === 'done' && (
          <p className="flex items-center gap-1.5 text-sm text-success" role="status">
            <CircleCheck aria-hidden className="size-3.5" />
            {te('history.revealed')}
          </p>
        )}
        {revealed !== null && revealed.kind === 'deferred' && (
          <p className="flex items-start gap-1.5 text-sm text-info" role="status">
            <Clock aria-hidden className="mt-[3px] size-3.5 shrink-0" />
            {revealed.message}
          </p>
        )}
        {revealed !== null && revealed.kind === 'failed' && <ErrorCallout compact error={revealed.error} title={te('history.revealFailed')} onDismiss={() => setRevealed(null)} />}
      </div>
    )
  } else if (outcome === 'written') {
    note = (
      <p className="text-sm text-muted">
        {cause !== null ? text(cause) : t(level === 'A1' ? 'progress.writtenA1' : level === 'A0' ? 'progress.writtenA0' : 'progress.writtenB')}
      </p>
    )
  }

  // compared by code, plan and record word the same warning differently
  const news = (delivery?.warnings ?? [])
    .filter((warning) => warning !== cause && (warning.code === undefined || !item.plannedCodes.includes(warning.code)))
    .map((warning) => text(warning))
  const warnings = [...news, ...pluginWarningsOf(ack)]
  const showWarnings = warnings.length > 0 && (outcome === 'imported' || outcome === 'written')

  return (
    <li className="flex min-w-0 gap-3 px-3 py-3">
      {thumbnail !== null ? <AssetThumb asset={thumbnail} size={40} /> : <Thumb src={job?.thumbnailUrl ?? null} size={40} />}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-base text-fg" title={name}>
            {name}
          </span>
          {delivery !== null && delivery.format !== null && <FormatBadge format={delivery.format} size="sm" />}
          {!(level === 'A1' && status === 'imported') && <LevelBadge level={level} size="sm" />}
          {delivery !== null && delivery.revision > 1 && <span className="shrink-0 text-xs text-subtle tabular-nums">{te('history.revision', { revision: delivery.revision })}</span>}
          <span className="flex-1" />
          {outcome === 'attention' ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap text-warning">
              <TriangleAlert aria-hidden className="size-3.5" />
              {tc('job.status.needs_attention')}
            </span>
          ) : converting ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap text-accent-text">
              <Spinner size="sm" />
              {tc('job.step.convert')}
            </span>
          ) : status !== null ? (
            <DeliveryStatusLabel status={status} />
          ) : outcome === 'cancelled' ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap text-subtle">
              <Ban aria-hidden className="size-3.5" />
              {te('status.cancelled')}
            </span>
          ) : outcome === 'failed' ? (
            <DeliveryStatusLabel status="failed" />
          ) : (
            <DeliveryStatusLabel status="pending" />
          )}
        </div>
        {targetDir !== '' && !(outcome === 'imported' && ack !== null && ack.prefabPath !== null) && (
          <p className="min-w-0 truncate font-mono text-sm text-subtle" title={targetDir}>
            {targetDir}
          </p>
        )}
        {item.jobId !== null && <Tracker steps={steps} />}
        {note}
        {upgrade !== null && (outcome === 'imported' || outcome === 'written') && (
          <p className="text-sm text-muted">{te(`upgrade.${upgrade.outcome}`, { from: upgrade.from, to: upgrade.to })}</p>
        )}
        {showWarnings && (
          <ul className="flex flex-col gap-1">
            {warnings.map((warning, index) => (
              <li key={index}>
                <Callout compact tone="warning">
                  {warning}
                </Callout>
              </li>
            ))}
          </ul>
        )}
        {outcome === 'failed' && job !== null && job.error === null && (
          <Button size="sm" variant="outline" leadingIcon={<RotateCw aria-hidden />} loading={retrying} className="self-start" onClick={retry}>
            {retryLabel}
          </Button>
        )}
      </div>
    </li>
  )
}

export interface ProgressListProps {
  items: readonly SentItem[]
  resolved: Record<string, ResolvedVersion> | undefined
  project: UnityProject | null
  editor: ConnectedEditor | null
  options: DeliveryOptions
  onOutcome: (versionId: VersionId, outcome: ItemOutcome) => void
  onRetryCreate: (versionId: VersionId) => void
}

export function ProgressList({ items, resolved, project, editor, options, onOutcome, onRetryCreate }: ProgressListProps) {
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-line rounded-md border border-line bg-raised">
      {items.map((item) => (
        <ProgressRow
          key={item.versionId}
          item={item}
          resolved={resolved === undefined ? undefined : (resolved[item.versionId] ?? { versionId: item.versionId, asset: null, version: null })}
          project={project}
          editor={editor}
          options={options}
          onOutcome={onOutcome}
          onRetryCreate={onRetryCreate}
        />
      ))}
    </ul>
  )
}
