// Batch review: one row per item with its cost and checks, submitted through one `jobs:createBatch`. Names, asset
// types and settings live in the draft store, keyed by the content of the row. Asset types come from the prompt
// director's offline keyword recognition, engine names from `library:availableSlugs`.

import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, ImagePlus, Sparkles, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import { errorText } from '@shared/common'
import type { AppError } from '@shared/common'
import { SLUG_MAX } from '@shared/naming'
import type { ImageFinding } from '@shared/domain/image'
import type { GenerateInput, GenerateJobRequest } from '@shared/domain/job'
import type { PreflightAcks, PreflightReport } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { AssetTypeId } from '@shared/domain/preset'
import { Thumb } from '@/features/common'
import { autoPrepareImage, runPreflight } from '@/features/flows'
import { adoptStored } from '@/features/imageprep'
import type { PreparedInput } from '@/features/imageprep'
import { ConfirmSpendDialog } from '@/features/queue'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { invoke, isIpcError } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { PICTURE_ACCEPT } from '@/lib/pictures'
import { presentError } from '@/lib/present-error'
import { openQueue, useSettingsStore } from '@/stores'
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  IconButton,
  Input,
  NumberField,
  Select,
  Spinner,
  Switch,
  Tooltip,
  cn,
  toast
} from '@/ui'
import { useAvailableSlugs } from './availableSlugs'
import { usePlanContext } from './context'
import { nameOfEntry } from './input/ImageInput'
import {
  BATCH_MAX,
  NAME_MAX,
  batchAsks,
  batchPromptsOf,
  batchRowKeys,
  batchSlugWishes,
  batchSlugs,
  batchTypes,
  cleanSlugInput,
  nameOfPrompt,
  recognisedType,
  stem,
  typeBriefOf,
  withBatchStyle,
  withoutBatchPrompt
} from './model'
import type { BatchType } from './model'
import { OneClick } from './OneClick'
import { countsOf } from './sections/PreflightSection'
import { NO_BATCH_REVIEW, endOneAsset, useDraft } from './store'
import type { BatchReview } from './store'
import { composeRequest } from './usePlan'

interface Row {
  /** See `batchRowKeys`; for a picture its stored id. */
  key: string
  prompt: string | null
  image: PreparedInput | null
  /** Index among the batch prompts, -1 for a picture. */
  line: number
  defaultName: string
  /** File name of a picture without extension, else null. */
  stem: string | null
}

const COLUMNS = 'grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_148px_84px_104px_28px] items-center gap-2 px-2 py-1.5'

const RECOGNISED = new Map<string, AssetTypeId | null>()
const RECOGNISE_AT_ONCE = 8
const WORDS_SHOWN = 28
const DOUBLE_CLICK_MS = 500

interface Checked {
  key: string
  report: PreflightReport | null
  error: AppError | null
}

const PAGE = 40

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _dropped, ...rest } = map
  return rest
}

