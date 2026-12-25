// 拆件建模, step four: fits the generated parts onto the base and imports the assembly as a new asset.
import { useEffect, useRef, useState } from 'react'
import { Boxes, FolderOpen, Hand, RefreshCw } from 'lucide-react'
import { useNavigate } from 'react-router'
import { AppFailure, appError } from '@shared/common'
import type { VersionId } from '@shared/common'
import { isJobSettled } from '@shared/domain/job'
import type { PartsPlan } from '@shared/domain/parts'
import type { AssetTypeId } from '@shared/domain/preset'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import type { IsoDateTime } from '@shared/common'
import { workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useJobsStore } from '@/stores/jobs'
import { Button, Callout, Field, toast } from '@/ui'
import { assembleParts, latestAssemblyJob } from '../parts/assemble'
import { assemblableParts, layoutRemoved, layoutStatuses, placementsFromLayout, replayDecision, replayRequest } from '../parts/layout'
import { useAssemblySettlement } from '../parts/useAssemblySettlement'
import { usePartNames } from '../parts/usePartNames'

export interface PartsAssemblyProps {
  plan: PartsPlan
  onPlan: (plan: PartsPlan) => void
  baseVersionId: VersionId
  characterName: string
  assetType: AssetTypeId
}

interface LayoutTargets {
  layoutKey: string
  product: boolean
  base: boolean
}

