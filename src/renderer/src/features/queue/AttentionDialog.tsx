// Dialogs that answer a `needs_attention` job, one per JobAttention kind.

import { useEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { CloudUpload, ExternalLink, FileBox, PackagePlus, RefreshCw } from 'lucide-react'
import type { VersionId } from '@shared/common'
import type { DeliveryOptions, FormatChoice } from '@shared/domain/engine'
import type { Job, JobAttention, JobResolution } from '@shared/domain/job'
import type { SubmitCandidate } from '@shared/domain/provider'
import { initialChoice } from '@/features/engine/components/FormatQuestion'
import { useInvoke } from '@/hooks'
import { invoke } from '@/ipc/client'
import { useFormat, useText, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { findProject, useBalance, useEngineStore, useJobsStore, useModel3dCatalog, useModel3dStatus, useProvidersStore } from '@/stores'
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  RadioCards,
  Stat,
  cn
} from '@/ui'
import type { RadioCardOption } from '@/ui'
import { CloudKeptLine } from './CloudKept'
import { AbandonDialog } from './StopDialogs'
import type { SendJobAction } from './actions'
import { creditFacts, deliverOptions, deliverProjectPath, deliverVersionId, refusedDespiteBalance, topUpTarget } from './model'
import { resubmitCost } from './retry'

export interface AttentionDialogProps {
  job: Job
  onClose: () => void
  send: SendJobAction
}

interface BodyProps<T extends JobAttention['type']> {
  job: Job
  attention: Extract<JobAttention, { type: T }>
  busy: string | null
  resolve: (key: string, resolution: JobResolution) => void
  abandon: ReactNode
}

export function AttentionDialog({ job, onClose, send }: AttentionDialogProps) {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmAbandon, setConfirmAbandon] = useState(false)
  const attention = job.attention
  if (attention === null) return null

  const resolve = (key: string, resolution: JobResolution): void => {
    setBusy(key)
    send(job, 'resolve', () => useJobsStore.getState().resolve(job.id, resolution)).then(onClose, () => setBusy(null))
  }

  // the format question has no abandon answer: use `jobs:abandon`
  const abandonJob = (): Promise<void> =>
    send(job, 'abandon', () => {
      const jobs = useJobsStore.getState()
      if (attention.type === 'format_choice') return jobs.abandon(job.id)
      return jobs.resolve(job.id, { type: attention.type, action: 'abandon' })
    })

  const abandon = (
    <Button variant="ghost" className="mr-auto text-danger hover:text-danger" aria-disabled={busy !== null || undefined} onClick={() => setConfirmAbandon(true)}>
      {t('action.abandonJob')}
    </Button>
  )

  let body: ReactElement
  switch (attention.type) {
    case 'submit_indeterminate':
      body = <SubmitIndeterminate job={job} attention={attention} busy={busy} resolve={resolve} abandon={abandon} />
      break
    case 'task_lost':
      body = <TaskLost job={job} attention={attention} busy={busy} resolve={resolve} abandon={abandon} />
      break
    case 'format_choice':
      body = <FormatChoiceQuestion job={job} attention={attention} busy={busy} resolve={resolve} abandon={abandon} />
      break
    case 'insufficient_credits':
      body = <InsufficientCredits job={job} attention={attention} busy={busy} resolve={resolve} abandon={abandon} />
      break
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && busy === null) onClose()
        }}
      >
        <DialogContent
          size="md"
          className="app-no-drag"
          closeLabel={tc('action.close')}
          // focus the panel, to keep Enter off the buttons
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
          }}
        >
          {body}
        </DialogContent>
      </Dialog>
      {confirmAbandon && <AbandonDialog onClose={() => setConfirmAbandon(false)} onConfirm={() => abandonJob().then(onClose)} />}
    </>
  )
}

/** What 重新提交 creates and costs. */
function ResubmitWarning({ job, type }: { job: Job; type: 'submit_indeterminate' | 'task_lost' }) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const cost = resubmitCost(job)
  return (
    <Callout tone="warning" compact>
      {t(`attention.${type}.resubmitWarning`, { price: cost === null ? '' : t('attention.price', { cost: f.costEstimate(cost) }) })}
    </Callout>
  )
}

