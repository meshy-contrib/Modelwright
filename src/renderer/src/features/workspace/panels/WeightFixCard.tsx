// 权重整理: weight fixes for a rigged GLB, proposed per part role from the parts plan.
// 接缝权重统一: one weight set for seams that open in motion (workers/mesh/seams.ts).
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Anchor } from 'lucide-react'
import { sameText } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import { SEAM_GAP_MM, SEAM_GAP_MM_MAX, SEAM_GAP_MM_MIN } from '@shared/mesh/seams'
import type { SeamFixOutcome } from '@shared/mesh/seams'
import { weightFixRequestWithSeams } from '@shared/mesh/skirtFix'
import type { WeightFixRequest } from '@shared/mesh/skirtFix'
import type { MotionsFile } from '@shared/motion/recipe'
import { ErrorCallout } from '@/features/common'
import { announceJobCreated } from '@/features/queue'
import { useAsyncCallback, useInvoke } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { Button, Callout, Checkbox, Field, NumberField, Select, Skeleton, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import { useWorkspace } from '../store'

/** `weightFixFocus` scrolls the card into view and highlights it once. */
export function WeightFixCard({ version }: { version: AssetVersion }) {
  const focus = useWorkspace((state) => state.weightFixFocus)
  const ref = useRef<HTMLDivElement>(null)
  const [lit, setLit] = useState(false)
  useEffect(() => {
    if (focus !== version.id || ref.current === null) return
    ref.current.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    setLit(true)
    useWorkspace.getState().focusWeightFix(null)
  }, [focus, version.id])
  useEffect(() => {
    if (!lit) return
    const timer = setTimeout(() => setLit(false), 2400)
    return () => clearTimeout(timer)
  }, [lit])
  return (
    <div ref={ref} className={cn('rounded-md transition-shadow duration-500', lit && 'ring-2 ring-accent/60 ring-offset-4 ring-offset-panel')}>
      <WeightFixBody key={version.id} version={version} />
    </div>
  )
}

function WeightFixBody({ version }: { version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const trackJob = useWorkspace((state) => state.trackJob)
  const versionId = version.id
  const proposalAsked = useInvoke('library:weightFixProposal', { versionId })
  const motionsAsked = useInvoke('library:motions', { versionId })
  // undefined = not loaded yet
  const proposal = proposalAsked.data
  const motions = motionsAsked.data
  const [draft, setDraft] = useState<WeightFixRequest | null>(null)
  // unset = default, ticked when nothing else applies
  const [seamsDraft, setSeamsDraft] = useState<{ on: boolean; gapMm: number } | null>(null)
  const proposed = proposal?.request ?? null
  const partsRequest = proposed === null ? null : (draft ?? proposed)
  const seamsOn = seamsDraft !== null ? seamsDraft.on : proposed === null
  const seamGapMm = seamsDraft?.gapMm ?? SEAM_GAP_MM
  const request = weightFixRequestWithSeams(partsRequest, seamsOn ? seamGapMm : null)

  const run = useAsyncCallback(
    async (weightFix: WeightFixRequest, motions: MotionsFile | null) => {
      const { job } = await invoke('jobs:create', {
        request: {
          kind: 'postprocess',
          versionId,
          stage: { preset: version.preset?.selection ?? null, overrides: { ...NO_POSTPROCESS_OVERRIDES, weightFix, motions } },
          deliver: null
        }
      })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        trackJob(job.id)
      },
      onError: (error) => presentError(error, { title: t('rig.weightFix.failed'), id: 'weight-fix' })
    }
  )

  if (proposalAsked.error !== null) return <ErrorCallout compact error={proposalAsked.error} title={t('rig.weightFix.readFailed')} onRetry={proposalAsked.retry} />
  if (motionsAsked.error !== null) return <ErrorCallout compact error={motionsAsked.error} title={t('rig.weightFix.readFailed')} onRetry={motionsAsked.retry} />
  if (proposal === undefined || motions === undefined) return <Skeleton className="h-16" />
  const already = version.pipeline?.weightFix ?? null
  const mmText = (value: number): string => f.number(value >= 10 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100)

  const seamsResult = (outcome: SeamFixOutcome): ReactNode => (
    <Callout compact tone={outcome.confirmed > outcome.repaired ? 'warning' : 'success'}>
      {outcome.confirmed === 0 ? (
        t('rig.weightFix.seams.clean', { detected: f.number(outcome.detected), gap: f.number(outcome.gapMm) })
      ) : (
        <span className="flex flex-col gap-1">
          <span>{t('rig.weightFix.seams.done', { detected: f.number(outcome.detected), confirmed: f.number(outcome.confirmed), repaired: f.number(outcome.repaired), gap: f.number(outcome.gapMm) })}</span>
          <span>{t('rig.weightFix.seams.gap', { before: mmText(outcome.before.maxGapMm), after: mmText(outcome.after.repairedMaxGapMm) })}</span>
          {outcome.bones.length > 0 && <span className="text-subtle">{t('rig.weightFix.seams.bones', { bones: outcome.bones.slice(0, 8).join(' / ') + (outcome.bones.length > 8 ? ' …' : '') })}</span>}
          {outcome.confirmed > outcome.repaired && <span className="text-subtle">{t('rig.weightFix.seams.left', { count: outcome.confirmed - outcome.repaired })}</span>}
        </span>
      )}
    </Callout>
  )
  const seamsBox = (
    <div className="flex flex-col gap-1.5">
      <Checkbox
        checked={seamsOn}
        onCheckedChange={(checked) => setSeamsDraft({ on: checked === true, gapMm: seamGapMm })}
        label={t('rig.weightFix.seams.label')}
        description={t('rig.weightFix.seams.description', { gap: f.number(seamGapMm) })}
      />
      {seamsOn && (
        <Field label={t('rig.weightFix.seams.gapField')}>
          <NumberField
            value={seamGapMm}
            step={0.05}
            min={SEAM_GAP_MM_MIN}
            max={SEAM_GAP_MM_MAX}
            onValueChange={(gapMm) => gapMm !== null && setSeamsDraft({ on: true, gapMm })}
          />
        </Field>
      )}
    </div>
  )

  if (proposal === null) {
    return (
      <Field label={t('rig.weightFix.label')}>
        <div className="flex flex-col gap-2">
          {already?.seams !== undefined && seamsResult(already.seams)}
          {seamsBox}
          <Button variant="secondary" size="sm" loading={run.loading} disabled={request === null} onClick={request === null ? undefined : () => void run.run(request, motions)}>
            {t('rig.weightFix.seams.run')}
          </Button>
        </div>
      </Field>
    )
  }

  const matched = proposal.parts.filter((p) => p.node !== null)
  const unmatched = proposal.parts.filter((p) => p.node === null)
  const patchSkirt = (patch: Partial<NonNullable<WeightFixRequest['skirt']>>): void => {
    if (partsRequest === null || partsRequest.skirt === null) return
    setDraft({ ...partsRequest, skirt: { ...partsRequest.skirt, ...patch } })
  }
  const anchorOptions: SelectOption[] = ['Pelvis', 'Hip', 'Hips', 'Spine01', 'Head'].map((name) => ({ value: name, label: name }))

  return (
    <Field label={t('rig.weightFix.label')} hint={t('rig.weightFix.hint')}>
      <div className="flex flex-col gap-2">
        {already !== null && (already.anchors.length > 0 || already.skirt !== null || already.seams === undefined) && (
          <Callout compact tone="success">
            {t('rig.weightFix.done', { anchors: already.anchors.length, skirt: already.skirt === null ? 0 : already.skirt.toHelpers })}
          </Callout>
        )}
        {already?.seams !== undefined && seamsResult(already.seams)}
        <ul className="flex flex-col gap-1 text-xs">
          {proposal.parts.map((part) => (
            <li key={part.partId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-fg">{text(part.label)}</span>
              <span className="truncate text-subtle" title={part.node ?? undefined}>
                {part.node !== null ? part.node.slice(0, 22) : t('rig.weightFix.unmatched')}
              </span>
            </li>
          ))}
        </ul>
        {proposal.unclaimed.length > 0 && (
          <p className="text-xs text-muted">
            {t('rig.weightFix.unclaimed', { nodes: proposal.unclaimed.join(', ') })}
          </p>
        )}
        {partsRequest === null ? (
          <p className="text-xs text-muted">
            {t('rig.weightFix.none')}
          </p>
        ) : (
          <>
            {partsRequest.anchors.map((anchor, index) => (
              <div key={anchor.node} className="flex items-center gap-2">
                <Anchor className="size-3.5 shrink-0 text-subtle" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-xs text-fg">{t('rig.weightFix.anchor', { part: text(matched.find((p) => p.node === anchor.node)?.label ?? sameText(anchor.node)) })}</span>
                <Select
                  options={anchorOptions.some((o) => o.value === anchor.joint) ? anchorOptions : [{ value: anchor.joint, label: anchor.joint }, ...anchorOptions]}
                  value={anchor.joint}
                  onValueChange={(joint) => setDraft({ ...partsRequest, anchors: partsRequest.anchors.map((a, i) => (i === index ? { ...a, joint } : a)) })}
                />
              </div>
            ))}
            {partsRequest.skirt !== null && (
              <div className="flex flex-col gap-1.5 rounded border border-line p-2">
                <span className="text-xs text-fg">{t('rig.weightFix.skirt', { part: text(matched.find((p) => p.node === partsRequest.skirt!.node)?.label ?? sameText(partsRequest.skirt.node)) })}</span>
                <div className="grid grid-cols-2 gap-2">
                  <Field label={t('rig.weightFix.topY')}>
                    <NumberField value={partsRequest.skirt.topY} step={0.01} min={0} onValueChange={(topY) => topY !== null && patchSkirt({ topY })} />
                  </Field>
                  <Field label={t('rig.weightFix.sleeve')}>
                    <NumberField value={partsRequest.skirt.sleeveRadius} step={0.005} min={0} onValueChange={(sleeveRadius) => sleeveRadius !== null && patchSkirt({ sleeveRadius })} />
                  </Field>
                </div>
                {proposal.skeleton !== null && (
                  <p className="text-xs text-subtle">
                    {t('rig.weightFix.skeleton', { hips: f.number(Math.round(proposal.skeleton.hipsY * 1000) / 1000), leg: f.number(Math.round(proposal.skeleton.legLength * 1000) / 1000) })}
                  </p>
                )}
              </div>
            )}
            {unmatched.length > 0 && (
              <p className="text-xs text-warning">
                {t('rig.weightFix.left', { parts: f.list(unmatched.map((p) => text(p.label))) })}
              </p>
            )}
          </>
        )}
        {seamsBox}
        {request !== null && (
          <>
            <Button variant="secondary" size="sm" loading={run.loading} onClick={() => void run.run(request, motions)}>
              {partsRequest !== null ? t('rig.weightFix.run') : t('rig.weightFix.seams.run')}
            </Button>
            {partsRequest !== null && <p className="text-xs text-muted">{t('rig.weightFix.note')}</p>}
          </>
        )}
      </div>
    </Field>
  )
}
