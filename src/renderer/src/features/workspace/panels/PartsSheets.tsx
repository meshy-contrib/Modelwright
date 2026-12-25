// 拆件建模, step two: draws the sheets of each enabled part and collects the user's verdicts (../parts/run.ts).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Paintbrush, RefreshCw, RotateCcw, Square, Undo2, X } from 'lucide-react'
import type { ImageId } from '@shared/common'
import type { ImageCost } from '@shared/domain/image'
import type { CheckResult, PartEntry, PartSheet, PartsPlan, SheetKind } from '@shared/domain/parts'
import type { Model3dProviderId } from '@shared/domain/provider'
import { Thumb } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { userFailure } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { useProvidersStore, useSetting } from '@/stores'
import { Badge, Button, Callout, Field, Input, toast } from '@/ui'
import type { BadgeTone } from '@/ui'
import { updatePlan } from '../parts/planWrites'
import { PROBLEM_TEXT, RESUME_CHANGED, abandonTrial, prepareSheet, recheckSheet, resumeSheet, trialRequestId } from '../parts/run'
import type { PreparedSheet, ResumeOutcome, SheetDrawProblem } from '../parts/run'
import { priceKey, quoteSheets, sheetsAskFirst } from '../parts/sheetCost'
import type { SheetsQuote } from '../parts/sheetCost'
import { runSheets, sheetRunOf, stopSheets, useSheetRuns } from '../parts/sheetRuns'
import { adviceOf, advanceSheet, conceptModelOf, needsDrawing, trialOf } from '../parts/sheets'

const KINDS: readonly SheetKind[] = ['geometry', 'texture']
const VIEW_ORDER = ['front', 'left', 'back', 'right'] as const

const STATUS_TONE: Record<PartSheet['status'], BadgeTone> = {
  pending: 'neutral',
  drawing: 'info',
  checking: 'info',
  review: 'warning',
  approved: 'success',
  redo: 'warning',
  failed: 'danger'
}

const LEVEL_TONE: Record<CheckResult['level'], BadgeTone> = { pass: 'success', warn: 'warning', fail: 'danger' }

export interface PartsSheetsProps {
  plan: PartsPlan
  provider: Model3dProviderId
  onPlan: (plan: PartsPlan) => void
}

interface Item {
  part: PartEntry
  kind: SheetKind
  prepared: PreparedSheet
  note: string | null
}

