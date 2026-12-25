// 后处理 for a selection: settings, plan per asset, run (one `postprocess` job each), summary.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, Wrench } from 'lucide-react'
import type { AppError, AssetId, JobId, VersionId } from '@shared/common'
import { gradeOf, gradeScopeOf } from '@shared/domain/asset'
import type { Asset, PostprocessPlanRequest, PostprocessPlanRow } from '@shared/domain/asset'
import { RUN_ITEMS_MAX, refusedItem } from '@shared/domain/job'
import type { Job, PostprocessJobRequest } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PlatformId } from '@shared/domain/preset'
import { AssetThumb, ErrorCallout } from '@/features/common'
import { JobProgress, batchNameOf, showBatchInPlace, showJobInPlace, useRunTitle } from '@/features/queue'
import { PostprocessForm } from '@/features/workspace/panels/PostprocessForm'
import type { PostprocessSettings } from '@/features/workspace/panels/PostprocessForm'
import { shortfallOf, tolerancePercent } from '@/features/workspace/panels/postprocessOutcome'
import { summarizePostprocess } from '@/features/workspace/panels/postprocessSummary'
import { useAsync, useIpcEvent } from '@/hooks'
import { errorMessage, useFormat, useLocale, useTranslation } from '@/i18n'
import type { Formatters } from '@/i18n'
import { invoke } from '@/ipc/client'
import { chunks } from '@/lib/chunks'
import { asAppError } from '@/lib/errors'
import { onJobTransition, useJobsStore } from '@/stores'
import { Badge, Button, Callout, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, SegmentedControl, Skeleton, Spinner, cn } from '@/ui'
import { GradeBadge, SampleBadge, useGradeQualifier } from '../components'
import { isDone, outputOf, runnableRows, stateOf, summarize, widened } from './model'
import type { RunItem, RunResult, TrackedRun } from './model'

const ID_CHUNK = 200

function commonPlatform(items: ReadonlyArray<Pick<RunItem, 'stage'>>): PlatformId | null {
  const first = items[0]?.stage.preset?.platform ?? null
  return first !== null && items.every((item) => item.stage.preset?.platform === first) ? first : null
}

type Translate = (key: string, values?: Record<string, unknown>) => string

async function fetchPlan(request: PostprocessPlanRequest): Promise<PostprocessPlanRow[]> {
  const rows: PostprocessPlanRow[] = []
  for (const assetIds of chunks(request.assetIds, ID_CHUNK)) {
    const answer = await invoke('library:postprocessPlan', { ...request, assetIds })
    rows.push(...answer.rows)
  }
  return rows
}

/** "1,864 → 800 三角面" / "1,054 三角面，不减面", null when not measured. */
function trianglesPlan(row: PostprocessPlanRow, t: Translate, f: Formatters): { text: string; reduces: boolean } | null {
  const triangles = row.source.triangles
  if (triangles === null) return null
  const budget = row.options.triangleBudget
  if (budget !== null && triangles > budget.max) return { text: t('bulk.plan.decimate', { from: f.number(triangles), to: f.number(budget.target) }), reduces: true }
  return { text: t('bulk.plan.keep', { value: f.number(triangles) }), reduces: false }
}

/** Separated by middle dots, wraps between phrases. */
function Phrases({ parts, className }: { parts: Array<ReactNode | false | null>; className?: string }) {
  const shown = parts.filter((part) => part !== false && part !== null && part !== undefined)
  return (
    <p className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs leading-4 text-subtle tabular-nums', className)}>
      {shown.map((part, index) => (
        <span key={index} className="flex max-w-full min-w-0 items-center gap-x-1.5 whitespace-nowrap [&>*:first-child]:min-w-0 [&>*:first-child]:truncate">
          {part}
          {index < shown.length - 1 && <span aria-hidden>·</span>}
        </span>
      ))}
    </p>
  )
}

interface PlanRowProps {
  row: PostprocessPlanRow
  included: boolean
  onInclude: (assetId: AssetId, include: boolean) => void
}