// submit_indeterminate

function SubmitIndeterminate({ job, attention, busy, resolve, abandon }: BodyProps<'submit_indeterminate'>) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const candidates = attention.candidates
  // preselect a single candidate ('' = nothing chosen)
  const [taskId, setTaskId] = useState<string>(candidates.length === 1 ? (candidates[0]?.handle.taskId ?? '') : '')

  const describe = (candidate: SubmitCandidate): string => {
    const parts = [candidate.createdAt !== null ? t('attention.submit_indeterminate.createdAt', { time: f.dateTime(candidate.createdAt) }) : t('attention.submit_indeterminate.createdUnknown')]
    if (candidate.creditsUsed !== null) parts.push(t('attention.submit_indeterminate.credits', { amount: f.credits(candidate.creditsUsed) }))
    if (candidate.summary !== null && candidate.summary !== '') parts.push(candidate.summary)
    return parts.join(' · ')
  }
  const options: RadioCardOption[] = candidates.map((candidate) => ({
    value: candidate.handle.taskId,
    title: (
      <span data-selectable className="font-mono text-sm">
        {candidate.handle.taskId}
      </span>
    ),
    description: describe(candidate),
    badge: (
      <Badge size="sm" tone={candidate.status === 'succeeded' ? 'success' : candidate.status === 'failed' || candidate.status === 'lost' ? 'danger' : 'info'}>
        {t(`taskStatus.${candidate.status}`)}
      </Badge>
    )
  }))

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('attention.submit_indeterminate.title')}</DialogTitle>
        <DialogDescription>{t('attention.submit_indeterminate.description')}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {candidates.length > 0 ? (
          <>
            <p className="text-base text-fg">{t('attention.submit_indeterminate.pick', { count: candidates.length })}</p>
            <RadioCards columns={1} size="sm" options={options} value={taskId} onValueChange={setTaskId} aria-label={t('attention.submit_indeterminate.title')} />
          </>
        ) : (
          <Callout tone="info" compact>
            {t('attention.submit_indeterminate.none')}
          </Callout>
        )}
        {attention.accountChanged === true && (
          <Callout tone="warning" compact>
            {t('attention.submit_indeterminate.accountChanged')}
          </Callout>
        )}
        <ResubmitWarning job={job} type="submit_indeterminate" />
      </DialogBody>
      <DialogFooter>
        {abandon}
        <Button
          variant="outline"
          loading={busy === 'resubmit'}
          aria-disabled={(busy !== null && busy !== 'resubmit') || undefined}
          onClick={() => resolve('resubmit', { type: 'submit_indeterminate', action: 'resubmit' })}
        >
          {t('attention.submit_indeterminate.resubmit')}
        </Button>
        <Button
          variant={candidates.length > 0 ? 'outline' : 'primary'}
          loading={busy === 'look_again'}
          aria-disabled={(busy !== null && busy !== 'look_again') || undefined}
          leadingIcon={<RefreshCw aria-hidden />}
          onClick={() => resolve('look_again', { type: 'submit_indeterminate', action: 'look_again' })}
        >
          {t('attention.submit_indeterminate.lookAgain')}
        </Button>
        {candidates.length > 0 && (
          <Button
            variant="primary"
            loading={busy === 'adopt'}
            aria-disabled={taskId === '' || (busy !== null && busy !== 'adopt') || undefined}
            onClick={() => {
              if (taskId !== '') resolve('adopt', { type: 'submit_indeterminate', action: 'adopt', taskId })
            }}
          >
            {t('attention.submit_indeterminate.adopt')}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

// task_lost

function TaskLost({ job, attention, busy, resolve, abandon }: BodyProps<'task_lost'>) {
  const { t } = useTranslation('queue')
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('attention.task_lost.title')}</DialogTitle>
        <DialogDescription>{t(`attention.task_lost.reason.${attention.reason}`)}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-raised px-3 py-2">
          <span className="shrink-0 text-sm text-muted">{t('attention.task_lost.taskId')}</span>
          <span data-selectable className="min-w-0 truncate font-mono text-sm text-fg">
            {attention.taskId}
          </span>
        </div>
        <Callout tone="info" compact>
          {t('attention.task_lost.note')}
        </Callout>
        <CloudKeptLine job={job} />
        <ResubmitWarning job={job} type="task_lost" />
      </DialogBody>
      <DialogFooter>
        {abandon}
        <Button
          variant="outline"
          loading={busy === 'resubmit'}
          aria-disabled={(busy !== null && busy !== 'resubmit') || undefined}
          onClick={() => resolve('resubmit', { type: 'task_lost', action: 'resubmit' })}
        >
          {t('attention.task_lost.resubmit')}
        </Button>
        <Button
          variant="primary"
          loading={busy === 'keep_waiting'}
          aria-disabled={(busy !== null && busy !== 'keep_waiting') || undefined}
          onClick={() => resolve('keep_waiting', { type: 'task_lost', action: 'keep_waiting' })}
        >
          {t('attention.task_lost.keepWaiting')}
        </Button>
      </DialogFooter>
    </>
  )
}