export function BatchDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const prompts = useDraft((s) => s.batchPrompts)
  const images = useDraft((s) => s.batchImages)
  const paramEdits = useDraft((s) => s.paramEdits)
  const extraEdits = useDraft((s) => s.extraEdits)
  const removedChain = useDraft((s) => s.removedChain)
  const chainKept = useDraft((s) => s.chainKept)
  const review = useDraft((s) => s.batchReview)
  const submitting = useDraft((s) => s.submitting)
  const setReview = (patch: Partial<BatchReview>): void => useDraft.getState().patch({ batchReview: { ...useDraft.getState().batchReview, ...patch } })

  const styleRow = plan.tables.styles.find((row) => row.id === plan.selection.style)
  const [defaultName] = useState(() => t('batch.defaultName', { date: f.dateTime(new Date().toISOString()).slice(5) }))
  const name = review.name ?? defaultName
  const { names, types, typeAll, slugs, lock, append, reference, budget } = review
  const styleEn = review.styleEn ?? styleRow?.promptEn ?? ''
  const styleZh = review.styleZh ?? styleRow?.promptZh ?? ''
  const [referenceBusy, setReferenceBusy] = useState(false)
  const [checked, setChecked] = useState<Record<string, Checked>>({})
  const [asking, setAsking] = useState(false)
  /** `performance.now()` when the confirmation opened, see `stopAsking`. */
  const askedAt = useRef(0)
  const [round, setRound] = useState(0)
  const [recognitions, setRecognitions] = useState(0)
  const [shown, setShown] = useState(PAGE)
  /** Row whose engine name was just emptied and still has the focus. */
  const [emptiedSlug, setEmptiedSlug] = useState<string | null>(null)
  const referenceInput = useRef<HTMLInputElement>(null)

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    const lines = batchPromptsOf(prompts)
    const keys = batchRowKeys(lines)
    lines.forEach((prompt, line) => out.push({ key: keys[line] ?? `p:${prompt}`, prompt, image: null, line, defaultName: nameOfPrompt(prompt, locale), stem: null }))
    images.forEach((image) => {
      const fileName = nameOfEntry(image, '')
      out.push({ key: `i:${image.prepared.id}`, prompt: null, image, line: -1, defaultName: stem(nameOfEntry(image, t('image.unnamed'))), stem: fileName === '' ? null : stem(fileName) })
    })
    return out
  }, [prompts, images, locale, t])

  const typeOptions = useMemo(() => plan.tables.assetTypes.map((row) => ({ value: row.id, label: pickText(row, locale) })), [plan.tables, locale])

  const inputOfRow = (row: Row): GenerateInput => {
    if (row.image !== null) return { mode: 'image', imageId: row.image.prepared.id }
    const prompt = row.prompt ?? ''
    return { mode: 'text', prompt: lock && append ? withBatchStyle(prompt, styleEn, styleZh) : prompt, negativePrompt: null }
  }

  const nameOfRow = (row: Row): string => (names[row.key] ?? row.defaultName).trim().slice(0, NAME_MAX) || row.defaultName

  // asset types
  const briefs = useMemo(() => [...new Set(rows.flatMap((row) => typeBriefOf(row) ?? []))], [rows])
  const { platform, style } = plan.selection
  const provider = plan.provider
  useEffect(() => {
    const unknown = briefs.filter((brief) => !RECOGNISED.has(brief))
    if (unknown.length === 0) return
    let stale = false
    let next = 0
    const failed: string[] = []
    const worker = async (): Promise<void> => {
      while (!stale) {
        const brief = unknown[next++]
        if (brief === undefined) return
        const answer = await invoke('prompt:direct', { requestId: crypto.randomUUID(), brief, platform, style, assetType: null, provider, imageIds: [], mode: 'offline' }).then(
          (result) => recognisedType(result.asset.assetType),
          () => undefined
        )
        if (answer === undefined) {
          if (stale) return
          failed.push(brief)
        }
        RECOGNISED.set(brief, answer ?? null)
      }
    }
    void Promise.all(Array.from({ length: Math.min(RECOGNISE_AT_ONCE, unknown.length) }, worker)).then(() => setRecognitions((count) => count + 1))
    return () => {
      stale = true
      // a failed request is asked again next time
      for (const brief of failed) RECOGNISED.delete(brief)
    }
  }, [briefs])
  const rowTypes = useMemo(() => {
    const resolved = batchTypes(rows, { types, typeAll }, RECOGNISED, plan.selection.assetType)
    return new Map(rows.map((row, index) => [row.key, resolved[index]]))
  }, [rows, types, typeAll, plan.selection.assetType, recognitions])
  const typeOfRow = (row: Row): AssetTypeId => rowTypes.get(row.key)?.type ?? plan.selection.assetType
  const typeCounts = { auto: 0, panel: 0, manual: 0, all: 0 }
  for (const entry of rowTypes.values()) if (entry !== undefined) typeCounts[entry.source]++
  const typesPending = [...rowTypes.values()].some((entry) => entry?.pending === true)

  // engine names
  const nameRows = useMemo(() => {
    const typeEn = (id: AssetTypeId): string => plan.tables.assetTypes.find((entry) => entry.id === id)?.en ?? 'Asset'
    return rows.map((row) => ({ key: row.key, prompt: row.prompt, stem: row.stem, typeLabelEn: typeEn(rowTypes.get(row.key)?.type ?? plan.selection.assetType) }))
  }, [rows, rowTypes, plan.selection.assetType, plan.tables])
  // a typed name equal to the automatic one counts as automatic
  const typedNames = useMemo(() => {
    const typed: Record<string, string> = {}
    for (const row of rows) {
      const name = (names[row.key] ?? '').trim()
      if (name.length > 0 && name !== row.defaultName.trim()) typed[row.key] = name
    }
    return typed
  }, [rows, names])
  const question = useMemo(() => batchSlugWishes(nameRows, typedNames, slugs), [nameRows, typedNames, slugs])
  const library = useAvailableSlugs(question.wishes, question.keys)
  const naming = useMemo(() => {
    const named = batchSlugs(nameRows, typedNames, slugs, library.answers)
    return new Map(rows.map((row, index) => [row.key, named[index]]))
  }, [rows, nameRows, typedNames, slugs, library.answers])
  const slugClash = [...naming.values()].some((entry) => entry?.clash === true)
  const slugPinyin = [...naming.values()].some((entry) => entry?.pinyin === true)
  /** Whether automatic names were numbered because of stored assets (`asset`) or running tasks (`job`). */
  const numberedBy = [...naming.values()].flatMap((entry) => (entry !== undefined && !entry.typed && entry.heldBy !== null ? [entry.heldBy] : []))
  const slugNumbered = numberedBy.includes('asset') ? 'asset' : numberedBy.includes('job') ? 'job' : null
  const slugsTaken = rows.flatMap((row) => {
    const entry = naming.get(row.key)
    return entry !== undefined && entry.typed && !entry.clash && entry.storedAs !== null ? [`${entry.slug} → ${entry.storedAs}`] : []
  })
  /** An emptied cell stays empty while focused, then the automatic name returns. */
  const setSlug = (row: Row, value: string): void => {
    const cleaned = cleanSlugInput(value)
    setEmptiedSlug(cleaned.length === 0 ? row.key : null)
    setReview({ slugs: cleaned.length > 0 ? { ...slugs, [row.key]: cleaned } : without(slugs, row.key) })
  }

  const { confirmCostAboveCredits, contentRightsAcknowledged } = plan.settings.defaults
  const keyOfRow = (row: Row): string =>
    JSON.stringify([inputOfRow(row), nameOfRow(row), naming.get(row.key)?.slug ?? null, typeOfRow(row), plan.shared, paramEdits, extraEdits, removedChain, chainKept, confirmCostAboveCredits, contentRightsAcknowledged, round])
  const waitsForType = (row: Row): boolean => rowTypes.get(row.key)?.pending === true

  const keys = rows.map((row) => `${row.key}\u0001${waitsForType(row) ? '' : keyOfRow(row)}`).join('\u0002')
  useEffect(() => {
    let stale = false
    const todo = rows.filter((row) => !waitsForType(row) && checked[row.key]?.key !== keyOfRow(row))
    if (todo.length === 0) return
    const timer = setTimeout(() => {
      let next = 0
      const worker = async (): Promise<void> => {
        while (!stale) {
          const row = todo[next++]
          if (row === undefined) return
          const key = keyOfRow(row)
          const type = typeOfRow(row)
          const findings: ImageFinding[] = row.image?.findings ?? []
          try {
            const request = await composeRequest(
              {
                ...plan.shared,
                selection: type === plan.selection.assetType ? plan.selection : { ...plan.selection, assetType: type, overrides: NO_PRESET_OVERRIDES },
                category: type === plan.selection.assetType ? plan.shared.category : null,
                input: inputOfRow(row),
                name: nameOfRow(row),
                slug: naming.get(row.key)?.slug ?? null,
                brief: naming.get(row.key)?.brief ?? null,
                targetAssetId: null
              },
              plan.settings,
              { paramEdits, extraEdits, removedChain, chainKept: type === plan.selection.assetType ? chainKept : {} },
              null
            )
            const report = await runPreflight(request, findings, null)
            if (!stale) setChecked((current) => ({ ...current, [row.key]: { key, report, error: null } }))
          } catch (thrown) {
            if (!stale) setChecked((current) => ({ ...current, [row.key]: { key, report: null, error: asAppError(thrown) } }))
          }
        }
      }
      void Promise.all([worker(), worker(), worker()])
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [keys])

  const states = rows.map((row) => {
    const entry = checked[row.key]
    return entry !== undefined && !waitsForType(row) && entry.key === keyOfRow(row) ? entry : null
  })
  const checking = states.some((entry) => entry === null) || typesPending || library.pending
  const blocked = states.some((entry) => entry !== null && (entry.error !== null || countsOf(entry.report).blocking.length > 0))
  const reports = states.flatMap((entry) => (entry?.report ? [entry.report] : []))
  const unit = reports.find((report) => report.cost !== null)?.cost?.unit ?? plan.catalog.pricing.unit
  const total = reports.reduce((sum, report) => sum + (report.cost?.amount ?? 0), 0)
  const priciest = reports.reduce((max, report) => Math.max(max, report.cost?.max ?? 0), 0)
  const asks = batchAsks(reports, confirmCostAboveCredits)
  const tooMany = rows.length > BATCH_MAX
  const reason =
    rows.length === 0
      ? t('batch.reason.empty')
      : tooMany
        ? t('batch.tooMany', { max: BATCH_MAX })
        : name.trim().length === 0
          ? t('batch.reason.name')
          : slugClash
            ? t('batch.reason.slug')
            : referenceBusy
              ? t('batch.reason.reference')
              : checking
                ? t('batch.reason.checking')
                : blocked
                  ? t('batch.blocked')
                  : null
  const canSubmit = reason === null

  const removeRow = (row: Row): void => {
    const draft = useDraft.getState()
    if (row.image !== null) draft.patch({ batchImages: draft.batchImages.filter((entry) => entry.prepared.id !== row.image?.prepared.id) })
    else draft.patch({ batchPrompts: withoutBatchPrompt(draft.batchPrompts, row.line) })
    setReview({ names: without(names, row.key), types: without(types, row.key), slugs: without(slugs, row.key) })
  }

  const pickReference = (file: File): void => {
    setReferenceBusy(true)
    const startedAt = Date.now()
    const rest = new AbortController()
    let taken = false
    autoPrepareImage(file, {
      provider: plan.provider,
      signal: rest.signal,
      // the style reference needs the source picture alone, skip matting and framing
      onSourceStored: (source) => {
        adoptStored([source], startedAt)
        taken = true
        setReview({ reference: source })
        rest.abort()
      }
    })
      .catch((thrown: unknown) => {
        if (!taken) presentError(thrown, { title: t('image.failed') })
      })
      .finally(() => setReferenceBusy(false))
  }

  const batchName = name.trim().slice(0, NAME_MAX)

  /** `confirmed` goes with every item, main checks each one separately. The store flag blocks a second click. */
  const send = (confirmed: { cost: boolean; rights: boolean; remember: boolean } | null): void => {
    if (!canSubmit || useDraft.getState().submitting) return
    useDraft.getState().patch({ submitting: true })
    // take the items now, saving the setting below triggers new checks
    const items = states.flatMap((entry) => {
      const report = entry?.report
      if (!report) return []
      const fixed = report.fixedRequest as GenerateJobRequest
      const acks: PreflightAcks | null = confirmed === null ? null : { costAmount: confirmed.cost ? (report.cost?.max ?? 0) : null, contentRights: confirmed.rights }
      return [{ ...fixed, acks }]
    })
    void (async () => {
      try {
        if (confirmed !== null && confirmed.rights && confirmed.remember) await useSettingsStore.getState().patch({ defaults: { contentRightsAcknowledged: true } }).catch(() => undefined)
        const { jobIds } = await invoke('jobs:createBatch', {
          name: batchName,
          styleLock: lock && reference !== null ? { referenceImageId: reference.id } : null,
          items,
          budgetCapCredits: budget !== null && budget > 0 ? budget : null
        })
        toast.success(t('batch.submitted', { count: jobIds.length }), { description: batchName })
        useDraft.getState().patch({ batchPrompts: '', batchImages: [], batchReview: NO_BATCH_REVIEW, ...endOneAsset(useDraft.getState()) })
        openQueue(jobIds[0] ?? null)
        onClose()
      } catch (thrown) {
        presentError(thrown, { title: t('batch.submitFailed'), id: 'batch-submit' })
        // main creates a batch whole or not at all
        setAsking(false)
        if (isIpcError(thrown, 'validation') || isIpcError(thrown, 'auth')) setRound((value) => value + 1)
      } finally {
        useDraft.getState().patch({ submitting: false })
      }
    })()
  }

  const proceed = useRef<() => void>(() => undefined)
  proceed.current = (): void => {
    if (!canSubmit || useDraft.getState().submitting) return
    if (asks.cost || asks.rights) {
      if (!asking) askedAt.current = performance.now()
      setAsking(true)
    } else send(null)
  }
  /** Waits for a running name lookup; the press is dropped if a name changed. */
  const submit = (): void => void library.settled().then(() => proceed.current())
  useEffect(() => {
    if (asking && !canSubmit && !submitting) setAsking(false)
  }, [asking, canSubmit, submitting])
  /** Ignores the second click of a double click, it lands outside the new dialog. */
  const stopAsking = (): void => {
    if (performance.now() - askedAt.current >= DOUBLE_CLICK_MS) setAsking(false)
  }

  const rowDetail = (id: string) => reports.flatMap((report) => report.checks.filter((check) => check.id === id && check.status === 'fail'))[0]?.detail ?? null

  const typeLabel = (id: AssetTypeId): string => typeOptions.find((option) => option.value === id)?.label ?? id
  const typesInUse = [...new Set(rows.map((row) => typeOfRow(row)))]
  const then = [
    t('batch.count', { prompts: rows.filter((row) => row.image === null).length, images: rows.filter((row) => row.image !== null).length }),
    typesInUse.length <= 1 ? typeLabel(typesInUse[0] ?? plan.selection.assetType) : t('batch.then.types', { count: typesInUse.length }),
    t(plan.postprocess ? 'batch.then.postprocess' : 'batch.then.raw'),
    plan.deliverTo !== null ? t('batch.then.deliver', { project: plan.project?.name ?? plan.deliverTo }) : t('batch.then.library')
  ]
  const typeHint = (entry: BatchType | undefined): string | null => {
    if (entry === undefined || entry.source !== 'auto' || entry.words === null) return null
    const words = entry.words.length > WORDS_SHOWN ? `${entry.words.slice(0, WORDS_SHOWN)}…` : entry.words
    return t('batch.typeAutoHint', { words, type: typeLabel(entry.type) })
  }
  const typeSummary = [
    typeCounts.all > 0 ? t('batch.typeSummary.all', { count: typeCounts.all, type: typeLabel(typeAll ?? plan.selection.assetType) }) : null,
    typeCounts.auto > 0 ? t('batch.typeSummary.auto', { count: typeCounts.auto }) : null,
    typeCounts.panel > 0 ? t('batch.typeSummary.panel', { count: typeCounts.panel, type: typeLabel(plan.selection.assetType) }) : null,
    typeCounts.manual > 0 ? t('batch.typeSummary.manual', { count: typeCounts.manual }) : null
  ].filter((part) => part !== null)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose()
      }}
    >
      <DialogContent size="xl" className="app-no-drag">
        <DialogHeader>
          <DialogTitle>{t('batch.title')}</DialogTitle>
          <DialogDescription>{t('batch.subtitle')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4 [&>*]:shrink-0">
          <Field label={t('batch.name')} layout="horizontal" labelWidth={72}>
            <Input value={name} onChange={(event) => setReview({ name: event.target.value })} maxLength={NAME_MAX} />
          </Field>

          <div className="overflow-hidden rounded-md border border-line">
            <div className="flex min-h-10 items-center gap-2 border-b border-line bg-raised px-2 py-1.5">
              <span className="shrink-0 text-xs text-subtle">{t('batch.column.preset')}</span>
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted">
                {typeCounts.auto > 0 && <Sparkles aria-hidden className="size-3 shrink-0 text-cyan" />}
                <span className="min-w-0 truncate" title={typeSummary.join(' · ')}>
                  {typesPending ? t('batch.typeRecognising') : typeSummary.join(' · ')}
                </span>
              </span>
              {(typeAll !== null || typeCounts.manual > 0) && (
                <Button size="sm" variant="ghost" leadingIcon={<Undo2 aria-hidden />} onClick={() => setReview({ typeAll: null, types: {} })} className="shrink-0">
                  {t('batch.typeAuto')}
                </Button>
              )}
              {/* '' = placeholder */}
              <Select<string>
                size="sm"
                value={typeAll ?? ''}
                onValueChange={(value) => {
                  if (value !== '') setReview({ typeAll: value as AssetTypeId, types: {} })
                }}
                options={typeOptions}
                placeholder={t('batch.typeAll')}
                aria-label={t('batch.typeAll')}
                className="w-[168px] shrink-0"
                align="end"
              />
            </div>
            {/* same scrollbar gutter as the list */}
            <div className={cn(COLUMNS, 'overflow-hidden border-b border-line bg-raised text-xs text-subtle [scrollbar-gutter:stable]')}>
              <span>#</span>
              <span>{t('batch.column.name')}</span>
              <Tooltip content={t('params.slugHint')}>
                <span className="truncate">
                  {t('batch.column.slug')}
                </span>
              </Tooltip>
              <span>{t('batch.column.input')}</span>
              <span className="truncate">{t('batch.column.preset')}</span>
              <span>{t('batch.column.cost')}</span>
              <span>{t('batch.column.findings')}</span>
              <span />
            </div>
            <ul className="max-h-[300px] overflow-y-auto [scrollbar-gutter:stable]">
              {rows.slice(0, shown).map((row, index) => {
                const state = states[index] ?? null
                const report = state?.report ?? null
                const { blocking, warnings } = countsOf(report)
                const detail = [...blocking, ...warnings].map((c) => text(c.detail ?? c.label)).join('\n')
                const engineName = naming.get(row.key)
                const rowType = rowTypes.get(row.key)
                const slugNote =
                  engineName?.clash === true
                    ? t('batch.slugClash')
                    : engineName?.storedAs != null
                      ? t(`params.slugTaken.${engineName.heldBy ?? 'asset'}`, { slug: engineName.storedAs })
                      : engineName != null && !engineName.typed && engineName.heldBy !== null
                        ? t(`batch.slugNumbered.${engineName.heldBy}`)
                        : null
                return (
                  <li key={row.key} className={cn(COLUMNS, 'border-b border-line last:border-b-0')}>
                    <span className="text-xs text-subtle tabular-nums">{index + 1}</span>
                    <Input
                      size="sm"
                      value={names[row.key] ?? row.defaultName}
                      onChange={(event) => setReview({ names: { ...names, [row.key]: event.target.value } })}
                      maxLength={NAME_MAX}
                      aria-label={t('batch.column.name')}
                    />
                    <Tooltip content={slugNote}>
                      <Input
                        size="sm"
                        value={emptiedSlug === row.key && engineName?.typed !== true ? '' : (engineName?.slug ?? '')}
                        placeholder={engineName?.slug ?? ''}
                        onChange={(event) => setSlug(row, event.target.value)}
                        onBlur={() => setEmptiedSlug((current) => (current === row.key ? null : current))}
                        maxLength={SLUG_MAX}
                        invalid={engineName?.clash === true}
                        inputClassName="font-mono"
                        aria-label={t('batch.column.slug')}
                        suffix={
                          engineName?.typed === true ? (
                            <span className="flex items-center gap-0.5">
                              {engineName.storedAs !== null && !engineName.clash && <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />}
                              <IconButton size="xs" label={t('batch.slugReset')} onClick={() => setReview({ slugs: without(slugs, row.key) })}>
                                <Undo2 aria-hidden />
                              </IconButton>
                            </span>
                          ) : undefined
                        }
                      />
                    </Tooltip>
                    <div className="flex min-w-0 items-center gap-2">
                      {row.image !== null ? (
                        <>
                          <Thumb src={row.image.prepared.url} size={28} />
                          <span className="truncate text-sm text-muted">{nameOfEntry(row.image, t('image.unnamed'))}</span>
                        </>
                      ) : (
                        <span className="truncate text-sm text-fg" title={row.prompt ?? ''}>
                          {row.prompt}
                        </span>
                      )}
                    </div>
                    <Tooltip content={typeHint(rowType)}>
                      <Select<AssetTypeId>
                        size="sm"
                        value={typeOfRow(row)}
                        onValueChange={(value) => setReview({ types: { ...types, [row.key]: value } })}
                        options={typeOptions}
                        prefix={rowType?.source === 'auto' ? <Sparkles role="img" aria-label={t('batch.typeAutoMark')} className="size-3! text-cyan" /> : undefined}
                        aria-label={t('batch.column.preset')}
                      />
                    </Tooltip>
                    <span className="text-sm text-muted tabular-nums">
                      {state === null ? '…' : report?.cost == null ? '—' : report.cost.amount === 0 ? t('preflight.cost.free') : f.credits(report.cost.amount, report.cost.unit)}
                    </span>
                    <span className="flex min-w-0 items-center">
                      {state === null ? (
                        <span className="flex items-center gap-1.5 text-xs text-subtle">
                          <Spinner size="xs" />
                          {t('batch.itemChecking')}
                        </span>
                      ) : state.error !== null ? (
                        <Tooltip content={text(errorText(state.error))}>
                          <Badge tone="danger" icon={<CircleAlert aria-hidden />}>
                            {t('batch.itemBlock')}
                          </Badge>
                        </Tooltip>
                      ) : blocking.length > 0 ? (
                        <Tooltip content={<span className="whitespace-pre-line">{detail}</span>}>
                          <Badge tone="danger" icon={<CircleAlert aria-hidden />}>
                            {t('batch.itemBlock')}
                          </Badge>
                        </Tooltip>
                      ) : warnings.length > 0 ? (
                        <Tooltip content={<span className="whitespace-pre-line">{detail}</span>}>
                          <Badge tone="warning" icon={<TriangleAlert aria-hidden />}>
                            {t('batch.itemWarn', { count: warnings.length })}
                          </Badge>
                        </Tooltip>
                      ) : (
                        <Badge tone="success" icon={<CircleCheck aria-hidden />}>
                          {t('batch.itemOk')}
                        </Badge>
                      )}
                    </span>
                    <IconButton size="xs" label={t('batch.removeItem')} onClick={() => removeRow(row)}>
                      <Trash2 aria-hidden />
                    </IconButton>
                  </li>
                )
              })}
            </ul>
            {rows.length > shown && (
              <button type="button" onClick={() => setShown(shown + PAGE)} className="flex h-8 w-full cursor-default items-center justify-center border-t border-line text-sm text-accent-text hover:bg-hover">
                {t('preflight.showAll', { count: rows.length })}
              </button>
            )}
            {(slugPinyin || slugNumbered !== null || slugsTaken.length > 0) && (
              <div className="flex flex-col gap-0.5 border-t border-line bg-raised px-2 py-1.5 text-xs text-subtle">
                {slugPinyin && <p>{t('batch.slugPinyin')}</p>}
                {slugNumbered !== null && <p>{t(`batch.slugNumberedNote.${slugNumbered}`)}</p>}
                {slugsTaken.length > 0 && (
                  <p className="text-warning">
                    {t('batch.slugTakenNote', { names: slugsTaken.join(locale === 'en' ? ', ' : '、') })}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-5">
            <div className="flex flex-col gap-2.5">
              <Field layout="inline" label={t('batch.styleLock')} hint={t('batch.styleLockHint')}>
                <Switch checked={lock} onCheckedChange={(on) => setReview({ lock: on })} />
              </Field>
              {lock && (
                <>
                  <Field label={t('batch.stylePrompt')}>
                    <div className="flex flex-col gap-1.5">
                      <Input size="sm" value={styleEn} onChange={(event) => setReview({ styleEn: event.target.value })} aria-label={t('director.imagePromptEn')} prefix={t('director.imagePromptEn')} />
                      <Input size="sm" value={styleZh} onChange={(event) => setReview({ styleZh: event.target.value })} aria-label={t('director.imagePromptZh')} prefix={t('director.imagePromptZh')} />
                    </div>
                  </Field>
                  <Checkbox checked={append} onCheckedChange={(value) => setReview({ append: value === true })} label={t('batch.styleAppend')} />
                  <Field label={t('batch.styleReference')} hint={t('batch.styleReferenceHint')}>
                    <div className="flex items-center gap-2">
                      {reference !== null && <Thumb src={reference.url} size={32} fit="cover" />}
                      <Button size="sm" variant="secondary" leadingIcon={<ImagePlus aria-hidden />} loading={referenceBusy} onClick={() => referenceInput.current?.click()}>
                        {t('batch.styleReferenceAdd')}
                      </Button>
                      {reference !== null && (
                        <IconButton size="sm" label={t('image.remove')} onClick={() => setReview({ reference: null })}>
                          <Trash2 aria-hidden />
                        </IconButton>
                      )}
                      <input
                        ref={referenceInput}
                        type="file"
                        accept={PICTURE_ACCEPT.join(',')}
                        hidden
                        onChange={(event) => {
                          const file = event.target.files?.[0]
                          event.target.value = ''
                          if (file !== undefined) pickReference(file)
                        }}
                      />
                    </div>
                  </Field>
                </>
              )}
            </div>

            <div className="flex flex-col gap-3.5">
              <Field label={t('batch.budget')} hint={budget !== null && priciest > 0 && budget < priciest ? undefined : t('batch.budgetHint')} error={budget !== null && priciest > 0 && budget < priciest ? t('batch.budgetLow') : undefined}>
                <NumberField value={budget} onValueChange={(value) => setReview({ budget: value })} min={1} step={10} allowEmpty hideStepper unit={text(plan.catalog.pricing.unitLabel)} placeholder="—" />
              </Field>
              <div className="flex flex-col gap-2 rounded-md border border-line bg-raised px-3 py-2.5">
                <span className="text-xs text-subtle">{t('batch.afterTitle')}</span>
                <OneClick roomy />
              </div>
            </div>
          </div>

        </DialogBody>

        <div className="flex shrink-0 items-baseline gap-3 border-t border-line px-5 pt-2.5">
          <span className="shrink-0 text-sm text-muted">{t('batch.total')}</span>
          <span className="shrink-0 text-md font-semibold text-fg tabular-nums">
            {checking ? '…' : total === 0 ? t('batch.totalFree') : f.credits(total, unit)}
          </span>
          <span className="ml-auto min-w-0 truncate text-sm text-subtle" title={then.join(' · ')}>
            {then.join(' · ')}
          </span>
        </div>
        <DialogFooter>
          <span className={cn('mr-auto min-w-0 truncate text-sm', reason === null || reason === t('batch.reason.checking') ? 'text-subtle' : 'text-warning')}>
            {reason ?? t(asks.cost && asks.rights ? 'batch.readyBoth' : asks.cost ? 'batch.readyCost' : asks.rights ? 'batch.readyRights' : 'batch.ready')}
          </span>
          <Button
            variant="secondary"
            onClick={onClose}
            aria-disabled={submitting || undefined}
          >
            {t('common:action.cancel')}
          </Button>
          <Button variant="primary" loading={submitting} disabled={!canSubmit} onClick={submit}>
            {t('batch.submit', { count: rows.length })}
          </Button>
        </DialogFooter>
        {asking && (
          <ConfirmSpendDialog
            intent="generate"
            subject={
              <span className="flex min-w-0 items-baseline">
                <span className="min-w-0 truncate" title={batchName}>
                  {batchName}
                </span>
                <span className="shrink-0 whitespace-pre">
                  {' · '}
                  {t('batch.confirmCount', { count: rows.length })}
                </span>
              </span>
            }
            provider={plan.provider}
            // a row without an estimate makes the total unknown
            cost={asks.cost ? { estimate: asks.overLimit ? asks.estimate : null, detail: rowDetail('PF-ACC-03') } : null}
            rights={asks.rights ? { detail: rowDetail('PF-ACC-04') } : null}
            busy={submitting}
            cancelLabel={t('confirm.back')}
            onConfirm={({ remember }) => send({ cost: asks.cost, rights: asks.rights, remember })}
            onClose={stopAsking}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
