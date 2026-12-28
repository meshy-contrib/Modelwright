// 拆件建模, step three: generates each enabled part and checks its mesh (G1–G7).
import { useEffect, useRef, useState } from 'react'
import { Archive, Check, Library, Play, RefreshCw, RotateCcw, X } from 'lucide-react'
import { AppFailure, appError } from '@shared/common'
import type { AssetId, VersionId } from '@shared/common'
import { PARTS_LIST_PRICES } from '@shared/data/parts'
import { isJobSettled } from '@shared/domain/job'
import type { CheckResult, PartEntry, PartMould, PartsPlan } from '@shared/domain/parts'
import { worstLevel } from '@shared/domain/parts'
import type { PreflightAcks } from '@shared/domain/preflight'
import type { CostEstimate, Model3dProviderId } from '@shared/domain/provider'
import type { PartNodeReport } from '@shared/mesh/partsReport'
import { blockingChecks } from '@/features/flows'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { isErrorKind } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { useSetting } from '@/stores'
import { useJobsStore } from '@/stores/jobs'
import { Badge, Button, Callout, Field, Input, SegmentedControl, Switch, toast } from '@/ui'
import type { BadgeTone } from '@/ui'
import { generatePart, partModelAfterJob, partModelLost, partModelRechecked, regenerationKept, requestedFaces, summariseReport } from '../parts/generate'
import { defaultLicense, saveAsMould, tagPartAsset } from '../parts/mould'
import { applierOf } from '../parts/planWrites'
import { jobOf } from '../parts/settle'
import { usePartNames } from '../parts/usePartNames'
import { PartModelPicker } from './PartModelPicker'

const STATUS_TONE: Record<PartEntry['model']['status'], BadgeTone> = { pending: 'neutral', generating: 'info', checking: 'info', ready: 'success', failed: 'danger' }
const LEVEL_TONE: Record<CheckResult['level'], BadgeTone> = { pass: 'success', warn: 'warning', fail: 'danger' }

export interface PartsModelsProps {
  plan: PartsPlan
  onPlan: (plan: PartsPlan) => void
  provider: Model3dProviderId
  /** Triangle limit from the preset, null while it resolves. */
  ceiling: number | null
  characterName: string
}

