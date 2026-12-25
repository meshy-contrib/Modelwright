// 神经元绑定 (local part rig): analysis of movable parts, the user's changes, and the job that writes rig and clips.
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { AssetVersion } from '@shared/domain/asset'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { NeuronRigRequest } from '@shared/domain/postprocess'
import type { NeuronAnalysis, NeuronInfo, NeuronMotion, NeuronOverride, NeuronRole } from '@shared/mesh/neuronRig'
import { ErrorCallout } from '@/features/common'
import { announceJobCreated } from '@/features/queue'
import { useAsyncCallback, useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { Button, Callout, Checkbox, Field, SegmentedControl, Select, Skeleton, Slider } from '@/ui'
import type { SegmentedOption, SelectOption } from '@/ui'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'
import { PanelShell } from './PanelShell'

const ROLES: readonly NeuronRole[] = ['head', 'arm', 'leg', 'tail', 'ear', 'other', 'floating']
const MOTIONS: readonly NeuronMotion[] = ['swing', 'flap', 'wag', 'none']
const RESOLUTIONS = ['48', '64', '96'] as const
type Resolution = (typeof RESOLUTIONS)[number]

type Overrides = Record<string, NeuronOverride>

function NeuronRow({ neuron, override, onChange }: { neuron: NeuronInfo; override: NeuronOverride | undefined; onChange: (next: NeuronOverride) => void }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const roles: SelectOption<NeuronRole>[] = ROLES.map((role) => ({ value: role, label: t(`neuron.role.${role}`) }))
  const motions: SelectOption<NeuronMotion | 'auto'>[] = [{ value: 'auto', label: t('neuron.motion.auto') }, ...MOTIONS.map((motion) => ({ value: motion, label: t(`neuron.motion.${motion}`) }))]
  const role = override?.role ?? neuron.role
  const amplitude = override?.amplitude ?? neuron.amplitude
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-fg">
          {t(`neuron.side.${neuron.side}`)}
          {t(`neuron.role.${role}`)} <span className="text-xs text-subtle">{neuron.id}</span>
        </span>
        <span className="text-xs text-muted tabular-nums">{t('neuron.segments', { count: neuron.segments, length: f.number(Math.round(neuron.length * 100)) + ' cm' })}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('neuron.role.label')}>
          <Select options={roles} value={role} onValueChange={(next) => onChange({ ...override, role: next })} />
        </Field>
        <Field label={t('neuron.motion.label')}>
          <Select options={motions} value={override?.motion ?? 'auto'} onValueChange={(next) => onChange(next === 'auto' ? { ...override, motion: undefined } : { ...override, motion: next })} />
        </Field>
      </div>
      <Field label={t('neuron.amplitude.label')}>
        <Slider value={amplitude} min={0} max={90} step={1} unit={t('neuron.amplitude.unit')} onValueChange={(next) => onChange({ ...override, amplitude: next })} />
      </Field>
    </div>
  )
}

function verdictCallout(report: NeuronAnalysis, t: (key: string, values?: Record<string, unknown>) => string): { tone: 'success' | 'warning' | 'info'; text: string } {
  switch (report.verdict) {
    case 'ok':
      return { tone: 'success', text: t('neuron.verdict.ok', { count: report.neurons.length }) }
    case 'humanoid':
      return { tone: 'info', text: t('neuron.verdict.humanoid') }
    case 'rigid':
      return { tone: 'warning', text: t('neuron.verdict.rigid') }
    case 'already_rigged':
      return { tone: 'warning', text: t('neuron.verdict.already_rigged') }
    default:
      return { tone: 'warning', text: t(`neuron.verdict.unreadable.${report.reason === 'not_closed' || report.reason === 'no_triangles' ? report.reason : 'other'}`) }
  }
}

