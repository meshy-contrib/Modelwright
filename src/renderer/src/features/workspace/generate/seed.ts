// Fills the draft from `useWorkspace().seedGenerate`, a version's recipe or an earlier job.

import type { JsonValue } from '@shared/common'
import type { GenerateJobRequest, Job } from '@shared/domain/job'
import { NO_PRESET_OVERRIDES, samePreset } from '@shared/domain/preset'
import type { GenerateSeed } from '@/features/workspace/store'
import { translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { userFailure } from '@/lib/errors'
import { toast } from '@/ui'
import { cancelIntake, intakeDropped, intakeStored, intakeViewSet } from './intake'
import { highDetailTarget, presetInputMode } from './model'
import { NO_EDITS, endOneAsset, useDraft } from './store'
import type { DraftState } from './store'
import type { Plan } from './usePlan'
import { recipeChainChoice } from './chain'

/** Counts seeds and loads. One that a later one overtook stops writing. */
let loads = 0

export async function loadRequest(request: GenerateJobRequest, plan: Plan, openAssetId: string | null, from: 'version' | 'job'): Promise<void> {
  const ticket = ++loads
  const current = (): boolean => ticket === loads
  cancelIntake()
  const draft = useDraft.getState()
  const sameProvider = plan.configured.includes(request.provider)
  const provider = sameProvider ? request.provider : plan.provider
  const selection = request.preset ?? plan.selection
  const oneClick = draft.oneClick ?? plan.settings.defaults.oneClick
  draft.clearInput()
  draft.setOpen('input', true)
  draft.patch({
    providerForOne: provider,
    providerNotice: null,
    selection,
    selectionRemembered: false,
    ...NO_EDITS,
    name: request.naming.name,
    slug: null,
    category: request.naming.category,
    tags: request.naming.tags,
    toCurrentAsset: request.targetAssetId !== null && request.targetAssetId === openAssetId,
    // a version's request has no delivery (regenerateRequest), the panel's one-click choice stays
    oneClickForOne: {
      ...(from === 'version' ? oneClick : { enabled: request.deliver !== null, deliver: true, projectPath: request.deliver?.projectPath ?? oneClick.projectPath }),
      postprocess: request.postprocess !== null
    }
  })
  let missing = false
  if (request.input.mode === 'text') {
    draft.patch({ mode: 'text', prompt: request.input.prompt, negativePrompt: request.input.negativePrompt ?? '' })
  } else if (request.input.mode === 'image') {
    draft.setMode('image')
    const { images } = await invoke('images:get', { ids: [request.input.imageId] })
    if (!current()) return
    if (images[0] !== undefined) await intakeStored(images[0], provider)
    else missing = true
  } else {
    draft.setMode('multiview')
    const taken = await intakeViewSet(request.input.views, provider)
    missing = taken !== null && taken.lost.length > 0
  }
  if (!current()) return
  const { mapping } = await invoke('presets:map', { selection, provider, input: presetInputMode(useDraft.getState()) })
  if (!current()) return
  if (!sameProvider) {
    // other provider: its own parameters, removed steps stay removed
    const { removed } = recipeChainChoice(request.chain, mapping.chain, false)
    draft.patch({ removedChain: removed })
  } else {
    // set only parameters that differ from the preset, the rest stays "自动"
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
    const { extra, ...params } = request.params
    const { extra: mappedExtra, ...mappedParams } = mapping.params
    const paramEdits: Record<string, unknown> = {}
    for (const key of Object.keys(params) as Array<keyof typeof params>) {
      if (!same(params[key], mappedParams[key])) paramEdits[key] = params[key]
    }
    const extraEdits: Record<string, JsonValue> = {}
    for (const [key, value] of Object.entries(extra)) {
      // `asset_type` is filled by the mapping
      if (key !== 'asset_type' && !same(value, mappedExtra[key])) extraEdits[key] = value
    }
    const { removed, kept: chainKept } = recipeChainChoice(request.chain, mapping.chain, true)
    draft.patch({ paramEdits: paramEdits as DraftState['paramEdits'], extraEdits, removedChain: removed, chainKept })
  }
  const note = missing ? 'generate:seed.recipeMissing' : !sameProvider ? 'generate:seed.recipeProvider' : from === 'job' ? 'generate:seed.revise' : 'generate:seed.recipe'
  if (missing || !sameProvider) toast.warning(translate(note), { id: 'generate-seed' })
  else toast.info(translate(note), { id: 'generate-seed' })
}

export async function reviseJob(job: Job, plan: Plan, openAssetId: string | null): Promise<void> {
  if (job.request.kind !== 'generate') return
  const kept = useDraft.getState().lastSubmitted
  await loadRequest(job.request, plan, openAssetId, 'job')
  if (kept !== null && kept.jobId === job.id && useDraft.getState().mode === 'text') {
    useDraft.getState().patch({ director: kept.director, directorBrief: kept.directorBrief, directorAdoption: kept.directorAdoption })
  }
}

/** Reset when a creation starts from Home. */
const NEW_CREATION = { toCurrentAsset: false, name: null, slug: null, category: null, tags: [], negativePrompt: '', costConfirmed: null, rightsConfirmed: false } satisfies Partial<DraftState>

export async function applySeed(seed: GenerateSeed, plan: Plan, openAssetId: string | null): Promise<void> {
  const ticket = ++loads
  const draft = useDraft.getState()
  switch (seed.kind) {
    case 'intent': {
      const defaults = plan.settings.defaults.preset
      draft.patch(NO_EDITS)
      draft.setOpen('preset', true)
      if (seed.intent === 'hd') {
        // Highest face count and texture size as this asset's budget. In triangles: quad output has a much lower limit.
        const target = highDetailTarget(plan.catalog, plan.op)
        draft.setSelection(
          { assetType: plan.selection.assetType, platform: 'pc_console', style: 'realistic', overrides: { ...NO_PRESET_OVERRIDES, tris: target.tris, texturePx: target.texturePx, quad: false } },
          false,
          false
        )
        toast.info(translate('generate:seed.hd'), { id: 'generate-seed' })
      } else {
        draft.setSelection({ ...defaults, overrides: { ...NO_PRESET_OVERRIDES } }, false, true)
        toast.info(translate('generate:seed.game'), { id: 'generate-seed' })
      }
      return
    }
    case 'text':
      draft.patch({ ...endOneAsset(draft), mode: 'text', prompt: seed.prompt, directing: null, directError: null, director: null, directorBrief: null, directorAdoption: null, ...NEW_CREATION })
      draft.setOpen('input', true)
      return
    case 'image': {
      // service and one-click as on Home, where the settings decide
      const { model3d, defaults } = plan.settings
      const provider = plan.configured.includes(model3d.defaultProvider) ? model3d.defaultProvider : plan.provider
      const isDefault = samePreset(seed.selection, defaults.preset)
      const oneClick = draft.oneClick ?? defaults.oneClick
      draft.setMode('image')
      draft.setImage(null)
      draft.patch({
        ...NEW_CREATION,
        ...NO_EDITS,
        providerForOne: provider,
        providerNotice: null,
        name: seed.name,
        selection: isDefault ? null : seed.selection,
        selectionRemembered: isDefault,
        oneClickForOne: seed.deliverTo === undefined ? null : seed.deliverTo === null ? { ...oneClick, enabled: false } : { ...oneClick, enabled: true, deliver: true, projectPath: seed.deliverTo }
      })
      draft.setOpen('input', true)
      const { images } = await invoke('images:get', { ids: [seed.imageId] })
      if (ticket !== loads) return
      const image = images[0]
      if (image === undefined) throw userFailure(translate('generate:seed.imageMissing'))
      await intakeStored(image, provider)
      return
    }
    case 'files':
      draft.setOpen('input', true)
      await intakeDropped(seed.files, plan.provider)
      return
    case 'recipe':
      await loadRequest(seed.request, plan, openAssetId, 'version')
      return
  }
}