// format_choice

const CHOICE_ICON: Record<FormatChoice, ReactNode> = {
  'install-gltfast': <PackagePlus aria-hidden />,
  'cloud-fbx': <CloudUpload aria-hidden />,
  'local-obj': <FileBox aria-hidden />,
  'glb-generic': <FileBox aria-hidden />
}

const REMEMBERED_FORMAT = { 'cloud-fbx': 'fbx', 'local-obj': 'obj', 'glb-generic': 'glb' } as const

function ConvertCost({ versionId, projectPath, options }: { versionId: VersionId; projectPath: string; options: DeliveryOptions }) {
  const f = useFormat()
  const plan = useInvoke('engine:planDelivery', { versionId, projectPath, options })
  const credits = plan.data?.cloudConvertCredits ?? null
  if (credits === null) return null
  return (
    <Badge size="sm" tone="warning" appearance="outline">
      ≈ {f.credits(credits)}
    </Badge>
  )
}

function FormatChoiceQuestion({ job, attention, busy, resolve, abandon }: BodyProps<'format_choice'>) {
  const { t } = useTranslation('queue')
  const text = useText()
  const decision = attention.decision
  const [choice, setChoice] = useState<FormatChoice | null>(() => initialChoice(decision))
  const [remember, setRemember] = useState(false)

  const projectPath = deliverProjectPath(job)
  const project = useEngineStore((s) => findProject(s.projects, projectPath))
  const versionId = deliverVersionId(job)
  const options = deliverOptions(job)

  const rememberable = choice !== null && choice !== 'install-gltfast' && project !== undefined

  const confirm = (): void => {
    if (choice === null) return
    if (remember && choice !== 'install-gltfast' && project !== undefined) {
      invoke('engine:setProjectPrefs', { path: project.path, prefs: { format: REMEMBERED_FORMAT[choice] } }).then(
        (updated) => useEngineStore.getState().applyProject(updated),
        (thrown: unknown) => presentError(thrown, { title: t('failed.remember') })
      )
    }
    resolve('choose', { type: 'format_choice', choice })
  }

  const cards: RadioCardOption<FormatChoice>[] = decision.options.map((option) => ({
    value: option,
    icon: CHOICE_ICON[option],
    title: t(`attention.format_choice.option.${option}.title`),
    description: t(`attention.format_choice.option.${option}.description`),
    badge: (
      <>
        {decision.recommended === option && (
          <Badge size="sm" tone="accent">
            {t('attention.format_choice.recommended')}
          </Badge>
        )}
        {option === 'cloud-fbx' && versionId !== null && projectPath !== null && options !== null && (
          <ConvertCost versionId={versionId} projectPath={projectPath} options={options} />
        )}
      </>
    )
  }))

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('attention.format_choice.title')}</DialogTitle>
        <DialogDescription>{text(decision.reason)}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {project !== undefined && <p className="truncate text-sm text-subtle">{t('attention.format_choice.project', { name: project.name })}</p>}
        <RadioCards
          columns={1}
          options={cards}
          value={choice ?? undefined}
          onValueChange={setChoice}
          aria-label={t('attention.format_choice.title')}
          clampDescription={false}
        />
        {choice === 'cloud-fbx' && <p className="text-sm text-warning">{t('engine:question.cloud.billing')}</p>}
        {rememberable && <Checkbox checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} label={t('attention.format_choice.remember')} />}
      </DialogBody>
      <DialogFooter>
        {abandon}
        <Button variant="primary" loading={busy === 'choose'} aria-disabled={choice === null || undefined} onClick={confirm}>
          {t('attention.format_choice.confirm')}
        </Button>
      </DialogFooter>
    </>
  )
}