export function PartsModels({ plan, onPlan, provider, ceiling, characterName }: PartsModelsProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const settings = useSetting((s) => s)
  const jobs = useJobsStore((s) => s.jobs)
  const jobsReady = useJobsStore((s) => s.status === 'ready')

  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ partId: string; cost: CostEstimate | null; rights: boolean } | null>(null)
  const [rightsOk, setRightsOk] = useState(false)
  const [picking, setPicking] = useState<string | null>(null)
  const processed = useRef(new Set<string>())
  const retries = useRef(new Map<string, number>())
  const latest = useRef(plan)
  latest.current = plan

  const apply = applierOf(plan, (stored) => {
    latest.current = stored
    onPlan(stored)
  })

  const run = async (part: PartEntry, acks: PreflightAcks | null): Promise<void> => {
    if (ceiling === null || busy !== null) return
    setBusy(part.spec.id)
    try {
      const outcome = await generatePart({ plan: latest.current, part, settings, provider, ceiling, characterName, acks, apply })
      if (outcome === null) return
      if (outcome.status === 'needs_confirmation') {
        setConfirm({ partId: part.spec.id, cost: outcome.cost, rights: outcome.rights })
        setRightsOk(false)
      } else if (outcome.status === 'blocked') {
        const reasons = blockingChecks(outcome.report).map((check) => text(check.detail ?? check.label))
        toast.error(t('parts.models.blocked', { count: reasons.length }), { description: reasons.join(' '), duration: 8000 })
      } else {
        setConfirm(null)
        setRightsOk(false)
        toast.success(t('parts.models.submitted', { part: text(part.spec.label) }))
      }
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(null)
    }
  }

  // for G4, height / width of the figure in the front view
  const sheetAspectOf = async (part: PartEntry): Promise<number | null> => {
    const frontId = part.sheets.geometry.views?.front
    if (frontId === undefined) return null
    const box = (await invoke('images:get', { ids: [frontId] })).images[0]?.prep?.sourceBBox ?? null
    return box !== null && box.w > 0 ? box.h / box.w : null
  }

  /** null = no mesh, no GLB, or the mesh worker cannot start. */
  const reportOf = async (versionId: VersionId): Promise<PartNodeReport | null> => {
    try {
      return summariseReport((await invoke('library:partGeometry', { versionId })).nodes)
    } catch (thrown) {
      if (!isErrorKind(thrown, 'unsupported')) throw thrown
      presentError(thrown)
      return null
    }
  }

  const recheck = async (part: PartEntry): Promise<void> => {
    if (busy !== null || ceiling === null || part.model.versionId === null) return
    setBusy(part.spec.id)
    try {
      const report = summariseReport((await invoke('library:partGeometry', { versionId: part.model.versionId })).nodes)
      if (report === null) throw new AppFailure(appError('validation', 'This part has no mesh to measure.', { messageZh: '此部件没有可测量的网格。', messageJa: 'このパーツには測定できるメッシュがありません。' }))
      const job = part.model.jobId !== null ? jobs[part.model.jobId] : undefined
      const requested = job === undefined ? null : requestedFaces(job)
      const aspect = await sheetAspectOf(part)
      await apply((newest) => (newest.parts.find((entry) => entry.spec.id === part.spec.id)?.model.versionId !== part.model.versionId ? newest : partModelRechecked(newest, part.spec.id, report, requested, ceiling, aspect)))
      toast.success(t('parts.models.rechecked'))
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (ceiling === null) return
    for (const part of plan.parts) {
      const jobId = part.model.jobId
      if (part.model.status !== 'generating' || jobId === null) continue
      const known = jobs[jobId]
      if (processed.current.has(jobId) || (known === undefined ? !jobsReady : !isJobSettled(known.status))) continue
      processed.current.add(jobId)
      void (async () => {
        try {
          const job = known ?? (await jobOf(jobId))
          if (job === null) {
            await apply((newest) => partModelLost(newest, part.spec.id, jobId))
            return
          }
          if (!isJobSettled(job.status)) {
            processed.current.delete(jobId)
            return
          }
          const versionId = job.versionIds[job.versionIds.length - 1]
          const report = job.status === 'succeeded' && versionId !== undefined ? await reportOf(versionId) : null
          const sheetAspect = report === null ? null : await sheetAspectOf(part)
          await apply((newest) => partModelAfterJob(newest, part.spec.id, job, report, ceiling, sheetAspect))
          if (job.status === 'succeeded' && job.assetId !== null) await tagPartAsset(latest.current, part.spec, job.assetId)
        } catch (thrown) {
          presentError(thrown)
          // the finished model was deleted
          if (isErrorKind(thrown, 'not_found')) await apply((newest) => partModelLost(newest, part.spec.id, jobId)).catch(presentError)
          else {
            // a read that failed once is tried again with the next change, three times in all
            const tries = (retries.current.get(jobId) ?? 0) + 1
            retries.current.set(jobId, tries)
            if (tries < 3) processed.current.delete(jobId)
          }
        }
      })()
    }
    // `apply`, `reportOf` and `sheetAspectOf` are rebuilt every render.
  }, [plan, jobs, jobsReady, ceiling])

  const mould = async (part: PartEntry, assetId: AssetId, tier: PartMould['tier'], license: string): Promise<void> => {
    if (busy !== null) return
    setBusy(part.spec.id)
    try {
      await saveAsMould({ part, assetId, tier, license, apply })
      toast.success(t('parts.models.mould.savedToast'))
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(null)
    }
  }

  const enabled = plan.parts.filter((part) => part.enabled)
  const names = usePartNames(plan)
  if (enabled.length === 0) return null

  return (
    <Field label={t('parts.models.label')} hint={t('parts.models.hint')}>
      <div className="flex flex-col gap-2">
        {ceiling === null && (
          <Callout tone="warning" compact>
            {t('parts.models.noCeiling')}
          </Callout>
        )}
        {enabled.map((part) => {
          const model = part.model
          const ready = part.sheets.geometry.status === 'approved' && (part.sheets.geometry.views !== null && Object.keys(part.sheets.geometry.views).length > 0)
          const textured = part.sheets.texture.status === 'approved' && part.sheets.texture.views?.front !== undefined
          const price = PARTS_LIST_PRICES.model + (textured ? PARTS_LIST_PRICES.texture : 0)
          const job = model.jobId !== null ? jobs[model.jobId] : undefined
          const asking = confirm?.partId === part.spec.id
          const { assetId, geometry } = model
          const modelName = model.status === 'ready' && model.versionId !== null ? names?.get(model.versionId) : undefined
          const gone = modelName === null
          return (
            <div key={part.spec.id} className="flex flex-col gap-1.5 rounded-md border border-line p-2.5">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm text-fg" title={text(part.spec.label)}>
                  {text(part.spec.label)}
                </span>
                <Badge size="sm" tone={STATUS_TONE[model.status]}>
                  {t(`parts.models.status.${model.status}`)}
                </Badge>
                {model.status === 'generating' && job !== undefined && job.progress !== null && <span className="text-xs text-subtle">{t('parts.models.running', { percent: f.number(Math.round(job.progress)) })}</span>}
              </div>
              {typeof modelName === 'string' && (
                <span className="truncate text-xs text-muted" title={modelName}>
                  {modelName}
                </span>
              )}
              {gone && <span className="text-xs text-danger">{t('parts.models.gone')}</span>}
              {model.status === 'ready' && !gone && regenerationKept(plan, part.spec.id) && (
                <span className="text-xs text-muted">
                  {t('parts.models.kept')}
                </span>
              )}
              {!ready && model.status !== 'ready' && <span className="text-xs text-muted">{t('parts.models.needsSheet')}</span>}
              {geometry !== null && (
                <>
                  <span className="text-xs text-muted">
                    {t('parts.models.report', {
                      triangles: f.number(geometry.triangles),
                      open: f.number(geometry.openEdges),
                      shells: f.number(geometry.shells)
                    })}
                  </span>
                  <ul className="flex flex-col gap-0.5">
                    {[...geometry.checks]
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
                </>
              )}
              {asking && (
                <Callout tone="warning" compact>
                  <div className="flex flex-col gap-2">
                    <span>{confirm.cost !== null ? t('parts.models.confirm.cost', { cost: f.costEstimate(confirm.cost) }) : t('parts.models.confirm.plain')}</span>
                    {confirm.rights && (
                      <Field layout="inline" label={t('parts.models.confirm.rights')}>
                        <Switch size="sm" checked={rightsOk} onCheckedChange={setRightsOk} />
                      </Field>
                    )}
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="primary" leadingIcon={<Check aria-hidden />} disabled={busy !== null || (confirm.rights && !rightsOk)} onClick={() => void run(part, { costAmount: confirm.cost?.max ?? 0, contentRights: true })}>
                        {t('parts.models.confirm.go')}
                      </Button>
                      <Button size="sm" variant="ghost" leadingIcon={<X aria-hidden />} onClick={() => setConfirm(null)}>
                        {t('parts.models.confirm.cancel')}
                      </Button>
                    </div>
                  </div>
                </Callout>
              )}
              {model.status === 'ready' &&
                !gone &&
                assetId !== null &&
                (geometry !== null && worstLevel(geometry.checks) === 'fail' ? (
                  <span className="text-xs text-muted">
                    {t('parts.models.mould.blocked')}
                  </span>
                ) : (
                  <MouldRow part={part} busy={busy !== null} onSave={(tier, license) => void mould(part, assetId, tier, license)} />
                ))}
              {!asking && model.status !== 'generating' && model.status !== 'checking' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {model.status === 'ready' && !gone && model.versionId !== null && (
                    <Button size="sm" variant="ghost" leadingIcon={<RefreshCw aria-hidden />} disabled={busy !== null || ceiling === null} onClick={() => void recheck(part)}>
                      {t('parts.models.recheck')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={model.status === 'pending' ? 'primary' : 'ghost'}
                    leadingIcon={model.status === 'pending' ? <Play aria-hidden /> : <RotateCcw aria-hidden />}
                    disabled={!ready || busy !== null || ceiling === null}
                    loading={busy === part.spec.id}
                    onClick={() => void run(part, null)}
                  >
                    {t(model.status === 'pending' ? 'parts.models.generate' : 'parts.models.regenerate')}
                    {provider === 'tripo' ? ` · ≈ ${f.credits(price)}` : ''}
                  </Button>
                  <Button size="sm" variant="ghost" leadingIcon={<Library aria-hidden />} disabled={busy !== null} onClick={() => setPicking(picking === part.spec.id ? null : part.spec.id)}>
                    {t('parts.models.library.open')}
                  </Button>
                </div>
              )}
              {picking === part.spec.id && <PartModelPicker plan={latest.current} part={part} apply={apply} onClose={() => setPicking(null)} />}
            </div>
          )
        })}
      </div>
    </Field>
  )
}

function MouldRow({ part, busy, onSave }: { part: PartEntry; busy: boolean; onSave: (tier: PartMould['tier'], license: string) => void }) {
  const { t } = useTranslation('workspace')
  const [tier, setTier] = useState<PartMould['tier']>('derived')
  const [license, setLicense] = useState(defaultLicense('derived'))
  const saved = part.model.mould ?? null
  if (saved !== null) {
    return (
      <span className="text-xs text-muted">
        {t('parts.models.mould.saved', { tier: t(`parts.models.mould.tier.${saved.tier}`), license: saved.license })}
      </span>
    )
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-raised/70 p-2">
      <span className="text-xs text-muted">{t('parts.models.mould.hint')}</span>
      <SegmentedControl
        size="sm"
        value={tier}
        onValueChange={(next) => {
          setTier(next)
          setLicense(defaultLicense(next))
        }}
        options={(['derived', 'original'] as const).map((id) => ({ value: id, label: t(`parts.models.mould.tier.${id}`) }))}
        className="self-start"
      />
      <span className="text-xs text-subtle">{t(`parts.models.mould.tierHint.${tier}`)}</span>
      <div className="flex items-center gap-1.5">
        <Input size="sm" value={license} placeholder={t('parts.models.mould.license')} onChange={(event) => setLicense(event.target.value)} className="min-w-0 flex-1" />
        <Button size="sm" variant="ghost" leadingIcon={<Archive aria-hidden />} disabled={busy || license.trim().length === 0} onClick={() => onSave(tier, license)}>
          {t('parts.models.mould.save')}
        </Button>
      </div>
    </div>
  )
}
