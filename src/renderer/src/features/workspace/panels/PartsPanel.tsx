// 拆件建模, step one: occlusion check and part list, saved as the asset's parts plan (`library:partsPlan`).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { newId } from '@shared/common'
import { ACCESSORY_KEYS, ACCESSORY_PRESETS, draftPartsPlan, estimatePartsCredits } from '@shared/data/parts'
import type { OcclusionFlags } from '@shared/data/parts'
import type { AssetVersion } from '@shared/domain/asset'
import type { PartEntry, PartSheet, PartsPlan } from '@shared/domain/parts'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import { ConfirmDialog, ErrorCallout, Thumb } from '@/features/common'
import { useAsyncCallback, useInvoke } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useSetting } from '@/stores'
import { Badge, Button, Callout, Field, Switch, toast } from '@/ui'
import type { Shown } from '../frame/useShown'
import { NoModelPanel, PanelShell } from './PanelShell'
import { PartsAssembly } from './PartsAssembly'
import { PartsModels } from './PartsModels'
import { PartsSheets } from './PartsSheets'
import { NO_FLAGS, basisOf, flagsOf, leftoverViewIds, sourcePictures, withLeftoverSubject } from './partsPlan'
import type { PartsSource } from './partsPlan'
import { usePartsReference } from './usePartsReference'
import { createPlan, deletePlan, onPlanStored, updatePlan } from '../parts/planWrites'
import { useSheetRuns } from '../parts/sheetRuns'
import { normalizePlan, trialOf } from '../parts/sheets'
import { usePresetBase, useResolvedPreset } from './usePreset'

const EMPTY_SOURCE: PartsSource = { sheetImageId: null, views: {}, subjectImageId: null }

const usable = (source: PartsSource): boolean => basisOf(source) !== null

function partsForEstimate(parts: readonly PartEntry[]): PartEntry[] {
  return parts.some((part) => part.enabled) ? [...parts] : parts.map((part) => ({ ...part, enabled: true }))
}

/** Sheets, models or a placement that go with the plan. */
function hasWork(plan: PartsPlan): boolean {
  const drawn = (sheet: PartSheet): boolean => sheet.imageId !== null || trialOf(sheet) !== null
  return (plan.layout ?? null) !== null || plan.parts.some((part) => drawn(part.sheets.geometry) || drawn(part.sheets.texture) || part.model.status !== 'pending')
}

export function PartsPanel({ shown }: { shown: Shown }) {
  const version = shown.version
  if (version === null || shown.asset === null) return <NoModelPanel module="parts" shown={shown} />
  if (shown.asset.tags.includes(ASSEMBLED_ASSET_TAG)) return <AssemblyPointer shown={shown} version={version} />
  return <PartsForVersion key={version.assetId} shown={shown} version={version} />
}

