import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bone, Brush, CircleCheck, CircleX, Eye, Footprints, Hourglass, Minus, Send, SlidersHorizontal, TriangleAlert, Waypoints, Wrench } from 'lucide-react'
import { ACCEPTANCE_GATE_LABELS, ACCEPTANCE_MANIFEST_RULES } from '@shared/data/checklists'
import { ASSET_TYPE_CATEGORY, GRADE_LABELS, gradeOf, gradeScopeOf } from '@shared/domain/asset'
import type { AssetVersion, Grade } from '@shared/domain/asset'
import type { AcceptanceCheck, AcceptanceGate, AcceptanceReport, AcceptanceRuleId, AcceptanceStatus } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { AssetTypeId, PlatformId, PresetSelection } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { openSendToUnity } from '@/features/dialogs'
import { useInvoke, useIpcEvent } from '@/hooks'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import type { Formatters } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useAdvanced, useLibraryStore, usePresetTables } from '@/stores'
import { Button, Callout, Checkbox, Section, Select, Skeleton, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import { GradeBadge } from '../../frame/GradeBadge'
import type { Shown } from '../../frame/useShown'
import { useTextureMode } from '../../panels/textureMode'
import { usePresetBase } from '../../panels/usePreset'
import { useWorkspace } from '../../store'

const GATES: readonly AcceptanceGate[] = ['A', 'B', 'C']

const STATUS_ICON: Record<AcceptanceStatus, ReactNode> = {
  pass: <CircleCheck aria-hidden className="text-success" />,
  warn: <TriangleAlert aria-hidden className="text-warning" />,
  fail: <CircleX aria-hidden className="text-danger" />,
  manual: <Eye aria-hidden className="text-info" />,
  skipped: <Minus aria-hidden className="text-subtle" />
}

const GRADE_TILE: Record<Grade, string> = {
  A: 'bg-success/14 text-success',
  B: 'bg-cyan/14 text-cyan',
  C: 'bg-warning/14 text-warning',
  D: 'bg-danger/14 text-danger'
}

type Counts = Record<AcceptanceStatus, number>

function countOf(checks: readonly AcceptanceCheck[]): Counts {
  const counts: Counts = { pass: 0, warn: 0, fail: 0, manual: 0, skipped: 0 }
  for (const check of checks) counts[check.status]++
  return counts
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Measured values shown on passing rows, "2,604 三角面，预算上限 5,000". `value` and `limit` carry no unit. */
const MEASURED: Partial<Record<AcceptanceRuleId, (check: AcceptanceCheck, t: Translate, f: Formatters) => string | null>> = {
  'QG-GEO-02': (check, t, f) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.triangles', { value: f.number(check.value), limit: f.number(check.limit) }) : null),
  'QG-GEO-03': (check, t, f) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.vertices', { value: f.number(check.value), limit: f.number(check.limit) }) : null),
  'QG-XF-01': (check, t, f) => {
    if (typeof check.value !== 'number' || check.limit === null) return null
    const target = typeof check.limit === 'number' ? f.meters(check.limit) : `${check.limit} m`
    return t('rail.properties.acceptance.measured.size', { value: f.meters(check.value), limit: target })
  },
  'QG-TEX-02': (check, t, f) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.materials', { value: f.number(check.value), limit: f.number(check.limit) }) : null),
  'QG-TEX-03': (check, t) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.texture', { value: check.value, limit: check.limit }) : null),
  'QG-RIG-01': (check, t, f) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.bonesMin', { value: f.number(check.value), limit: f.number(check.limit) }) : null),
  'QG-RIG-02': (check, t, f) => (typeof check.value === 'number' && typeof check.limit === 'number' ? t('rail.properties.acceptance.measured.bonesMax', { value: f.number(check.value), limit: f.number(check.limit) }) : null),
  'QG-LOD-01': (check, t, f) => (typeof check.value === 'number' && check.limit !== null ? t('rail.properties.acceptance.measured.lodRatio', { value: f.number(check.value, 2), limit: String(check.limit) }) : null),
  'QG-COL-01': (check, t) => (typeof check.value === 'number' && check.value > 0 ? t('rail.properties.acceptance.measured.colliders', { count: check.value }) : null)
}

function isWaiting(check: AcceptanceCheck): boolean {
  return check.status === 'skipped' && check.waitsFor === 'delivery'
}

/** null = not a row to confirm. Old reports have no `confirmed`, their `manual` rows are open. */
function tickOf(check: AcceptanceCheck): boolean | null {
  if (check.confirmed === true || check.confirmed === false) return check.confirmed
  return check.confirmed === undefined && check.status === 'manual' ? false : null
}

interface CheckRowProps {
  check: AcceptanceCheck
  pending: boolean
  /** Requested tick state while main stores it. */
  ticking: boolean | undefined
  onFix: (check: AcceptanceCheck) => void
  onRemesh: () => void
  onRepair: (() => void) | null
  onTick: (check: AcceptanceCheck, confirmed: boolean) => void
}

function CheckRow({ check, pending, ticking, onFix, onRemesh, onRepair, onTick }: CheckRowProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const waiting = isWaiting(check)
  const stored = tickOf(check)
  const tick = stored === null ? null : (ticking ?? stored)
  const measured = check.detail === null && check.status === 'pass' && tick === null ? (MEASURED[check.id]?.(check, (key, values) => t(key, values ?? {}), f) ?? null) : null
  let note: string | null
  if (check.detail !== null) note = text(check.detail)
  else if (measured !== null) note = measured
  else if (pending) note = t('rail.properties.acceptance.afterPostprocess')
  else if (waiting) note = null
  else if (tick === true) note = t('rail.properties.acceptance.confirmedByYou')
  else if (tick === false) note = t(check.gate === 'C' ? 'rail.properties.acceptance.inUnity' : 'rail.properties.acceptance.manual')
  else note = null
  // no local fix left for the triangle budget, offer the cloud remesh
  const toRemesh = check.id === 'QG-GEO-02' && check.status === 'fail' && check.autoFix === null
  const toRepair = check.id === 'QG-VIS-01' && tick === false && onRepair !== null
  const shownStatus = pending ? 'pending' : waiting ? 'waiting' : tick === true ? 'confirmed' : check.status
  const label = text(check.label)
  return (
    <li className="flex items-start gap-2 py-1 text-sm">
      <span className="flex h-[18px] shrink-0 items-center [&_svg]:size-3.5" title={t(`rail.properties.acceptance.status.${shownStatus}`)}>
        {tick !== null ? (
          <Checkbox
            checked={tick}
            disabled={ticking !== undefined}
            aria-label={t('rail.properties.acceptance.confirm', { label })}
            onCheckedChange={(checked) => onTick(check, checked === true)}
          />
        ) : pending || waiting ? (
          <Hourglass aria-hidden className="text-subtle" />
        ) : (
          STATUS_ICON[check.status]
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn(check.status === 'skipped' ? 'text-subtle' : 'text-fg')}>{label}</span>
        {note !== null && (
          <span className={cn('text-xs', check.status === 'fail' ? 'text-danger' : check.status === 'warn' ? 'text-warning' : 'text-subtle')}>
            {note}
          </span>
        )}
        {check.autoFix !== null && (
          <span className="pt-0.5">
            <Button size="sm" variant="outline" leadingIcon={<Wrench aria-hidden />} className="h-6 max-w-full px-2 text-xs" onClick={() => onFix(check)}>
              <span className="truncate">{text(check.autoFix.label)}</span>
            </Button>
          </span>
        )}
        {toRemesh && (
          <span className="pt-0.5">
            <Button size="sm" variant="outline" leadingIcon={<Waypoints aria-hidden />} className="h-6 max-w-full px-2 text-xs" onClick={onRemesh}>
              <span className="truncate">{t('rail.properties.acceptance.goRemesh')}</span>
            </Button>
          </span>
        )}
        {toRepair && (
          <span className="pt-0.5">
            <Button size="sm" variant="outline" leadingIcon={<Brush aria-hidden />} className="h-6 max-w-full px-2 text-xs" onClick={onRepair}>
              <span className="truncate">{t('rail.properties.acceptance.goRepair')}</span>
            </Button>
          </span>
        )}
      </div>
    </li>
  )
}

/** 质量评级. The platform selector is a what-if. Gate C comes from the receipt of the latest Unity import. */
export function QualitySection({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const tables = usePresetTables()
  const base = usePresetBase(shown, version)
  const [platform, setPlatform] = useState<'own' | PlatformId>('own')
  const [showSkipped, setShowSkipped] = useState(false)
  const advanced = useAdvanced()
  const [expanded, setExpanded] = useState(false)
  const detailed = advanced || expanded

  useEffect(() => setPlatform('own'), [version.id])
  useEffect(() => setExpanded(false), [version.id])

  const whatIf = useMemo<PresetSelection | null>(() => (platform === 'own' ? null : { ...base.selection, platform }), [platform, base.selection])
  const report = useInvoke('preflight:acceptance', { versionId: version.id, selection: whatIf })
  // stats and manifest arrive after the version, grade again
  const measuredKey = `${version.stats !== null}|${version.pipeline !== null}|${version.quality !== null}`
  const lastKey = useRef(measuredKey)
  const retry = report.retry
  useEffect(() => {
    if (lastKey.current === measuredKey) return
    lastKey.current = measuredKey
    retry()
  }, [measuredKey, retry])
  useIpcEvent('engine:delivery', (delivery) => {
    if (delivery.versionId !== version.id) return
    if (delivery.status === 'imported' || delivery.status === 'written' || delivery.status === 'failed' || delivery.status === 'needs_choice' || delivery.status === 'cancelled') retry()
  })

  const [ticking, setTicking] = useState<Partial<Record<AcceptanceRuleId, boolean>>>({})
  useEffect(() => setTicking({}), [version.id])
  const tick = (check: AcceptanceCheck, confirmed: boolean): void => {
    if (ticking[check.id] !== undefined) return
    setTicking((current) => ({ ...current, [check.id]: confirmed }))
    const forget = (): void =>
      setTicking((current) => {
        const { [check.id]: _done, ...rest } = current
        return rest
      })
    invoke('preflight:confirmAcceptance', { versionId: version.id, checkId: check.id, confirmed })
      .then(() => retry())
      .catch((thrown: unknown) => {
        forget()
        presentError(thrown, { title: t('rail.properties.acceptance.confirmFailed'), id: `acceptance-confirm-${version.id}` })
      })
  }
  const answered = report.data
  useEffect(() => {
    if (answered === undefined) return
    setTicking((current) => {
      const left = Object.entries(current).filter(([id, wanted]) => {
        const row = answered.checks.find((check) => check.id === id)
        const stored = row === undefined ? null : tickOf(row)
        return stored !== null && stored !== wanted
      })
      return left.length === Object.keys(current).length ? current : Object.fromEntries(left)
    })
  }, [answered])
  const unread = !report.loading && report.error !== null
  useEffect(() => {
    if (unread) setTicking({})
  }, [unread])

  const name = (row: { zh: string; en: string } | undefined, fallback: string): string => (row === undefined ? fallback : pickText(row, locale))
  const platformName = (id: PlatformId): string => name(tables?.platforms.find((entry) => entry.id === id), id)
  const assetTypeName = (id: AssetTypeId): string => name(tables?.assetTypes.find((entry) => entry.id === id), id)

  const answer = report.data !== undefined && report.data.versionId === version.id ? report.data : undefined
  const asked = (candidate: AcceptanceReport): boolean =>
    platform === 'own' ? candidate.judgedAgainst?.source !== 'what_if' : candidate.judgedAgainst?.source === 'what_if' && candidate.judgedAgainst.platform === platform
  const data = answer !== undefined && asked(answer) ? answer : undefined
  const listed = data ?? answer

  const own = platform === 'own' ? (data ?? version.acceptance) : version.acceptance
  const against = own?.judgedAgainst
  const assumed = against !== null && against !== undefined && (against.source === 'asset_type' || against.source === 'defaults')
  const ownScope = gradeScopeOf(own)
  const canProcess = version.modelFormat === 'glb' && version.kind === 'static'
  const headline: Grade | null = platform === 'own' && data !== undefined ? data.grade : gradeOf(version)
  // The grade ignores Unity's receipt, so failures and warnings of the latest import are shown separately.
  const unityFailed = (own?.checks ?? []).filter((check) => check.gate === 'C' && check.status === 'fail').length
  const unityWarned = (own?.checks ?? []).filter((check) => check.gate === 'C' && check.status === 'warn').length

  const ownPlatform = against?.platform ?? version.preset?.selection.platform ?? null
  const platforms = useMemo<SelectOption<'own' | PlatformId>[]>(() => {
    const row = ownPlatform === null ? undefined : tables?.platforms.find((entry) => entry.id === ownPlatform)
    const ownLabel =
      row === undefined || against === null
        ? t('rail.properties.acceptance.noPreset')
        : t(assumed ? 'rail.properties.acceptance.assumedPreset' : 'rail.properties.acceptance.ownPreset', { platform: pickText(row, locale) })
    return [{ value: 'own', label: ownLabel }, ...(tables?.platforms ?? []).map((entry) => ({ value: entry.id, label: pickText(entry, locale) }))]
  }, [tables, ownPlatform, against, assumed, locale, t])

  const counts = listed !== undefined ? countOf(listed.checks) : null
  const scope = gradeScopeOf(listed)
  const isPending = (check: AcceptanceCheck): boolean => scope === 'unprocessed' && check.status === 'skipped' && check.detail === null && ACCEPTANCE_MANIFEST_RULES.includes(check.id)
  const pendingCount = listed === undefined ? 0 : listed.checks.filter(isPending).length
  const hiddenCount = listed === undefined ? 0 : listed.checks.filter((check) => check.status === 'skipped' && !isWaiting(check)).length
  const unity = listed?.unity

  /** Preset the row was judged with, null = the version's own. */
  const judgedPreset = (): PresetSelection | null => {
    if (whatIf !== null) return whatIf
    const judged = data?.judgedAgainst
    if (judged === null || judged === undefined || (judged.source !== 'asset_type' && judged.source !== 'defaults')) return null
    return { assetType: judged.assetType, platform: judged.platform, style: judged.style, overrides: NO_PRESET_OVERRIDES }
  }
  const fix = (check: AcceptanceCheck): void => {
    if (check.autoFix === null) return
    useWorkspace.getState().seedPostprocess({ versionId: version.id, overrides: check.autoFix.overrides, reason: check.autoFix.label, preset: judgedPreset() })
    shown.setWhere({ module: 'postprocess' })
  }
  const repair =
    version.modelFormat !== 'glb'
      ? null
      : (): void => {
          useTextureMode.getState().setMode('repair')
          shown.setWhere({ module: 'texture' })
        }
  /** Asset types to choose from when the model has no preset. The choice is stored as the asset's type. */
  const purposes = useMemo<SelectOption<AssetTypeId>[]>(() => (tables?.assetTypes ?? []).map((entry) => ({ value: entry.id, label: pickText(entry, locale) })), [tables, locale])
  const [purposeSaving, setPurposeSaving] = useState(false)
  const setPurpose = (assetType: AssetTypeId): void => {
    setPurposeSaving(true)
    useLibraryStore
      .getState()
      .updateAsset(version.assetId, { assetType, category: ASSET_TYPE_CATEGORY[assetType] })
      .then(() => retry())
      .catch((thrown: unknown) => presentError(thrown, { title: t('rail.properties.saveFailed'), id: 'asset-purpose' }))
      .finally(() => setPurposeSaving(false))
  }

  const goPostprocess = (): void => {
    if (whatIf !== null) useWorkspace.getState().seedPostprocess({ versionId: version.id, overrides: {}, reason: null, preset: whatIf })
    shown.setWhere({ module: 'postprocess' })
  }

  return (
    <Section title={t('rail.properties.quality.title')} actions={<GradeBadge grade={headline} scope={ownScope} className="mr-2" />}>
      <div className="flex flex-col gap-3">
        {headline !== null ? (
          <div className="flex items-center gap-2.5 rounded-md border border-line bg-raised px-3 py-2">
            <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md text-xl font-semibold', GRADE_TILE[headline])}>{headline}</span>
            <span className="flex min-w-0 flex-col">
              <span className="text-base font-semibold text-fg">{text(GRADE_LABELS[headline])}</span>
              {ownScope !== null && ownScope !== 'full' && (
                <span className="pt-0.5 text-xs text-muted">
                  {t(ownScope === 'unmeasured' ? 'rail.properties.quality.scope.unmeasured' : canProcess ? 'rail.properties.quality.scope.unprocessed' : 'rail.properties.quality.scope.unprocessable')}
                </span>
              )}
              {unityFailed > 0 && (
                <span className="pt-0.5 text-xs text-danger">
                  {t('rail.properties.acceptance.unity.failed', { count: unityFailed })}
                </span>
              )}
              {unityFailed === 0 && unityWarned > 0 && (
                <span className="pt-0.5 text-xs text-warning">
                  {t('rail.properties.acceptance.unity.warned', { count: unityWarned })}
                </span>
              )}
            </span>
          </div>
        ) : (
          <p className="text-sm text-subtle">{t('grade.none')}</p>
        )}

        {/* the grade does not cover motion, link to 权重整理 (GLB) or to the conversion for an FBX */}
        {detailed && version.flags.rigged && (
          <div className="flex flex-col items-start gap-1.5 rounded-md border border-line px-3 py-2">
            <span className="text-sm font-semibold text-fg">{t('rail.properties.quality.motionCheck.title')}</span>
            <p className="text-xs text-muted">{t(version.modelFormat === 'glb' ? 'rail.properties.quality.motionCheck.glb' : 'rail.properties.quality.motionCheck.other')}</p>
            {version.modelFormat === 'glb' ? (
              <Button
                size="sm"
                variant="outline"
                leadingIcon={<Bone aria-hidden />}
                onClick={() => {
                  useWorkspace.getState().focusWeightFix(version.id)
                  shown.setWhere({ module: 'rig' })
                }}
              >
                {t('rail.properties.quality.motionCheck.openSeams')}
              </Button>
            ) : (
              <Button size="sm" variant="outline" leadingIcon={<Footprints aria-hidden />} onClick={() => shown.setWhere({ module: 'motion' })}>
                {t('rail.properties.quality.motionCheck.openMotion')}
              </Button>
            )}
          </div>
        )}

        {detailed && (
        <div className="flex flex-col gap-1.5 pt-1">
          <h4 className="text-sm font-semibold text-fg">{t('rail.properties.acceptance.title')}</h4>
          {platforms.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm text-muted">{t('rail.properties.acceptance.against')}</span>
              <Select size="sm" aria-label={t('rail.properties.acceptance.against')} className="min-w-0 flex-1" options={platforms} value={platform} onValueChange={setPlatform} />
            </div>
          )}
          {platform === 'own' && assumed && (
            <p className="text-xs text-subtle">
              {t(`rail.properties.acceptance.judged.${against.source}`, { preset: `${assetTypeName(against.assetType)} · ${platformName(against.platform)}` })}
            </p>
          )}
          {platform === 'own' && against === null && (
            <p className="text-xs text-subtle">
              {t('rail.properties.acceptance.judged.none')}
            </p>
          )}
        </div>
        )}

        {report.error !== null && listed === undefined ? (
          <ErrorCallout compact error={report.error} title={t('rail.properties.acceptance.loadFailed')} onRetry={report.retry} />
        ) : listed === undefined || counts === null ? (
          <div className="flex flex-col gap-2" aria-busy>
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : !detailed ? (
          <div className="flex flex-col gap-2">
            {counts.fail + counts.warn > 0 && platform === 'own' && assumed && purposes.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-sm text-muted">{t('rail.properties.acceptance.purpose.label')}</span>
                  <Select
                    size="sm"
                    aria-label={t('rail.properties.acceptance.purpose.label')}
                    className="min-w-0 flex-1"
                    options={purposes}
                    value={against.assetType}
                    disabled={purposeSaving}
                    onValueChange={(assetType) => {
                      if (assetType !== against.assetType) setPurpose(assetType)
                    }}
                  />
                </div>
                <p className="text-xs text-subtle">{t('rail.properties.acceptance.purpose.hint', { platform: platformName(against.platform) })}</p>
              </div>
            )}
            {counts.fail + counts.warn > 0 && (
              <ul className="flex flex-col">
                {listed.checks
                  .filter((check) => check.status === 'fail' || check.status === 'warn')
                  .map((check) => (
                    <CheckRow key={check.id} check={check} pending={false} ticking={ticking[check.id]} onFix={fix} onRemesh={() => shown.setWhere({ module: 'remesh' })} onRepair={repair} onTick={tick} />
                  ))}
              </ul>
            )}
            {pendingCount > 0 && canProcess && (
              <Button size="sm" variant="outline" leadingIcon={<SlidersHorizontal aria-hidden />} className="self-start" onClick={goPostprocess}>
                {t('rail.properties.acceptance.goPostprocess')}
              </Button>
            )}
            <button
              type="button"
              className="cursor-default self-start rounded-xs text-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
              onClick={() => setExpanded(true)}
            >
              {t('rail.properties.acceptance.showAll', { count: listed.checks.length })}
            </button>
          </div>
        ) : (
          <div className={cn('flex flex-col gap-3', data === undefined && 'opacity-60')} aria-busy={data === undefined || undefined}>
            {platform !== 'own' && data !== undefined && (
              <Callout compact tone={data.grade === 'D' ? 'danger' : data.grade === 'C' ? 'warning' : 'success'}>
                <span className="flex flex-col items-start gap-2">
                  <span>{t('rail.properties.acceptance.whatIf', { platform: platformName(platform), grade: data.grade })}</span>
                  {scope === 'unprocessed' && canProcess && (
                    <Button size="sm" variant="outline" leadingIcon={<SlidersHorizontal aria-hidden />} onClick={goPostprocess}>
                      {t('rail.properties.acceptance.goPostprocessFor')}
                    </Button>
                  )}
                </span>
              </Callout>
            )}
            <p className={cn('text-xs tabular-nums', report.loading ? 'text-subtle' : 'text-muted')}>
              {t('rail.properties.acceptance.summary', { pass: counts.pass, warn: counts.warn, fail: counts.fail, manual: counts.manual })}
            </p>
            {GATES.map((gate) => {
              const rows = listed.checks.filter((check) => check.gate === gate)
              const open = rows.filter(isPending)
              const waiting = rows.filter(isWaiting)
              const visible = rows.filter((check) => showSkipped || check.status !== 'skipped' || isWaiting(check))
              const gateCounts = countOf(rows)
              const unityNote = gate !== 'C' || unity === undefined || rows.every((check) => check.status === 'skipped' && !isWaiting(check)) ? null : unity
              return (
                <div key={gate} className="flex flex-col">
                  <h5 className="flex flex-wrap items-center justify-between gap-x-2 border-b border-line pb-1 text-sm text-muted">
                    <span>{text(ACCEPTANCE_GATE_LABELS[gate])}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums">
                      {gateCounts.fail > 0 && <span className="text-danger">{t('rail.properties.acceptance.failCount', { count: gateCounts.fail })}</span>}
                      {gateCounts.warn > 0 && <span className="text-warning">{t('rail.properties.acceptance.warnCount', { count: gateCounts.warn })}</span>}
                      {gateCounts.fail === 0 && gateCounts.warn === 0 && gateCounts.pass > 0 && <span className="text-success">{t('rail.properties.acceptance.passCount', { count: gateCounts.pass })}</span>}
                      {gateCounts.fail === 0 && gateCounts.warn === 0 && gateCounts.pass === 0 && waiting.length > 0 && (
                        <span className="text-subtle">{t(unity?.state === 'importing' ? 'rail.properties.acceptance.afterImport' : 'rail.properties.acceptance.afterDelivery')}</span>
                      )}
                    </span>
                  </h5>
                  {unityNote !== null && (
                    <div className="flex flex-col items-start gap-1.5 pt-2 pb-1">
                      <p className="text-xs text-muted">
                        {unityNote.state === 'not_delivered'
                          ? t('rail.properties.acceptance.unity.notDelivered')
                          : unityNote.state === 'importing'
                            ? t('rail.properties.acceptance.unity.importing', { project: unityNote.projectName ?? '' })
                            : unityNote.state === 'delivered'
                              ? t('rail.properties.acceptance.unity.delivered', { project: unityNote.projectName ?? '' })
                              : t(unityNote.inspected ? 'rail.properties.acceptance.unity.receipt' : 'rail.properties.acceptance.unity.receiptOld', {
                                  project: unityNote.projectName ?? '',
                                  time: unityNote.at !== null ? f.dateTime(unityNote.at) : ''
                                })}
                      </p>
                      {unityNote.state === 'not_delivered' && (
                        <Button size="sm" variant="outline" leadingIcon={<Send aria-hidden />} onClick={() => openSendToUnity([version.id])}>
                          {t('rail.properties.acceptance.sendToUnity')}
                        </Button>
                      )}
                    </div>
                  )}
                  {visible.length === 0 ? (
                    open.length === 0 && <p className="py-2 text-xs text-subtle">{t('rail.properties.acceptance.allSkipped')}</p>
                  ) : (
                    <ul className="flex flex-col pt-1">
                      {visible.map((check) => (
                        <CheckRow
                          key={check.id}
                          check={check}
                          pending={isPending(check)}
                          ticking={ticking[check.id]}
                          onFix={fix}
                          onRemesh={() => shown.setWhere({ module: 'remesh' })}
                          onRepair={repair}
                          onTick={tick}
                        />
                      ))}
                    </ul>
                  )}
                  {open.length > 0 && (
                    <div className="flex flex-col items-start gap-1.5 py-2">
                      <p className="flex items-start gap-2 text-xs text-muted">
                        <span className="flex h-4 shrink-0 items-center">
                          <Hourglass aria-hidden className="size-3.5 text-subtle" />
                        </span>
                        {t(canProcess ? 'rail.properties.acceptance.pending' : 'rail.properties.acceptance.pendingNotProcessable', { count: open.length })}
                      </p>
                      {canProcess && (
                        <Button size="sm" variant="outline" leadingIcon={<SlidersHorizontal aria-hidden />} className="ml-[22px]" onClick={goPostprocess}>
                          {t('rail.properties.acceptance.goPostprocess')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {hiddenCount > 0 && (
              <button
                type="button"
                className="cursor-default self-start rounded-xs text-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
                aria-expanded={showSkipped}
                onClick={() => setShowSkipped(!showSkipped)}
              >
                {showSkipped
                  ? t('rail.properties.acceptance.hideSkipped')
                  : pendingCount > 0
                    ? t('rail.properties.acceptance.showSkippedPending', { count: hiddenCount })
                    : t('rail.properties.acceptance.showSkipped', { count: hiddenCount })}
              </button>
            )}
          </div>
        )}
      </div>
    </Section>
  )
}
