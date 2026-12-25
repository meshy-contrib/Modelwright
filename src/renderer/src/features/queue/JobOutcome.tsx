// Result of a character job by part (model, rig, base motions, delivery), as its steps recorded it.

import { Bone, Download, Footprints } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { Job, JobStep } from '@shared/domain/job'
import { exportAnimatedVersion, infeasibleText, unplayableText } from '@/features/motion/exportAnimated'
import { errorMessage, useLocale, useTranslation } from '@/i18n'
import { useAsyncCallback, useInvoke } from '@/hooks'
import { userFailure } from '@/lib/errors'
import { workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useAssetDetail } from '@/stores'
import { useWorkspace } from '@/features/workspace/store'
import { Button, cn, toast } from '@/ui'
import { cancelledKeepsResults, deliverTextKey, partOf, partTextKey } from './outcomeParts'
import type { OutcomePart } from './outcomeParts'
import { snapshotHint } from './snapshotHint'

const TEMPLATE_KEYS = new Set(['idle', 'walk', 'run', 'jump', 'wave', 'bow'])

const after = (job: Job, step: JobStep | undefined): JobStep | undefined => (step === undefined ? undefined : job.steps[step.index + 1])

/** For settled jobs with a rig or base motions, and for 补全基础动作. */
export function JobOutcome({ job, className }: { job: Job; className?: string }) {
  const { t } = useTranslation('queue')
  const { t: tMotion } = useTranslation('workspace')
  const locale = useLocale()
  const navigate = useNavigate()
  const rig = job.steps.find((s) => s.kind === 'rig')
  const motionsStep = job.steps.find((s) => s.kind === 'motions')
  // the model of a completion comes from its `prepare` step
  const completion = job.request.kind === 'postprocess' && job.request.complete != null
  const generate = job.steps.find((s) => s.kind === 'generate') ?? (completion ? job.steps.find((s) => s.kind === 'prepare') : undefined)
  const bake = job.steps.find((s) => s.kind === 'bake')
  const deliver = job.steps.find((s) => s.kind === 'deliver')
  const saved = motionsStep?.status === 'succeeded' ? (motionsStep.motions ?? null) : null
  const baked = bake?.status === 'succeeded' ? (bake.motions ?? null) : null
  const current = useInvoke('library:motionsSnapshot', baked === null ? null : { versionId: baked.versionId })
  // the baked motions against the current ones of the source (snapshotHint.ts)
  const snapshot = snapshotHint(baked?.sha256, current.data?.sha256, deliver?.status, job.status)
  const detail = useAssetDetail(saved !== null ? job.assetId : null)
  const version = saved === null ? null : (detail.versions.find((v) => v.id === saved.versionId) ?? null)
  const newestId = job.versionIds.at(-1) ?? saved?.versionId ?? null
  const newest = newestId === null ? null : (detail.versions.find((v) => v.id === newestId) ?? null)
  const seamsCheckable = newest !== null && newest.flags.rigged && newest.modelFormat === 'glb'
  const asset = detail.asset

  const exportGlb = useAsyncCallback(
    async () => {
      if (version === null) throw userFailure(t('outcome.noVersion'))
      const exported = await exportAnimatedVersion(version, `${asset?.name ?? version.id}-animated`, { noModel: t('outcome.noVersion'), noClips: t('outcome.noClips'), unplayable: (recipes) => unplayableText(tMotion, recipes), infeasible: (recipes) => infeasibleText(tMotion, recipes) }, null)
      return exported.path === null ? null : exported
    },
    {
      onSuccess: (result) => {
        if (result === null) return
        toast.success(t('outcome.exported', { path: result.path, clips: result.clips.join(' / ') }), { id: `job-export-${job.id}` })
      },
      onError: (error) => presentError(error, { title: t('outcome.exportFailed'), id: `job-export-${job.id}` })
    }
  )

  if ((job.request.kind !== 'generate' && !completion) || (rig === undefined && motionsStep === undefined)) return null

  const model = partOf(job.status, completion ? [generate] : [generate, after(job, generate)])
  const rigged = rig === undefined ? null : partOf(job.status, [rig, after(job, rig)])
  const motions = motionsStep === undefined ? null : partOf(job.status, [motionsStep])
  const delivered = deliver === undefined ? null : partOf(job.status, [bake, deliver].filter((s) => s !== undefined && !(s.kind === 'bake' && s.status === 'skipped')))
  const partText = (part: OutcomePart): string => t(partTextKey(part, job.status))

  const names = (saved?.saved ?? []).map((name) => (TEMPLATE_KEYS.has(name) ? t(`outcome.template.${name}`) : name)).join(' · ')
  const rows: Array<{ key: string; label: string; part: OutcomePart; text: string }> = [{ key: 'model', label: t('outcome.model'), part: model, text: partText(model) }]
  if (rigged !== null) {
    rows.push({
      key: 'rig',
      label: t('outcome.rig'),
      part: rigged,
      text: rigged === 'missing' && rig?.error != null ? t('outcome.rigMissing', { reason: errorMessage(rig.error, locale) }) : partText(rigged)
    })
  }
  if (motions !== null) {
    rows.push({
      key: 'motions',
      label: t('outcome.motions'),
      part: motions,
      text:
        motions === 'done' && saved !== null
          ? saved.keptUser.length > 0 || (saved.keptNative?.length ?? 0) > 0
            ? t(names === '' ? 'outcome.motionsKept' : 'outcome.motionsSavedKept', { names, kept: [...saved.keptUser, ...(saved.keptNative ?? [])].join(' · ') })
            : t('outcome.motionsSaved', { names })
          : motions === 'missing'
            ? t(`outcome.motionsSkipped.${motionsStep?.stage ?? 'no_skeleton'}`, { defaultValue: t('outcome.part.missing') })
            : motions === 'failed'
              ? t('outcome.motionsFailed')
              : partText(motions)
    })
  }
  if (delivered !== null && deliver !== undefined) {
    rows.push({ key: 'deliver', label: t('outcome.deliver'), part: delivered, text: t(deliverTextKey(delivered, job.status, deliver, bake?.status === 'succeeded')) })
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.key} className="flex min-w-0 items-baseline gap-2 text-sm">
            <span className="w-16 shrink-0 text-subtle">{row.label}</span>
            <span className={cn('min-w-0', row.part === 'done' ? 'text-fg' : row.part === 'failed' ? 'text-danger' : row.part === 'missing' ? 'text-warning' : 'text-muted')} data-selectable>
              {row.text}
            </span>
          </li>
        ))}
      </ul>
      {cancelledKeepsResults(job.status, model) && (
        <p className="text-sm text-muted">{t('outcome.cancelledKept')}</p>
      )}
      {snapshot !== null && (
        <p className="text-sm text-warning">{t(snapshot)}</p>
      )}
      {saved !== null && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Footprints aria-hidden />}
            onClick={() => job.assetId !== null && void navigate(workspacePath({ assetId: job.assetId, versionId: saved.versionId, module: 'motion' }))}
          >
            {t('outcome.openMotions')}
          </Button>
          <Button size="sm" variant="secondary" leadingIcon={<Download aria-hidden />} disabled={version === null} loading={exportGlb.loading} onClick={() => void exportGlb.run()}>
            {t('outcome.exportGlb')}
          </Button>
          {seamsCheckable && job.assetId !== null && (
            <Button
              size="sm"
              variant="ghost"
              leadingIcon={<Bone aria-hidden />}
              title={t('outcome.checkSeamsHint')}
              onClick={() => {
                useWorkspace.getState().focusWeightFix(newest.id)
                void navigate(workspacePath({ assetId: job.assetId!, versionId: newest.id, module: 'rig' }))
              }}
            >
              {t('outcome.checkSeams')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
