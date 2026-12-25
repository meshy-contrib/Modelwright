// Input, preset, parameters, pre-flight and footer. The draft is in ./store.ts, derived values in ./usePlan.ts.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PreflightCheck } from '@shared/domain/preflight'
import { samePreset } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { ImagePrepHost } from '@/features/imageprep'
import { useWorkspace } from '@/features/workspace/store'
import { useText, useTranslation } from '@/i18n'
import { useWorkspaceLocation } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useAdvanced, usePresetsStore, useProvidersStore, useSettingsStore } from '@/stores'
import { Callout, Spinner, cn } from '@/ui'
import { BatchDialog } from './BatchDialog'
import { ConceptDialog } from './ConceptDialog'
import { useConceptOpen } from './conceptOpen'
import { PlanContext, SettingsLink } from './context'
import { Footer } from './Footer'
import { applySeed } from './seed'
import { InputSection } from './sections/InputSection'
import { ParamsSection } from './sections/ParamsSection'
import { PreflightSection } from './sections/PreflightSection'
import { PresetSection } from './sections/PresetSection'
import { SimpleSection } from './sections/SimpleSection'
import { NO_EDITS, savePreset, useDraft } from './store'
import { usePlan } from './usePlan'
import type { Plan } from './usePlan'

function ProviderNotice({ plan }: { plan: Plan }) {
  const { t } = useTranslation('generate')
  const text = useText()
  const notice = useDraft((s) => s.providerNotice)
  if (notice === null) return null
  const name = (id: string): string => text(plan.catalogs.find((entry) => entry.id === id)?.label ?? null) || id
  return (
    <div className="border-b border-line px-4 py-2.5">
      <Callout tone="warning" compact onDismiss={() => useDraft.getState().patch({ providerNotice: null })}>
        <span className="text-sm">
          {t('providerNotice', { from: name(notice.from), to: name(notice.to) })} <SettingsLink section="providers">{t('params.providerSetup')}</SettingsLink>
        </span>
      </Callout>
    </div>
  )
}

export function GeneratePanel() {
  const { t } = useTranslation('generate')
  const plan = usePlan()
  const advanced = useAdvanced()
  const ready = plan !== null
  const seed = useWorkspace((s) => s.generateSeed)
  const [where] = useWorkspaceLocation()
  const catalogsError = useProvidersStore((s) => (s.catalogsStatus === 'error' ? s.catalogsError : null))
  const presetsError = usePresetsStore((s) => (s.status === 'error' ? s.error : null))
  const settingsPreset = useSettingsStore((s) => s.settings?.defaults.preset ?? null)
  const selection = useDraft((s) => s.selection)
  const remembered = useDraft((s) => s.selectionRemembered)
  const submitting = useDraft((s) => s.submitting)
  const scroller = useRef<HTMLDivElement>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const conceptOpen = useConceptOpen((s) => s.open)
  const latest = useRef(plan)
  latest.current = plan

  useEffect(() => {
    if (!ready || seed === null || submitting) return
    const taken = useWorkspace.getState().takeGenerateSeed()
    const now = latest.current
    if (taken === null || now === null) return
    applySeed(taken, now, where.assetId).catch((thrown: unknown) => presentError(thrown, { title: t(taken.kind === 'recipe' ? 'seed.recipeFailed' : 'seed.imageFailed') }))
    // Runs when a seed arrives; the plan is read at that moment.
  }, [ready, seed, submitting])

  // Falls back to another usable provider when the current one loses its key.
  const effective = plan?.provider ?? null
  const usable = plan?.configured ?? null
  const statusesLoaded = (plan?.statuses.length ?? 0) > 0
  useEffect(() => {
    if (effective === null || usable === null || !statusesLoaded) return
    const draft = useDraft.getState()
    const last = draft.shownProvider
    if (last === effective) return
    const fellBack = last !== null && !usable.includes(last) && (draft.providerForOne ?? draft.provider) !== effective
    if (fellBack) draft.patch({ shownProvider: effective, providerNotice: { from: last, to: effective }, ...NO_EDITS })
    else draft.patch({ shownProvider: effective, ...(draft.providerNotice !== null && draft.providerNotice.from === effective ? { providerNotice: null } : {}) })
  }, [effective, usable, statusesLoaded])

  // remember the preset, except one handed over by another screen
  useEffect(() => {
    if (selection === null || settingsPreset === null || !remembered) return
    if (samePreset(selection, settingsPreset)) return
    const timer = setTimeout(() => void savePreset(selection).catch(() => undefined), 800)
    return () => clearTimeout(timer)
  }, [selection, settingsPreset, remembered])

  // the shell only keeps the default provider's balance current
  const provider = plan?.provider ?? null
  const wantsBalance = plan !== null && plan.catalog.balance && plan.configured.includes(plan.provider)
  useEffect(() => {
    if (provider !== null && wantsBalance) void useProvidersStore.getState().refreshBalance(provider)
  }, [provider, wantsBalance])

  const reveal = useCallback((check: PreflightCheck): void => {
    useDraft.getState().setOpen('preflight', true)
    setTimeout(() => {
      const row = scroller.current?.querySelector<HTMLElement>(`[data-check="${CSS.escape(check.id)}"][data-status="fail"]`)
      if (row == null) return
      row.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row.animate([{ outline: '2px solid var(--color-accent)', outlineOffset: '2px' }, { outline: '2px solid transparent', outlineOffset: '2px' }], { duration: 1400 })
    }, 220)
  }, [])

  if (plan === null) {
    const error = catalogsError ?? presetsError
    return (
      <div className="flex size-full flex-col items-center justify-center gap-3 bg-panel p-4">
        {error !== null ? (
          <ErrorCallout
            error={error}
            title={t('loadFailed')}
            onRetry={() => {
              void useProvidersStore.getState().loadCatalogs(true)
              void usePresetsStore.getState().load(true)
            }}
          />
        ) : (
          <>
            <Spinner size="lg" className="text-subtle" />
            <p className="text-sm text-subtle">{t('loading')}</p>
          </>
        )}
      </div>
    )
  }

  return (
    <PlanContext value={plan}>
      <div className="flex size-full min-w-0 flex-col bg-panel text-fg" data-panel="generate">
        <div
          ref={scroller}
          inert={submitting}
          aria-busy={submitting || undefined}
          className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain transition-opacity', submitting && 'opacity-60')}
        >
          <ProviderNotice plan={plan} />
          <InputSection />
          {advanced ? (
            <>
              <PresetSection />
              <ParamsSection />
              <PreflightSection />
            </>
          ) : (
            <SimpleSection />
          )}
        </div>
        <Footer onReveal={reveal} onOpenBatch={() => setBatchOpen(true)} onOpenConcept={() => useConceptOpen.getState().openConcept()} />
        {batchOpen && <BatchDialog onClose={() => setBatchOpen(false)} />}
        {conceptOpen && <ConceptDialog onClose={() => useConceptOpen.getState().closeConcept()} />}
        <ImagePrepHost />
      </div>
    </PlanContext>
  )
}