export function NeuronStep({ shown, version, steps }: { shown: Shown; version: AssetVersion; steps: ReactNode }) {
  const { t } = useTranslation('workspace')
  const [resolution, setResolution] = useState<Resolution>('64')
  const [blendRings, setBlendRings] = useState(4)
  const [clips, setClips] = useState<NeuronRigRequest['clips']>({ idle: true, walk: true, action: true })
  const [overrides, setOverrides] = useState<Overrides>({})
  // part ids belong to one analysis
  useEffect(() => setOverrides({}), [version.id, resolution])

  const eligible = version.modelFormat === 'glb' && !version.flags.rigged
  const assetType = version.preset?.resolved?.assetType ?? shown.asset?.assetType ?? null
  const humanoidAsset = assetType === 'character_humanoid'
  const propAsset = assetType !== null && assetType !== 'character_humanoid' && !assetType.startsWith('creature')
  const voxels = Number(resolution)
  const analysis = useInvoke('library:neuronAnalyze', { versionId: version.id, resolution: voxels }, { enabled: eligible, resetOnChange: true })
  const report = eligible ? (analysis.data ?? null) : null
  const setNeuronPreview = useWorkspace((state) => state.setNeuronPreview)
  useEffect(() => {
    setNeuronPreview(report !== null && report.neurons.length > 0 ? { versionId: version.id, analysis: report } : null)
  }, [report, version.id, setNeuronPreview])
  useEffect(() => () => setNeuronPreview(null), [setNeuronPreview])
  const canBind = report !== null && (report.verdict === 'ok' || report.verdict === 'humanoid')
  const request = useMemo<NeuronRigRequest>(() => ({ resolution: voxels, blendRings, neurons: overrides, clips }), [voxels, blendRings, overrides, clips])

  const create = useAsyncCallback(
    async () => {
      const { job } = await invoke('jobs:create', {
        request: {
          kind: 'postprocess',
          versionId: version.id,
          stage: { preset: version.preset?.selection ?? null, overrides: { ...NO_POSTPROCESS_OVERRIDES, neuronRig: request } },
          deliver: null
        }
      })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        useWorkspace.getState().trackJob(job.id)
      },
      onError: (error) => presentError(error, { title: t('neuron.failed'), id: 'neuron-submit' })
    }
  )

  const resolutions: SegmentedOption<Resolution>[] = [
    { value: '48', label: t('neuron.resolution.coarse') },
    { value: '64', label: t('neuron.resolution.normal') },
    { value: '96', label: t('neuron.resolution.fine') }
  ]
  const noClip = !clips.idle && !clips.walk && !clips.action
  const footer = (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-subtle">{t('neuron.submitHint')}</p>
      <Button variant="primary" disabled={!canBind || noClip} loading={create.loading} onClick={() => void create.run()}>
        {t('neuron.submit')}
      </Button>
    </div>
  )

  return (
    <PanelShell module="rig" shown={shown} target={version} footer={footer}>
      {steps}
      <div className="flex flex-col gap-4 px-4 pt-1 pb-4">
        <Callout compact tone="info" title={t('neuron.intro.title')}>
          {t('neuron.intro.description')}
        </Callout>
        {eligible && humanoidAsset && report?.verdict !== 'humanoid' && (
          <Callout compact tone="info">
            {t('neuron.humanoidAsset')}
          </Callout>
        )}
        {propAsset && report !== null && report.neurons.length > 0 && (
          <Callout compact tone="info">
            {t('neuron.propAsset')}
          </Callout>
        )}
        {version.modelFormat !== 'glb' && (
          <Callout compact tone="warning">
            {t('neuron.onlyGlb')}
          </Callout>
        )}
        {version.modelFormat === 'glb' && version.flags.rigged && (
          <Callout compact tone="warning">
            {t('neuron.alreadyRigged')}
          </Callout>
        )}
        {eligible && analysis.error !== null && analysis.data === undefined && <ErrorCallout compact error={analysis.error} title={t('neuron.analyzeFailed')} onRetry={analysis.retry} />}
        {eligible && analysis.data === undefined && analysis.error === null && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted">{t('neuron.analyzing')}</p>
            <Skeleton className="h-24" />
          </div>
        )}
        {report !== null && (
          <>
            {(() => {
              const { tone, text } = verdictCallout(report, t)
              return (
                <Callout compact tone={tone}>
                  {text}
                </Callout>
              )
            })()}
            {report.neurons.length > 0 && !report.axes.forwardKnown && (
              <p className="text-xs text-muted">
                {t('neuron.facing')}
              </p>
            )}
            {report.neurons.length > 0 && (
              <Field label={t('neuron.list.label')} hint={t('neuron.list.hint')}>
                <div className="flex flex-col gap-2">
                  {report.neurons.map((neuron) => (
                    <NeuronRow key={neuron.id} neuron={neuron} override={overrides[neuron.id]} onChange={(next) => setOverrides((current) => ({ ...current, [neuron.id]: next }))} />
                  ))}
                </div>
              </Field>
            )}
          </>
        )}
        {eligible && (
          <>
            <Field label={t('neuron.resolution.label')} hint={t('neuron.resolution.hint')}>
              <SegmentedControl fullWidth options={resolutions} value={resolution} onValueChange={setResolution} />
            </Field>
            <Field label={t('neuron.blend.label')} hint={t('neuron.blend.hint')}>
              <Slider value={blendRings} min={0} max={8} step={1} onValueChange={setBlendRings} />
            </Field>
            <Field label={t('neuron.clips.label')}>
              <div className="flex flex-wrap gap-3">
                {(['idle', 'walk', 'action'] as const).map((clip) => (
                  <Checkbox key={clip} checked={clips[clip]} onCheckedChange={(checked) => setClips((current) => ({ ...current, [clip]: checked === true }))} label={t(`neuron.clips.${clip}`)} />
                ))}
              </div>
            </Field>
          </>
        )}
      </div>
    </PanelShell>
  )
}