function AssemblyPointer({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  return (
    <PanelShell module="parts" shown={shown} target={version}>
      <div className="flex flex-col gap-3 px-4 pt-4 pb-4">
        <Callout tone="info" title={t('assemble.pointer.title')} compact>
          {t('assemble.pointer.body')}
        </Callout>
        <Button size="sm" variant="primary" onClick={() => shown.setWhere({ module: 'assemble' })}>
          {t('assemble.pointer.open')}
        </Button>
      </div>
    </PanelShell>
  )
}

function PartsForVersion({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const assetId = version.assetId
  const { selection } = usePresetBase(shown, version)
  const { style } = selection
  const assetType = shown.asset?.category === 'character' ? 'character_humanoid' : selection.assetType
  const resolved = useResolvedPreset({ ...selection, assetType })
  const provider3d = useSetting((s) => s.model3d.defaultProvider)

  // undefined while loading, follows every write from parts/planWrites
  const [plan, setPlan] = useState<PartsPlan | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    setPlan(undefined)
    invoke('library:partsPlan', { assetId }).then(
      (stored) => {
        if (alive) setPlan(stored === null ? null : normalizePlan(stored))
      },
      (thrown: unknown) => {
        if (alive) setPlan(null)
        presentError(thrown)
      }
    )
    const stop = onPlanStored(assetId, (stored) => {
      if (alive) setPlan(stored === null ? null : normalizePlan(stored))
    })
    return () => {
      alive = false
      stop()
    }
  }, [assetId])
  const saved = plan !== null && plan !== undefined

  // base body: this version, else the newest one with input pictures
  const assemblyBase = version.inputImageIds.length > 0 ? version : ([...shown.versions].reverse().find((item) => item.inputImageIds.length > 0) ?? version)

  // Reference pictures come from the version's recorded sources. None if the plan's base version was deleted.
  const referenceVersion = !saved || plan.baseVersionId === null ? version : (shown.versions.find((item) => item.id === plan.baseVersionId) ?? null)
  const [readRound, setReadRound] = useState(0)
  const reference = usePartsReference(referenceVersion, shown.versions, readRound)
  const [chosen, setChosen] = useState<PartsSource | null>(null)
  useEffect(() => setChosen(null), [referenceVersion?.id])
  const found: PartsSource | null =
    reference.status !== 'ready' ? null : reference.reference.status === 'ok' ? reference.reference.source : reference.reference.status === 'ambiguous' ? chosen : null
  const referenceSettled = reference.status === 'ready' && (reference.reference.status !== 'ambiguous' || chosen !== null)

  // Old plans may only have top or bottom views: use one of them as subject, else the base version's pictures.
  const leftover = saved ? leftoverViewIds(plan.source) : []
  const leftoverImages = useInvoke('images:get', { ids: leftover }, { enabled: leftover.length > 0 })
  const leftoverFound = new Set((leftoverImages.data?.images ?? []).map((image) => image.id))
  const own: PartsSource | null = saved && leftover.length > 0 && leftoverImages.data !== undefined ? withLeftoverSubject(plan.source, leftoverFound) : null
  const ownPending = leftover.length > 0 && leftoverImages.data === undefined && leftoverImages.error === null

  // fill an empty reference once per plan
  const filling = useRef<string | null>(null)
  useEffect(() => {
    if (!saved || usable(plan.source) || ownPending) return
    const candidate = own ?? found
    if (candidate === null || !usable(candidate)) return
    if (filling.current === plan.id) return
    filling.current = plan.id
    const existing = leftoverFound
    updatePlan(assetId, plan.id, (latest) => {
      if (usable(latest.source)) return latest
      const next = own !== null ? withLeftoverSubject(latest.source, existing) : candidate
      if (next === null || !usable(next)) return latest
      return { ...latest, source: next }
    }).then(
      (stored) => {
        if (stored !== null && usable(stored.source)) toast.success(t('parts.source.filled'))
      },
      (thrown: unknown) => {
        filling.current = null
        presentError(thrown)
      }
    )
  }, [saved, plan, found, own, ownPending, reference, assetId, t])

  const [flags, setFlags] = useState<OcclusionFlags>(NO_FLAGS)
  const draft = useMemo(
    () => draftPartsPlan({ id: newId('pln'), assetId, assetType, style, source: found ?? EMPTY_SOURCE, baseVersionId: version.id, flags, now: new Date().toISOString() }),
    [assetId, assetType, style, found, version.id, flags]
  )

  // switches of an unsaved plan, by part id
  const [switched, setSwitched] = useState<Record<string, boolean>>({})
  useEffect(() => setSwitched({}), [saved, draft])
  const shownPlan = saved ? plan : { ...draft, parts: draft.parts.map((part) => ({ ...part, enabled: switched[part.spec.id] ?? part.enabled })) }
  // the prompt of a sheet names the other parts that are on
  const drawing = useSheetRuns((s) => saved && s.runs[plan.id] !== undefined)
  const togglePart = (partId: string, enabled: boolean): void => {
    if (!saved) setSwitched((now) => ({ ...now, [partId]: enabled }))
    else void updatePlan(assetId, plan.id, (latest) => ({ ...latest, parts: latest.parts.map((part) => (part.spec.id === partId ? { ...part, enabled } : part)) })).catch(presentError)
  }
  const shownFlags = saved ? flagsOf(plan) : flags
  const shownSource: PartsSource | null = saved && usable(plan.source) ? plan.source : (own ?? found)
  const shownPictures = shownSource === null ? [] : sourcePictures(shownSource)
  const options = reference.status === 'ready' && reference.reference.status === 'ambiguous' && (!saved || !usable(plan.source)) ? reference.reference.options : []
  const thumbIds = [...shownPictures.map((picture) => picture.id), ...options.flatMap((option) => sourcePictures(option).map((picture) => picture.id))]
  const thumbs = useInvoke('images:get', { ids: thumbIds }, { enabled: thumbIds.length > 0 })
  const urlOf = (id: string): string | null => thumbs.data?.images.find((image) => image.id === id)?.url ?? null
  const missing = thumbs.data === undefined ? [] : shownPictures.filter((picture) => !thumbs.data!.images.some((image) => image.id === picture.id))

  const save = useAsyncCallback(
    async (): Promise<void> => {
      // request ids contain the plan id, those of a discarded plan are used up
      setPlan(await createPlan({ ...shownPlan, id: newId('pln') }))
      toast.success(t('parts.plan.savedToast'))
    },
    { onError: presentError }
  )
  const discard = useAsyncCallback(
    async (): Promise<void> => {
      if (!saved) return
      await deletePlan(assetId, plan.id)
      setPlan(null)
      setFlags(NO_FLAGS)
      toast.success(t('parts.plan.discarded'))
    },
    { onError: presentError }
  )

  if (!saved && draft.parts.length === 0) {
    return (
      <PanelShell module="parts" shown={shown} target={version}>
        <div className="px-4 pt-4 pb-4">
          <Callout tone="info" compact>
            {t('parts.charactersOnly')}
          </Callout>
        </div>
      </PanelShell>
    )
  }

  const estimate = estimatePartsCredits(partsForEstimate(shownPlan.parts))
  const enabledCount = shownPlan.parts.filter((part) => part.enabled).length
  const basis = shownSource === null ? null : basisOf(shownSource)

  const discardButton = (
    <Button variant="ghost" leadingIcon={<Trash2 aria-hidden />} loading={discard.loading} onClick={saved && hasWork(plan) ? undefined : () => void discard.run()}>
      {t('parts.plan.discard')}
    </Button>
  )
  const footer = (
    <div className="flex items-center gap-2">
      {!saved ? (
        <Button variant="primary" loading={save.loading} disabled={plan === undefined || !referenceSettled} onClick={() => void save.run()}>
          {t('parts.plan.save')}
        </Button>
      ) : hasWork(plan) ? (
        <ConfirmDialog
          tone="danger"
          trigger={discardButton}
          title={t('parts.plan.discardTitle')}
          description={t('parts.plan.discardBody')}
          confirmLabel={t('parts.plan.discard')}
          onConfirm={async () => {
            await discard.run()
          }}
        />
      ) : (
        discardButton
      )}
    </div>
  )

  return (
    <PanelShell module="parts" shown={shown} target={version} footer={footer}>
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <Callout tone="info" compact>
          {t('parts.intro')}
        </Callout>

        {saved && (
          <Callout tone="success" compact>
            {t('parts.plan.saved')}
          </Callout>
        )}

        <Field label={t('parts.source.label')} hint={basis !== null ? t(`parts.source.${basis}`) : undefined}>
          {shownPictures.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap gap-1.5">
                {shownPictures.map((picture) => (
                  <Thumb key={picture.id} src={urlOf(picture.id)} alt={picture.view ?? undefined} size={56} fit="cover" />
                ))}
              </div>
              {missing.length > 0 && (
                <Callout tone="warning" compact>
                  {t('parts.source.missing')}
                </Callout>
              )}
            </div>
          ) : options.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted">{t('parts.source.ambiguous')}</span>
              <div className="flex flex-wrap gap-2">
                {options.map((option) => {
                  const id = option.sheetImageId
                  if (id === null) return null
                  return (
                    <div key={id} className="flex flex-col items-center gap-1">
                      <Thumb src={urlOf(id)} size={56} fit="cover" />
                      <Button size="sm" variant="ghost" onClick={() => setChosen(option)}>
                        {t('parts.source.choose')}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : reference.status === 'loading' ? (
            <span className="text-xs text-muted">{t('parts.source.loading')}</span>
          ) : reference.status === 'error' ? (
            <Callout tone="warning" compact>
              <div className="flex flex-wrap items-center gap-2">
                <span>{t('parts.source.error')}</span>
                <Button size="sm" variant="ghost" onClick={() => setReadRound((round) => round + 1)}>
                  {t('parts.source.retry')}
                </Button>
              </div>
            </Callout>
          ) : (
            <Callout tone="warning" compact>
              {t('parts.source.none')}
            </Callout>
          )}
        </Field>

        <Field label={t('parts.verdict.label')} hint={t('parts.verdict.hint')}>
          <div className="flex flex-col gap-2">
            <Field layout="inline" label={t('parts.verdict.hairOverFace')}>
              <Switch size="sm" checked={shownFlags.hairOverFace} disabled={saved} onCheckedChange={(checked) => setFlags({ ...flags, hairOverFace: checked })} />
            </Field>
            <Field layout="inline" label={t('parts.verdict.looseGarment')}>
              <Switch size="sm" checked={shownFlags.looseGarment} disabled={saved} onCheckedChange={(checked) => setFlags({ ...flags, looseGarment: checked })} />
            </Field>
            <span className="text-xs text-muted">{t('parts.verdict.accessories')}</span>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {ACCESSORY_KEYS.map((key) => {
                const spec = ACCESSORY_PRESETS[key]
                if (spec === undefined) return null
                const on = shownFlags.accessories.includes(key)
                return (
                  <Field key={key} layout="inline" label={text(spec.label)}>
                    <Switch
                      size="sm"
                      checked={on}
                      disabled={saved}
                      onCheckedChange={(checked) => setFlags({ ...flags, accessories: checked ? [...flags.accessories, key] : flags.accessories.filter((k) => k !== key) })}
                    />
                  </Field>
                )
              })}
            </div>
          </div>
        </Field>

        <div className="flex flex-col gap-2 rounded-md border border-line bg-raised/70 p-3">
          <div>
            <Badge tone={shownPlan.verdict.route === 'parts' ? 'accent' : 'neutral'}>{t(`parts.verdict.route.${shownPlan.verdict.route}`)}</Badge>
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-sm text-fg">
            {shownPlan.verdict.reasons.map((reason, index) => (
              <li key={`${reason.code}-${index}`}>
                {text(reason.text)}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">
            {t('parts.verdict.cost.whole', { credits: f.number(estimate.whole) })} ·{' '}
            {t('parts.verdict.cost.parts', { credits: f.number(estimate.parts), sheets: f.number(estimate.sheets), models: f.number(estimate.models) })}
          </p>
        </div>

        {shownPlan.parts.length > 0 && (
          <Field label={t('parts.list.label')} hint={`${t('parts.list.count', { enabled: f.number(enabledCount), total: f.number(shownPlan.parts.length) })} · ${t('parts.list.hint')}`}>
            <div className="flex flex-col gap-1.5">
              {shownPlan.parts.map((part) => (
                <PartRow key={part.spec.id} part={part} disabled={drawing} onToggle={(enabled) => togglePart(part.spec.id, enabled)} />
              ))}
            </div>
          </Field>
        )}

        {saved && provider3d === 'demo' && <p className="text-sm text-muted">{t('parts.plan.demo')}</p>}
        {saved && (provider3d !== 'demo' || drawing || hasWork(plan)) && (
          <>
            <PartsSheets plan={plan} provider={provider3d} onPlan={setPlan} />
            <PartsModels plan={plan} onPlan={setPlan} provider={provider3d} ceiling={resolved?.tris.target ?? null} characterName={shown.asset?.name ?? ''} />
            <PartsAssembly plan={plan} onPlan={setPlan} baseVersionId={assemblyBase.id} characterName={shown.asset?.name ?? ''} assetType={assetType} />
            <p className="text-xs text-muted">{t('parts.plan.nextStep')}</p>
          </>
        )}

        {save.error !== null && <ErrorCallout error={save.error} title={t('parts.plan.saveFailed')} onDismiss={save.reset} />}
      </div>
    </PanelShell>
  )
}

function PartRow({ part, disabled, onToggle }: { part: PartEntry; disabled: boolean; onToggle: (enabled: boolean) => void }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  return (
    <div className="flex items-start gap-2 rounded-md border border-line px-2.5 py-2">
      <Switch size="sm" checked={part.enabled} disabled={disabled} onCheckedChange={onToggle} aria-label={text(part.spec.label)} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm text-fg" title={text(part.spec.label)}>
            {text(part.spec.label)}
          </span>
          <Badge size="sm" tone="neutral">
            {t(`parts.list.origin.${part.origin}`)}
          </Badge>
        </div>
        <span className="text-xs text-muted">{text(part.spec.draw)}</span>
        <span className="text-xs text-subtle">
          {t('parts.list.faceShare', { percent: f.number(Math.round(part.spec.faceShare * 100)) })} · {t('parts.list.shells', { count: part.spec.maxShells })}
        </span>
      </div>
    </div>
  )
}
