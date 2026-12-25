// Concept images: generate them, pick one, refine it with edit templates, continue in image mode. The session
// lives in the draft store (`conceptSession`), so results survive closing the dialog.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Images, LayoutGrid, Scissors, Sparkles } from 'lucide-react'
import type { AppError } from '@shared/common'
import type { ConceptEditRequest, ConceptImageProgress, ConceptImageRequest, ConceptImageResult, ConceptTemplateId, ImageAspectRatio, ImageCost, ImageModelDescriptor, ImageResolutionTier, ImageTaskCollection, ImageTaskRecord } from '@shared/domain/image'
import { collectionGaps, knownTaskId } from '@shared/domain/image'
import { expiryUrgency, providerTaskExpiry } from '@shared/domain/retention'
import { liveImageModelId } from '@shared/data/retiredModels'
import type { DirectorResult } from '@shared/domain/prompt'
import { ConfirmDialog, ErrorCallout, Thumb } from '@/features/common'
import { useIpcEvent } from '@/hooks'
import { errorMessage, useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { useProvidersStore } from '@/stores'
import {
  Badge,
  Button,
  Callout,
  Chip,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  NumberField,
  Progress,
  Select,
  Textarea,
  cn,
  toast
} from '@/ui'
import { usePlanContext } from './context'
import { intakeSheet, intakeStored, intakeViewSet } from './intake'
import { useConceptOpen } from './conceptOpen'
import { useDraft } from './store'
import type { ConceptSession } from './store'

type EditTemplate = Exclude<ConceptTemplateId, 'text_to_concept' | 'single_view'>
type EditChoice = { id: string; template: EditTemplate; pose: 'a-pose' | 't-pose' | null }

// the last chip sends the note as the whole instruction
const EDITS: readonly EditChoice[] = [
  { id: 'clean_up', template: 'clean_up', pose: null },
  { id: 'extract_subject', template: 'extract_subject', pose: null },
  { id: 'repose', template: 'repose', pose: 'a-pose' },
  { id: 'reposeT', template: 'repose', pose: 't-pose' },
  { id: 'delight', template: 'delight', pose: null },
  { id: 'restyle', template: 'restyle', pose: null },
  { id: 'turnaround_sheet', template: 'turnaround_sheet', pose: null },
  { id: 'custom', template: 'custom', pose: null }
]
// Tripo image-to-multiview: one picture in, four labelled views out, 10 credits a set (2026-11)
const MULTIVIEW_CHOICE: EditChoice = { id: 'multiview_native', template: 'multiview_native', pose: null }

const SHEET_RATIOS: readonly ImageAspectRatio[] = ['4:1', '3:1', '21:9', '16:9', '1:1']
const TIER_ORDER: readonly ImageResolutionTier[] = ['4K', '2K', '1.5K', '1K']
/** Pictures of finished tasks that turned out to be deleted from the library. */
const DELETED = new Set<string>()

function updateSession(patch: Partial<ConceptSession> | ((now: ConceptSession) => Partial<ConceptSession>)): void {
  const now = useDraft.getState().conceptSession
  if (now === null) return
  useDraft.getState().patch({ conceptSession: { ...now, ...(typeof patch === 'function' ? patch(now) : patch) } })
}

export function ConceptDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const text = useText()
  const f = useFormat()
  const catalogs = useProvidersStore((s) => s.catalogs)
  const brief = useDraft((s) => s.prompt).trim()
  const stored = useDraft((s) => s.conceptSession)
  // a session belongs to one description
  const session = stored !== null && stored.brief === brief ? stored : null

  const providerId = plan.settings.image.defaultProvider
  const catalog = catalogs?.image.find((entry) => entry.id === providerId) ?? null
  const askedModelId = providerId === 'openai-compat' ? plan.settings.image.openaiCompat.model : providerId === 'tripo-image' ? plan.settings.image.tripoImage.model : providerId === 'gemini' ? plan.settings.image.gemini.model : ''
  // models switched off by the provider are replaced (shared/data/retiredModels.ts)
  const modelId = providerId === 'openai-compat' ? liveImageModelId(askedModelId, plan.settings.image.openaiCompat, Date.now()) : askedModelId
  const retiredModelId = modelId !== askedModelId ? askedModelId : null
  const descriptor = useMemo<ImageModelDescriptor | null>(() => {
    if (catalog === null) return null
    for (const profile of catalog.profiles) {
      const found = profile.models.find((model) => model.id === modelId)
      if (found !== undefined) return found
    }
    return catalog.unlistedModel
  }, [catalog, modelId])

  const prompt = session?.prompt ?? ''
  const negative = session?.negative ?? ''
  const count = session?.count ?? 2
  const ratio: ImageAspectRatio = session?.ratio ?? '1:1'
  const tier: ImageResolutionTier | null = session?.tier ?? null
  const results = session?.results ?? []
  const sets = session?.sets ?? []
  const selected = session?.selected ?? null
  const note = session?.note ?? ''
  const [composing, setComposing] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const [progress, setProgress] = useState<ConceptImageProgress | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [cost, setCost] = useState<{ key: string; value: ImageCost | null } | null>(null)
  const [editCost, setEditCost] = useState<ImageCost | null>(null)
  const [multiviewCost, setMultiviewCost] = useState<ImageCost | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [resultNote, setResultNote] = useState<string | null>(null)
  const runningRef = useRef<string | null>(null)
  // image tasks left from earlier runs, or finished without reaching this dialog
  const [tasks, setTasks] = useState<ImageTaskRecord[]>([])
  const refreshTasks = (): void => {
    void invoke('images:tasks').then(
      (response) => setTasks(response.tasks),
      () => undefined
    )
  }
  useEffect(refreshTasks, [running])

  // a new description gets its prompt from the prompt director, pictures made so far stay
  useEffect(() => {
    const draft = useDraft.getState()
    const before = draft.conceptSession
    const seed = useConceptOpen.getState().takeSeed()
    if (seed !== null) {
      // opened with a picture ("生成四视图设定图"): start from it at the widest ratio and highest tier
      const same = before !== null && before.brief === brief ? before : null
      const ratios = descriptor?.aspectRatios ?? []
      const tiers = descriptor?.tiers ?? []
      draft.patch({
        conceptSession: {
          brief,
          prompt: same?.prompt ?? '',
          negative: same?.negative ?? '',
          count: 1,
          ratio: SHEET_RATIOS.find((value) => ratios.includes(value)) ?? '1:1',
          tier: TIER_ORDER.find((value) => tiers.includes(value)) ?? null,
          results: [seed, ...(same?.results ?? []).filter((image) => image.id !== seed.id)],
          sets: same?.sets ?? [],
          selected: seed.id,
          note: same?.note ?? ''
        }
      })
      return
    }
    // resume a session that has a prompt; without one, keep its pictures and compose the prompt now
    const same = before !== null && before.brief === brief ? before : null
    if (same !== null && same.prompt.trim() !== '') return
    draft.patch({
      conceptSession:
        same ?? { brief, prompt: '', negative: '', count: before?.count ?? 2, ratio: '1:1', tier: before?.tier ?? null, results: before?.results ?? [], sets: before?.sets ?? [], selected: before?.selected ?? null, note: '' }
    })
    let stale = false
    const fillFrom = (result: DirectorResult): void => {
      const lang = descriptor?.promptLang ?? 'any'
      const wanted = result.image.aspectRatio
      updateSession({
        prompt: lang === 'en' ? result.image.promptEn : result.image.promptZh,
        negative: result.image.negativeEn,
        ratio: descriptor === null || descriptor.aspectRatios.includes(wanted) ? wanted : (descriptor.aspectRatios[0] ?? '1:1')
      })
    }
    if (draft.director !== null && draft.directorBrief === brief) {
      fillFrom(draft.director)
      return
    }
    if (brief.length === 0) return
    setComposing(true)
    invoke('prompt:direct', {
      requestId: crypto.randomUUID(),
      brief,
      platform: plan.selection.platform,
      style: plan.selection.style,
      assetType: plan.selection.assetType,
      provider: plan.provider,
      imageIds: [],
      mode: 'auto'
    }).then(
      (result) => {
        if (stale) return
        fillFrom(result)
        setComposing(false)
      },
      () => {
        if (stale) return
        updateSession({ prompt: brief })
        setComposing(false)
      }
    )
    return () => {
      stale = true
    }
    // Composed once when the dialog opens.
  }, [])

  const base = useMemo(() => {
    if (providerId === null || descriptor === null) return null
    return {
      provider: providerId,
      model: modelId,
      aspectRatio: descriptor.aspectRatios.includes(ratio) ? ratio : (descriptor.aspectRatios[0] ?? '1:1'),
      resolutionTier: tier !== null && descriptor.tiers.includes(tier) ? tier : descriptor.tiers.includes('1K') ? ('1K' as const) : (descriptor.tiers[0] ?? '1K'),
      background: 'opaque' as const,
      seed: null,
      quality: 'standard' as const,
      assetType: plan.selection.assetType,
      style: plan.selection.style
    }
  }, [providerId, descriptor, modelId, ratio, tier, plan.selection.assetType, plan.selection.style])

  const generateRequest = (requestId: string): ConceptImageRequest | null =>
    base === null || descriptor === null
      ? null
      : { ...base, requestId, task: 'generate', count: Math.min(count, Math.max(1, descriptor.maxCount)), prompt: prompt.trim(), negativePrompt: descriptor.negativePrompt && negative.trim().length > 0 ? negative.trim() : null }

  const picked = results.find((image) => image.id === selected) ?? null
  const editRequest = (requestId: string, choice: EditChoice): ConceptEditRequest | null =>
    base === null || picked === null
      ? null
      : {
          ...base,
          requestId,
          task: 'edit',
          template: choice.template,
          count: 1,
          refs: [{ imageId: picked.id, role: 'subject' }],
          prompt: note.trim(),
          negativePrompt: null,
          view: null,
          // turnaround sheets of rigged types use the pose of the preset
          pose: choice.pose ?? (choice.template === 'turnaround_sheet' ? (plan.resolved?.rig.pose ?? null) : null),
          aspectRatio: choice.template === 'turnaround_sheet' && descriptor !== null && descriptor.aspectRatios.includes('4:1') ? '4:1' : base.aspectRatio
        }

  const estimateKey = JSON.stringify([base, count, prompt.length > 0])
  useEffect(() => {
    const request = generateRequest('estimate')
    if (request === null || prompt.trim().length === 0) {
      setCost({ key: estimateKey, value: null })
      return
    }
    let stale = false
    invoke('images:estimate', request).then(
      (value) => {
        if (!stale) setCost({ key: estimateKey, value })
      },
      () => {
        if (!stale) setCost({ key: estimateKey, value: null })
      }
    )
    return () => {
      stale = true
    }
  }, [estimateKey])

  const hasNativeViews = descriptor?.nativeTemplates.includes('multiview_native') === true
  const edits = useMemo<readonly EditChoice[]>(() => (hasNativeViews ? [...EDITS.slice(0, -1), MULTIVIEW_CHOICE, EDITS[EDITS.length - 1]!] : EDITS), [hasNativeViews])
  const editKey = JSON.stringify([base, picked?.id ?? null, hasNativeViews])
  useEffect(() => {
    const first = EDITS[0]
    const request = first === undefined ? null : editRequest('estimate', first)
    const native = hasNativeViews ? editRequest('estimate', MULTIVIEW_CHOICE) : null
    if (request === null) {
      setEditCost(null)
      setMultiviewCost(null)
      return
    }
    let stale = false
    invoke('images:estimate', request).then(
      (value) => {
        if (!stale) setEditCost(value)
      },
      () => {
        if (!stale) setEditCost(null)
      }
    )
    if (native === null) setMultiviewCost(null)
    else
      invoke('images:estimate', native).then(
        (value) => {
          if (!stale) setMultiviewCost(value)
        },
        () => {
          if (!stale) setMultiviewCost(null)
        }
      )
    return () => {
      stale = true
    }
  }, [editKey])

  useIpcEvent('images:progress', (event) => {
    if (event.requestId === runningRef.current) setProgress(event)
  })

  const describeCollection = (collection: ImageTaskCollection): string => {
    const view = (slot: string): string => t(`multiview.slot.${slot}`, { defaultValue: slot })
    const got = collection.expected.filter((slot) => collection.collected[slot] !== undefined).length
    return [
      t('concept.tasks.partial', { got, total: collection.expected.length }),
      ...collectionGaps(collection).map((gap) => t(`concept.tasks.gap.${gap.reason}`, { view: view(gap.view) })),
      ...collection.conflicts.map((conflict) => t('concept.tasks.conflict', { view: view(conflict.view) }))
    ].join(t('concept.tasks.sep'))
  }
  const incomplete = (collection: ImageTaskCollection | null): collection is ImageTaskCollection => collection !== null && (collectionGaps(collection).length > 0 || collection.conflicts.length > 0)

  const follow = (requestId: string, pending: Promise<ConceptImageResult>): void => {
    runningRef.current = requestId
    setRunning(requestId)
    setProgress(null)
    setError(null)
    setResultNote(null)
    pending.then(
      (result) => {
        if (runningRef.current !== requestId) return
        runningRef.current = null
        setRunning(null)
        setResultNote(
          incomplete(result.collection)
            ? t('concept.tasks.resultNote', { detail: describeCollection(result.collection) })
            : result.lost > 0
              ? t('concept.lost', { lost: result.lost, total: result.images.length + result.lost })
              : null
        )
        // the dialog may have closed meanwhile; picked-up views keep their old ids
        updateSession((now) => ({
          results: [...result.images, ...now.results.filter((old) => !result.images.some((image) => image.id === old.id))],
          sets: result.views !== null ? [{ key: result.requestId, views: result.views }, ...now.sets.filter((set) => set.key !== result.requestId)] : now.sets,
          selected: result.views?.front ?? result.images[0]?.id ?? now.selected
        }))
      },
      (thrown: unknown) => {
        if (runningRef.current !== requestId) return
        runningRef.current = null
        setRunning(null)
        const appError = asAppError(thrown)
        if (appError.kind !== 'cancelled') setError(appError)
      }
    )
  }

  const run = (request: ConceptImageRequest): void => follow(request.requestId, invoke('images:generate', request))

  // left-over tasks: pick up (poll + download, no new billed creation), give up, or take the pictures
  const resumeTask = (task: ImageTaskRecord): void => follow(task.requestId, invoke('images:resume', { requestId: task.requestId }))
  const dismissTask = (task: ImageTaskRecord): void => {
    void invoke('images:dismissTask', { requestId: task.requestId }).then(refreshTasks, () => undefined)
  }
  const retrieveTask = (task: ImageTaskRecord): void => {
    void invoke('images:get', { ids: task.imageIds }).then(
      ({ images }) => {
        for (const id of task.imageIds) if (!images.some((image) => image.id === id)) DELETED.add(id)
        if (images.length === 0) {
          toast.warning(t('seed.imageMissing'))
          refreshTasks()
          return
        }
        updateSession((now) => ({
          results: [...images, ...now.results.filter((old) => !images.some((image) => image.id === old.id))],
          sets: task.views !== null ? [{ key: task.requestId, views: task.views }, ...now.sets.filter((set) => set.key !== task.requestId)] : now.sets,
          selected: task.views?.front ?? images[0]?.id ?? now.selected
        }))
      },
      () => undefined
    )
  }
  const notInResults = (task: ImageTaskRecord): boolean => task.imageIds.some((id) => !DELETED.has(id) && !results.some((image) => image.id === id))
  const openTasks = tasks.filter((task) => task.open && task.requestId !== running)
  const retrievable = tasks.filter((task) => !task.open && notInResults(task)).slice(0, 3)
  const taskLine = (task: ImageTaskRecord): string => {
    const summary = incomplete(task.collection) ? describeCollection(task.collection) : null
    if (task.status === 'succeeded') return summary === null ? t('concept.tasks.done') : `${t('concept.tasks.done')}${t('concept.tasks.sep')}${summary}`
    if (task.status === 'partial') return summary ?? t('concept.tasks.partial', { got: task.imageIds.length, total: task.collection?.expected.length ?? 4 })
    if (!task.open) return [t('concept.tasks.stopped'), summary, task.error === null ? null : errorMessage(task.error)].filter((part): part is string => part !== null && part.length > 0).join(t('concept.tasks.sep'))
    const state =
      task.status === 'resumed'
        ? t('concept.tasks.resuming')
        : knownTaskId(task) === null
          ? t('concept.tasks.unknown')
          : task.status === 'unknown'
            ? t('concept.tasks.lost')
            : t('concept.tasks.leftBehind')
    return summary === null || task.imageIds.length === 0 ? state : `${state}${t('concept.tasks.sep')}${summary}`
  }
  /** How long the provider keeps an open task; null = no known limit. */
  const keptLine = (task: ImageTaskRecord): string | null => {
    if (!task.open || knownTaskId(task) === null) return null
    const until = providerTaskExpiry(task.provider, Date.parse(task.createdAt))
    if (until === null) return null
    const urgency = expiryUrgency(until, Date.now())
    return t(urgency === 'passed' ? 'concept.tasks.keptPassed' : urgency === 'soon' ? 'concept.tasks.keptSoon' : 'concept.tasks.keptUntil', { date: f.dateTime(until) })
  }

  const cancel = (): void => {
    const id = runningRef.current
    if (id !== null) void invoke('images:cancel', { requestId: id }).catch(() => undefined)
  }
  useEffect(() => cancel, [])

  /** undefined = still estimating, null = unknown */
  const quote = cost !== null && cost.key === estimateKey ? cost.value : undefined
  const generate = (): void => {
    if (quote === undefined) return
    const request = generateRequest(crypto.randomUUID())
    if (request !== null && request.prompt.length > 0) run(request)
  }

  const edit = (choice: EditChoice): void => {
    const request = editRequest(crypto.randomUUID(), choice)
    if (request !== null) run(request)
  }

  const isSheet = picked !== null && picked.origin.type === 'concept' && picked.origin.template === 'turnaround_sheet'
  const pickedSet = picked === null ? null : (sets.find((set) => Object.values(set.views).includes(picked.id)) ?? null)
  const usesSet = pickedSet !== null && plan.viewSlots.length > 0
  const use = (): void => {
    if (picked === null) return
    const provider = plan.provider
    onClose()
    if (usesSet) void intakeViewSet(pickedSet.views, provider)
    else if (isSheet && plan.viewSlots.length > 0) {
      useDraft.getState().setMode('multiview')
      void intakeSheet(picked, provider)
    } else {
      useDraft.getState().setMode('image')
      void intakeStored(picked, provider)
    }
  }

  const canEdit = descriptor !== null && descriptor.maxRefs > 0
  const busy = running !== null
  const requestClose = (): void => {
    if (busy) setConfirmClose(true)
    else onClose()
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose()
        }}
      >
        <DialogContent size="xl" className="app-no-drag">
          <DialogHeader>
            <DialogTitle>{t('concept.title')}</DialogTitle>
            <DialogDescription>{t('concept.subtitle')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid grid-cols-[320px_minmax(0,1fr)] gap-5">
            <div className="flex flex-col gap-3">
              <Field label={t('concept.provider')}>
                <p className="flex items-center gap-2 text-sm text-fg">
                  {catalog !== null ? text(catalog.label) : '—'}
                  <Badge tone="neutral" size="sm">
                    {descriptor !== null && descriptor.id === modelId ? text(descriptor.label) : modelId}
                  </Badge>
                </p>
                {retiredModelId !== null && (
                  <p className="text-sm text-warning">
                    {t('concept.modelRetired', { model: retiredModelId })}
                  </p>
                )}
              </Field>
              <Field label={t('concept.prompt')} hint={composing ? undefined : t('concept.promptHint')}>
                <Textarea
                  value={prompt}
                  onChange={(event) => updateSession({ prompt: event.target.value })}
                  minRows={6}
                  maxRows={10}
                  limit={descriptor?.maxPromptChars ?? undefined}
                  overLimitText={t('text.overLimit')}
                  placeholder={composing ? t('text.optimizing') : t('concept.needDirector')}
                  disabled={composing}
                />
              </Field>
              {descriptor?.negativePrompt === true && (
                <Field label={t('concept.negative')}>
                  <Input size="sm" value={negative} onChange={(event) => updateSession({ negative: event.target.value })} />
                </Field>
              )}
              <div className="grid grid-cols-3 gap-3">
                <Field label={t('concept.count')}>
                  <NumberField
                    size="sm"
                    value={Math.min(count, Math.max(1, descriptor?.maxCount ?? 1))}
                    min={1}
                    max={Math.max(1, descriptor?.maxCount ?? 1)}
                    disabled={(descriptor?.maxCount ?? 1) <= 1}
                    onValueChange={(value) => updateSession({ count: value ?? 1 })}
                  />
                </Field>
                <Field label={t('concept.ratio')}>
                  <Select<ImageAspectRatio> size="sm" value={ratio} onValueChange={(value) => updateSession({ ratio: value })} options={(descriptor?.aspectRatios ?? ['1:1']).map((value) => ({ value, label: value }))} />
                </Field>
                <Field label={t('concept.tier')}>
                  <Select<ImageResolutionTier>
                    size="sm"
                    value={base?.resolutionTier ?? '1K'}
                    onValueChange={(value) => updateSession({ tier: value })}
                    options={(descriptor?.tiers ?? ['1K']).map((value) => ({ value, label: value }))}
                  />
                </Field>
              </div>
              <div className="flex items-center gap-3">
                <Button variant="primary" leadingIcon={<Sparkles aria-hidden />} loading={busy} disabled={base === null || composing || prompt.trim().length === 0 || quote === undefined} onClick={generate}>
                  {results.length > 0 ? t('concept.regenerate') : t('concept.generate')}
                </Button>
                <span className="text-sm text-muted tabular-nums">
                  {quote === undefined ? t('concept.costPending') : quote !== null ? t('concept.cost', { amount: f.credits(quote.amount, quote.currency) }) : t('concept.costUnknown')}
                </span>
              </div>
            </div>

            <div className="flex min-h-[360px] min-w-0 flex-col gap-3">
              {(openTasks.length > 0 || retrievable.length > 0) && (
                <ul className="flex flex-col gap-1.5">
                  {[...openTasks, ...retrievable].map((task) => {
                    const kept = keptLine(task)
                    const line = kept === null ? taskLine(task) : `${taskLine(task)}${t('concept.tasks.sep')}${kept}`
                    const collecting = task.imageIds.length > 0 && task.collection !== null
                    return (
                      <li key={task.requestId} className="flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-fg">{task.prompt.trim().length > 0 ? task.prompt.trim() : t(`concept.template.${task.template}`, { defaultValue: task.template })}</div>
                          <div className="line-clamp-3 text-subtle" title={line}>
                            {task.model} · {f.dateTime(task.createdAt)} · {line}
                          </div>
                          {/* request of a part sheet, parts:<plan>:<part>:<kind>:<attempt> */}
                          {(() => {
                            const parts = /^parts:[^:]+:([^:]+):(geometry|texture):\d+$/.exec(task.requestId)
                            return parts === null ? null : (
                              <div className="text-subtle">
                                {t('concept.tasks.parts', { part: parts[1], kind: t(`concept.tasks.partsKind.${parts[2]}`) })}
                              </div>
                            )
                          })()}
                        </div>
                        {notInResults(task) && (
                          <Button size="sm" onClick={() => retrieveTask(task)}>
                            {t(collecting ? 'concept.tasks.retrieveSome' : 'concept.tasks.retrieve', { count: task.imageIds.length })}
                          </Button>
                        )}
                        {task.open && (
                          <>
                            {knownTaskId(task) !== null && (
                              <Button size="sm" disabled={busy} onClick={() => resumeTask(task)}>
                                {t(collecting ? 'concept.tasks.collect' : 'concept.tasks.resume')}
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => dismissTask(task)}>
                              {t(collecting ? 'concept.tasks.stopCollecting' : 'concept.tasks.dismiss')}
                            </Button>
                          </>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              {busy && (
                <div className="flex items-center gap-3 rounded-md border border-line bg-raised px-3 py-2.5">
                  <Progress
                    className="min-w-0 flex-1"
                    variant={progress?.progress == null ? 'indeterminate' : 'determinate'}
                    value={progress?.progress ?? null}
                    label={progress !== null ? t(`concept.stage.${progress.stage}`) : t('concept.generating')}
                  />
                  <Button size="sm" variant="ghost" onClick={cancel}>
                    {t('concept.cancel')}
                  </Button>
                </div>
              )}
              {error !== null && <ErrorCallout error={error} title={t('concept.failed')} compact onDismiss={() => setError(null)} />}
              {resultNote !== null && (
                <Callout tone="warning" compact onDismiss={() => setResultNote(null)}>
                  {resultNote}
                </Callout>
              )}
              {results.length === 0 ? (
                !busy && <EmptyState size="sm" className="flex-1 rounded-md border border-dashed border-line" icon={<Images aria-hidden />} title={t('concept.empty')} />
              ) : (
                <ul className="grid grid-cols-3 gap-2">
                  {results.map((image) => {
                    const on = image.id === selected
                    return (
                      <li key={image.id}>
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={on ? t('concept.picked') : t('concept.pick')}
                          onClick={() => updateSession({ selected: image.id })}
                          className={cn('relative block w-full cursor-default overflow-hidden rounded-md border', on ? 'border-accent shadow-[0_0_0_1px_var(--color-accent)]' : 'border-line hover:border-line-strong')}
                        >
                          <Thumb src={image.url} fit="contain" className="aspect-square w-full border-0 bg-raised" style={{ width: '100%', height: 'auto' }} />
                          {on && (
                            <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-accent-solid text-accent-fg">
                              <Check aria-hidden className="size-3" strokeWidth={3} />
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {picked !== null && canEdit && (
                <div className="mt-auto flex flex-col gap-2 border-t border-line pt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm text-muted">{t('concept.edit')}</span>
                    <span className="ml-auto text-xs text-subtle tabular-nums">
                      {editCost !== null ? t('concept.editCost', { amount: f.credits(editCost.amount, editCost.currency) }) : t('concept.editCostUnknown')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {edits.map((choice) => (
                      <Chip
                        key={choice.id}
                        size="sm"
                        selected={false}
                        disabled={busy || (choice.template === 'custom' && note.trim().length === 0)}
                        title={
                          choice.template === 'custom'
                            ? t('concept.customHint')
                            : choice.template === 'multiview_native' && multiviewCost !== null
                              ? t('concept.multiviewCost', { amount: f.credits(multiviewCost.amount, multiviewCost.currency) })
                              : undefined
                        }
                        onClick={() => edit(choice)}
                      >
                        {choice.template === 'multiview_native' && multiviewCost !== null ? `${t(`concept.template.${choice.id}`)} · ${f.credits(multiviewCost.amount, multiviewCost.currency)}` : t(`concept.template.${choice.id}`)}
                      </Chip>
                    ))}
                  </div>
                  <Input size="sm" value={note} onChange={(event) => updateSession({ note: event.target.value })} placeholder={t('concept.editNote')} />
                </div>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={requestClose}>
              {t(results.length > 0 && !busy ? 'common:action.close' : 'common:action.cancel')}
            </Button>
            <Button variant="primary" disabled={picked === null || busy} leadingIcon={usesSet ? <LayoutGrid aria-hidden /> : isSheet ? <Scissors aria-hidden /> : undefined} onClick={use}>
              {usesSet ? t('concept.useViews') : isSheet && plan.viewSlots.length > 0 ? t('concept.useSheet') : t('concept.use')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title={t('concept.closeTitle')}
        description={t('concept.closeBody')}
        confirmLabel={t('concept.closeConfirm')}
        cancelLabel={t('concept.closeKeep')}
        onConfirm={onClose}
      />
    </>
  )
}
