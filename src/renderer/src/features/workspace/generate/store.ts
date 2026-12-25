// Draft of the generate panel, kept when the panel unmounts. Derived values: ./usePlan.ts.

import { create } from 'zustand'
import { isId, isRecord } from '@shared/common'
import type { AppError, ImageId, JobId, JsonValue } from '@shared/common'
import type { AssetCategory } from '@shared/domain/asset'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { ImageAspectRatio, ImageFinding, ImageResolutionTier, InputImage, ViewSlot } from '@shared/domain/image'
import type { PreflightReport } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES, samePreset } from '@shared/domain/preset'
import type { AssetTypeId, PresetOverrides, PresetSelection } from '@shared/domain/preset'
import type { DirectorResult } from '@shared/domain/prompt'
import type { GenerationParams, Model3dProviderId } from '@shared/domain/provider'
import type { OneClickOptions } from '@shared/domain/settings'
import { forgetOwnership, forgetSessions } from '@/features/imageprep'
import type { PreparedInput } from '@/features/imageprep'
import { registerImageHolder } from '@/lib/imageHolds'
import { readStored, writeStored } from '@/lib/storage'
import { registerReset } from '@/stores/registry'
import { useSettingsStore } from '@/stores/settings'
import type { ChainOp, KeptSteps } from './chain'
import type { DirectorAdoption } from './model'

const INPUT_MODES = ['text', 'image', 'multiview', 'batch'] as const
export type InputMode = (typeof INPUT_MODES)[number]
export type TextRoute = 'direct' | 'concept'
export type StepId = 'input' | 'preset' | 'params' | 'preflight'

export interface ImageWork {
  target: 'image' | ViewSlot | 'batch' | 'sheet' | 'views'
  /** Key part of `imageprep:stage.<stage>`, null = just started. */
  stage: string | null
  fraction: number | null
}

export interface PendingConfirmation {
  report: PreflightReport
  cost: boolean
  rights: boolean
  /** Input the question was asked for: prepared image id, view ids, or null for text. */
  inputKey: string | null
}

export function inputKeyOf(draft: Pick<DraftState, 'mode' | 'image' | 'views'>): string | null {
  if (draft.mode === 'image') return draft.image === null ? null : `image:${draft.image.prepared.id}`
  if (draft.mode === 'multiview') {
    const ids = Object.entries(draft.views)
      .flatMap(([slot, view]) => (view === undefined ? [] : [`${slot}=${view.prepared.id}`]))
      .sort()
    return ids.length === 0 ? null : `views:${ids.join(',')}`
  }
  return null
}

export interface BatchReview {
  /** null = the default name ("批量 <date>"). */
  name: string | null
  /** by row key (`batchRowKeys`) */
  names: Record<string, string>
  types: Record<string, AssetTypeId>
  /** One type for all rows, null = recognise each row. */
  typeAll: AssetTypeId | null
  slugs: Record<string, string>
  lock: boolean
  /** null = the style row's own fragment */
  styleEn: string | null
  styleZh: string | null
  append: boolean
  reference: InputImage | null
  budget: number | null
}

export const NO_BATCH_REVIEW: BatchReview = { name: null, names: {}, types: {}, typeAll: null, slugs: {}, lock: true, styleEn: null, styleZh: null, append: true, reference: null, budget: null }

export interface ConceptSession {
  brief: string
  prompt: string
  negative: string
  count: number
  ratio: ImageAspectRatio
  /** null = the model's lowest tier */
  tier: ImageResolutionTier | null
  results: InputImage[]
  /** Images that came back as one labelled set (native four views), by request key. */
  sets: Array<{ key: string; views: Partial<Record<ViewSlot, ImageId>> }>
  selected: string | null
  note: string
}

export interface SubmittedText {
  jobId: JobId
  director: DirectorResult | null
  directorBrief: string | null
  directorAdoption: DirectorAdoption | null
}

export type SingleMode = Exclude<InputMode, 'batch'>

/** Last submission of an input mode, for 恢复上一条. Kept in window storage. */
export interface LastInput {
  selection: PresetSelection | null
  prompt: string
  negativePrompt: string
  imageId: ImageId | null
  views: Partial<Record<ViewSlot, ImageId>>
}

export type LastInputs = Partial<Record<SingleMode, LastInput>>