function PlanRow({ row, included, onInclude }: PlanRowProps) {
  const { t } = useTranslation('assets')
  const { t: tw } = useTranslation('workspace')
  const f = useFormat()
  const { asset } = row
  const skipped = row.skip !== null
  const same = !skipped && row.same !== null
  const runs = !skipped && (!same || included)
  const triangles = trianglesPlan(row, t, f)
  const made = summarizePostprocess(row.options, row.source.triangles, (key, values) => tw(key, values ?? {}), f)
    .filter((item) => item.id !== 'triangles' && item.changes)
    .map((item) => item.text)
  return (
    <li className={cn('flex min-w-0 items-center gap-3 border-b border-line/70 px-4 py-2', !runs && 'bg-raised/40')}>
      <AssetThumb asset={asset} size={40} className={cn('shrink-0', !runs && 'opacity-60')} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('min-w-0 truncate text-base leading-5', runs ? 'text-fg' : 'text-muted')} title={asset.name}>
            {asset.name}
          </span>
          {asset.sample === true && <SampleBadge />}
          {skipped ? (
            <Badge size="sm" tone="neutral" appearance="outline">
              {t('bulk.plan.skippedBadge')}
            </Badge>
          ) : (
            same && (
              <Badge size="sm" tone="success" appearance="outline">
                {t('bulk.plan.same')}
              </Badge>
            )
          )}
        </div>
        {skipped && row.skip !== null ? (
          <p className="text-xs leading-4 text-subtle">
            {t(`bulk.plan.skip.${row.skip}`)}
          </p>
        ) : (
          <Phrases
            parts={[
              <span key="reads">{t('bulk.plan.reads', { index: row.source.index })}</span>,
              triangles !== null && (
                <span key="triangles" className={cn(triangles.reduces && runs && 'text-fg')}>
                  {triangles.text}
                </span>
              ),
              ...(same && !included && row.same !== null
                ? [
                    <span key="same">
                      {t('bulk.plan.sameDetail', { index: row.same.index })}
                    </span>
                  ]
                : made.map((phrase) => <span key={phrase}>{phrase}</span>))
            ]}
          />
        )}
      </div>
      {same && (
        <Checkbox
          checked={included}
          label={<span className="text-sm text-muted">{t('bulk.plan.include')}</span>}
          aria-label={t('bulk.plan.includeLabel', { name: asset.name })}
          wrapperClassName="shrink-0 items-center"
          onCheckedChange={(checked) => onInclude(asset.id, checked === true)}
        />
      )}
    </li>
  )
}

interface RunRowProps {
  item: RunItem
  job: Job | null
  result: RunResult | null
}

function RunRow({ item, job, result }: RunRowProps) {
  const { t } = useTranslation('assets')
  const { t: tw } = useTranslation('workspace')
  const f = useFormat()
  const locale = useLocale()
  const qualifier = useGradeQualifier()
  const { asset } = item.row
  const state = stateOf(item, job)

  useEffect(() => (item.jobId === null ? undefined : showJobInPlace(item.jobId)), [item.jobId])

  const made = result !== null && result !== 'none' ? result : null
  const shortfall = made !== null ? shortfallOf(made) : null
  let line: ReactNode
  if (state === 'creating') line = t('bulk.run.creating')
  else if (state === 'not_created') line = <span className="text-danger">{t('bulk.run.notCreated', { reason: item.error !== null ? errorMessage(item.error, locale) : '' })}</span>
  else if (state === 'queued') line = t('bulk.run.queued')
  else if (state === 'running') line = job !== null ? <JobProgress job={job} size="xs" className="w-full" /> : null
  else if (state === 'failed') line = <span className="text-danger">{t('bulk.run.failed', { reason: job !== null && job.error !== null ? errorMessage(job.error, locale) : '' })}</span>
  else if (state === 'cancelled') line = t('bulk.run.cancelled')
  else if (result === null) line = t('bulk.run.reading')
  else if (made === null) line = t('bulk.run.noVersion')
  else {
    const before = item.row.source.triangles
    const after = made.stats?.triangles ?? null
    const lods = (made.pipeline?.lods.length ?? 1) - 1
    const colliders = [...new Set((made.pipeline?.colliders ?? []).map((collider) => collider.type))]
    line = (
      <Phrases
        className="text-subtle"
        parts={[
          <span key="made" className="text-fg">
            {t('bulk.run.made', { index: made.index })}
          </span>,
          after !== null && (
            <span key="triangles">
              {before !== null && before !== after ? t('bulk.run.triangles', { from: f.number(before), to: f.number(after) }) : t('card.triangles', { value: f.number(after) })}
            </span>
          ),
          shortfall !== null && (
            <span key="missed" className="text-warning">
              {t('bulk.run.missed', { target: f.number(shortfall.budget.target) })}
            </span>
          ),
          lods > 0 && <span key="lods">{tw('postprocess.summary.lods', { count: lods })}</span>,
          ...colliders.map((type) => <span key={type}>{tw(`postprocess.collider.${type}.summary`)}</span>)
        ]}
      />
    )
  }

  return (
    <li className="flex min-w-0 items-center gap-3 border-b border-line/70 px-4 py-2">
      <AssetThumb asset={asset} size={40} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-base leading-5 text-fg" title={asset.name}>
            {asset.name}
          </span>
          {asset.sample === true && <SampleBadge />}
        </div>
        <div className="min-h-4 text-xs leading-4 text-subtle tabular-nums">
          {line}
        </div>
      </div>
      {(state === 'creating' || state === 'queued') && <Spinner size="sm" className="shrink-0 text-subtle" />}
      {made !== null && (
        <span className="flex shrink-0 items-center gap-1">
          <GradeBadge grade={asset.grade} size="sm" qualifier={qualifier(asset.gradeScope)} />
          <ArrowRight aria-hidden className="size-3 text-subtle" />
          <GradeBadge grade={gradeOf(made)} size="sm" qualifier={qualifier(gradeScopeOf(made.acceptance))} />
        </span>
      )}
    </li>
  )
}