export function PartsAssembly({ plan, onPlan, baseVersionId, characterName, assetType }: PartsAssemblyProps) {
  const navigate = useNavigate()
  const openBench = async (versionId: VersionId | null): Promise<void> => {
    if (versionId === null) return
    try {
      const { versions } = await invoke('library:versions', { versionIds: [versionId] })
      const found = versions[0]
      if (found === undefined) throw new AppFailure(appError('not_found', 'This version does not exist or was deleted', { messageZh: '该版本不存在或已被删除', messageJa: 'このバージョンは存在しないか、削除されています' }))
      void navigate(workspacePath({ assetId: found.asset.id, versionId: found.version.id === found.asset.currentVersionId ? null : found.version.id, module: 'assemble' }))
    } catch (thrown) {
      presentError(thrown)
    }
  }
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const jobs = useJobsStore((s) => s.jobs)
  const [busy, setBusy] = useState(false)
  const latest = useRef(plan)
  latest.current = plan

  const ready = assemblableParts(plan)
  const names = usePartNames(plan)
  const modelGone = ready.some((part) => names?.get(part.model.versionId!) === null)
  const jobId = latestAssemblyJob(plan)
  const job = jobId !== null ? jobs[jobId] : undefined
  const statuses = layoutStatuses(plan)
  const layout = plan.layout ?? null
  const hasLayout = layout !== null
  const removed = layoutRemoved(plan)
  const pendingImport = plan.pendingLayout?.status === 'importing'
  const labelOf = (id: string): string => {
    const part = plan.parts.find((entry) => entry.spec.id === id)
    return part === undefined ? id : text(part.spec.label)
  }

  useAssemblySettlement(plan)

  const layoutKey = layout === null ? '' : `${layout.assembledVersionId ?? ''}|${layout.baseVersionId}`
  const [targets, setTargets] = useState<LayoutTargets | null>(null)
  useEffect(() => {
    if (layout === null) return
    let alive = true
    const ids = [layout.baseVersionId, ...(layout.assembledVersionId !== null ? [layout.assembledVersionId] : [])]
    void invoke('library:versions', { versionIds: ids })
      .then(({ versions }) => {
        if (!alive) return
        const has = (id: VersionId | null): boolean => id !== null && versions.some((entry) => entry.version.id === id)
        setTargets({ layoutKey, product: has(layout.assembledVersionId), base: has(layout.baseVersionId) })
      })
      .catch(presentError)
    return () => {
      alive = false
    }
    // `layoutKey` stands for `layout`.
  }, [layoutKey])
  const known = targets !== null && targets.layoutKey === layoutKey ? targets : null
  const baseThere = known?.base ?? true
  const decision = replayDecision(plan, baseThere)

  const run = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const { manual, slots } = placementsFromLayout(latest.current)
      // the recorded placements are measured on the layout's base
      const base = layout !== null && baseThere ? layout.baseVersionId : baseVersionId
      const stored = await assembleParts({ plan: latest.current, baseVersionId: base, characterName, assetType, manual, slots })
      onPlan(stored)
      toast.success(t('parts.assembly.submitted'))
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(false)
    }
  }

  const regenerate = async (): Promise<void> => {
    const current = latest.current.layout ?? null
    if (busy || current === null) return
    setBusy(true)
    try {
      const request = replayRequest(current)
      const stored = await assembleParts({ plan: latest.current, baseVersionId: current.baseVersionId, characterName, assetType, manual: request.manual, expect: request.expect, expectBase: request.expectBase, replay: current })
      onPlan(stored)
      toast.success(t('parts.assembly.replay.submitted'))
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(false)
    }
  }

  const changes =
    decision.kind !== 'changed'
      ? ''
      : f.clauses(
          [
            decision.added.length > 0 ? t('parts.assembly.replay.added', { parts: f.list(decision.added.map(labelOf)) }) : null,
            decision.removed.length > 0 ? t('parts.assembly.replay.removed', { parts: f.list(decision.removed.map(labelOf)) }) : null,
            decision.replaced.length > 0 ? t('parts.assembly.replay.replaced', { parts: f.list(decision.replaced.map(labelOf)) }) : null,
            decision.dependent.length > 0 ? t('parts.assembly.replay.dependent', { parts: f.list(decision.dependent.map(labelOf)) }) : null,
            decision.baseChanged ? t('parts.assembly.replay.baseChanged') : null
          ].filter((entry): entry is string => entry !== null)
        )
  const exact = decision.kind === 'exact'
  const latestConfirmed = layout !== null && layout.assembledVersionId === plan.assembledVersionId
  const productThere = known?.product ?? false
  const confirmedAt = layout === null ? '' : f.dateTime(layout.confirmedAt as IsoDateTime)

  return (
    <Field label={t('parts.assembly.label')} hint={t('parts.assembly.hint')}>
      <div className="flex flex-col gap-2">
        {ready.length === 0 && <span className="text-xs text-muted">{t('parts.assembly.none')}</span>}
        {exact && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted">{t('parts.assembly.replay.exact', { at: confirmedAt })}</span>
            {known !== null && !productThere && (
              <span className="text-xs text-warning">
                {t('parts.assembly.replay.missingProduct')}
              </span>
            )}
            <div className="flex flex-wrap gap-2">
              {productThere && layout !== null && (
                <Button size="sm" variant="primary" leadingIcon={<FolderOpen aria-hidden />} onClick={() => void openBench(layout.assembledVersionId)}>
                  {t('parts.assembly.replay.open')}
                </Button>
              )}
              <Button size="sm" variant={productThere ? 'secondary' : 'primary'} leadingIcon={<RefreshCw aria-hidden />} disabled={modelGone || busy || pendingImport} loading={busy} onClick={() => void regenerate()}>
                {t('parts.assembly.replay.regenerate')}
              </Button>
            </div>
          </div>
        )}
        {!exact && (
          <div>
            <Button size="sm" variant="primary" leadingIcon={<Boxes aria-hidden />} disabled={ready.length === 0 || modelGone || busy || pendingImport} loading={busy} onClick={() => void run()}>
              {t(hasLayout ? 'parts.assembly.buttonLayout' : 'parts.assembly.button', { count: ready.length })}
            </Button>
          </div>
        )}
        {decision.kind === 'changed' && changes !== '' && (
          <span className="text-xs text-warning">
            {t('parts.assembly.replay.changed', { at: confirmedAt, changes })}
          </span>
        )}
        {pendingImport && (
          <span className="text-xs text-subtle">
            {t('assemble.pending.busy')}
          </span>
        )}
        {hasLayout && (
          <ul className="flex flex-col gap-0.5 text-xs">
            {ready.map((part) => {
              const status = statuses[part.spec.id] ?? 'new'
              return (
                <li key={part.spec.id} className={status === 'kept' ? 'text-muted' : 'text-warning'}>
                  {t('parts.assembly.layoutLine', { part: text(part.spec.label), status: t(`parts.assembly.layoutStatus.${status}`) })}
                </li>
              )
            })}
            {removed.map((id) => (
              <li key={id} className="text-warning">
                {t('parts.assembly.layoutLine', { part: labelOf(id), status: t('parts.assembly.layoutStatus.removed') })}
              </li>
            ))}
          </ul>
        )}
        {job !== undefined && !isJobSettled(job.status) && <span className="text-xs text-subtle">{t('parts.assembly.importing', { percent: f.number(Math.round(job.progress ?? 0)) })}</span>}
        {plan.assembledVersionId !== null && !(latestConfirmed && decision.kind === 'changed') && (
          <Callout tone="success" compact>
            {t(latestConfirmed ? 'parts.assembly.importedConfirmed' : 'parts.assembly.imported')}
          </Callout>
        )}
        {plan.assembledVersionId !== null && layout !== null && layout.assembledVersionId !== null && layout.assembledVersionId !== plan.assembledVersionId && (
          <span className="text-xs text-warning">
            {t('parts.assembly.latestUnconfirmed')}
          </span>
        )}
        {plan.assembledVersionId !== null && (
          <Button size="sm" variant="secondary" leadingIcon={<Hand aria-hidden />} onClick={() => void openBench(plan.assembledVersionId)}>
            {t('assemble.pointer.adjust')}
          </Button>
        )}
      </div>
    </Field>
  )
}
