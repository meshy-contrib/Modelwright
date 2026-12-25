import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AssetVersion } from '@shared/domain/asset'
import type { ExtraParams, IntRange, Model3dOpCaps, RemeshMode, Topology } from '@shared/domain/provider'
import { useFormat, useText, useTranslation } from '@/i18n'
import { Callout, Field, NumberField, RadioCards, SegmentedControl, Slider, Switch } from '@/ui'
import type { RadioCardOption, SliderMark } from '@/ui'
import type { Shown } from '../frame/useShown'
import { CloudFooter, ProviderField, UnavailableNotice } from './cloud/CloudParts'
import { ExtrasFields } from './cloud/ExtrasFields'
import { SourceProblemNotice } from './cloud/SourceProblemNotice'
import { sourceProblem } from './cloud/source'
import { useCloudOp, useOpProviders } from './cloud/useCloudOp'
import type { SpecOf } from './cloud/useCloudOp'
import { NoModelPanel, PanelShell } from './PanelShell'
import { usePresetBase, useResolvedPreset } from './usePreset'

interface RemeshForm {
  mode: RemeshMode
  topology: Topology
  /** null = provider's choice, where the mode allows it */
  targetFaces: number | null
  bakeTextures: boolean
  extra: ExtraParams
}

/** Slider positions, on a logarithmic scale. */
const STEPS = 400

function niceCount(value: number): number {
  const step = value < 2_000 ? 50 : value < 20_000 ? 100 : value < 200_000 ? 1_000 : 10_000
  return Math.round(value / step) * step
}

function toPosition(faces: number, range: IntRange): number {
  if (range.max <= range.min) return 0
  const clamped = Math.min(range.max, Math.max(range.min, faces))
  return Math.round((Math.log(clamped / range.min) / Math.log(range.max / range.min)) * STEPS)
}

function toFaces(position: number, range: IntRange): number {
  if (position <= 0) return range.min
  if (position >= STEPS) return range.max
  return Math.min(range.max, Math.max(range.min, niceCount(range.min * Math.pow(range.max / range.min, position / STEPS))))
}

function clampTo(range: IntRange, value: number): number {
  return Math.min(range.max, Math.max(range.min, Math.round(value)))
}

function rangeFor(mode: NonNullable<Model3dOpCaps['remesh']>['modes'][number], topology: Topology): IntRange | null {
  return topology === 'quad' ? (mode.facesQuad ?? mode.faces) : mode.faces
}