const LAST_INPUTS_KEY = 'modelwright.generate.lastInputs'

function isImageId(value: unknown): value is ImageId {
  return isId('img', value)
}

function readLastInput(value: unknown): LastInput | null {
  if (!isRecord(value) || typeof value['prompt'] !== 'string') return null
  const stored = value['selection']
  const selection = isRecord(stored) && typeof stored['assetType'] === 'string' && typeof stored['platform'] === 'string' && typeof stored['style'] === 'string' && isRecord(stored['overrides']) ? (stored as unknown as PresetSelection) : null
  const views: Partial<Record<ViewSlot, ImageId>> = {}
  if (isRecord(value['views'])) {
    for (const slot of VIEW_SLOTS) {
      const id = value['views'][slot]
      if (isImageId(id)) views[slot] = id
    }
  }
  return {
    selection,
    prompt: value['prompt'],
    negativePrompt: typeof value['negativePrompt'] === 'string' ? value['negativePrompt'] : '',
    imageId: isImageId(value['imageId']) ? value['imageId'] : null,
    views
  }
}

function readLastInputs(): LastInputs {
  const stored = readStored(LAST_INPUTS_KEY)
  if (!isRecord(stored)) return {}
  const out: LastInputs = {}
  for (const mode of ['text', 'image', 'multiview'] as const) {
    const entry = readLastInput(stored[mode])
    if (entry !== null) out[mode] = entry
  }
  return out
}

const TYPED_KEY = 'modelwright.generate.typed'

type Typed = Pick<DraftState, 'mode' | 'prompt' | 'negativePrompt' | 'batchPrompts'>

/** Text typed and not submitted, from before the restart. */
function readTyped(): Partial<Typed> {
  const stored = readStored(TYPED_KEY)
  if (!isRecord(stored)) return {}
  const out: Partial<Typed> = {}
  const mode = INPUT_MODES.find((id) => id === stored['mode'])
  if (mode !== undefined) out.mode = mode
  for (const key of ['prompt', 'negativePrompt', 'batchPrompts'] as const) {
    const text = stored[key]
    if (typeof text === 'string') out[key] = text
  }
  return out
}

function lastInputOf(state: Pick<DraftState, 'mode' | 'prompt' | 'negativePrompt' | 'image' | 'views'>, selection: PresetSelection | null): LastInput | null {
  const base = { selection, prompt: '', negativePrompt: '', imageId: null, views: {} }
  switch (state.mode) {
    case 'text':
      return state.prompt.trim() === '' ? null : { ...base, prompt: state.prompt, negativePrompt: state.negativePrompt }
    case 'image':
      return state.image === null ? null : { ...base, imageId: state.image.prepared.id }
    case 'multiview': {
      const views: Partial<Record<ViewSlot, ImageId>> = {}
      for (const slot of VIEW_SLOTS) {
        const entry = state.views[slot]
        if (entry !== undefined) views[slot] = entry.prepared.id
      }
      return Object.keys(views).length === 0 ? null : { ...base, views }
    }
    case 'batch':
      return null
  }
}

