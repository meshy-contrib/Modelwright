// 头发与头的配合: measures visible face and scalp around the head (@shared/parts/coverCheck.ts).
import { useEffect, useState } from 'react'
import { ScanEye } from 'lucide-react'
import type { FaceRegion, PartsPlan } from '@shared/domain/parts'
import { DEFAULT_FACE_REGION, faceRegionProblem } from '@shared/parts/coverCheck'
import type { CoverMetrics } from '@shared/parts/coverCheck'
import { useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { Badge, Button, Field } from '@/ui'
import type { BadgeTone } from '@/ui'
import type { CoverCheckResult, PartNodeTransform, Viewer } from '@/viewer'
import { updatePlan } from '../parts/planWrites'

const SHOWN_VIEWS = ['front', 'left', 'back', 'top'] as const
const TONE: Record<CoverCheckResult['verdict'], BadgeTone> = { pass: 'success', warn: 'warning', fail: 'danger', unknown: 'neutral' }
const REGION_FIELDS = ['bottom', 'top', 'halfWidth'] as const
const INPUT = 'w-full rounded border border-line bg-transparent px-1 py-0.5 text-xs text-fg'

const percent = (share: number): number => Math.round(share * 1000) / 10

export function CoverCheckPanel({ viewer, plan, onPlan, rows, head, hair, headVersionId }: { viewer: Viewer | null; plan: PartsPlan; onPlan: (plan: PartsPlan) => void; rows: readonly PartNodeTransform[]; head: string; hair: string; headVersionId: string | null }) {
  const { t } = useTranslation('workspace')
  const region: FaceRegion = plan.faceRegion ?? DEFAULT_FACE_REGION
  const [result, setResult] = useState<CoverCheckResult | null>(null)
  const [measuredOn, setMeasuredOn] = useState<readonly PartNodeTransform[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [regionError, setRegionError] = useState<'order' | 'width' | null>(null)
  const stale = result !== null && measuredOn !== rows
  const otherHead = plan.faceRegion != null && plan.faceRegion.headVersionId != null && headVersionId !== null && plan.faceRegion.headVersionId !== headVersionId

  useEffect(() => setResult(null), [region.bottom, region.top, region.halfWidth])

  const check = (): void => {
    if (viewer === null || busy || faceRegionProblem(region) !== null) return
    setBusy(true)
    // let the loading state paint before the renders block the thread
    requestAnimationFrame(() => {
      try {
        setResult(viewer.checkPartCover(head, [hair], region))
        setMeasuredOn(rows)
      } catch (thrown) {
        presentError(thrown)
      } finally {
        setBusy(false)
      }
    })
  }

  const setRegion = (field: (typeof REGION_FIELDS)[number], value: number): void => {
    if (!Number.isFinite(value)) return
    if (Math.round(region[field] * 100) === value) {
      setRegionError(null)
      return
    }
    const next: FaceRegion = { ...region, [field]: Math.max(0, Math.min(field === 'halfWidth' ? 50 : 100, value)) / 100, headVersionId: (headVersionId as FaceRegion['headVersionId']) ?? null }
    const problem = faceRegionProblem(next)
    setRegionError(problem)
    if (problem !== null) return
    void updatePlan(plan.assetId, plan.id, (latest) => ({ ...latest, faceRegion: next }))
      .then((stored) => {
        if (stored !== null) onPlan(stored)
      })
      .catch(presentError)
  }

  const numbers = ({ faceVisible, scalpShown }: CoverMetrics): string | null => (faceVisible === null || scalpShown === null ? null : t('assemble.cover.numbers', { face: percent(faceVisible), scalp: percent(scalpShown) }))
  const overall = result === null ? null : numbers(result.overall)

  return (
    <Field label={t('assemble.cover.title')} hint={t('assemble.cover.hint')}>
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-1 text-xs text-muted">
          {REGION_FIELDS.map((field) => (
            <label key={field} className="flex flex-col gap-0.5">
              {t(`assemble.cover.region.${field}`)}
              <input
                key={`${field}-${region[field]}`}
                type="number"
                step="1"
                className={INPUT}
                defaultValue={Math.round(region[field] * 100)}
                onBlur={(event) => {
                  if (event.target.value === '') event.target.value = String(Math.round(region[field] * 100))
                  setRegion(field, Number(event.target.value))
                }}
              />
            </label>
          ))}
        </div>
        {regionError !== null && (
          <span className="text-xs text-danger">
            {t(`assemble.cover.regionError.${regionError}`)}
          </span>
        )}
        <span className="text-xs text-subtle">{plan.faceRegion == null ? t('assemble.cover.regionDefault') : t('assemble.cover.regionSaved')}</span>
        {otherHead && (
          <span className="text-xs text-warning">
            {t('assemble.cover.regionOtherHead')}
          </span>
        )}
        <div>
          <Button size="sm" variant="secondary" leadingIcon={<ScanEye aria-hidden />} loading={busy} disabled={viewer === null || regionError !== null} onClick={check}>
            {t('assemble.cover.run')}
          </Button>
        </div>
        {result !== null && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Badge size="sm" tone={TONE[result.verdict]}>
                {t(`assemble.cover.verdict.${result.verdict}`)}
              </Badge>
              <span className="text-xs text-fg">{result.verdict === 'unknown' ? t('assemble.cover.unknown') : numbers(result.metrics)}</span>
            </div>
            {result.transparent.length > 0 && <span className="text-xs text-warning">{t('assemble.cover.transparent')}</span>}
            {overall !== null && <span className="text-xs text-subtle">{t('assemble.cover.overall', { numbers: overall })}</span>}
            {stale && <span className="text-xs text-warning">{t('assemble.cover.stale')}</span>}
            <div className="grid grid-cols-4 gap-1">
              {SHOWN_VIEWS.map((id) => {
                const view = result.views.find((entry) => entry.id === id)
                if (view === undefined) return null
                return (
                  <figure key={id} className="flex flex-col items-center gap-0.5">
                    <img src={view.image} alt={t(`assemble.cover.view.${id}`)} className="w-full rounded border border-line" />
                    <figcaption className="text-[10px] text-subtle">{t(`assemble.cover.view.${id}`)}</figcaption>
                  </figure>
                )
              })}
            </div>
            <span className="text-xs text-subtle">{t('assemble.cover.legend')}</span>
          </div>
        )}
      </div>
    </Field>
  )
}