export interface BulkPostprocessDialogProps {
  assets: readonly Asset[] | null
  onClose: () => void
}

export function BulkPostprocessDialog({ assets, onClose }: BulkPostprocessDialogProps) {
  const last = useRef<readonly Asset[]>([])
  if (assets !== null) last.current = assets
  const shown = last.current
  return (
    <Dialog open={assets !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" className="app-no-drag h-[min(calc(100vh-64px),720px)]">
        <BulkBody key={shown.map((asset) => asset.id).join(',')} assets={shown} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function BulkBody({ assets, onClose }: { assets: readonly Asset[]; onClose: () => void }) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const ids = useMemo(() => assets.map((asset) => asset.id), [assets])
  const idSet = useMemo(() => new Set<string>(ids), [ids])

  // 1 the settings
  const [settings, setSettings] = useState<PostprocessSettings>({ usePreset: true, preset: { assetType: null, platform: null, style: null }, overrides: { ...NO_POSTPROCESS_OVERRIDES } })
  const [from, setFrom] = useState<PostprocessPlanRequest['from']>('original')
  const [included, setIncluded] = useState<ReadonlySet<AssetId>>(() => new Set())

  // 2 the plan, requested again shortly after the form stops changing
  const request = useMemo<PostprocessPlanRequest>(() => ({ assetIds: ids, from, preset: settings.usePreset ? settings.preset : null, overrides: settings.overrides }), [ids, from, settings])
  const requestKey = JSON.stringify(request)
  const [askedKey, setAskedKey] = useState(requestKey)
  useEffect(() => {
    const timer = setTimeout(() => setAskedKey(requestKey), 150)
    return () => clearTimeout(timer)
  }, [requestKey])
  const plan = useAsync(async () => ({ key: askedKey, rows: await fetchPlan(JSON.parse(askedKey) as PostprocessPlanRequest) }), [askedKey])
  const rows = plan.data?.rows ?? null
  const answered = plan.data !== undefined && plan.data.key === requestKey && !plan.loading

  // 3 the run
  const [runs, setRuns] = useState<RunItem[]>([])
  const [results, setResults] = useState<Readonly<Record<string, RunResult>>>({})
  const jobs = useJobsStore((state) => state.jobs)
  // last known state of jobs removed from the queue
  const seen = useRef(new Map<JobId, Job>())
  const jobOf = (item: RunItem): Job | null => {
    if (item.jobId === null) return null
    const live = jobs[item.jobId]
    if (live !== undefined) seen.current.set(item.jobId, live)
    return live ?? seen.current.get(item.jobId) ?? item.job
  }
  const tracked: Array<TrackedRun & { job: Job | null; output: VersionId | null }> = runs.map((item) => {
    const job = jobOf(item)
    const state = stateOf(item, job)
    const output = state === 'succeeded' ? outputOf(job) : null
    // no version: the step was skipped
    const result: RunResult | null = state !== 'succeeded' ? null : output === null ? 'none' : (results[output] ?? null)
    return { item, job, state, output, result }
  })
  const phase: 'plan' | 'running' | 'done' = runs.length === 0 ? 'plan' : isDone(tracked) ? 'done' : 'running'

  const planning = phase === 'plan'
  const refetch = plan.retry
  useIpcEvent('library:changed', (event) => {
    if (planning && event.assetIds.some((id) => idSet.has(id))) refetch()
  })
  useEffect(() => {
    if (!planning) return
    return onJobTransition((job, previous) => {
      if (job.assetId !== null && idSet.has(job.assetId) && previous?.status !== job.status) refetch()
    })
  }, [planning, idSet, refetch])

  const wanted = tracked.flatMap((entry) => (entry.output !== null && results[entry.output] === undefined ? [entry.output] : []))
  const wantedKey = wanted.join(',')
  const reading = useRef(new Set<string>())
  useEffect(() => {
    const missing = wantedKey === '' ? [] : (wantedKey.split(',') as VersionId[]).filter((id) => !reading.current.has(id))
    if (missing.length === 0) return
    for (const id of missing) reading.current.add(id)
    void (async () => {
      const found: Record<string, RunResult> = {}
      try {
        for (const batch of chunks(missing, ID_CHUNK)) {
          const answer = await invoke('library:versions', { versionIds: batch })
          for (const id of batch) found[id] = answer.versions.find((entry) => entry.version.id === id)?.version ?? 'none'
        }
      } catch {
        for (const id of missing) found[id] ??= 'none'
      }
      for (const id of missing) reading.current.delete(id)
      setResults((current) => ({ ...current, ...found }))
    })()
  }, [wantedKey])

  // several assets are created together (`jobs:createBatch`, all or none), one asset as a plain job
  const creating = useRef(false)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<{ name: string | null; error: AppError } | null>(null)
  const runTitle = useRunTitle()
  // batch toasts of the queue muted while the dialog is open
  const shown = useRef<Array<() => void>>([])
  const onScreen = useRef(true)
  useEffect(() => {
    onScreen.current = true
    return () => {
      onScreen.current = false
      for (const release of shown.current) release()
      shown.current = []
    }
  }, [])
  const start = async (items: Array<Pick<RunItem, 'row' | 'stage'>>): Promise<void> => {
    if (creating.current || items.length === 0) return
    creating.current = true
    setBusy(true)
    setRefused(null)
    const before = runs
    const fresh = new Map(items.map((item) => [item.row.asset.id, { ...item, jobId: null, job: null, error: null } satisfies RunItem]))
    setRuns((current) => {
      const kept = current.map((run) => fresh.get(run.row.asset.id) ?? run)
      const known = new Set(current.map((run) => run.row.asset.id))
      return [...kept, ...[...fresh.values()].filter((item) => !known.has(item.row.asset.id))]
    })
    const settle = (assetId: AssetId, patch: Partial<RunItem>): void => setRuns((current) => current.map((run) => (run.row.asset.id === assetId && run.jobId === null && run.error === null ? { ...run, ...patch } : run)))
    const requestOf = (item: Pick<RunItem, 'row' | 'stage'>): PostprocessJobRequest => ({ kind: 'postprocess', versionId: item.row.source.versionId, stage: item.stage, deliver: null })
    let started = 0
    for (const chunk of chunks(items, RUN_ITEMS_MAX)) {
      const [only] = chunk
      try {
        if (chunk.length === 1 && only !== undefined) {
          const { job } = await invoke('jobs:create', { request: requestOf(only) })
          settle(only.row.asset.id, { jobId: job.id, job })
        } else {
          const name = batchNameOf(runTitle('postprocess', chunk.length, { platform: commonPlatform(chunk), projectPath: null }))
          const { batchId, jobIds } = await invoke('jobs:createBatch', { name, styleLock: null, items: chunk.map(requestOf), budgetCapCredits: null })
          if (onScreen.current) shown.current.push(showBatchInPlace(batchId))
          // main announces the jobs before it answers, the store has them
          chunk.forEach((item, index) => {
            const jobId = jobIds[index]
            if (jobId !== undefined) settle(item.row.asset.id, { jobId, job: useJobsStore.getState().jobs[jobId] ?? null })
          })
        }
        started += chunk.length
      } catch (thrown) {
        const error = asAppError(thrown)
        const index = refusedItem(error)
        if (items.length === 1 && only !== undefined) {
          settle(only.row.asset.id, { error })
        } else if (started === 0) {
          setRuns(before)
          setRefused({ name: index === null ? null : (chunk[index]?.row.asset.name ?? null), error })
          refetch()
        } else {
          for (const item of items.slice(started)) settle(item.row.asset.id, { error })
        }
        break
      }
    }
    creating.current = false
    setBusy(false)
  }

  const runnable = runnableRows(rows ?? [], included)
  const skippedCount = (rows ?? []).length - runnable.length
  const canStart = answered && runnable.length > 0 && !busy

  // 4 the summary
  const summary = summarize(tracked)
  const { grades, widenable } = summary
  const widenSteps = [...new Set(widenable.map((entry) => entry.widenTo))].sort((a, b) => a - b)
  const gradeWords = [
    grades.up > 0 ? t('bulk.done.gradeUp', { count: grades.up }) : null,
    grades.same > 0 ? t('bulk.done.gradeSame', { count: grades.same }) : null,
    // A → B after an automatic repair, counted apart
    grades.fixed > 0 ? t('bulk.done.gradeFixed', { count: grades.fixed }) : null,
    grades.down - grades.fixed > 0 ? t('bulk.done.gradeDown', { count: grades.down - grades.fixed }) : null,
    summary.unsuccessful > 0 ? t('bulk.done.failed', { count: summary.unsuccessful }) : null
  ].flatMap((part) => (part === null ? [] : [part]))

  const refusal = refused !== null && (
    <div className={phase === 'plan' ? 'p-4 pb-0' : undefined}>
      <ErrorCallout
        compact
        error={refused.error}
        title={refused.name !== null ? t('bulk.refused.named', { name: refused.name }) : t('bulk.refused.plain')}
        onDismiss={() => setRefused(null)}
      />
    </div>
  )

  const [only] = assets
  return (
    <>
      <DialogHeader>
        <DialogTitle>{assets.length === 1 && only !== undefined ? t('bulk.title_one', { name: only.name }) : t('bulk.title', { count: assets.length })}</DialogTitle>
        <DialogDescription>{t('bulk.description')}</DialogDescription>
      </DialogHeader>

      {phase === 'plan' ? (
        <div className="flex min-h-0 flex-1 border-y border-line">
          <div className="w-[340px] shrink-0 overflow-x-hidden overflow-y-auto border-r border-line [scrollbar-gutter:stable]">
            <div className="border-b border-line px-4 pt-3 pb-3.5">
              <Field label={t('bulk.from.label')} hint={t(`bulk.from.hint.${from}`)}>
                <SegmentedControl
                  fullWidth
                  options={[
                    { value: 'original', label: t('bulk.from.original') },
                    { value: 'current', label: t('bulk.from.current') }
                  ]}
                  value={from}
                  onValueChange={setFrom}
                />
              </Field>
            </div>
            <PostprocessForm value={settings} onChange={setSettings} subject={{ kind: 'many', options: (rows ?? []).filter((row) => row.skip === null).map((row) => row.options) }} />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
              <h3 className="shrink-0 text-base font-semibold text-fg">{t('bulk.plan.title')}</h3>
              {rows !== null && (
                <span className="flex min-w-0 items-center gap-1.5 truncate text-sm text-subtle tabular-nums">
                  <span className="text-fg">{t('bulk.plan.run', { count: runnable.length, formatted: f.number(runnable.length) })}</span>
                  {skippedCount > 0 && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{t('bulk.plan.skipped', { count: skippedCount, formatted: f.number(skippedCount) })}</span>
                    </>
                  )}
                </span>
              )}
              {rows !== null && !answered && plan.error === null && <Spinner size="sm" className="ml-auto text-subtle" label={t('bulk.plan.loading')} />}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              {refusal}
              {plan.error !== null && rows === null ? (
                <div className="p-4">
                  <ErrorCallout error={plan.error} title={t('bulk.plan.failed')} onRetry={plan.retry} />
                </div>
              ) : rows === null ? (
                <div className="flex flex-col gap-2 p-4" aria-busy role="status" aria-label={t('bulk.plan.loading')}>
                  {Array.from({ length: Math.min(6, assets.length) }, (_, index) => (
                    <Skeleton key={index} className="h-11" />
                  ))}
                </div>
              ) : rows.length === 0 ? (
                <p className="p-4 text-sm text-subtle">
                  {t('bulk.plan.gone')}
                </p>
              ) : (
                <>
                  {plan.error !== null && (
                    <div className="p-4 pb-0">
                      <ErrorCallout compact error={plan.error} title={t('bulk.plan.failed')} onRetry={plan.retry} />
                    </div>
                  )}
                  <ul className={cn('flex flex-col', !answered && 'opacity-60')}>
                    {rows.map((row) => (
                      <PlanRow
                        key={row.asset.id}
                        row={row}
                        included={included.has(row.asset.id)}
                        onInclude={(assetId, include) =>
                          setIncluded((current) => {
                            const next = new Set(current)
                            if (include) next.add(assetId)
                            else next.delete(assetId)
                            return next
                          })
                        }
                      />
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col border-y border-line">
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-3">
            {phase === 'running' ? (
              <p className="flex items-center gap-2 text-base text-fg">
                <Spinner size="sm" className="text-accent-text" />
                {t('bulk.run.progress', { done: f.number(summary.finished), total: f.number(tracked.length) })}
              </p>
            ) : (
              <>
                <p className="flex flex-wrap items-baseline gap-x-2 text-base text-fg">
                  <span className="font-semibold">{summary.made > 0 ? t('bulk.done.made', { count: summary.made, formatted: f.number(summary.made) }) : t('bulk.done.none')}</span>
                  {gradeWords.length > 0 && <span className="text-sm text-muted">{gradeWords.join(t('bulk.done.separator'))}</span>}
                </p>
                {summary.missed > 0 && (
                  <Callout
                    compact
                    tone="warning"
                    title={t('bulk.done.missedTitle', { count: summary.missed })}
                    action={
                      widenable.length > 0 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          leadingIcon={<Wrench aria-hidden />}
                          loading={busy}
                          onClick={() => void start(widenable.map((entry) => widened(entry.item, entry.widenTo)))}
                        >
                          {t('bulk.done.widen', { count: widenable.length })}
                          {widenSteps.length === 1 && widenSteps[0] !== undefined && <span className="font-normal tabular-nums">· {tolerancePercent(widenSteps[0])}</span>}
                        </Button>
                      ) : undefined
                    }
                  >
                    {t(widenable.length > 0 ? 'bulk.done.missedBody' : 'bulk.done.missedWidest')}
                  </Callout>
                )}
              </>
            )}
            {refusal}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
            {tracked.map((entry) => (
              <RunRow key={entry.item.row.asset.id} item={entry.item} job={entry.job} result={entry.result} />
            ))}
          </ul>
        </div>
      )}

      <DialogFooter>
        {phase === 'running' && <span className="mr-auto min-w-0 truncate text-sm text-subtle">{t('bulk.run.closeHint')}</span>}
        {phase === 'plan' ? (
          <Button variant="secondary" onClick={onClose}>
            {tc('action.cancel')}
          </Button>
        ) : phase === 'running' ? (
          <Button variant="secondary" onClick={onClose}>
            {tc('action.close')}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setRuns([])
              setRefused(null)
              setIncluded(new Set())
              refetch()
            }}
          >
            {t('bulk.done.back')}
          </Button>
        )}
        {/* one button in all phases, inert while running */}
        <Button
          variant="primary"
          loading={busy || phase === 'running'}
          leadingIcon={phase === 'done' ? undefined : <Wrench aria-hidden />}
          aria-disabled={(phase === 'plan' && !canStart) || undefined}
          onClick={() => {
            if (phase === 'done') onClose()
            else if (phase === 'plan' && canStart) void start(runnable.map((row) => ({ row, stage: row.stage })))
          }}
        >
          {phase === 'done'
            ? t('bulk.done.finish')
            : phase === 'running'
              ? t('bulk.run.working')
              : rows !== null && rows.length > 0 && runnable.length === 0
                ? t('bulk.nothing')
                : t('bulk.start', { count: Math.max(1, runnable.length), formatted: f.number(runnable.length) })}
        </Button>
      </DialogFooter>
    </>
  )
}