export interface DraftState {
  mode: InputMode
  // text
  prompt: string
  negativePrompt: string
  textRoute: TextRoute
  /** Request id of the "AI 优化" on its way, null once its prompt is gone. */
  directing: string | null
  directError: AppError | null
  director: DirectorResult | null
  directorBrief: string | null
  directorAdoption: DirectorAdoption | null
  // image
  image: PreparedInput | null
  // multi-view
  views: Partial<Record<ViewSlot, PreparedInput>>
  viewFindings: ImageFinding[]
  // batch
  batchPrompts: string
  batchImages: PreparedInput[]
  batchReview: BatchReview
  // concept images
  conceptSession: ConceptSession | null
  // preset
  /** null = follow `settings.defaults.preset`. */
  selection: PresetSelection | null
  selectionTouched: boolean
  /** Becomes the default preset. False when another screen set the selection for one asset (`endOneAsset`). */
  selectionRemembered: boolean
  // provider and parameters
  /** null = the app's default provider (when usable). */
  provider: Model3dProviderId | null
  /** Set by another screen for one asset, goes before `provider` (`endOneAsset`). */
  providerForOne: Model3dProviderId | null
  shownProvider: Model3dProviderId | null
  /** The panel changed provider because the key was removed. Shown until dismissed. */
  providerNotice: { from: Model3dProviderId; to: Model3dProviderId } | null
  paramEdits: Partial<Omit<GenerationParams, 'extra'>>
  extraEdits: Record<string, JsonValue>
  removedChain: ChainOp[]
  /** Steps that keep an earlier recipe's parameters. */
  chainKept: KeptSteps
  // naming
  /** null = derived from the input. */
  name: string | null
  /** null = suggested from name, prompt or asset type */
  slug: string | null
  category: AssetCategory | null
  tags: string[]
  /** Adds a new version to the open asset. */
  toCurrentAsset: boolean
  // footer
  /** null = follow `settings.defaults.oneClick`. */
  oneClick: OneClickOptions | null
  /** Set by another screen for one asset, goes before `oneClick` (`endOneAsset`). */
  oneClickForOne: OneClickOptions | null
  costConfirmed: number | null
  rightsConfirmed: boolean
  /** A press is being checked or sent. */
  submitting: boolean
  confirmation: PendingConfirmation | null
  // panel
  open: Record<StepId, boolean>
  work: ImageWork | null
  /** `files`: names of the pictures of the batch that could not be used. */
  imageError: { target: ImageWork['target']; error: AppError; files?: string[] } | null
  sheetNote: { parts: number; placed: number; confident: boolean; assigned: boolean } | null
  lastJobId: JobId | null
  lastSubmitted: SubmittedText | null
  lastInputs: LastInputs
}

interface DraftActions {
  patch: (patch: Partial<DraftState>) => void
  setMode: (mode: InputMode) => void
  /** `touched`: picked by hand. `remembered`: becomes the default preset, by default as before. */
  setSelection: (selection: PresetSelection, touched?: boolean, remembered?: boolean) => void
  setOverrides: (patch: Partial<PresetOverrides>, base: PresetSelection) => void
  /** By hand: holds for this asset and the next ones. */
  setProvider: (provider: Model3dProviderId) => void
  setParam: <K extends keyof Omit<GenerationParams, 'extra'>>(key: K, value: GenerationParams[K]) => void
  resetParam: (key: keyof Omit<GenerationParams, 'extra'>) => void
  setExtra: (key: string, value: JsonValue | undefined) => void
  toggleChain: (op: ChainOp) => void
  /** By hand: holds for this asset and the next ones. */
  setOneClick: (patch: Partial<OneClickOptions>, defaults: OneClickOptions) => void
  setOpen: (step: StepId, open: boolean) => void
  setImage: (image: PreparedInput | null) => void
  setView: (slot: ViewSlot, image: PreparedInput | null) => void
  swapViews: (a: ViewSlot, b: ViewSlot) => void
  /** Clears input and naming, keeps provider, preset and parameters unless they were set for this asset. */
  submitted: (jobId: JobId, selection?: PresetSelection | null) => void
  /** Starts the next asset without a submission. */
  clearInput: () => void
}

const initial: DraftState = {
  mode: 'image',
  prompt: '',
  negativePrompt: '',
  textRoute: 'direct',
  directing: null,
  directError: null,
  director: null,
  directorBrief: null,
  directorAdoption: null,
  image: null,
  views: {},
  viewFindings: [],
  batchPrompts: '',
  batchImages: [],
  batchReview: NO_BATCH_REVIEW,
  conceptSession: null,
  selection: null,
  selectionTouched: false,
  selectionRemembered: true,
  provider: null,
  providerForOne: null,
  shownProvider: null,
  providerNotice: null,
  paramEdits: {},
  extraEdits: {},
  removedChain: [],
  chainKept: {},
  name: null,
  slug: null,
  category: null,
  tags: [],
  toCurrentAsset: false,
  oneClick: null,
  oneClickForOne: null,
  costConfirmed: null,
  rightsConfirmed: false,
  submitting: false,
  confirmation: null,
  open: { input: true, preset: false, params: false, preflight: true },
  work: null,
  imageError: null,
  sheetNote: null,
  lastJobId: null,
  lastSubmitted: null,
  lastInputs: {}
}