// insufficient_credits

function InsufficientCredits({ job, attention, busy, resolve, abandon }: BodyProps<'insufficient_credits'>) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const text = useText()
  const asked = attention.provider ?? job.provider
  const catalog = useModel3dCatalog(asked)
  const status = useModel3dStatus(asked)
  const target = topUpTarget(job, attention, catalog, status?.region ?? null)
  const provider = target.provider
  const entry = useBalance(provider)
  const unit = entry.balance?.unit ?? catalog?.pricing.unit ?? 'credits'
  const homepage = target.url
  const ownWallet = target.sameWallet

  const refresh = (): void => {
    if (provider !== null && ownWallet) void useProvidersStore.getState().refreshBalance(provider, true)
  }
  const openedAt = useRef(Date.now())
  useEffect(refresh, [provider, ownWallet])
  const fresh = ownWallet && entry.balance !== null && Date.parse(entry.balance.fetchedAt) >= openedAt.current - 2000
  const facts = creditFacts(attention, fresh && entry.balance !== null ? entry.balance.available : (attention.available ?? (ownWallet ? (entry.balance?.available ?? null) : null)))
  const enough = facts.needed !== null && facts.available !== null && facts.available >= facts.needed
  const refused = refusedDespiteBalance(attention)
  const providerName = catalog !== undefined ? text(catalog.label) : (asked ?? '')
  const canRefresh = provider !== null && ownWallet && catalog?.balance !== false && entry.supported
  const topUp = (): void => {
    if (homepage === null) return
    invoke('app:openExternal', { url: homepage }).catch((thrown: unknown) => presentError(thrown))
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{refused ? t('attention.insufficient_credits.refusedTitle', { provider: providerName }) : t('attention.insufficient_credits.title')}</DialogTitle>
        <DialogDescription>
          {refused
            ? asked === 'meshy'
              ? t('attention.insufficient_credits.refusedDescriptionMeshy')
              : t('attention.insufficient_credits.refusedDescription', { provider: providerName })
            : t('attention.insufficient_credits.description')}
        </DialogDescription>
      </DialogHeader>
      {(facts.needed !== null || facts.available !== null || homepage !== null || canRefresh) && (
        <DialogBody className="flex flex-col gap-3">
          {(facts.needed !== null || facts.available !== null) && (
            <div
              className={cn('grid gap-3 rounded-md border border-line bg-raised px-4 py-3', facts.needed !== null && facts.available !== null ? 'grid-cols-2' : 'grid-cols-1')}
            >
              {facts.needed !== null && <Stat label={t('attention.insufficient_credits.needed')} value={f.credits(facts.needed, unit)} />}
              {facts.available !== null && (
                <Stat label={t('attention.insufficient_credits.available')} value={f.credits(facts.available, unit)} tone={enough ? 'success' : 'warning'} />
              )}
            </div>
          )}
          {(homepage !== null || canRefresh) && (
            <div className="flex items-center gap-2">
              {homepage !== null && (
                <Button size="sm" leadingIcon={<ExternalLink aria-hidden />} onClick={topUp}>
                  {refused ? t('attention.insufficient_credits.refusedConsole') : t('attention.insufficient_credits.topUp')}
                </Button>
              )}
              {canRefresh && (
                <Button size="sm" variant="ghost" loading={entry.loading} leadingIcon={<RefreshCw aria-hidden />} onClick={refresh}>
                  {t('attention.insufficient_credits.refresh')}
                </Button>
              )}
            </div>
          )}
        </DialogBody>
      )}
      <DialogFooter>
        {abandon}
        <Button variant="primary" loading={busy === 'retry'} onClick={() => resolve('retry', { type: 'insufficient_credits', action: 'retry' })}>
          {t('attention.insufficient_credits.retry')}
        </Button>
      </DialogFooter>
    </>
  )
}
