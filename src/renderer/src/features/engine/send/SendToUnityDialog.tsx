// 发送到 Unity: project, options, plan (`engine:planDelivery` per version), then one `deliver` job per version, several
// as one run (`jobs:createBatch`).

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AppWindow, ArrowRight, ChevronRight, PackagePlus, Send } from 'lucide-react'
import type { AppError, BatchId, JobId, VersionId } from '@shared/common'
import type { DeliveryFormat, DeliveryOptions, DeliveryWarningCode, FormatChoice, UnityProject } from '@shared/domain/engine'
import { RUN_ITEMS_MAX, isJobSettled, refusedItem } from '@shared/domain/job'
import type { DeliverJobRequest, Job } from '@shared/domain/job'
import { ErrorCallout } from '@/features/common'
import { openSendToUnity } from '@/features/dialogs/store'
import type { SendDialogProps } from '@/features/dialogs/types'
import { batchNameOf, showBatchInPlace, useRunTitle } from '@/features/queue'
import { hasUnsavedDraft } from '@/features/workspace/panels/unsavedDrafts'
import { useFormat, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { chunks } from '@/lib/chunks'
import { asAppError } from '@/lib/errors'
import { ROUTES, enginePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { findProject, projectKey, sameProject, useAdvanced, useConnectedEditors, useDefaultProject, useEngineStore, useJobList, useJobsStore, useLostDefaultProject, useSetting, useUnityProjects } from '@/stores'
import {
  Button,
  Callout,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  RadioCards,
  SegmentedControl,
  Skeleton,
  Spinner,
  cn,
  toast
} from '@/ui'
import type { RadioCardOption, SegmentedOption } from '@/ui'
import { ConnectUnityCard } from '../connect/ConnectUnityCard'
import { DeliveryOptionsFields } from '../components/DeliveryOptionsFields'
import { initialChoice } from '../components/FormatQuestion'
import { MissingRow } from '../components/MissingProjects'
import { ProjectPath, splitPath } from '../components/ProjectPath'
import { DELIVERY_FORMATS, editorOf, pluginAction, projectLevel, rememberedFormat, sortProjects } from '../model'
import { useEngineOps } from '../ops'
import { PlanList, displayName, planOverride, questionGroups } from './PlanList'
import type { FormatOverride } from './PlanList'
import { ProgressList, resumedItem } from './ProgressList'
import type { ItemOutcome, SentItem } from './ProgressList'
import { TargetPicker } from './TargetPicker'
import { resendTarget } from './resend'
import { useResolvedVersions } from './resolveVersions'
import { usePlans } from './usePlans'
import { askedForOf, currentVersionsToResolve, sentVersions, switchVersion } from './versions'

type Phase = 'plan' | 'sending' | 'sent'

function StepTitle({ step, children, aside }: { step: number; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex min-h-6 items-center gap-2">
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-hover text-xs leading-none font-semibold text-muted tabular-nums">{step}</span>
      <h3 className="shrink-0 text-base font-semibold text-fg">{children}</h3>
      {aside !== undefined && aside !== null && <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-subtle">{aside}</div>}
    </div>
  )
}

/** Controls that handle Enter themselves. */
function isInteractive(target: EventTarget): boolean {
  return target instanceof Element && target.closest('button, a, input, textarea, select, [role="radio"], [role="switch"], [role="checkbox"], [role="combobox"], [role="option"]') !== null
}

function isFlying(job: Job, ids: readonly VersionId[]): job is Job & { request: DeliverJobRequest } {
  return job.request.kind === 'deliver' && ids.includes(job.request.versionId) && !isJobSettled(job.status)
}

export default function SendToUnityDialog(props: SendDialogProps) {
  const { versionIds, projectPath, projectMissing, deliveryNotFound, fromDelivery } = props
  return <SendDialog key={`${versionIds.join(',')}|${projectPath ?? ''}|${projectMissing ? 'missing' : ''}|${deliveryNotFound ? 'notfound' : ''}|${fromDelivery ?? ''}`} {...props} />
}

function SendDialog({
  versionIds,
  onClose,
  projectPath: namedPath,
  projectName: namedName,
  projectMissing,
  deliveryNotFound,
  fromDelivery
}: SendDialogProps) {
  const { t } = useTranslation('send')
  const { t: te } = useTranslation('engine')
  const advanced = useAdvanced()
  const { t: tc } = useTranslation('common')
  const { t: tw } = useTranslation('workspace')
  const f = useFormat()
  const navigate = useNavigate()
  const onEnginePage = useLocation().pathname === ROUTES.engine

  // asked id → sent id, for rows switched to the asset's current version
  const asked = useMemo(() => [...new Set(versionIds)], [versionIds])
  const [instead, setInstead] = useState<Record<string, VersionId>>({})
  const ids = useMemo(() => sentVersions(asked, instead), [asked, instead])
  const unsaved = useMemo(() => hasUnsavedDraft(ids), [ids])
  const askedVersions = useResolvedVersions(asked)
  const currentIds = useMemo(() => currentVersionsToResolve(asked, (id) => askedVersions?.[id]?.asset?.currentVersionId), [asked, askedVersions])
  const currentVersions = useResolvedVersions(currentIds)
  const resolved = useMemo(() => (askedVersions === undefined ? undefined : { ...askedVersions, ...currentVersions }), [askedVersions, currentVersions])
  /** Sent id → asked id, for switched rows. */
  const askedFor = useMemo(() => askedForOf(asked, instead), [asked, instead])
  const sendVersion = useCallback((sent: VersionId, other: VersionId): void => setInstead((current) => switchVersion(asked, current, sent, other)), [asked])

  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  const projectsStatus = useEngineStore((s) => s.projectsStatus)
  const defaults = useSetting((s) => s.unity.delivery)
  const defaultProject = useDefaultProject()
  const lostDefault = useLostDefaultProject()
  const missingProjects = useEngineStore((s) => s.missingProjects)
  const sorted = useMemo(() => sortProjects(projects), [projects])

  // named by the caller, else a running send of these versions, else the default project
  const origin = useMemo(
    () => (namedPath === null || namedPath === '' ? null : { projectPath: namedPath, projectName: namedName ?? splitPath(namedPath, 1)[1].replace(/^[\\/]/, '') }),
    [namedPath, namedName]
  )
  const [picked, setPicked] = useState<string | null>(() => {
    if (origin !== null) return origin.projectPath
    const queue = useJobsStore.getState()
    for (const id of queue.order) {
      const job = queue.jobs[id]
      if (job !== undefined && isFlying(job, ids)) return job.request.stage.projectPath
    }
    return null
  })
  const [chosen, setChosen] = useState(false)
  // the old path may hold another project now
  const stalePath = projectMissing && !chosen && origin !== null && picked !== null && sameProject(picked, origin.projectPath)
  const pickedProject = stalePath ? undefined : findProject(projects, picked)
  // the project left the list: pick another one or add it back
  const orphaned = origin !== null && picked !== null && sameProject(picked, origin.projectPath) && pickedProject === undefined
  const shown = useRef<{ path: string; name: string } | null>(null)
  if (pickedProject !== undefined) shown.current = { path: pickedProject.path, name: pickedProject.name }
  const lost = !orphaned && picked !== null && pickedProject === undefined && shown.current !== null && sameProject(shown.current.path, picked)
  // the target's folder was moved or deleted
  const gone = picked === null ? lostDefault : pickedProject === undefined ? findProject(missingProjects, picked) : undefined
  // the connection card stays until its connection is done or a target is picked
  const [viaCard, setViaCard] = useState(false)
  // the card may be about another project than the default one
  const project = pickedProject ?? (orphaned || lost || gone !== undefined || viaCard ? null : (defaultProject ?? sorted[0] ?? null))
  const editor = project !== null ? editorOf(project, editors) : null
  const level = project !== null ? projectLevel(project, editor) : null
  // keep the first target when the default project changes later
  const latch = (picked === null || (pickedProject === undefined && !orphaned && !lost)) && project !== null ? project.path : null
  useEffect(() => {
    if (latch !== null) setPicked(latch)
  }, [latch])

  const noProjectYet = projects.length === 0 && projectsStatus !== 'loading' && projectsStatus !== 'idle'
  useEffect(() => {
    if (noProjectYet) setViaCard(true)
  }, [noProjectYet])
  // finds a moved project folder; the card scans by itself
  useEffect(() => {
    if (viaCard) return
    const rescan = (): void => void useEngineStore.getState().refreshProjects(true)
    rescan()
    window.addEventListener('focus', rescan)
    return () => window.removeEventListener('focus', rescan)
  }, [viaCard])
  // later scans change nothing on screen until they end
  const [answered, setAnswered] = useState(projectsStatus === 'ready' || projectsStatus === 'error' || projects.length > 0)
  useEffect(() => {
    if (projectsStatus === 'ready' || projectsStatus === 'error') setAnswered(true)
  }, [projectsStatus])

  const [readding, setReadding] = useState(false)
  const [readdError, setReaddError] = useState<AppError | null>(null)

  const [overrides, setOverrides] = useState<Partial<DeliveryOptions>>({})
  const options = useMemo<DeliveryOptions>(() => ({ ...defaults, ...overrides }), [defaults, overrides])
  const [showOptions, setShowOptions] = useState(false)

  const [phase, setPhase] = useState<Phase>('plan')
  const [sent, setSent] = useState<SentItem[]>([])
  const [sentOptions, setSentOptions] = useState<DeliveryOptions | null>(null)
  const [outcomes, setOutcomes] = useState<Record<string, ItemOutcome>>({})
  const [focusing, setFocusing] = useState(false)
  const runTitle = useRunTitle()
  const requests = useRef(new Map<VersionId, DeliverJobRequest>())
  const alive = useRef(true)
  // batch toasts of the queue muted while their rows are shown here
  const inPlace = useRef<Array<() => void>>([])
  const showInPlace = useCallback((batchId: BatchId | null): void => {
    if (batchId !== null && alive.current) inPlace.current.push(showBatchInPlace(batchId))
  }, [])
  const releaseInPlace = useCallback((): void => {
    for (const release of inPlace.current.splice(0)) release()
  }, [])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      releaseInPlace()
    }
  }, [releaseInPlace])

  /** Puts the re-sent row's project back on the list. */
  const readd = (): void => {
    if (origin === null || readding) return
    setReadding(true)
    setReaddError(null)
    invoke('engine:addProject', { path: origin.projectPath })
      .then(
        (added) => {
          useEngineStore.getState().applyProject(added)
          setPicked(added.path)
        },
        (thrown: unknown) => setReaddError(asAppError(thrown))
      )
      .finally(() => setReadding(false))
  }

  const onMoved = (moved: UnityProject): void => {
    // opened again, so that a record is sent again to its own copy at the new path
    if (orphaned) openSendToUnity(versionIds, { projectPath: moved.path, projectName: moved.name, projectMissing: false, deliveryNotFound: false, fromDelivery })
    else {
      setPicked(moved.path)
      setViaCard(false)
    }
  }

  const pluginOp = useEngineOps((s) => (project === null ? undefined : s.plugin[projectKey(project.path)]))
  const canInstallPlugin = project !== null && (project.supported || project.editor === null) && pluginAction(project) === 'install'

  // the plan

  const signature =
    project === null
      ? ''
      : [project.plugin.state, project.gltfImporter.id, project.prefs.format, project.prefs.importRoot ?? '', editor?.editorId ?? '', editor?.needsUpgrade === true ? 'old' : ''].join('|')
  // updates the copy this record wrote, see send/resend.ts
  const resend = resendTarget({ fromDelivery, origin, projectPath: project?.path ?? null, movedAway: projectMissing && !deliveryNotFound, confirmed: chosen })
  const planResendOf = resend.resendOf
  const [choices, setChoices] = useState<Record<string, FormatChoice>>({})
  const plans = usePlans(ids, project?.path ?? null, options, choices, signature, phase !== 'sent', planResendOf)
  const groups = useMemo(() => questionGroups(ids, plans.entries), [ids, plans.entries])

  const [remember, setRemember] = useState<Record<string, boolean>>({})
  const effectiveChoices = useMemo(() => {
    const out: Record<string, FormatChoice | null> = {}
    for (const group of groups) out[group.key] = choices[group.key] ?? initialChoice(group.decision)
    return out
  }, [groups, choices])

  const sendable = ids.filter((id) => {
    const entry = plans.entries[id]
    if (entry === undefined || entry.status !== 'ready' || entry.plan === null) return false
    if (entry.plan.decision.action === 'deliver') return true
    const group = groups.find((candidate) => candidate.versionIds.includes(id))
    return group !== undefined && effectiveChoices[group.key] !== null
  })
  const unanswered = groups.filter((group) => effectiveChoices[group.key] === null)
  const failedPlans = ids.filter((id) => plans.entries[id]?.status === 'error').length
  const hasPrevious = ids.some((id) => plans.entries[id]?.previous === true)
  const canSend = phase === 'plan' && project !== null && !plans.pending && sendable.length > 0 && unanswered.length === 0

  const formatOverrides: FormatOverride[] = []
  if (project !== null) {
    for (const id of ids) {
      const entry = plans.entries[id]
      const override = entry?.status === 'ready' ? planOverride(entry.plan, options.format) : null
      if (override !== null) formatOverrides.push(override)
    }
  }

  const jobs = useJobList()
  const flying = useMemo(() => {
    const out: Array<Job & { request: DeliverJobRequest }> = []
    if (project === null) return out
    for (const job of jobs) {
      if (!isFlying(job, ids) || !sameProject(job.request.stage.projectPath, project.path)) continue
      if (!out.some((other) => other.request.versionId === job.request.versionId)) out.push(job)
    }
    return out
  }, [jobs, ids, project])

  // null = a price is unknown
  let credits: number | null = 0
  let spends = false
  for (const group of groups) {
    if (effectiveChoices[group.key] !== 'cloud-fbx') continue
    spends = true
    credits = credits === null || group.credits === null ? null : credits + group.credits
  }

  // sending

  const createJob = async (request: DeliverJobRequest, base: Omit<SentItem, 'jobId' | 'job' | 'error'>): Promise<SentItem> => {
    try {
      const { job } = await invoke('jobs:create', { request })
      return { ...base, jobId: job.id, job, error: null }
    } catch (thrown) {
      return { ...base, jobId: null, job: null, error: asAppError(thrown) }
    }
  }

  const send = async (): Promise<void> => {
    if (!canSend) return
    setPhase('sending')
    setOutcomes({})
    setPicked(project.path)
    setSentOptions(options)

    // 记住该项目的选择
    let format: ReturnType<typeof rememberedFormat> = null
    for (const group of groups) {
      const choice = effectiveChoices[group.key]
      if (remember[group.key] === true && choice !== null && choice !== undefined) format = rememberedFormat(choice) ?? format
    }
    if (format !== null && format !== project.prefs.format) {
      invoke('engine:setProjectPrefs', { path: project.path, prefs: { format } }).then(
        (updated) => useEngineStore.getState().applyProject(updated),
        (thrown: unknown) => presentError(thrown, { title: te('question.rememberFailed') })
      )
    }

    const planned: Array<{ request: DeliverJobRequest; base: Omit<SentItem, 'jobId' | 'job' | 'error'> }> = []
    for (const versionId of sendable) {
      const plan = plans.entries[versionId]?.plan
      if (plan === undefined || plan === null) continue
      const group = groups.find((candidate) => candidate.versionIds.includes(versionId))
      const formatChoice = plan.decision.action === 'ask' && group !== undefined ? (effectiveChoices[group.key] ?? null) : null
      // main checks a preselected target against the record, a picked one is taken as is
      const record = {
        ...(resend.resendOf !== null ? { resendOf: resend.resendOf } : {}),
        ...(resend.targetConfirmed ? { targetConfirmed: true } : {})
      }
      const request: DeliverJobRequest = { kind: 'deliver', versionId, stage: { projectPath: project.path, options, ...record }, formatChoice }
      requests.current.set(versionId, request)
      planned.push({
        request,
        base: {
          versionId,
          level: plan.serviceLevel,
          targetDir: plan.targetDir,
          formatChoice,
          plannedCodes: [
            ...plan.warnings.flatMap((warning): DeliveryWarningCode[] => (warning.code === undefined ? [] : [warning.code])),
            ...(plan.decision.dropped !== undefined ? (['format_pin_dropped'] satisfies DeliveryWarningCode[]) : [])
          ]
        }
      })
    }
    const items = await createRun(planned, project.path)
    setSent(items)
    setPhase('sent')
  }

  /** Runs are created whole. An item main refuses keeps its error and the rest is tried again. */
  const createRun = async (planned: ReadonlyArray<{ request: DeliverJobRequest; base: Omit<SentItem, 'jobId' | 'job' | 'error'> }>, projectPath: string): Promise<SentItem[]> => {
    const refused = new Map<VersionId, AppError>()
    const made = new Map<VersionId, { jobId: JobId; job: Job | null }>()
    for (const chunk of chunks(planned, RUN_ITEMS_MAX)) {
      let left = [...chunk]
      while (left.length > 1) {
        try {
          const name = batchNameOf(runTitle('deliver', left.length, { platform: null, projectPath }))
          const { batchId, jobIds } = await invoke('jobs:createBatch', { name, styleLock: null, items: left.map((entry) => entry.request), budgetCapCredits: null })
          showInPlace(batchId)
          // main announces the jobs before it answers, the store has them
          const known = useJobsStore.getState().jobs
          left.forEach((entry, index) => {
            const jobId = jobIds[index]
            if (jobId !== undefined) made.set(entry.base.versionId, { jobId, job: known[jobId] ?? null })
          })
          left = []
        } catch (thrown) {
          const error = asAppError(thrown)
          const index = refusedItem(error)
          const culprit = index === null ? undefined : left[index]
          if (culprit === undefined) {
            for (const entry of left) refused.set(entry.base.versionId, error)
            left = []
          } else {
            refused.set(culprit.base.versionId, error)
            left = left.filter((entry) => entry !== culprit)
          }
        }
      }
    }
    const items: SentItem[] = []
    for (const entry of planned) {
      const versionId = entry.base.versionId
      const error = refused.get(versionId)
      const job = made.get(versionId)
      if (error !== undefined) items.push({ ...entry.base, jobId: null, job: null, error })
      else if (job !== undefined) items.push({ ...entry.base, jobId: job.jobId, job: job.job, error: null })
      else items.push(await createJob(entry.request, entry.base))
    }
    return items
  }

  const retryCreate = (versionId: VersionId): void => {
    const request = requests.current.get(versionId)
    const item = sent.find((candidate) => candidate.versionId === versionId)
    if (request === undefined || item === undefined) return
    const { jobId: _jobId, job: _job, error: _error, ...base } = item
    setSent((current) => current.map((candidate) => (candidate.versionId === versionId ? { ...candidate, error: null } : candidate)))
    void createJob(request, base).then((next) => setSent((current) => current.map((candidate) => (candidate.versionId === versionId ? next : candidate))))
  }

  const onOutcome = useCallback((versionId: VersionId, outcome: ItemOutcome) => {
    setOutcomes((current) => (current[versionId] === outcome ? current : { ...current, [versionId]: outcome }))
  }, [])

  const nothingCreated = phase === 'sent' && sent.length > 0 && sent.every((item) => item.jobId === null)
  const backToPlan = (): void => {
    if (!nothingCreated) return
    setSent([])
    setOutcomes({})
    releaseInPlace()
    setPhase('plan')
  }

  const resume = (): void => {
    const first = flying[0]
    if (project === null || first === undefined || phase !== 'plan') return
    setPicked(project.path)
    setSentOptions(first.request.stage.options)
    setOutcomes({})
    for (const batchId of new Set(flying.map((job) => job.batchId))) showInPlace(batchId)
    setSent(flying.map((job) => resumedItem(job, useEngineStore.getState().deliveries, level ?? 'A0')))
    setPhase('sent')
  }

  const focusEditor = (): void => {
    if (project === null || focusing) return
    setFocusing(true)
    invoke('engine:focusEditor', { projectPath: project.path })
      .then(
        ({ focused }) => {
          if (!focused) toast.info(te('project.focusFailed'), { id: `focus-${project.path}`, description: te('project.focusFailedHint') })
        },
        (thrown: unknown) => presentError(thrown, { title: te('project.focusFailed'), id: `focus-${project.path}` })
      )
      .finally(() => setFocusing(false))
  }

  const openEnginePage = (): void => {
    void navigate(enginePath({ projectPath: project?.path ?? null }))
    onClose()
  }

  const openHistory = (): void => {
    void navigate(enginePath({ projectPath: project?.path ?? null, view: 'history' }))
    onClose()
  }

  // what the header and the footer say

  const nameOf = (versionId: VersionId | undefined): string =>
    versionId === undefined ? '' : displayName(resolved?.[versionId], plans.entries[versionId]?.plan?.targetDir, '')
  const subjectIds = phase === 'sent' ? sent.map((item) => item.versionId) : ids
  const firstName = nameOf(subjectIds[0])
  const subject = subjectIds.length === 1 && firstName !== '' ? firstName : t('subject', { count: subjectIds.length })

  const counts = { running: 0, imported: 0, written: 0, question: 0, attention: 0, failed: 0, cancelled: 0 } satisfies Record<ItemOutcome, number>
  for (const item of sent) counts[outcomes[item.versionId] ?? (item.jobId === null ? 'failed' : 'running')]++
  const settled = phase === 'sent' && counts.running === 0 && counts.question === 0
  const summary: string[] = []
  if (counts.imported > 0) summary.push(t('summary.imported', { count: counts.imported }))
  if (counts.written > 0) summary.push(t('summary.written', { count: counts.written }))
  if (counts.running > 0) summary.push(t('summary.running', { count: counts.running }))
  if (counts.question + counts.attention > 0) summary.push(t('summary.question', { count: counts.question + counts.attention }))
  if (counts.failed > 0) summary.push(t('summary.failed', { count: counts.failed }))
  if (counts.cancelled > 0) summary.push(t('summary.cancelled', { count: counts.cancelled }))

  let description: string
  if (phase === 'sent' && project !== null) description = t(settled ? 'description.sent' : 'description.sending', { subject, project: project.name })
  else description = subject

  // options summary
  const formatOptions: SegmentedOption<DeliveryFormat>[] = DELIVERY_FORMATS.map((format) => ({ value: format, label: format === 'auto' ? te('format.auto') : format.toUpperCase() }))
  let formatHint: ReactNode
  const overridden = formatOverrides[0]
  if (project === null) formatHint = undefined
  else if (overridden !== undefined) {
    const format = overridden.format.toUpperCase()
    formatHint = (
      <span className="text-warning">
        {ids.length > 1
          ? t('options.override.some', { count: formatOverrides.length, format })
          : overridden.planned !== null
            ? t('options.override.one', { format, planned: overridden.planned.toUpperCase() })
            : t('options.override.oneAsk', { format })}
      </span>
    )
  } else if (options.format !== 'auto') formatHint = te(`format.hint.${options.format}`)
  else if (project.prefs.format !== 'auto') formatHint = t('options.formatAutoPref', { format: project.prefs.format.toUpperCase() })
  else formatHint = te('format.hint.auto')
  const optionFacts = [
    ...(level === 'A0'
      ? []
      : [
          t(options.placeInScene ? 'options.fact.place' : 'options.fact.noPlace'),
          t('options.fact.collider', { collider: te(`options.collider.${options.collider}`) }),
          ...(options.lodGroup ? [t('options.fact.lod')] : [])
        ]),
    ...(options.focusEditor ? [t('options.fact.focus')] : [])
  ]

  const copyOptions: RadioCardOption<'update' | 'copy'>[] = [
    { value: 'update', title: t('options.update.title'), description: t('options.update.description') },
    { value: 'copy', title: t('options.copy.title'), description: t('options.copy.description') }
  ]

  const busy = phase === 'sending'
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // a held key repeats: the Enter that opened the dialog must not send, nor the one that sent close the result
    if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing || isInteractive(event.target)) return
    if (phase === 'plan' && canSend) {
      event.preventDefault()
      if (flying.length === 0) void send()
    } else if (settled) {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        size="lg"
        className="app-no-drag"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        tabIndex={-1}
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription className="flex min-w-0 items-baseline gap-2.5">
            <span className={cn('shrink-0 truncate', phase === 'sent' ? 'max-w-[64%]' : 'max-w-full')}>{description}</span>
            {phase === 'sent' && project !== null && <ProjectPath path={project.path} className="flex-1 text-xs" />}
          </DialogDescription>
        </DialogHeader>

        {phase === 'sent' && sentOptions !== null ? (
          <DialogBody className="flex flex-col gap-3 pb-1">
            <ProgressList items={sent} resolved={resolved} project={project} editor={editor} options={sentOptions} onOutcome={onOutcome} onRetryCreate={retryCreate} />
            {!settled && <p className="text-sm text-subtle">{t('progress.background')}</p>}
          </DialogBody>
        ) : (
          <DialogBody className="flex flex-col gap-5 pb-1">
            {/* 1 target */}
            <section className="flex min-w-0 flex-col gap-2.5">
              <StepTitle step={1}>{t('target.title')}</StepTitle>
              {gone !== undefined && <MissingRow key={gone.path} project={gone} onMoved={onMoved} />}
              {orphaned && gone === undefined && answered && (
                <Callout
                  compact
                  tone="warning"
                  title={deliveryNotFound ? t('target.gone.notFoundTitle') : t('target.gone.title', { project: origin.projectName })}
                  action={
                    projectMissing ? undefined : (
                      <Button size="sm" variant="outline" loading={readding} onClick={readd}>
                        {t('target.gone.readd')}
                      </Button>
                    )
                  }
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span>{t(deliveryNotFound ? 'target.gone.notFoundBody' : projectMissing ? 'target.gone.movedBody' : 'target.gone.body')}</span>
                    <ProjectPath path={origin.projectPath} className="text-xs" />
                  </span>
                </Callout>
              )}
              {lost && gone === undefined && shown.current !== null && (
                <Callout compact tone="warning" title={t('target.lost.title', { project: shown.current.name })}>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span>{t('target.lost.body')}</span>
                    <ProjectPath path={shown.current.path} className="text-xs" />
                  </span>
                </Callout>
              )}
              {readdError !== null && <ErrorCallout compact error={readdError} title={t('target.gone.readdFailed')} onDismiss={() => setReaddError(null)} />}
              {(projects.length === 0 || viaCard) &&
                (projects.length === 0 && !answered ? (
                  <Skeleton className="h-14 rounded-md" />
                ) : (
                  <div className="flex flex-col gap-3">
                    <ConnectUnityCard
                      purpose="once"
                      onConnected={(connected) => {
                        setPicked(connected.projectPath)
                        setViaCard(false)
                      }}
                    />
                    {!onEnginePage && (
                      <Button size="sm" variant="ghost" className="self-start" trailingIcon={<ArrowRight aria-hidden />} onClick={openEnginePage}>
                        {t('target.none.openEngine')}
                      </Button>
                    )}
                  </div>
                ))}
              {projects.length > 0 && (
                <TargetPicker
                  projects={sorted}
                  editors={editors}
                  value={project?.path ?? null}
                  onChange={(next) => {
                    setChosen(true)
                    setPicked(next)
                    setViaCard(false)
                  }}
                  disabled={busy}
                />
              )}
              {canInstallPlugin && (
                <Button size="sm" variant="secondary" className="self-start" leadingIcon={<PackagePlus aria-hidden />} loading={pluginOp?.status === 'pending'} disabled={busy} onClick={() => void useEngineOps.getState().installPlugin(project.path)}>
                  {te('plugin.action.install')}
                </Button>
              )}
              {pluginOp?.status === 'failed' && pluginOp.action === 'install' && project !== null && (
                <ErrorCallout compact error={pluginOp.error} title={te('plugin.installFailed')} onDismiss={() => useEngineOps.getState().dismiss('plugin', project.path)} />
              )}
              {flying.length > 0 && project !== null && (
                <Callout
                  compact
                  tone="info"
                  icon={<Spinner size="sm" />}
                  title={
                    flying.length === 1
                      ? t('flying.one', { name: nameOf(flying[0]?.request.versionId) || t('plan.unnamed'), project: project.name })
                      : t('flying.many', { count: flying.length, project: project.name })
                  }
                  action={
                    <Button size="sm" variant="outline" onClick={resume}>
                      {t('flying.show')}
                    </Button>
                  }
                >
                  {t('flying.body')}
                </Callout>
              )}
            </section>

            {/* 2 options */}
            {project !== null && (
              <section className="flex min-w-0 flex-col gap-2.5">
                <StepTitle step={2}>{t('options.title')}</StepTitle>
                {hasPrevious && (
                  <RadioCards
                    columns={2}
                    size="sm"
                    options={copyOptions}
                    value={options.asNewCopy ? 'copy' : 'update'}
                    onValueChange={(mode) => setOverrides((current) => ({ ...current, asNewCopy: mode === 'copy' }))}
                    disabled={busy}
                    aria-label={t('options.copyLabel')}
                  />
                )}
                {advanced && (
                <Field layout="inline" label={te('prefs.format')} hint={formatHint} disabled={busy}>
                  <SegmentedControl<DeliveryFormat>
                    size="sm"
                    options={formatOptions}
                    value={options.format}
                    onValueChange={(format) => setOverrides((current) => ({ ...current, format }))}
                  />
                </Field>
                )}
                <div className="flex min-w-0 flex-col rounded-md border border-line bg-raised">
                  <button
                    type="button"
                    aria-expanded={showOptions}
                    onClick={() => setShowOptions(!showOptions)}
                    className="group/more flex h-8 min-w-0 cursor-default items-center gap-2 rounded-md px-2.5 text-left -outline-offset-2"
                  >
                    <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-subtle transition-transform duration-150 group-hover/more:text-fg', showOptions && 'rotate-90')} />
                    <span className="shrink-0 text-sm text-fg">{t('options.more')}</span>
                    {!showOptions && <span className="min-w-0 flex-1 truncate text-right text-sm text-subtle">{optionFacts.join(' · ')}</span>}
                  </button>
                  {showOptions && (
                    <div className="border-t border-line px-3 py-3">
                      <DeliveryOptionsFields
                        layout="dialog"
                        value={options}
                        level={level}
                        disabled={busy}
                        onChange={(patch) => setOverrides((current) => ({ ...current, ...patch }))}
                      />
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 3 the plan */}
            {project !== null && (
              <section className="flex min-w-0 flex-col gap-2.5" aria-busy={plans.pending || undefined}>
                <StepTitle step={3} aside={plans.pending ? <Spinner size="sm" /> : undefined}>
                  {t('plan.title')}
                </StepTitle>
                <PlanList
                  versionIds={ids}
                  resolved={resolved}
                  askedFor={askedFor}
                  onUseVersion={sendVersion}
                  entries={plans.entries}
                  groups={groups}
                  choices={effectiveChoices}
                  onChoice={(key, choice) => setChoices((current) => ({ ...current, [key]: choice }))}
                  remember={remember}
                  onRemember={(key, next) => setRemember((current) => ({ ...current, [key]: next }))}
                  project={project}
                  pickedFormat={options.format}
                  connected={editor !== null && !editor.needsUpgrade}
                  placeInScene={options.placeInScene}
                  disabled={busy}
                  onRetry={plans.retry}
                />
              </section>
            )}
          </DialogBody>
        )}

        <DialogFooter>
          <div className="mr-auto flex min-w-0 flex-col text-sm">
            {phase === 'sent' ? (
              <span className={cn('truncate', counts.failed > 0 ? 'text-warning' : 'text-muted')}>{summary.join(' · ')}</span>
            ) : (
              <>
                {unsaved && <span className="truncate text-muted">{tw('export.unsaved')}</span>}
                {spends && (
                  <span className="truncate text-warning">
                    {credits !== null ? t('footer.cost', { amount: f.credits(credits) }) : t('footer.costUnknown')}
                  </span>
                )}
                {project === null && projects.length > 0 && <span className="truncate text-warning">{t('footer.pickTarget')}</span>}
                {unanswered.length > 0 && !plans.pending && <span className="truncate text-warning">{t('footer.choose')}</span>}
                {failedPlans > 0 && sendable.length > 0 && !plans.pending && <span className="truncate text-muted">{t('footer.skipped', { count: failedPlans })}</span>}
              </>
            )}
          </div>
          {/* keyed: a kept Send button would keep the focus, and Enter would press the button in its place */}
          {phase === 'sent' ? (
            <Fragment key="sent">
              {project !== null && project.openState === 'open' && (
                <Button variant="ghost" leadingIcon={<AppWindow aria-hidden />} loading={focusing} onClick={focusEditor}>
                  {te('project.focus')}
                </Button>
              )}
              {nothingCreated ? (
                <Button variant="ghost" onClick={backToPlan}>
                  {t('footer.back')}
                </Button>
              ) : (
                <Button variant="ghost" onClick={openHistory}>
                  {t('footer.history')}
                </Button>
              )}
              <Button variant={settled ? 'primary' : 'secondary'} onClick={onClose}>
                {settled ? tc('action.done') : tc('action.close')}
              </Button>
            </Fragment>
          ) : (
            <Fragment key="plan">
              <Button variant="secondary" aria-disabled={busy || undefined} onClick={onClose}>
                {tc('action.cancel')}
              </Button>
              <Button variant="primary" leadingIcon={<Send aria-hidden />} loading={busy} aria-disabled={!canSend || undefined} onClick={() => void send()}>
                {sendable.length > 1 || (ids.length > 1 && sendable.length > 0)
                  ? t('footer.sendCount', { count: sendable.length })
                  : flying.length > 0
                    ? t('footer.sendAgain')
                    : t('footer.send')}
              </Button>
            </Fragment>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