export function PartsSheets({ plan, provider, onPlan }: PartsSheetsProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const language = useSetting((s) => s.language)
  const imageSettings = useSetting((s) => s.image)
  const limit = useSetting((s) => s.defaults.confirmCostAboveCredits)
  const catalogs = useProvidersStore((s) => s.catalogs)
  const locale: 'zh' | 'en' = language.startsWith('en') ? 'en' : 'zh'
  const problemText = (problem: SheetDrawProblem): string => text(PROBLEM_TEXT[problem])
  // the note goes into the prompt in zh or en, the page shows it in the interface language
  const noteText = (sheet: PartSheet, note: string): string => {
    const failed = sheet.checks.filter((check) => check.level === 'fail')
    const used = failed.map((_, i) => failed.slice(0, i + 1)).find((checks) => adviceOf(checks, 'zh') === note || adviceOf(checks, 'en') === note)
    return adviceOf(used ?? [], language === 'ja' ? 'ja' : locale) ?? note
  }
  const model = useMemo(() => conceptModelOf(imageSettings, catalogs?.image ?? null), [imageSettings, catalogs])

  const [notes, setNotes] = useState<Record<string, string>>({})
  const noteOf = (key: string): string | null => {
    const note = notes[key]?.trim() ?? ''
    return note.length > 0 ? note : null
  }

  const enabled = plan.parts.filter((part) => part.enabled)
  const toDraw = enabled.flatMap((part) => KINDS.filter((kind) => needsDrawing(part.sheets[kind])).map((kind) => ({ part, kind })))
  const prepare = (part: PartEntry, kind: SheetKind, from: PartsPlan = plan): ReturnType<typeof prepareSheet> =>
    prepareSheet({ plan: from, partId: part.spec.id, kind, locale, model, note: noteOf(`${part.spec.id}:${kind}`) })
  const readyItems: Item[] = []
  const problems = new Set<SheetDrawProblem>()
  for (const { part, kind } of toDraw) {
    const ready = prepare(part, kind)
    if (ready.ok) readyItems.push({ part, kind, prepared: ready.prepared, note: noteOf(`${part.spec.id}:${kind}`) })
    else problems.add(ready.problem)
  }

  const [prices, setPrices] = useState<Record<string, ImageCost | null>>({})
  const priceKeys = useMemo(() => {
    const keys = new Map<string, PreparedSheet['request']>()
    for (const item of readyItems) keys.set(priceKey(item.prepared.request), item.prepared.request)
    for (const part of enabled) {
      for (const kind of KINDS) {
        const ready = prepare(part, kind)
        if (ready.ok) keys.set(priceKey(ready.prepared.request), ready.prepared.request)
      }
    }
    return keys
    // `readyItems`, `enabled` and `prepare` are derived from these values.
  }, [plan, model, locale, notes])
  const priceList = [...priceKeys.keys()].join('|')
  useEffect(() => {
    let stale = false
    for (const [key, request] of priceKeys) {
      if (key in prices) continue
      invoke('images:estimate', request).then(
        (cost) => {
          if (!stale) setPrices((before) => ({ ...before, [key]: cost }))
        },
        () => {
          if (!stale) setPrices((before) => ({ ...before, [key]: null }))
        }
      )
    }
    return () => {
      stale = true
    }
    // `priceList` stands for `priceKeys`.
  }, [priceList])
  const quoteOf = (items: readonly Item[]): SheetsQuote | null => {
    const costs = items.map((item) => prices[priceKey(item.prepared.request)])
    if (costs.some((cost) => cost === undefined)) return null
    return quoteSheets(costs as Array<ImageCost | null>, model?.providerId ?? '')
  }
  const costText = (quote: SheetsQuote | null): string => {
    if (quote === null) return '…'
    if (quote.estimate === null) return t('parts.sheets.costUnknown')
    const priced = f.costEstimate(quote.estimate)
    return quote.unpriced > 0 ? `${priced} + ${t('parts.sheets.costUnknown')}` : priced
  }

  const viewIds = useMemo(() => {
    const ids: ImageId[] = []
    for (const part of plan.parts) {
      for (const kind of KINDS) {
        const sheet = part.sheets[kind]
        for (const id of Object.values(sheet.views ?? {})) if (id !== undefined) ids.push(id)
      }
    }
    return ids
  }, [plan])
  const pictures = useInvoke('images:get', { ids: viewIds }, { enabled: viewIds.length > 0 })
  const urlOf = (id: ImageId): string | null => pictures.data?.images.find((image) => image.id === id)?.url ?? null

  const drawing = useSheetRuns((s) => s.runs[plan.id] ?? null)
  const stopping = drawing?.stopping === true
  const [rechecking, setRechecking] = useState<{ partId: string; kind: SheetKind } | null>(null)
  const running = drawing ?? rechecking
  const [asking, setAsking] = useState<{ items: Item[]; quote: SheetsQuote } | null>(null)
  // unmounting aborts 重新拆分检查 and 继续处理
  const lifetime = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  // a ref, for a second click within the same render
  const busy = useRef(false)
  const occupied = (): boolean => busy.current || sheetRunOf(plan.id) !== null
  const latest = useRef(plan)
  latest.current = plan

  const run = (items: readonly Item[]): void => {
    if (occupied()) return
    void runSheets({ plan, locale, provider, model }, items, ({ prepared }) =>
      setNotes((before) => {
        const next = { ...before }
        delete next[`${prepared.partId}:${prepared.kind}`]
        return next
      })
    )
  }

  const ask = (items: Item[]): void => {
    if (items.length === 0 || occupied()) return
    const quote = quoteOf(items) ?? { estimate: null, unpriced: items.length, count: items.length }
    if (sheetsAskFirst(quote, limit)) setAsking({ items, quote })
    else run(items)
  }

  // uses the user's note, else the advice kept with the sheet
  const drawOne = (part: PartEntry, kind: SheetKind): void => {
    const ready = prepare(part, kind, latest.current)
    if (!ready.ok) {
      presentError(userFailure(problemText(ready.problem)))
      return
    }
    ask([{ part, kind, prepared: ready.prepared, note: noteOf(`${part.spec.id}:${kind}`) }])
  }

  useEffect(() => {
    if (asking === null) return
    const still = asking.items.every((item) => {
      const now = prepareSheet({ plan, partId: item.part.spec.id, kind: item.kind, locale, model, note: item.note })
      return now.ok && JSON.stringify(now.prepared.request) === JSON.stringify(item.prepared.request) && noteOf(`${item.part.spec.id}:${item.kind}`) === item.note
    })
    if (!still) {
      setAsking(null)
      toast.info(problemText('changed'))
    }
    // `asking` is made from the current values, so only their change is checked.
  }, [plan, notes, model, locale])

  const recheck = async (part: PartEntry, kind: SheetKind): Promise<void> => {
    if (occupied()) return
    busy.current = true
    setRechecking({ partId: part.spec.id, kind })
    try {
      const stored = await recheckSheet({ plan: latest.current, partId: part.spec.id, kind, locale, provider, signal: lifetime.current?.signal })
      if (stored !== null) onPlan(stored)
    } catch (thrown) {
      presentError(thrown)
    } finally {
      busy.current = false
      setRechecking(null)
    }
  }

  const abandon = async (part: PartEntry, kind: SheetKind): Promise<void> => {
    if (occupied()) return
    busy.current = true
    try {
      const stored = await abandonTrial({ plan: latest.current, partId: part.spec.id, kind, locale })
      if (stored !== null) onPlan(stored)
    } catch (thrown) {
      presentError(thrown)
    } finally {
      busy.current = false
    }
  }

  const verdict = async (part: PartEntry, kind: SheetKind, event: { type: 'approved' } | { type: 'restore' }): Promise<void> => {
    try {
      const stored = await updatePlan(latest.current.assetId, latest.current.id, (newest) => advanceSheet(newest, part.spec.id, kind, event, locale))
      if (stored !== null) onPlan(stored)
    } catch (thrown) {
      presentError(thrown)
    }
  }

  const open = enabled.flatMap((part) =>
    KINDS.filter((kind) => trialOf(part.sheets[kind]) !== null && !(running !== null && running.partId === part.spec.id && running.kind === kind)).map((kind) => ({ part, kind, key: `${part.spec.id}:${kind}` }))
  )
  const openKey = open.map((entry) => `${entry.key}:${trialOf(entry.part.sheets[entry.kind])?.attempt ?? 0}`).join('|')
  // attempts main is still working on, picked up when they end
  const [active, setActive] = useState<ReadonlySet<string>>(new Set())
  // their request ids
  const watched = useRef(new Set<string>())
  const [resuming, setResuming] = useState(false)
  const settleOpen = async (entries: ReadonlyArray<{ part: PartEntry; kind: SheetKind; key: string }>): Promise<{ counts: Record<ResumeOutcome, number>; error: unknown }> => {
    const counts: Record<ResumeOutcome, number> = { checked: 0, picked_up: 0, active: 0, failed: 0, not_sent: 0, unknown: 0, retry_later: 0, nothing: 0 }
    let error: unknown = null
    // continue from the plan the previous sheet stored, the prop lags a render behind
    let current = latest.current
    for (const entry of entries) {
      const result = await resumeSheet({ plan: current, partId: entry.part.spec.id, kind: entry.kind, locale, provider, signal: lifetime.current?.signal })
      counts[result.outcome] += 1
      if (error === null && result.error !== undefined) error = result.error
      if (RESUME_CHANGED.has(result.outcome) && result.plan !== null) {
        current = result.plan
        latest.current = result.plan
        onPlan(result.plan)
      }
    }
    return { counts, error }
  }
  useEffect(() => {
    const waiting = open.filter((entry) => trialOf(entry.part.sheets[entry.kind])?.imageId === null)
    if (waiting.length === 0) {
      setActive(new Set())
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const look = async (): Promise<void> => {
      const now = new Set<string>()
      const ended: Array<(typeof waiting)[number] & { requestId: string }> = []
      for (const entry of waiting) {
        const requestId = trialRequestId(latest.current, entry.part.spec.id, entry.kind)
        if (requestId === null) continue
        const found = await invoke('images:task', { requestId }).catch(() => null)
        if (found?.active === true) {
          now.add(entry.key)
          watched.current.add(requestId)
        } else if (watched.current.has(requestId)) {
          ended.push({ ...entry, requestId })
        }
      }
      if (stopped) return
      setActive(now)
      // look again after the action that is running
      const later = now.size > 0 || (ended.length > 0 && occupied())
      if (ended.length > 0 && !occupied()) {
        busy.current = true
        for (const entry of ended) watched.current.delete(entry.requestId)
        await settleOpen(ended)
          .catch(presentError)
          .finally(() => {
            busy.current = false
          })
      }
      if (!stopped && later) timer = setTimeout(() => void look(), 4000)
    }
    void look()
    return () => {
      stopped = true
      if (timer !== null) clearTimeout(timer)
    }
    // `openKey` stands for `open`.
  }, [openKey])
  const resumable = open.filter((entry) => !active.has(entry.key))
  const resumeAll = async (): Promise<void> => {
    if (resuming || occupied() || resumable.length === 0) return
    busy.current = true
    setResuming(true)
    try {
      const { counts, error } = await settleOpen(resumable)
      if (error !== null) presentError(error)
      const lines = [
        counts.checked + counts.picked_up > 0 ? t('parts.sheets.resume.done', { count: f.number(counts.checked + counts.picked_up) }) : null,
        counts.failed > 0 ? t('parts.sheets.resume.failed', { count: f.number(counts.failed) }) : null,
        counts.unknown > 0 ? t('parts.sheets.resume.unknown', { count: f.number(counts.unknown) }) : null,
        counts.not_sent > 0 ? t('parts.sheets.resume.notSent', { count: f.number(counts.not_sent) }) : null,
        counts.retry_later > 0 ? t('parts.sheets.resume.retry', { count: f.number(counts.retry_later) }) : null,
        counts.active > 0 ? t('parts.sheets.resume.active', { count: f.number(counts.active) }) : null
      ].filter((line): line is string => line !== null)
      if (lines.length > 0) toast.info(lines.join(locale === 'en' ? '; ' : '；'))
    } catch (thrown) {
      presentError(thrown)
    } finally {
      busy.current = false
      setResuming(false)
    }
  }

  const allApproved = enabled.length > 0 && enabled.every((part) => KINDS.every((kind) => part.sheets[kind].status === 'approved' && trialOf(part.sheets[kind]) === null))
  const allQuote = quoteOf(readyItems)

  return (
    <Field label={t('parts.sheets.label')} hint={t('parts.sheets.hint')}>
      <div className="flex flex-col gap-3">
        {model === null && (
          <Callout tone="warning" compact>
            {t('parts.sheets.noModel')}
          </Callout>
        )}
        {resumable.length > 0 && running === null && (
          <Callout tone="warning" compact>
            <div className="flex flex-col gap-1.5">
              <span>{t('parts.sheets.resume.title', { count: resumable.length })}</span>
              <span className="text-xs text-subtle">{t('parts.sheets.resume.hint')}</span>
              <div>
                <Button size="sm" variant="primary" leadingIcon={<RefreshCw aria-hidden />} loading={resuming} onClick={() => void resumeAll()}>
                  {t('parts.sheets.resume.go')}
                </Button>
              </div>
            </div>
          </Callout>
        )}
        {active.size > 0 && (
          <Callout tone="info" compact>
            {t('parts.sheets.resume.active', { count: f.number(active.size) })}
          </Callout>
        )}
        {model !== null && problems.size > 0 && (
          <Callout tone="warning" compact>
            {[...problems].map((problem) => problemText(problem)).join(' ')}
          </Callout>
        )}
        {drawing !== null ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" leadingIcon={<Square aria-hidden />} disabled={stopping} onClick={() => stopSheets(plan.id)}>
              {t(stopping ? 'parts.sheets.stopping' : 'parts.sheets.stop')}
            </Button>
            <span className="text-xs text-muted">
              {t('parts.sheets.drawing', { part: text(plan.parts.find((p) => p.spec.id === drawing.partId)?.spec.label), kind: t(`parts.sheets.kind.${drawing.kind}`) })}
            </span>
            <span className="w-full text-xs text-subtle">{t('parts.sheets.stopHint')}</span>
          </div>
        ) : readyItems.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" leadingIcon={<Paintbrush aria-hidden />} disabled={rechecking !== null || asking !== null} onClick={() => ask(readyItems)}>
              {t('parts.sheets.drawAll', { count: f.number(readyItems.length), cost: costText(allQuote) })}
            </Button>
          </div>
        ) : null}
        {asking !== null && (
          <Callout tone="warning" compact>
            <div className="flex flex-col gap-2">
              <span>
                {t('parts.sheets.confirm.body', { count: asking.items.length, cost: costText(asking.quote) })}
                {asking.quote.estimate !== null && asking.quote.estimate.unit === 'credits' && asking.quote.unpriced === 0 ? ` ${t('parts.sheets.confirm.limit', { limit: f.number(limit) })}` : ''}
              </span>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  leadingIcon={<Check aria-hidden />}
                  onClick={() => {
                    const items = asking.items
                    setAsking(null)
                    run(items)
                  }}
                >
                  {t('parts.sheets.confirm.go')}
                </Button>
                <Button size="sm" variant="ghost" leadingIcon={<X aria-hidden />} onClick={() => setAsking(null)}>
                  {t('parts.sheets.confirm.cancel')}
                </Button>
              </div>
            </div>
          </Callout>
        )}
        {enabled.map((part) => (
          <div key={part.spec.id} className="flex flex-col gap-2 rounded-md border border-line p-2.5">
            <span className="text-sm text-fg">{text(part.spec.label)}</span>
            {KINDS.map((kind) => {
              const sheet = part.sheets[kind]
              const key = `${part.spec.id}:${kind}`
              const blocked = running !== null || asking !== null || resuming
              const trial = trialOf(sheet)
              const here = running !== null && running.partId === part.spec.id && running.kind === kind
              const one = trial === null ? prepare(part, kind) : null
              const oneCost = one !== null && one.ok ? prices[priceKey(one.prepared.request)] : undefined
              return (
                <div key={kind} className="flex flex-col gap-1.5 rounded-md bg-raised/70 p-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-fg">{t(`parts.sheets.kind.${kind}`)}</span>
                    {!(trial !== null && sheet.status === 'pending') && (
                      <Badge size="sm" tone={STATUS_TONE[sheet.status]}>
                        {t(`parts.sheets.status.${sheet.status}`)}
                      </Badge>
                    )}
                    {trial !== null && (
                      <Badge size="sm" tone="info">
                        {t(trial.imageId === null ? 'parts.sheets.trial.running' : 'parts.sheets.trial.checking')}
                      </Badge>
                    )}
                    {sheet.attempt > 0 && <span className="text-xs text-subtle">{t('parts.sheets.attempt', { n: f.number(sheet.attempt) })}</span>}
                  </div>
                  {sheet.views !== null && (
                    <div className="flex flex-wrap gap-1">
                      {VIEW_ORDER.map((slot) => {
                        const id = sheet.views?.[slot]
                        return id === undefined ? null : <Thumb key={slot} src={urlOf(id)} alt={slot} size={44} fit="cover" />
                      })}
                    </div>
                  )}
                  {sheet.checks.length > 0 && (
                    <ul className="flex flex-col gap-0.5">
                      {[...sheet.checks]
                        .sort((a, b) => Number(b.level === 'fail') - Number(a.level === 'fail'))
                        .map((check) => (
                          <li key={check.id} className="flex items-start gap-1.5 text-xs text-muted">
                            <Badge size="sm" tone={LEVEL_TONE[check.level]}>
                              {t(`parts.sheets.level.${check.level}`)}
                            </Badge>
                            <span>{text(check.text)}</span>
                          </li>
                        ))}
                    </ul>
                  )}
                  {one !== null && one.ok && one.prepared.note !== null && (sheet.status === 'review' || sheet.status === 'redo') && (
                    <span className="text-xs text-subtle">
                      {t('parts.sheets.advice', { advice: noteText(sheet, one.prepared.note) })}
                    </span>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sheet.status === 'review' && trial === null && sheet.imageId !== null && (
                      <Button size="sm" variant="primary" leadingIcon={<Check aria-hidden />} disabled={blocked} onClick={() => void verdict(part, kind, { type: 'approved' })}>
                        {t('parts.sheets.approve')}
                      </Button>
                    )}
                    {trial === null && (
                      <>
                        <Input size="sm" value={notes[key] ?? ''} disabled={blocked} placeholder={t('parts.sheets.note')} onChange={(event) => setNotes({ ...notes, [key]: event.target.value })} className="min-w-40 flex-1" />
                        <Button
                          size="sm"
                          variant="ghost"
                          leadingIcon={sheet.status === 'pending' ? <Paintbrush aria-hidden /> : <RotateCcw aria-hidden />}
                          disabled={blocked || one === null || !one.ok}
                          title={one !== null && !one.ok ? problemText(one.problem) : undefined}
                          onClick={() => void drawOne(part, kind)}
                        >
                          {t(sheet.status === 'pending' ? 'parts.sheets.draw' : 'parts.sheets.redo')}
                          {one !== null && one.ok ? ` · ${costText(oneCost === undefined ? null : quoteSheets([oneCost], model?.providerId ?? ''))}` : ''}
                        </Button>
                        {sheet.imageId !== null && (
                          <Button size="sm" variant="ghost" leadingIcon={<RefreshCw aria-hidden />} disabled={blocked} onClick={() => void recheck(part, kind)}>
                            {t('parts.sheets.recheck')}
                          </Button>
                        )}
                        {(sheet.previous ?? null) !== null && (
                          <Button size="sm" variant="ghost" leadingIcon={<Undo2 aria-hidden />} disabled={blocked} onClick={() => void verdict(part, kind, { type: 'restore' })}>
                            {t('parts.sheets.restore')}
                          </Button>
                        )}
                      </>
                    )}
                    {trial !== null && trial.imageId !== null && !here && (
                      <Button size="sm" variant="ghost" leadingIcon={<RefreshCw aria-hidden />} disabled={blocked} onClick={() => void recheck(part, kind)}>
                        {t('parts.sheets.recheck')}
                      </Button>
                    )}
                    {trial !== null && trial.imageId === null && !here && !active.has(key) && (
                      <Button size="sm" variant="ghost" leadingIcon={<X aria-hidden />} disabled={blocked} title={t('parts.sheets.resume.abandonHint')} onClick={() => void abandon(part, kind)}>
                        {t('parts.sheets.resume.abandon')}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ))}
        {allApproved && (
          <Callout tone="success" compact>
            {t('parts.sheets.allApproved')}
          </Callout>
        )}
      </div>
    </Field>
  )
}