const clearedInput = {
  prompt: '',
  negativePrompt: '',
  directing: null,
  directError: null,
  director: null,
  directorBrief: null,
  directorAdoption: null,
  image: null,
  views: {},
  viewFindings: [],
  batchPrompts: '',
  batchImages: [],
  batchReview: NO_BATCH_REVIEW,
  conceptSession: null,
  name: null,
  slug: null,
  category: null,
  tags: [],
  toCurrentAsset: false,
  costConfirmed: null,
  rightsConfirmed: false,
  confirmation: null,
  work: null,
  imageError: null,
  sheetNote: null
}

export const NO_EDITS = { paramEdits: {}, extraEdits: {}, removedChain: [], chainKept: {} } satisfies Partial<DraftState>

/** Drops what another screen set for one asset, and the size "AI 优化" gave it. */
export function endOneAsset({ selection, selectionRemembered, providerForOne }: Pick<DraftState, 'selection' | 'selectionRemembered' | 'providerForOne'>): Partial<DraftState> {
  const ended = { oneClickForOne: null, providerForOne: null, ...(selectionRemembered && providerForOne === null ? {} : NO_EDITS) }
  if (!selectionRemembered) return { ...ended, selection: null, selectionTouched: false, selectionRemembered: true }
  if (selection?.overrides.sizeSource !== 'llm') return ended
  return { ...ended, selection: { ...selection, overrides: { ...selection.overrides, sizeMeters: null, sizeSubtype: null, sizeSource: null } } }
}

function imagesOf(state: Pick<DraftState, 'image' | 'views' | 'batchImages'>): InputImage[] {
  const out: InputImage[] = []
  if (state.image !== null) out.push(state.image.prepared)
  for (const view of Object.values(state.views)) if (view !== undefined) out.push(view.prepared)
  for (const item of state.batchImages) out.push(item.prepared)
  return out
}

export const useDraft = create<DraftState & DraftActions>()((set, get) => ({
  ...initial,
  ...readTyped(),
  lastInputs: readLastInputs(),
  patch: (patch) => set(patch),
  setMode: (mode) => set({ mode }),
  setSelection: (selection, touched = true, remembered = get().selectionRemembered) => {
    const now = get()
    // a recipe's rig step fits its own type only
    const chainKept = now.selection?.assetType === selection.assetType ? now.chainKept : {}
    set({ selection, selectionTouched: now.selectionTouched || touched, selectionRemembered: remembered, chainKept })
  },
  setOverrides: (patch, base) => set({ selection: { ...base, overrides: { ...base.overrides, ...patch } } }),
  setProvider: (provider) => {
    const now = get()
    // parameters and chain steps belong to one provider's catalog
    const same = (now.providerForOne ?? now.provider) === provider
    set({ provider, providerForOne: null, providerNotice: null, ...(same ? {} : NO_EDITS) })
  },
  setParam: (key, value) => set({ paramEdits: { ...get().paramEdits, [key]: value } }),
  resetParam: (key) => {
    const { [key]: _dropped, ...rest } = get().paramEdits
    set({ paramEdits: rest })
  },
  setExtra: (key, value) => {
    const { [key]: _dropped, ...rest } = get().extraEdits
    set({ extraEdits: value === undefined ? rest : { ...rest, [key]: value } })
  },
  toggleChain: (op) => {
    const removed = get().removedChain
    set({ removedChain: removed.includes(op) ? removed.filter((entry) => entry !== op) : [...removed, op] })
  },
  setOneClick: (patch, defaults) => {
    const { oneClick, oneClickForOne } = get()
    set({ oneClick: { ...(oneClick ?? defaults), ...patch }, oneClickForOne: oneClickForOne === null ? null : { ...oneClickForOne, ...patch } })
  },
  setOpen: (step, open) => set({ open: { ...get().open, [step]: open } }),
  setImage: (image) => {
    const previous = get().image
    if (previous !== null && previous.prepared.id !== image?.prepared.id) forgetSessions([previous.prepared.id])
    set({ image })
  },
  setView: (slot, image) => {
    const views = { ...get().views }
    const previous = views[slot]
    if (previous !== undefined && previous.prepared.id !== image?.prepared.id) forgetSessions([previous.prepared.id])
    if (image === null) delete views[slot]
    else views[slot] = image
    set({ views, viewFindings: previous !== undefined && previous.prepared.id === image?.prepared.id ? get().viewFindings : [] })
  },
  swapViews: (a, b) => {
    const views = { ...get().views }
    const first = views[a]
    const second = views[b]
    if (second === undefined) delete views[a]
    else views[a] = second
    if (first === undefined) delete views[b]
    else views[b] = first
    set({ views, viewFindings: [] })
  },
  submitted: (jobId, selection = null) => {
    const now = get()
    forgetSessions(imagesOf(now).map((image) => image.id))
    const last = lastInputOf(now, selection ?? now.selection)
    const lastInputs = last === null || now.mode === 'batch' ? now.lastInputs : { ...now.lastInputs, [now.mode]: last }
    if (lastInputs !== now.lastInputs) writeStored(LAST_INPUTS_KEY, lastInputs)
    set({
      ...clearedInput,
      ...endOneAsset(now),
      lastJobId: jobId,
      lastSubmitted: now.mode === 'text' ? { jobId, director: now.director, directorBrief: now.directorBrief, directorAdoption: now.directorAdoption } : null,
      lastInputs
    })
  },
  clearInput: () => {
    forgetSessions(imagesOf(get()).map((image) => image.id))
    set({ ...clearedInput, ...endOneAsset(get()) })
  }
}))

