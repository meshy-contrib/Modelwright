import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CircleCheck, CircleX, Columns2, Info, ListChecks, Sparkles, TriangleAlert, Waypoints, Wrench } from 'lucide-react'
import type { LocalizedText } from '@shared/common'
import { gradeOf, gradeScopeOf, sameResultVersion, unprocessedSource } from '@shared/domain/asset'
import type { AssetVersion } from '@shared/domain/asset'
import { NO_POSTPROCESS_OVERRIDES, keepAssembledParts } from '@shared/domain/postprocess'
import type { PostProcessOverrides } from '@shared/domain/postprocess'
import type { PlatformId, PresetSelection } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { announceJobCreated } from '@/features/queue'
import { useAsync, useAsyncCallback } from '@/hooks'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useActiveJobForAsset, usePresetTables } from '@/stores'
import { Button, Callout, Field, SegmentedControl, Section, Skeleton, cn } from '@/ui'
import { GradeBadge } from '../frame/GradeBadge'
import { useDebounced } from '../frame/useDebounced'
import { useShortWindow } from '../frame/useShortWindow'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'
import { NoModelPanel, PanelShell } from './PanelShell'
import { PostprocessForm } from './PostprocessForm'
import type { PostprocessSettings } from './PostprocessForm'
import { budgetOf, formOverrides, plannedClamp, shortfallOf, tolerancePercent } from './postprocessOutcome'
import { expressionsOutcome, summarizePostprocess } from './postprocessSummary'
import { usePresetBase, useResolvedPreset } from './usePreset'

interface Form {
  /** `original` = the unprocessed source, `shown` = the version on screen */
  from: 'original' | 'shown'
  usePreset: boolean
  selection: PresetSelection | null
  overrides: PostProcessOverrides
  seedNote: { kind: 'fix'; text: LocalizedText } | { kind: 'platform'; platform: PlatformId } | { kind: 'tolerance'; tolerance: number } | null
}

/** null = can be processed */
function blockReason(version: AssetVersion): 'notGltf' | 'rigged' | null {
  if (version.modelFormat !== 'glb') return 'notGltf'
  if (version.kind !== 'static' || version.flags.rigged || version.flags.animated) return 'rigged'
  return null
}

const REASONS_SHOWN = 3