function RemeshForVersion({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const text = useText()
  const providers = useOpProviders('remesh', version, shown)
  const { caps, catalog, provider } = providers
  const base = usePresetBase(shown, version)
  const resolved = useResolvedPreset(base.selection)
  const budget = resolved?.tris.target ?? null

  const [form, setForm] = useState<RemeshForm | null>(null)
  const seedKey = `${version.id}|${provider ?? ''}`
  useEffect(() => setForm(null), [seedKey])
  useEffect(() => {
    if (form !== null || caps === null || resolved === undefined) return
    const mode = caps.modes[0]
    if (mode === undefined) return
    const triangles = version.stats?.triangles ?? null
    // the preset's budget, at most what the model has
    const wish = budget !== null && triangles !== null ? Math.min(budget, triangles) : (budget ?? (triangles !== null ? Math.round(triangles / 2) : 5000))
    setForm({
      mode: mode.mode,
      topology: 'triangle',
      targetFaces: mode.faces !== null ? clampTo(mode.faces, wish) : null,
      bakeTextures: mode.bakeTextures && version.flags.textured,
      extra: {}
    })
  }, [form, caps, resolved, budget, version.stats, version.flags.textured])

  const mode = form === null ? undefined : caps?.modes.find((entry) => entry.mode === form.mode)
  const range = mode === undefined || form === null ? null : rangeFor(mode, form.topology)
  const problem = caps !== null && provider !== null ? sourceProblem(caps.source, version, provider) : null

  const spec = useMemo<SpecOf<'remesh'> | null>(
    () => (form === null || problem !== null ? null : { op: 'remesh', mode: form.mode, targetFaces: form.targetFaces, topology: form.topology, bakeTextures: form.bakeTextures, extra: form.extra }),
    [form, problem]
  )
  const onFixed = useCallback((fixed: SpecOf<'remesh'>) => {
    setForm({ mode: fixed.mode, topology: fixed.topology, targetFaces: fixed.targetFaces, bakeTextures: fixed.bakeTextures, extra: fixed.extra })
  }, [])
  const cloud = useCloudOp({ op: 'remesh', version, provider, spec, onFixed })

  if (providers.unavailable === 'loading') return <NoModelPanel module="remesh" shown={{ ...shown, loading: true }} />
  if (providers.unavailable !== null || caps === null || catalog === null || provider === null) {
    return (
      <PanelShell module="remesh" shown={shown} target={version}>
        <UnavailableNotice reason={providers.unavailable ?? 'unsupported'} op="remesh" />
      </PanelShell>
    )
  }

  const patch = (next: Partial<RemeshForm>): void => setForm((current) => (current === null ? current : { ...current, ...next }))
  const modeOptions: RadioCardOption<RemeshMode>[] = caps.modes.map((entry) => ({
    value: entry.mode,
    title: t(`remesh.mode.${entry.mode}.name`),
    description: t(`remesh.mode.${entry.mode}.description`)
  }))

  // the budget counts triangles, a quad mesh needs about half as many faces
  const budgetFaces = budget === null || form === null ? null : form.topology === 'quad' ? Math.round(budget / 2) : budget
  const marks: SliderMark[] = []
  if (range !== null) {
    marks.push({ value: 0, label: f.compact(range.min) })
    if (budgetFaces !== null && budgetFaces > range.min && budgetFaces < range.max) marks.push({ value: toPosition(budgetFaces, range), label: t('remesh.faces.budgetMark', { value: f.compact(budgetFaces) }) })
    marks.push({ value: STEPS, label: f.compact(range.max) })
  }
  const unit = form?.topology === 'quad' ? t('remesh.faces.unitQuad') : t('remesh.faces.unitTriangle')
  const current = version.stats?.triangles ?? null
  const currentFaces = current === null ? null : form?.topology === 'quad' ? Math.round(current / 2) : current
  const startFaces = budgetFaces !== null && currentFaces !== null ? Math.min(budgetFaces, currentFaces) : (budgetFaces ?? currentFaces ?? 5000)
  const targetTriangles = form === null || form.targetFaces === null ? null : form.topology === 'quad' ? form.targetFaces * 2 : form.targetFaces
  const aboveCurrent = current !== null && targetTriangles !== null && targetTriangles > current

  return (
    <PanelShell
      module="remesh"
      shown={shown}
      target={version}
      footer={
        <CloudFooter
          state={cloud}
          catalog={catalog}
          submitLabel={t(form?.mode === 'decimate' ? 'remesh.submitDecimate' : 'remesh.submit')}
          incomplete={problem !== null ? t('cloud.source.blocked') : null}
        />
      }
    >
      {form !== null && mode !== undefined && (
        <div className="flex flex-col gap-4 p-4">
          <ProviderField providers={providers} version={version} />
          {problem !== null && <SourceProblemNotice problem={problem} provider={text(catalog.label)} />}
          {caps.modes.length > 1 ? (
            <Field label={t('remesh.mode.label')}>
              <RadioCards
                columns={1}
                size="sm"
                options={modeOptions}
                value={form.mode}
                onValueChange={(next) => {
                  const entry = caps.modes.find((candidate) => candidate.mode === next)
                  if (entry === undefined) return
                  const nextRange = rangeFor(entry, form.topology)
                  patch({
                    mode: next,
                    targetFaces: nextRange === null ? null : form.targetFaces === null && entry.facesRequired ? clampTo(nextRange, startFaces) : form.targetFaces,
                    bakeTextures: form.bakeTextures && entry.bakeTextures
                  })
                }}
              />
            </Field>
          ) : (
            <Field label={t('remesh.mode.label')} hint={t(`remesh.mode.${mode.mode}.description`)}>
              <p className="text-base text-fg">{t(`remesh.mode.${mode.mode}.name`)}</p>
            </Field>
          )}

          {caps.quad && (
            <Field label={t('remesh.topology.label')} hint={form.topology === 'quad' ? t('remesh.topology.quadHint') : t('remesh.topology.triangleHint')}>
              <SegmentedControl
                fullWidth
                options={[
                  { value: 'triangle', label: t('topology.triangle') },
                  { value: 'quad', label: t('topology.quad') }
                ]}
                value={form.topology}
                onValueChange={(next) => {
                  const nextRange = rangeFor(mode, next)
                  const faces = form.targetFaces === null ? null : next === 'quad' ? form.targetFaces / 2 : form.targetFaces * 2
                  patch({ topology: next, targetFaces: nextRange === null || faces === null ? null : clampTo(nextRange, faces) })
                }}
              />
            </Field>
          )}

          {range !== null ? (
            <Field
              label={t('remesh.faces.label')}
              hint={
                form.targetFaces === null ? (
                  t('remesh.faces.autoHint')
                ) : current !== null ? (
                  aboveCurrent ? (
                    <span className="text-warning">
                      {t('remesh.faces.aboveCurrent', { current: f.number(current) })}
                    </span>
                  ) : (
                    t('remesh.faces.currentHint', { current: f.number(current) })
                  )
                ) : undefined
              }
            >
              {form.targetFaces === null ? (
                <p className="flex h-8 items-center rounded-sm border border-dashed border-line-strong px-2.5 text-sm text-subtle">{t('remesh.faces.autoValue')}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  <NumberField
                    aria-label={t('remesh.faces.label')}
                    value={form.targetFaces}
                    min={1}
                    step={100}
                    unit={unit}
                    format={(value) => f.number(value)}
                    onValueChange={(next) => next !== null && patch({ targetFaces: next })}
                  />
                  <Slider
                    aria-label={t('remesh.faces.label')}
                    min={0}
                    max={STEPS}
                    step={1}
                    showValue={false}
                    marks={marks}
                    value={toPosition(form.targetFaces, range)}
                    onValueChange={(position) => patch({ targetFaces: toFaces(position, range) })}
                  />
                </div>
              )}
            </Field>
          ) : (
            <Callout compact tone="info">
              {t('remesh.faces.none', { provider: text(catalog.label) })}
            </Callout>
          )}

          {range !== null && !mode.facesRequired && (
            <Field layout="inline" label={t('remesh.faces.auto')} hint={t('remesh.faces.autoSwitchHint')}>
              <Switch checked={form.targetFaces === null} onCheckedChange={(checked) => patch({ targetFaces: checked ? null : clampTo(range, startFaces) })} />
            </Field>
          )}

          <Field
            layout="inline"
            label={t('remesh.bake.label')}
            hint={!mode.bakeTextures ? t('remesh.bake.unsupported') : version.flags.textured ? t('remesh.bake.hint') : t('remesh.bake.untextured')}
            disabled={!mode.bakeTextures || !version.flags.textured}
          >
            <Switch checked={form.bakeTextures} onCheckedChange={(checked) => patch({ bakeTextures: checked })} />
          </Field>
        </div>
      )}
      {form !== null && <ExtrasFields catalog={catalog} op="remesh" value={form.extra} onChange={(extra) => patch({ extra })} />}
    </PanelShell>
  )
}

export function RemeshPanel({ shown }: { shown: Shown }) {
  if (shown.asset === null || shown.version === null) return <NoModelPanel module="remesh" shown={shown} />
  return <RemeshForVersion shown={shown} version={shown.version} />
}
