// Foot of the generate panel: last job, one-click options, cost and the submit button. The state of a submission is in
// the draft store, the footer can unmount while it runs.

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, ChevronRight, Images, ListChecks, PencilLine, RotateCw, Sparkles, X } from 'lucide-react'
import type { Job } from '@shared/domain/job'
import type { PreflightAcks, PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import { ErrorCallout } from '@/features/common'
import { baseMotionsFor, submitChecked } from '@/features/flows'
import { ConfirmSpendDialog, JobNotices, JobProgress, RetryJobButton, announceJobCreated, resultTarget, useAttentionSummary, useJobActions, useStepLabel } from '@/features/queue'
import { useWorkspace } from '@/features/workspace/store'
import { useFormat, useTranslation } from '@/i18n'
import { isIpcError } from '@/ipc/client'
import { useWorkspaceLocation, workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { openQueue, useAdvanced, useBalance, useJob, useSettingsStore } from '@/stores'
import { Button, Callout, StatusDot, cn } from '@/ui'
import { SettingsLink, TextLink, usePlanContext } from './context'
import { nameOfEntry } from './input/ImageInput'
import { useConceptReady } from './input/TextInput'
import { batchPromptsOf } from './model'
import { OneClick } from './OneClick'
import { reviseJob } from './seed'
import { countsOf } from './sections/PreflightSection'
import { inputKeyOf, useDraft } from './store'
import { runConfirmed } from './confirmFlow'
import type { PendingConfirmation } from './store'

function JobStrip() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const lastJobId = useDraft((s) => s.lastJobId)
  const busy = useDraft((s) => s.submitting || s.work !== null)
  const job = useJob(lastJobId)
  const actions = useJobActions()
  const attentionSummary = useAttentionSummary()
  const navigate = useNavigate()
  const [where] = useWorkspaceLocation()
  const [revising, setRevising] = useState(false)
  const stepLabel = useStepLabel()
  // the viewport follows the job through `useWorkspace().trackedJobId`
  const target = job !== undefined && job.status === 'succeeded' ? resultTarget(job) : null
  const isOpen = target !== null && where.assetId === target.assetId && where.versionId === target.versionId

  if (job === undefined) return null
  const dismiss = (): void => {
    useDraft.getState().patch({ lastJobId: null })
    // else the stage would show the card of the failure
    if (job.status === 'failed' && useWorkspace.getState().trackedJobId === job.id) useWorkspace.getState().trackJob(null)
  }
  const reason = job.status === 'needs_attention' && job.attention !== null ? attentionSummary(job.attention) : null
  const title = job.title
  // the model is in the library, a later step failed
  const made = job.steps.some((step) => step.outputVersionId !== null)
  const failedStep = job.steps.find((step) => step.status === 'failed')
  const failedTitle = made && failedStep !== undefined ? t('job.stepFailed', { title, step: stepLabel(failedStep) }) : t('job.failed', { title })
  const view = (
    <TextLink className="shrink-0 text-xs" onClick={() => openQueue(job.id)}>
      {t('job.view')}
    </TextLink>
  )
  const close = (
    <button type="button" aria-label={t('job.dismiss')} onClick={dismiss} className="flex size-5 shrink-0 cursor-default items-center justify-center rounded-xs text-subtle hover:bg-hover hover:text-fg">
      <X aria-hidden className="size-3.5" />
    </button>
  )
  const revise = (): void => {
    setRevising(true)
    reviseJob(job, plan, where.assetId)
      .catch((thrown: unknown) => presentError(thrown, { title: t('seed.recipeFailed') }))
      .finally(() => setRevising(false))
  }

  return (
    <div className="border-b border-line px-3 py-2">
      {job.status === 'failed' && job.error !== null ? (
        <ErrorCallout
          error={job.error}
          title={
            <span className="flex items-start gap-2">
              <span className="line-clamp-2 min-w-0 flex-1" title={failedTitle}>
                {failedTitle}
              </span>
              <span className="flex shrink-0 font-normal">{view}</span>
            </span>
          }
          compact
          onDismiss={dismiss}
          action={
            <>
              {job.request.kind === 'generate' && !made && (
                <Button size="sm" variant="secondary" leadingIcon={<PencilLine aria-hidden />} loading={revising} disabled={busy} onClick={revise} title={t('job.reviseHint')}>
                  {t('job.revise')}
                </Button>
              )}
              <RetryJobButton job={job} label={made ? undefined : t('job.retry')} variant="outline" leadingIcon={<RotateCw aria-hidden />} title={t('job.retryHint')} />
            </>
          }
        />
      ) : job.status === 'needs_attention' ? (
        <Callout
          tone="warning"
          compact
          title={t('job.attention', { title })}
          action={
            <Button size="sm" variant="secondary" onClick={() => actions.run('resolve', job)}>
              {t('job.resolve')}
            </Button>
          }
        >
          {reason === null ? null : `${reason.label} · ${reason.detail}`}
        </Callout>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <StatusDot tone={job.status === 'succeeded' ? 'success' : job.status === 'cancelled' || job.status === 'failed' ? 'neutral' : 'accent'} pulse={job.status === 'running'} />
            <span className="min-w-0 flex-1 truncate text-sm text-fg">
              {t(
                job.status === 'succeeded'
                  ? 'job.succeeded'
                  : job.status === 'cancelled'
                    ? 'job.cancelled'
                    : job.status === 'failed'
                      ? 'job.failed'
                      : job.status === 'waiting_stopped'
                        ? 'job.waiting'
                        : job.status === 'queued'
                          ? 'job.queued'
                          : 'job.running',
                { title }
              )}
            </span>
            {target !== null && !isOpen ? (
              <TextLink className="shrink-0 text-xs" onClick={() => void navigate(workspacePath(target))}>
                {t('job.open')}
              </TextLink>
            ) : (
              view
            )}
            {close}
          </div>
          <JobProgress job={job} size="xs" />
          <JobNotices job={job} />
        </div>
      )}
    </div>
  )
}

function ConfirmSubmit({ confirmation, busy, onConfirm, onClose }: { confirmation: PendingConfirmation; busy: boolean; onConfirm: (remember: boolean) => void; onClose: () => void }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const { report } = confirmation
  const row = (id: string): PreflightCheck | undefined => report.checks.find((check) => check.id === id && check.status === 'fail')
  const image = useDraft((state) => (state.mode === 'image' ? state.image : null))
  const inputKey = useDraft((state) => inputKeyOf(state))
  useEffect(() => {
    if (confirmation.inputKey !== inputKey) onClose()
    // Only a changed input closes the confirmation.
  }, [inputKey])
  const text = useDraft((state) => (state.mode === 'text' ? state.prompt.replace(/\s+/g, ' ').trim() : ''))
  const subject =
    image !== null ? (
      t('confirm.input', { name: nameOfEntry(image, t('image.unnamed')), width: image.prepared.width, height: image.prepared.height })
    ) : text !== '' ? (
      <span title={text}>
        {text}
      </span>
    ) : undefined
  return (
    <ConfirmSpendDialog
      intent="generate"
      subject={subject}
      provider={plan.provider}
      cost={confirmation.cost ? { estimate: report.cost, detail: row('PF-ACC-03')?.detail ?? null } : null}
      rights={confirmation.rights ? { detail: row('PF-ACC-04')?.detail ?? null } : null}
      busy={busy}
      cancelLabel={t('confirm.back')}
      onConfirm={({ remember }) => onConfirm(remember)}
      onClose={onClose}
    />
  )
}

/** False when a submission is already running. */
function beginSubmission(): boolean {
  const draft = useDraft.getState()
  if (draft.submitting) return false
  draft.patch({ submitting: true })
  return true
}

function endSubmission(): void {
  useDraft.getState().patch({ submitting: false })
}

export function Footer({ onReveal, onOpenBatch, onOpenConcept }: { onReveal: (check: PreflightCheck) => void; onOpenBatch: () => void; onOpenConcept: () => void }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const f = useFormat()
  const conceptReady = useConceptReady()
  const advanced = useAdvanced()
  const balance = useBalance(plan.provider)
  const { submitting, confirmation } = draft

  const counts = countsOf(plan.report)
  const batch = draft.mode === 'batch'
  const concept = draft.mode === 'text' && draft.textRoute === 'concept' && conceptReady
  const batchCount = batchPromptsOf(draft.batchPrompts).length + draft.batchImages.length
  const working = draft.work !== null
  const setConfirmation = (next: Omit<PendingConfirmation, 'inputKey'> | null): void => useDraft.getState().patch({ confirmation: next === null ? null : { ...next, inputKey: inputKeyOf(useDraft.getState()) } })

  const submitted = (job: Job): void => {
    announceJobCreated(job)
    useWorkspace.getState().trackJob(job.id)
    // for 恢复上一条
    useDraft.getState().submitted(job.id, job.request.kind === 'generate' ? job.request.preset : null)
  }

  const reveal = (report: PreflightReport): void => {
    const first = countsOf(report).blocking[0]
    if (first !== undefined) onReveal(first)
  }

  const send = async (report: PreflightReport, acks: PreflightAcks | null): Promise<void> => {
    const outcome = await submitChecked(report, acks)
    if (outcome.status === 'submitted') submitted(outcome.job)
    else if (outcome.status === 'blocked') {
      setConfirmation(null)
      reveal(outcome.report)
    }
    // settings changed meanwhile, main wants a confirmation
    else setConfirmation({ report: outcome.report, cost: outcome.cost, rights: outcome.rights })
  }

  const failed = async (thrown: unknown): Promise<void> => {
    presentError(thrown, { title: t('footer.submitFailed'), id: 'generate-submit' })
    setConfirmation(null)
    // run the checks again to show the reason
    if (isIpcError(thrown, 'validation') || isIpcError(thrown, 'auth')) {
      const again = await plan.evaluate().catch(() => null)
      if (again !== null) reveal(again)
    }
  }

  const { cost } = plan

  const generate = (): void => {
    if (useDraft.getState().work !== null) return
    if (!beginSubmission()) return
    void (async () => {
      try {
        const fresh = await plan.evaluate()
        if (fresh === null) return
        const now = countsOf(fresh)
        if (now.blocking.length > 0) {
          reveal(fresh)
          return
        }
        // the click was on a lower price or none
        const dearer = (fresh.cost?.max ?? 0) > (cost?.max ?? 0)
        if (now.needCost || dearer || now.needRights) {
          setConfirmation({ report: fresh, cost: now.needCost || dearer, rights: now.needRights })
          return
        }
        await send(fresh, null)
      } catch (thrown) {
        await failed(thrown)
      } finally {
        endSubmission()
      }
    })()
  }

  const confirm = (remember: boolean): void => {
    const pending = useDraft.getState().confirmation
    if (pending === null) return
    if (!beginSubmission()) return
    void (async () => {
      let again = false
      try {
        const current = useDraft.getState()
        const acks: PreflightAcks = {
          costAmount: pending.cost ? (pending.report.cost?.max ?? 0) : current.costConfirmed,
          contentRights: pending.rights ? true : current.rightsConfirmed
        }
        const outcome = await runConfirmed({
          pendingInputKey: pending.inputKey,
          inputKeyNow: () => inputKeyOf(useDraft.getState()),
          preparing: () => useDraft.getState().work !== null,
          remember: remember ? () => useSettingsStore.getState().patch({ defaults: { contentRightsAcknowledged: true } }).catch(() => undefined) : null,
          evaluate: () => plan.evaluate(acks),
          send: (report) => send(report, acks)
        })
        if (outcome === 'stale' || outcome === 'preparing') setConfirmation(null)
        // the picture changed while the dialog was open: ask again
        again = outcome === 'stale'
      } catch (thrown) {
        await failed(thrown)
      } finally {
        endSubmission()
      }
      if (again) generate()
    })()
  }

  // button label
  const free = cost !== null && cost.max === 0
  const costText = cost === null ? (plan.pricing ? '…' : t('footer.costUnknown')) : free ? t('footer.free') : cost.max > cost.min ? f.costEstimate(cost) : f.credits(cost.amount, cost.unit)
  const issue = working ? 'preparing' : plan.inputIssue
  const status: { tone: 'idle' | 'ready' | 'checking' | 'blocked' | 'warn'; text: string; row?: PreflightCheck } = batch
    ? batchCount === 0
      ? { tone: 'idle', text: t('footer.needInput.batch') }
      : { tone: 'ready', text: t('batch.count', { prompts: batchPromptsOf(draft.batchPrompts).length, images: draft.batchImages.length }) }
    : concept
      ? draft.prompt.trim().length === 0
        ? { tone: 'idle', text: t('footer.needInput.prompt') }
        : { tone: 'ready', text: t('text.conceptReady') }
      : submitting && confirmation === null
        ? { tone: 'checking', text: t('footer.submitting') }
        : issue !== null
          ? { tone: 'idle', text: t(`footer.needInput.${issue}`) }
          : plan.report === null || !plan.reportCurrent
            ? { tone: 'checking', text: t('footer.checking') }
            : counts.blocking.length > 0
              ? { tone: 'blocked', text: t('footer.blocked', { count: counts.blocking.length }), row: counts.blocking[0] }
              : counts.warnings.length > 0
                ? { tone: 'warn', text: t('footer.warnings', { count: counts.warnings.length }), row: counts.warnings[0] }
                : { tone: 'ready', text: t(counts.needCost && counts.needRights ? 'footer.confirmBoth' : counts.needCost ? 'footer.confirmCost' : counts.needRights ? 'footer.confirmRights' : 'footer.ready') }
  const statusClass = status.tone === 'blocked' ? 'text-danger' : status.tone === 'warn' ? 'text-warning' : status.tone === 'ready' ? 'text-muted' : 'text-subtle'
  const row = status.row
  const steps = plan.chain.flatMap((entry) => (entry.removed ? [] : [entry.spec]))
  const rigged = steps.some((spec) => spec.op === 'rig')
  const withMotions = plan.resolved !== null && baseMotionsFor(plan.resolved, steps) !== null
  // the full view has both in its parameters
  const note = advanced || batch || concept ? null : plan.provider === 'demo' ? t('params.demoNote') : rigged ? t(withMotions ? 'footer.withMotions' : 'footer.withRig') : null

  return (
    <footer className="shrink-0 border-t border-line bg-panel">
      <JobStrip />
      <div className="flex flex-col gap-2.5 px-4 pt-3 pb-3.5">
        {!concept && <OneClick simple={!advanced} />}
        <div className="flex items-center gap-2 text-sm">
          {row !== undefined ? (
            <button type="button" onClick={() => onReveal(row)} title={t('footer.showRow')} className={cn('group/status flex min-w-0 flex-1 cursor-default items-center gap-0.5 rounded-xs text-left', statusClass)}>
              <span className="min-w-0 truncate underline-offset-2 group-hover/status:underline">{status.text}</span>
              <ChevronRight aria-hidden className="size-3.5 shrink-0" />
            </button>
          ) : (
            <span className={cn('min-w-0 flex-1 truncate', statusClass)}>{status.text}</span>
          )}
          {plan.catalog.balance && balance.balance !== null && (
            <span className="shrink-0 text-subtle tabular-nums">
              {t('footer.balance', { amount: f.credits(balance.balance.available, balance.balance.unit) })}
            </span>
          )}
          {!plan.configured.includes(plan.provider) && <SettingsLink section="providers">{t('params.providerSetup')}</SettingsLink>}
        </div>
        {note !== null && <p className="text-xs text-subtle">{note}</p>}
        {batch ? (
          <Button variant="primary" size="lg" fullWidth disabled={batchCount === 0 || working} leadingIcon={<ListChecks aria-hidden />} onClick={onOpenBatch}>
            {t('footer.batchNext')}
          </Button>
        ) : concept ? (
          <Button variant="primary" size="lg" fullWidth disabled={draft.prompt.trim().length === 0} leadingIcon={<Images aria-hidden />} trailingIcon={<ArrowRight aria-hidden />} onClick={onOpenConcept}>
            {t('footer.conceptNext')}
          </Button>
        ) : (
          <Button
            variant="gradient"
            size="lg"
            fullWidth
            loading={submitting}
            aria-disabled={issue !== null || counts.blocking.length > 0}
            leadingIcon={<Sparkles aria-hidden />}
            onClick={generate}
          >
            {plan.deliverTo !== null ? t('footer.generateOneClick') : t('footer.generate')} · {costText}
          </Button>
        )}
      </div>
      {confirmation !== null && <ConfirmSubmit confirmation={confirmation} busy={submitting} onConfirm={confirm} onClose={() => setConfirmation(null)} />}
    </footer>
  )
}