function ResultNotes({ shown, version, parent, onWiden }: { shown: Shown; version: AssetVersion; parent: AssetVersion; onWiden: ((tolerance: number) => void) | null }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const shortfall = shortfallOf(version)
  const budget = budgetOf(version)
  const seams = budget !== null && budget.reached && budget.seamsCollapsed && budget.after < budget.before
  const before = gradeOf(parent)
  const after = gradeOf(version)
  const worse = before !== null && after !== null && after > before
  const reasons = worse ? (version.acceptance?.checks ?? []).filter((check) => check.status === 'fail' || check.status === 'warn') : []
  // Grade A to B without failing rows means the run repaired what it found.
  const repaired = worse && after === 'B' && reasons.length === 0
  if (shortfall === null && !seams && reasons.length === 0 && !repaired) return null
  // rigged models are wrapped instead of decimated
  const wrapped = version.pipeline?.transform.baked === false
  const widenTo = shortfall?.widenTo ?? null
  const canWiden = widenTo !== null && onWiden !== null
  return (
    <div className="flex flex-col gap-2 px-4 pt-3">
      {shortfall !== null && (
        <Callout compact tone={shortfall.kind === 'over' ? 'warning' : 'info'} title={t('postprocess.result.missed.title')}>
          <span className="flex flex-col items-start gap-2">
            <span>
              {wrapped
                ? t('postprocess.result.missed.rigged', { actual: f.number(shortfall.budget.after), max: f.number(shortfall.budget.max) })
                : t(shortfall.kind === 'over' ? (shortfall.budget.max > shortfall.budget.target ? 'postprocess.result.missed.over' : 'postprocess.result.missed.overExact') : 'postprocess.result.missed.within', {
                    target: f.number(shortfall.budget.target),
                    actual: f.number(shortfall.budget.after),
                    max: f.number(shortfall.budget.max),
                    bound: tolerancePercent(shortfall.budget.errorBound)
                  })}
              {!wrapped && t(widenTo !== null ? 'postprocess.result.missed.widen' : 'postprocess.result.missed.widest')}
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              {canWiden && (
                <Button size="sm" variant="outline" leadingIcon={<Wrench aria-hidden />} onClick={() => onWiden(widenTo)}>
                  {t('postprocess.result.missed.widenTo', { percent: tolerancePercent(widenTo) })}
                </Button>
              )}
              <Button size="sm" variant={canWiden ? 'ghost' : 'outline'} leadingIcon={<Waypoints aria-hidden />} onClick={() => shown.setWhere({ module: 'remesh' })}>
                {t('postprocess.result.missed.remesh')}
              </Button>
            </span>
          </span>
        </Callout>
      )}
      {seams && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <span className="flex h-4 shrink-0 items-center">
            <Info aria-hidden className="size-3.5 text-info" />
          </span>
          {t('postprocess.result.seams')}
        </p>
      )}
      {reasons.length > 0 && before !== null && after !== null && (
        <div className="flex flex-col gap-1.5 rounded-md border border-line bg-raised px-3 py-2">
          <p className="text-sm text-fg">{t('postprocess.result.gradeWhy', { from: before, to: after })}</p>
          <ul className="flex flex-col gap-1">
            {reasons.slice(0, REASONS_SHOWN).map((check) => (
              <li key={check.id} className="flex items-start gap-1.5 text-xs">
                <span className="flex h-4 shrink-0 items-center [&_svg]:size-3.5">
                  {check.status === 'fail' ? <CircleX aria-hidden className="text-danger" /> : <TriangleAlert aria-hidden className="text-warning" />}
                </span>
                <span className={check.status === 'fail' ? 'text-danger' : 'text-warning'}>{text(check.detail ?? check.label)}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="flex cursor-default items-center gap-1 self-start rounded-xs text-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
            onClick={() => useWorkspace.getState().showRailTab('properties')}
          >
            <ListChecks aria-hidden className="size-3" />
            {reasons.length > REASONS_SHOWN ? t('postprocess.result.checklistMore', { count: reasons.length - REASONS_SHOWN }) : t('postprocess.result.checklist')}
          </button>
        </div>
      )}
      {repaired && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <span className="flex h-4 shrink-0 items-center">
            <CircleCheck aria-hidden className="size-3.5 text-success" />
          </span>
          {t('postprocess.result.gradeRepaired')}
        </p>
      )}
    </div>
  )
}

function ResultCard({ shown, version, onWiden = null }: { shown: Shown; version: AssetVersion; onWiden?: ((tolerance: number) => void) | null }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const compareVersionId = useWorkspace((s) => s.compareVersionId)
  const short = useShortWindow()
  const parent = version.parentId === null ? null : (shown.versions.find((candidate) => candidate.id === version.parentId) ?? null)
  if (version.op !== 'postprocess' || parent === null) return null
  const miss = shortfallOf(version)
  const before = parent.stats
  const after = version.stats
  const largest = (stats: AssetVersion['stats']): number | null => (stats === null || stats.textures.length === 0 ? null : stats.textures.reduce((max, texture) => Math.max(max, texture.width, texture.height), 0))
  const rows: Array<{ id: string; label: string; before: string; after: string; changed: boolean }> = []
  const push = (id: string, label: string, a: string | null, b: string | null): void => {
    if (a === null && b === null) return
    rows.push({ id, label, before: a ?? '—', after: b ?? '—', changed: a !== b })
  }
  push('triangles', t('rail.properties.stats.triangles'), before === null ? null : f.number(before.triangles), after === null ? null : f.number(after.triangles))
  push('vertices', t('rail.properties.stats.vertices'), before === null ? null : f.number(before.vertices), after === null ? null : f.number(after.vertices))
  push('fileSize', t('rail.properties.stats.fileSize'), before === null ? null : f.bytes(before.fileBytes), after === null ? null : f.bytes(after.fileBytes))
  push('texture', t('postprocess.result.texture'), largest(before) === null ? null : `${largest(before)} px`, largest(after) === null ? null : `${largest(after)} px`)
  push('size', t('rail.properties.stats.size'), before === null ? null : f.dimensions(before.size), after === null ? null : f.dimensions(after.size))
  const morphBefore = before?.morphTargets ?? null
  const morphAfter = after?.morphTargets ?? null
  if ((morphBefore ?? 0) > 0 || (morphAfter ?? 0) > 0) push('expressions', t('postprocess.result.expressions'), morphBefore === null ? null : f.number(morphBefore), morphAfter === null ? null : f.number(morphAfter))
  const lodsOf = (stats: AssetVersion['stats']): string | null => (stats === null ? null : stats.lodTriangles.length > 1 ? t('postprocess.result.lodLevels', { count: stats.lodTriangles.length - 1 }) : t('postprocess.result.none'))
  push('lods', t('postprocess.result.lods'), lodsOf(before), lodsOf(after))
  // the type of a collider an imported file brings is unknown
  const collidersOf = ({ pipeline, stats }: AssetVersion): string | null => {
    const colliders = pipeline?.colliders ?? []
    if (colliders.length > 0) return colliders.map((collider) => t(`postprocess.collider.${collider.type}.name`)).join(' + ')
    return (stats?.colliderNodes.length ?? 0) > 0 ? null : t('postprocess.result.none')
  }
  push('collider', t('postprocess.result.collider'), collidersOf(parent), collidersOf(version))
  const comparing = compareVersionId === parent.id
  const canCompare = shown.current?.id === version.id
  return (
    <>
      <Section
        key={`${version.id}|${short ? 'short' : 'tall'}`}
        defaultOpen={!short}
        title={t('postprocess.result.title')}
        summary={t('postprocess.result.summary', { from: parent.index, to: version.index })}
        actions={
          <span className="mr-2 flex items-center gap-1">
            <GradeBadge grade={gradeOf(parent)} scope={gradeScopeOf(parent.acceptance)} size="sm" appearance="outline" />
            <ArrowRight aria-hidden className="size-3 text-subtle" />
            <GradeBadge grade={gradeOf(version)} scope={gradeScopeOf(version.acceptance)} size="sm" />
          </span>
        }
      >
        <div className="flex flex-col gap-2.5">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-subtle">
                <th className="pb-1 text-left font-normal" />
                <th className="pb-1 text-right font-normal">{t('postprocess.result.before', { index: parent.index })}</th>
                <th className="w-5" />
                <th className="pb-1 text-right font-normal">{t('postprocess.result.after', { index: version.index })}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const missed = row.id === 'triangles' && miss !== null
                return (
                  <tr key={row.id}>
                    <td className="py-0.5 pr-2 text-muted">{row.label}</td>
                    <td className="py-0.5 text-right whitespace-nowrap text-muted">{row.before}</td>
                    <td className="py-0.5 text-center text-subtle">→</td>
                    <td className={cn('py-0.5 text-right whitespace-nowrap', missed ? 'font-semibold text-warning' : row.changed ? 'font-semibold text-fg' : 'text-muted')}>{row.after}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {canCompare && (
            <Button size="sm" variant={comparing ? 'secondary' : 'outline'} leadingIcon={<Columns2 aria-hidden />} aria-pressed={comparing} onClick={() => useWorkspace.getState().setCompareVersion(comparing ? null : parent.id)}>
              {t(comparing ? 'history.stopCompare' : 'postprocess.result.compare')}
            </Button>
          )}
        </div>
      </Section>
      <ResultNotes shown={shown} version={version} parent={parent} onWiden={onWiden} />
    </>
  )
}

function PostprocessForVersion({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const tables = usePresetTables()
  const asset = shown.asset
  const base = usePresetBase(shown, version)
  const original = useMemo(() => unprocessedSource(version, shown.versions), [version, shown.versions])
  const hasOriginal = original.id !== version.id
  const activeJob = useActiveJobForAsset(asset?.id)
  const seed = useWorkspace((s) => s.postprocessSeed)

  const [form, setForm] = useState<Form | null>(null)
  useEffect(() => setForm(null), [version.id])
  useEffect(() => {
    if (form !== null) return
    const made = version.recipe.kind === 'postprocess' ? formOverrides(version.recipe.overrides) : NO_POSTPROCESS_OVERRIDES
    setForm({ from: hasOriginal ? 'original' : 'shown', usePreset: version.op !== 'postprocess' || version.preset !== null, selection: base.selection, overrides: { ...made }, seedNote: null })
  }, [form, base.selection, version.recipe, version.op, version.preset, hasOriginal])

  useEffect(() => {
    if (form === null || seed === null || seed.versionId !== version.id) return
    const taken = useWorkspace.getState().takePostprocessSeed(version.id)
    if (taken === null) return
    setForm({
      ...form,
      usePreset: taken.preset !== null ? true : form.usePreset,
      selection: taken.preset ?? form.selection,
      overrides: { ...form.overrides, ...taken.overrides },
      seedNote: taken.reason !== null ? { kind: 'fix', text: taken.reason } : taken.preset !== null ? { kind: 'platform', platform: taken.preset.platform } : null
    })
  }, [form, seed, version.id])

  const source = form?.from === 'shown' ? version : original
  const blocked = blockReason(source)
  const selection = form !== null && form.usePreset ? form.selection : null
  const resolved = useResolvedPreset(selection)

  const formKey = form === null || asset === null ? null : JSON.stringify([selection, form.overrides, asset.slug])
  const optionsKey = useDebounced(formKey, 150)
  const options = useAsync(
    async () => {
      if (form === null || asset === null || optionsKey === null) return null
      // same rule as the step runner: an assembled product keeps its parts separate
      const answer = await invoke('presets:postprocessOptions', { selection, overrides: form.overrides, name: asset.slug })
      return { key: optionsKey, options: keepAssembledParts(answer, asset.tags) }
    },
    [optionsKey],
    { enabled: optionsKey !== null && blocked === null }
  )

  const create = useAsyncCallback(
    async (overrides: PostProcessOverrides) => {
      const { job } = await invoke('jobs:create', { request: { kind: 'postprocess', versionId: source.id, stage: { preset: selection, overrides }, deliver: null } })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        useWorkspace.getState().trackJob(job.id)
      },
      onError: (error) => presentError(error, { title: t('postprocess.failed'), id: 'postprocess-submit' })
    }
  )

  if (asset === null) return <NoModelPanel module="postprocess" shown={shown} />

  if (blocked !== null) {
    return (
      <PanelShell module="postprocess" shown={shown} target={source}>
        <ResultCard shown={shown} version={version} />
        <div className="flex flex-col gap-3 p-4">
          <Callout tone="info" title={t(`postprocess.blocked.${blocked}.title`)}>
            {t(`postprocess.blocked.${blocked}.description`)}
          </Callout>
          <p className="text-sm text-subtle">{t(`postprocess.blocked.${blocked}.next`)}</p>
        </div>
      </PanelShell>
    )
  }

  if (form === null) return <NoModelPanel module="postprocess" shown={{ ...shown, loading: true }} />

  const data = options.data?.options ?? null
  const overrides = form.overrides
  const name = (row: { zh: string; en: string }): string => pickText(row, locale)
  const platformName = (id: PlatformId): string => {
    const row = tables?.platforms.find((entry) => entry.id === id)
    return row === undefined ? id : name(row)
  }
  const sourceTriangles = source.stats?.triangles ?? null

  const settings: PostprocessSettings = {
    usePreset: form.usePreset,
    preset: { assetType: form.selection?.assetType ?? null, platform: form.selection?.platform ?? null, style: form.selection?.style ?? null },
    overrides
  }
  const applySettings = (next: PostprocessSettings): void => {
    const previous = form.selection
    const nextSelection =
      previous === null ? null : { ...previous, assetType: next.preset.assetType ?? previous.assetType, platform: next.preset.platform ?? previous.platform, style: next.preset.style ?? previous.style }
    setForm({ ...form, usePreset: next.usePreset, selection: nextSelection, overrides: next.overrides, seedNote: null })
  }

  const last = version.parentId === source.id ? shortfallOf(version) : null
  const planned = plannedClamp(data, overrides, sourceTriangles, last)

  const answered = options.data !== undefined && options.data !== null && options.data.key === formKey
  const same = answered && data !== null ? sameResultVersion(shown.versions, source.id, data) : null

  const summary = data === null ? [] : summarizePostprocess(data, sourceTriangles, (key, values) => t(key, values ?? {}), f, source.stats)
  const expressions = data === null ? null : expressionsOutcome(data, source.stats)
  const busy = activeJob !== undefined && activeJob.kind === 'postprocess'

  return (
    <PanelShell
      module="postprocess"
      shown={shown}
      target={source}
      footer={
        <div className="flex flex-col gap-2.5">
          {options.error !== null && data === null ? (
            <ErrorCallout compact error={options.error} title={t('postprocess.optionsFailed')} onRetry={options.retry} />
          ) : data === null ? (
            <Skeleton className="h-10" />
          ) : (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-subtle">{t('postprocess.summary.title')}</span>
              <ul className={cn('flex flex-wrap gap-1', options.loading && 'opacity-60')}>
                {summary.map((item) => (
                  <li
                    key={item.id}
                    className={cn('rounded-full border px-2 py-0.5 text-xs', item.changes ? 'border-accent/40 bg-accent/12 text-fg' : 'border-line bg-raised text-subtle')}
                  >
                    {item.text}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {expressions !== null && !expressions.kept && (
            <p className="text-xs text-warning">
              {t('postprocess.summary.dropExpressionsNote', { count: expressions.count })}
            </p>
          )}
          {planned.wontReach && planned.target !== null && last !== null && (
            <p className="text-xs text-warning">
              {t('postprocess.summary.repeat', { reached: f.number(last.budget.after), target: f.number(planned.target), bound: tolerancePercent(last.budget.errorBound) })}
            </p>
          )}
          {same !== null && !busy && (
            <Callout
              compact
              tone="info"
              action={
                same.id !== version.id ? (
                  <Button size="sm" variant="outline" onClick={() => shown.open({ versionId: same.id })}>
                    {t('postprocess.same.view', { index: same.index })}
                  </Button>
                ) : undefined
              }
            >
              {t('postprocess.same.title', { index: same.index })}
            </Callout>
          )}
          <Button
            variant={same !== null && !busy ? 'secondary' : 'primary'}
            size="lg"
            fullWidth
            leadingIcon={<Sparkles aria-hidden />}
            loading={create.loading || busy}
            aria-disabled={data === null || undefined}
            onClick={() => void create.run(overrides)}
          >
            {t(busy ? 'postprocess.running' : same !== null ? 'postprocess.submitAgain' : 'postprocess.submit')}
          </Button>
          <p className="text-xs text-subtle">{t('postprocess.free')}</p>
        </div>
      }
    >
      <ResultCard shown={shown} version={version} onWiden={(next) => setForm({ ...form, overrides: { ...overrides, simplifyError: next }, seedNote: { kind: 'tolerance', tolerance: next } })} />

      <div className="flex flex-col gap-3 px-4 pt-3 pb-1">
        {form.seedNote !== null && (
          <Callout
            compact
            tone="info"
            icon={<Wrench aria-hidden />}
            title={t(form.seedNote.kind === 'fix' ? 'postprocess.seeded' : form.seedNote.kind === 'platform' ? 'postprocess.seededPlatform' : 'postprocess.seededTolerance')}
            onDismiss={() => setForm({ ...form, seedNote: null })}
          >
            {form.seedNote.kind === 'fix'
              ? text(form.seedNote.text)
              : form.seedNote.kind === 'platform'
                ? t('postprocess.seededPlatformBody', { platform: platformName(form.seedNote.platform) })
                : t('postprocess.seededToleranceBody', { percent: tolerancePercent(form.seedNote.tolerance) })}
          </Callout>
        )}
        {hasOriginal && (
          <Field label={t('postprocess.from.label')} hint={t(`postprocess.from.hint.${form.from}`)}>
            <SegmentedControl
              fullWidth
              options={[
                { value: 'original', label: t('postprocess.from.original', { index: original.index }) },
                { value: 'shown', label: t('postprocess.from.shown', { index: version.index }) }
              ]}
              value={form.from}
              onValueChange={(next) => setForm({ ...form, from: next })}
            />
          </Field>
        )}
      </div>

      <PostprocessForm value={settings} onChange={applySettings} subject={{ kind: 'one', source, options: data, resolved, last, presetOwn: base.own }} />
    </PanelShell>
  )
}

export function PostprocessPanel({ shown }: { shown: Shown }) {
  if (shown.asset === null || shown.version === null) return <NoModelPanel module="postprocess" shown={shown} />
  return <PostprocessForVersion shown={shown} version={shown.version} />
}