registerReset(() => {
  forgetSessions()
  forgetOwnership()
  useDraft.setState(initial)
})

useDraft.subscribe((state, before) => {
  if (state.mode === before.mode && state.prompt === before.prompt && state.negativePrompt === before.negativePrompt && state.batchPrompts === before.batchPrompts) return
  writeStored(TYPED_KEY, { mode: state.mode, prompt: state.prompt, negativePrompt: state.negativePrompt, batchPrompts: state.batchPrompts } satisfies Typed)
})

let savingPreset = false

/** Makes the panel's type, platform and style the default preset. */
export async function savePreset(selection: PresetSelection): Promise<void> {
  savingPreset = true
  try {
    await useSettingsStore.getState().patch({ defaults: { preset: { ...selection, overrides: { ...NO_PRESET_OVERRIDES } } } })
  } finally {
    savingPreset = false
  }
}

// The last choice counts: a default changed on another page replaces the panel's own.
useSettingsStore.subscribe(({ settings }, { settings: before }) => {
  if (settings === null || before === null) return
  const draft = useDraft.getState()
  const { defaultProvider } = settings.model3d
  if (defaultProvider !== before.model3d.defaultProvider) {
    const same = (draft.providerForOne ?? draft.provider) === defaultProvider
    useDraft.setState({ provider: null, providerForOne: null, providerNotice: null, ...(same ? {} : NO_EDITS) })
  }
  const { preset, oneClick } = settings.defaults
  if (!savingPreset && !samePreset(preset, before.defaults.preset) && draft.selection !== null && !samePreset(preset, draft.selection)) {
    useDraft.setState({ selection: null, selectionRemembered: true, chainKept: {} })
  }
  const changed = Object.entries(oneClick).filter(([key, value]) => value !== before.defaults.oneClick[key as keyof OneClickOptions])
  if (changed.length === 0) return
  const next = Object.fromEntries(changed)
  useDraft.setState({ oneClick: draft.oneClick && { ...draft.oneClick, ...next }, oneClickForOne: draft.oneClickForOne && { ...draft.oneClickForOne, ...next } })
})

/** Stored pictures the draft refers to, in any mode (lib/imageHolds.ts). Without `lastInputs`. */
function draftImageIds(state: Pick<DraftState, 'image' | 'views' | 'batchImages' | 'conceptSession' | 'batchReview'>): ImageId[] {
  const ids: ImageId[] = []
  const entries = [state.image, ...Object.values(state.views), ...state.batchImages]
  for (const entry of entries) {
    if (entry === null || entry === undefined) continue
    ids.push(entry.prepared.id)
    if (entry.source !== null) ids.push(entry.source.id)
  }
  for (const result of state.conceptSession?.results ?? []) ids.push(result.id)
  for (const set of state.conceptSession?.sets ?? []) for (const id of Object.values(set.views)) if (id !== undefined) ids.push(id)
  if (state.batchReview.reference !== null) ids.push(state.batchReview.reference.id)
  return ids
}

registerImageHolder('generate', () => draftImageIds(useDraft.getState()))
