// Pure helpers of the generate panel, driven by the provider's catalog data.

import { clamp } from '@shared/common'
import type { ImageId, JsonValue, Locale } from '@shared/common'
import type { ImageFinding, InputImage, ViewSlot } from '@shared/domain/image'
import { ASSET_BRIEF_MAX } from '@shared/domain/job'
import type { GenerateInput } from '@shared/domain/job'
import { LIST_MARK, SLUG_RE, assignSlugs, describeSlug, isMachineName, namesTheItem } from '@shared/naming'
import type { SlugSuggestion } from '@shared/naming'
import type { PreflightReport } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { AssetTypeId, MappingNote, PresetInputMode, PresetSelection, ProviderPresetMapping } from '@shared/domain/preset'
import type { DirectorResult, ImageReview } from '@shared/domain/prompt'
import { chainRequest } from '@shared/domain/provider'
import type {
  ChainOpSpec,
  CloudRequest,
  CostEstimate,
  ExtraParamSpec,
  GenerateOp,
  GenerateRequest,
  GenerationParams,
  ImageInput,
  IntRange,
  Model3dDescriptor,
  Model3dProviderCatalog,
  Model3dProviderId,
  MultiviewCaps,
  ParamIssue,
  TextureQuality
} from '@shared/domain/provider'
import type { AvailableSlug, IpcReq } from '@shared/ipc/contract'
import { orderViews, viewSetStatus, viewSlotsFor } from '@/features/imageprep/engine'
import type { PreparedInput } from '@/features/imageprep'
import type { DraftState, InputMode } from './store'

/** Placeholder so that `providers:validate` can check the form before an image is chosen. */
export const PLACEHOLDER_IMAGE = 'img_00000000000000000000' as ImageId

/** Limit of `jobs:create`. */
export const NAME_MAX = 120
export { SLUG_RE, cleanSlugInput } from '@shared/naming'
/** Limit of `jobs:createBatch`. */
export const BATCH_MAX = 200

export type InputIssue = 'prompt' | 'image' | 'front' | 'views' | 'batch' | 'preparing' | 'unsupported' | 'provider'

export function opOf(mode: InputMode, draft: Pick<DraftState, 'batchPrompts' | 'batchImages'>): GenerateOp {
  if (mode === 'text') return 'text_to_3d'
  if (mode === 'multiview') return 'multiview_to_3d'
  if (mode === 'batch') return batchPromptsOf(draft.batchPrompts).length > 0 || draft.batchImages.length === 0 ? 'text_to_3d' : 'image_to_3d'
  return 'image_to_3d'
}

export function batchPromptsOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** Keyed by the prompt text, numbered when it repeats, to survive edits of other lines. */
export function batchRowKeys(prompts: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return prompts.map((prompt) => {
    const nth = (seen.get(prompt) ?? 0) + 1
    seen.set(prompt, nth)
    return nth === 1 ? `p:${prompt}` : `p:${prompt}#${nth}`
  })
}

export function withoutBatchPrompt(text: string, index: number): string {
  return batchPromptsOf(text)
    .filter((_, i) => i !== index)
    .join('\n')
}

/** Empty = no multi-view. Unless the model is `pinned`, a sibling model with multi-view counts too. */
export function multiviewSlots(catalog: Model3dProviderCatalog, model: Model3dDescriptor | null, pinned: boolean): ViewSlot[] {
  if (catalog.multiview === null) return []
  const takesViews = (entry: Model3dDescriptor): boolean => entry.ops.includes('multiview_to_3d')
  if (model !== null && takesViews(model)) return viewSlotsFor(catalog.multiview, model.id)
  if (model !== null && pinned) return []
  const capable = catalog.models.find((entry) => entry.status !== 'deprecated' && takesViews(entry)) ?? catalog.models.find(takesViews)
  return capable === undefined ? [] : viewSlotsFor(catalog.multiview, capable.id)
}

export function presetInputMode(draft: Pick<DraftState, 'mode' | 'views' | 'batchPrompts' | 'batchImages'>): PresetInputMode {
  if (draft.mode === 'multiview') {
    // empty until pictures are loaded
    const views = (Object.keys(draft.views) as ViewSlot[]).filter((slot) => draft.views[slot] !== undefined)
    return { mode: 'multiview', views }
  }
  if (draft.mode === 'text') return { mode: 'text' }
  if (draft.mode === 'batch') return opOf('batch', draft) === 'text_to_3d' ? { mode: 'text' } : { mode: 'image' }
  return { mode: 'image' }
}

export function inputOf(draft: DraftState, caps: MultiviewCaps | null, modelId: string | null): { input: GenerateInput | null; issue: InputIssue | null } {
  switch (draft.mode) {
    case 'text': {
      const prompt = draft.prompt.trim()
      if (prompt.length === 0) return { input: null, issue: 'prompt' }
      const negative = draft.negativePrompt.trim()
      return { input: { mode: 'text', prompt, negativePrompt: negative.length > 0 ? negative : null }, issue: null }
    }
    case 'image':
      if (draft.image === null) return { input: null, issue: draft.work?.target === 'image' ? 'preparing' : 'image' }
      return { input: { mode: 'image', imageId: draft.image.prepared.id }, issue: null }
    case 'multiview': {
      const status = viewSetStatus(draft.views, caps, modelId)
      if (status.missing.includes('front')) return { input: null, issue: 'front' }
      if (!status.ok) return { input: null, issue: 'views' }
      const views: Partial<Record<ViewSlot, ImageId>> = {}
      for (const { slot, value } of orderViews(draft.views, caps)) views[slot] = value.prepared.id
      return { input: { mode: 'multiview', views }, issue: null }
    }
    case 'batch':
      return { input: null, issue: 'batch' }
  }
}

export function findingsOf(draft: DraftState): ImageFinding[] {
  if (draft.mode === 'image') return draft.image?.findings ?? []
  if (draft.mode !== 'multiview') return []
  const out: ImageFinding[] = []
  for (const [slot, entry] of Object.entries(draft.views) as Array<[ViewSlot, PreparedInput | undefined]>) {
    if (entry === undefined) continue
    for (const finding of entry.findings) out.push({ ...finding, view: finding.view ?? slot })
  }
  return [...out, ...draft.viewFindings]
}

export type DirectorInput = NonNullable<IpcReq<'preflight:run'>['director']>

/** null = not asked. In text mode the answer counts while the prompt is the one it was asked about or wrote. */
export function directorOf(draft: DraftState): DirectorInput | null {
  if (draft.mode === 'text') {
    return draft.director !== null && directorCurrent(draft) ? { warnings: draft.director.warnings, imageReviews: [], source: draft.director.source } : null
  }
  const reviews: ImageReview[] = []
  if (draft.mode === 'image' && draft.image?.review) reviews.push(draft.image.review)
  if (draft.mode === 'multiview') for (const entry of Object.values(draft.views)) if (entry?.review) reviews.push(entry.review)
  return reviews.length > 0 ? { warnings: [], imageReviews: reviews, source: 'llm' } : null
}

/** The preset's parameters with the user's edits. A chosen model without a low-poly mode turns the preset's low poly off. */
export function mergeParams(base: GenerationParams, edits: DraftState['paramEdits'], extraEdits: Record<string, JsonValue>, models: readonly Model3dDescriptor[]): GenerationParams {
  const chosen = models.find((model) => model.id === edits.model)
  const lowPoly = base.lowPoly && (chosen === undefined || chosen.features.includes('low_poly'))
  return { ...base, lowPoly, ...edits, extra: { ...base.extra, ...extraEdits } }
}

/** Size and budget overrides belong to one asset type, another type drops them. A budget set for this asset alone (`forOne`) stays. */
export function changePreset(selection: PresetSelection, patch: Partial<Omit<PresetSelection, 'overrides'>>, forOne: boolean): PresetSelection {
  const { overrides } = selection
  const keep = patch.assetType === undefined || patch.assetType === selection.assetType
  const budget = forOne ? { tris: overrides.tris, texturePx: overrides.texturePx, quad: overrides.quad } : {}
  return { ...selection, ...patch, overrides: keep ? overrides : { ...NO_PRESET_OVERRIDES, ...budget } }
}

/** Takes over the type, style and size "AI 优化" suggests. */
export function directorPreset(selection: PresetSelection, asset: DirectorResult['asset'], forOne: boolean): PresetSelection {
  const next = changePreset(selection, { assetType: asset.assetType, style: asset.style }, forOne)
  const size = {
    sizeSubtype: asset.sizeSubtype,
    sizeMeters: asset.sizeSubtype !== null ? null : asset.sizeMeters,
    sizeSource: asset.sizeSubtype !== null || asset.sizeMeters !== null ? ('llm' as const) : null
  }
  return { ...next, overrides: { ...next.overrides, ...size } }
}

export function draftGenerateRequest(draft: DraftState, provider: Model3dProviderId, op: GenerateOp, params: GenerationParams): GenerateRequest {
  if (op === 'text_to_3d') {
    const prompt = draft.mode === 'text' ? draft.prompt.trim() : ''
    const negative = draft.negativePrompt.trim()
    return { op, provider, prompt: prompt.length > 0 ? prompt : 'draft', negativePrompt: draft.mode === 'text' && negative.length > 0 ? negative : null, params }
  }
  if (op === 'image_to_3d') {
    return { op, provider, image: { kind: 'library', imageId: draft.mode === 'image' && draft.image !== null ? draft.image.prepared.id : PLACEHOLDER_IMAGE }, params }
  }
  const views: Partial<Record<ViewSlot, ImageInput>> = {}
  for (const [slot, entry] of Object.entries(draft.views) as Array<[ViewSlot, PreparedInput | undefined]>) {
    if (entry !== undefined) views[slot] = { kind: 'library', imageId: entry.prepared.id }
  }
  if (views.front === undefined) views.front = { kind: 'library', imageId: PLACEHOLDER_IMAGE }
  return { op, provider, views, params }
}

export function draftChain(provider: Model3dProviderId, generate: GenerateRequest, chain: readonly ChainOpSpec[]): CloudRequest[] {
  return [generate, ...chain.map((spec) => chainRequest(spec, provider))]
}

export function isInputIssue(issue: ParamIssue): boolean {
  return /^(prompt|negativePrompt|image|views)(\.|$)/.test(issue.path)
}

export function faceRange(model: Model3dDescriptor, params: Pick<GenerationParams, 'lowPoly' | 'topology' | 'geometryQuality'>): IntRange | null {
  const quad = params.topology === 'quad'
  if (params.lowPoly && model.features.includes('low_poly')) return quad ? (model.facesLowPolyQuad ?? model.facesLowPoly) : model.facesLowPoly
  if (quad) return model.facesQuad ?? model.faces
  if (params.geometryQuality === 'detailed' && model.faces !== null && model.facesDetailedMax !== null) return { min: model.faces.min, max: model.facesDetailedMax }
  return model.faces
}

/** The director counts triangles, a quad target counts quads. */
export function directorFaces(model: Model3dDescriptor, suggested: DirectorResult['params']): number {
  if (suggested.topology !== 'quad' || !model.features.includes('quad')) return suggested.targetFaces
  const quads = Math.round(suggested.targetFaces / 2)
  const range = faceRange(model, { topology: 'quad', lowPoly: suggested.lowPoly && model.features.includes('low_poly'), geometryQuality: 'standard' })
  return range === null ? quads : clamp(quads, range.min, range.max)
}

/** `standard` is always there. */
export function textureQualities(model: Model3dDescriptor): TextureQuality[] {
  const out: TextureQuality[] = []
  if (model.features.includes('texture_fast')) out.push('fast')
  out.push('standard')
  if (model.features.includes('texture_detailed')) out.push('detailed')
  if (model.features.includes('texture_extreme')) out.push('extreme')
  return out
}

/** Catalog extras for an op and model, without `asset_type`, which the mapper fills from step ②. */
export function extrasFor(catalog: Model3dProviderCatalog, op: GenerateOp, model: string | null): ExtraParamSpec[] {
  return catalog.extras.filter((spec) => spec.op === op && spec.key !== 'asset_type' && (spec.models === undefined || (model !== null && spec.models.includes(model))))
}

/** Notes of `presets:map` about the model the preset picks. */
const MODEL_NOTES: readonly string[] = [
  'quad_rig_triangles',
  'model_raised_for_faces',
  'geometry_detailed_selected',
  'geometry_detailed_requested',
  'faces_not_controllable',
  'faces_raised_to_minimum',
  'faces_lowered_to_maximum',
  'parts_faces_raised',
  'pbr_unsupported',
  'pose_unsupported',
  'auto_size_unsupported',
  'delight_unsupported',
  'multiview_view_unsupported'
]

const QUAD_NOTES: readonly string[] = ['quad_not_decimated_locally']
const TRIANGLE_NOTES: readonly string[] = ['quad_rig_triangles', 'local_decimation']

/** The mapping's notes that hold for `model` and `topology`, which can differ from the preset's choice. */
export function notesFor(mapping: Pick<ProviderPresetMapping, 'params' | 'notes'>, model: string, topology: GenerationParams['topology']): MappingNote[] {
  const quad = topology === 'quad'
  return mapping.notes.filter(({ code }) => {
    if (QUAD_NOTES.includes(code)) return quad
    if (TRIANGLE_NOTES.includes(code) && quad) return false
    return model === mapping.params.model || !MODEL_NOTES.includes(code)
  })
}

const HD_BUDGET_FALLBACK = 2_000_000

/** "高精度模型" on Home: highest face count, and the largest texture if the provider has a detailed tier. */
export function highDetailTarget(catalog: Model3dProviderCatalog, op: GenerateOp): { tris: number; texturePx: number } {
  let best: Model3dDescriptor | null = null
  let bestFaces = 0
  const usable = catalog.models.filter((model) => model.status !== 'deprecated' && model.ops.includes(op))
  const stable = usable.filter((model) => model.status === 'stable')
  for (const model of stable.length > 0 ? stable : usable) {
    const max = Math.max(model.facesDetailedMax ?? 0, model.faces?.max ?? 0)
    if (max > bestFaces) {
      best = model
      bestFaces = max
    }
  }
  if (best === null) return { tris: HD_BUDGET_FALLBACK, texturePx: 2048 }
  return { tris: bestFaces, texturePx: best.features.includes('texture_detailed') ? 4096 : 2048 }
}

export function stem(name: string): string {
  const cut = name.replace(/\.[A-Za-z0-9]{2,5}$/, '')
  return cut.length > 0 ? cut : name
}

function nameOfImage(image: InputImage | null | undefined): string | null {
  if (image === null || image === undefined) return null
  return image.origin.type === 'file' ? stem(image.origin.name) : null
}

const HAN = /[㐀-鿿豈-﫿]/
const KANA = /[\u3040-\u30ff]/
const NAME_FROM_BRIEF_MAX = 24
const DANGLING = new Set(['a', 'an', 'the', 'with', 'and', 'or', 'of', 'in', 'on', 'at', 'for', 'to', 'by', 'from', 'made', 'its', 'that'])

/** Appends the style unless the prompt names it already. Chinese prompts get the Chinese text. */
export function withBatchStyle(prompt: string, styleEn: string, styleZh: string): string {
  const chinese = HAN.test(prompt) && !KANA.test(prompt)
  const style = (chinese ? styleZh : styleEn).trim()
  const lead = (style.split(/[,，]/)[0] ?? '').trim().toLowerCase()
  if (style.length === 0 || (lead.length > 0 && prompt.toLowerCase().includes(lead))) return prompt
  return `${prompt}${chinese ? '，' : ', '}${style}`
}

export interface DirectorAdoption {
  requestId: string
  prompt: string
  replaced: string
  /** What the user typed originally, across repeated adoptions. */
  own: string
  /** Set when a suggestion was optimised again. */
  previous: DirectorAdoption | null
}

/** null once the text was edited by hand. */
function adoptionInPlace(draft: Pick<DraftState, 'prompt' | 'directorAdoption'>): DirectorAdoption | null {
  const adoption = draft.directorAdoption
  return adoption !== null && draft.prompt.trim() === adoption.prompt.trim() ? adoption : null
}

export function adoptDirector(draft: Pick<DraftState, 'prompt' | 'directorAdoption'>, result: Pick<DirectorResult, 'requestId' | 'model3d'>): Pick<DraftState, 'prompt' | 'directorAdoption'> {
  const earlier = adoptionInPlace(draft)
  const prompt = result.model3d.promptEn
  return { prompt, directorAdoption: { requestId: result.requestId, prompt, replaced: draft.prompt, own: earlier?.own ?? draft.prompt, previous: earlier } }
}

export function restoreBeforeDirector(draft: Pick<DraftState, 'prompt' | 'directorAdoption'>, result: Pick<DirectorResult, 'requestId'>): Pick<DraftState, 'prompt' | 'directorAdoption'> | null {
  const adoption = adoptionInPlace(draft)
  if (adoption === null || adoption.requestId !== result.requestId) return null
  return { prompt: adoption.replaced, directorAdoption: adoption.previous }
}

function briefOf(draft: Pick<DraftState, 'prompt' | 'directorAdoption'>): string {
  return adoptionInPlace(draft)?.own ?? draft.prompt
}

/** First clause that names the thing. Of a bilingual one ("骑士长剑 a knight sword"), the UI language's part. */
function nameFromBrief(brief: string, locale: Locale): string {
  const clauses = brief
    // list number ("1.木桶")
    .replace(LIST_MARK, '')
    .split(/[\n。!！?？;；,，、:：]|\.(?=\s|$)/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  // skip leading style clauses (卡通风格，木桶 is a 木桶), like the engine name does
  const clause = (clauses.find(namesTheItem) ?? clauses[0] ?? '').replace(/\s+/g, ' ')
  if (clause.length === 0) return ''
  const words = clause.split(' ')
  const own = (word: string): boolean => (HAN.test(word) || KANA.test(word)) === (locale !== 'en')
  const start = words.findIndex(own)
  // More than one language change means a phrase with foreign words ("一个带 LED 灯的机器人"), kept whole.
  const turns = words.filter((word, index) => index > 0 && own(word) !== own(words[index - 1] ?? '')).length
  let picked = clause
  if (start >= 0 && turns === 1) {
    let end = start
    while (end < words.length && own(words[end] ?? '')) end++
    picked = words.slice(start, end).join(' ')
  }
  if (picked.length <= NAME_FROM_BRIEF_MAX) return picked
  const cut = picked.slice(0, NAME_FROM_BRIEF_MAX)
  const space = cut.lastIndexOf(' ')
  // "a wooden crate with iron corners" becomes "a wooden crate", without the "with"
  const kept = (space >= 8 ? cut.slice(0, space) : cut).trim().split(' ')
  while (kept.length > 1 && DANGLING.has((kept[kept.length - 1] ?? '').toLowerCase())) kept.pop()
  return kept.join(' ')
}

export function nameOfPrompt(prompt: string, locale: Locale): string {
  const named = nameFromBrief(briefOf({ prompt, directorAdoption: null }), locale)
  return named.length > 0 ? named : prompt.trim().slice(0, NAME_FROM_BRIEF_MAX)
}

export function autoName(draft: DraftState, director: DirectorResult | null, typeLabel: string, locale: Locale): string {
  if (draft.mode === 'text') {
    if (director !== null && director.source === 'llm') {
      const named = (locale === 'zh-CN' ? director.asset.nameZh : director.asset.nameEn).trim()
      if (named.length > 0) return named.slice(0, NAME_MAX)
    }
    const fromBrief = nameFromBrief(briefOf(draft), locale)
    return fromBrief.length > 0 ? fromBrief : typeLabel
  }
  const named = sourceStem(draft)
  if (named !== null) return named
  const fromConcept = nameFromBrief(conceptBrief(draft) ?? '', locale)
  return fromConcept.length > 0 ? fromConcept : typeLabel
}

type PictureDraft = Pick<DraftState, 'mode' | 'image' | 'views'>

function sourcesOf(draft: PictureDraft): InputImage[] {
  const entries = draft.mode === 'image' ? [draft.image] : draft.mode === 'multiview' ? Object.values(draft.views) : []
  return entries.flatMap((entry) => (entry?.source ? [entry.source] : []))
}

function sourceStem(draft: PictureDraft): string | null {
  for (const source of sourcesOf(draft)) {
    const named = nameOfImage(source)
    if (named !== null) return named
  }
  return null
}

/** Description behind a concept image, as long as the picture belongs to that concept session. */
function conceptBrief(draft: PictureDraft & Partial<Pick<DraftState, 'conceptSession'>>): string | null {
  const session = draft.conceptSession ?? null
  if (session === null || session.brief.trim().length === 0) return null
  const made = new Set<string>(session.results.map((result) => result.id))
  const fromSession = sourcesOf(draft).some(
    (source) => (source.origin.type === 'concept' && made.has(source.id)) || (source.origin.type === 'sheet_split' && made.has(source.origin.sourceImageId))
  )
  return fromSession ? session.brief : null
}

export function requestBrief(draft: Pick<DraftState, 'mode' | 'prompt' | 'directorAdoption' | 'image' | 'views'> & Partial<Pick<DraftState, 'conceptSession'>>): string | null {
  const brief = (draft.mode === 'text' ? briefOf(draft) : (sourceStem(draft) ?? conceptBrief(draft) ?? '')).trim().slice(0, ASSET_BRIEF_MAX)
  return brief.length > 0 ? brief : null
}

/** Order: typed name, LLM director's, brief, file name, asset type. Chinese becomes pinyin (木桶 -> MuTong). */
export function describeAutoSlug(draft: DraftState, director: DirectorResult | null, typeLabelEn: string): SlugSuggestion {
  const typed = (draft.name ?? '').trim()
  if (draft.mode !== 'text') return describeSlug({ name: typed.length > 0 ? typed : (sourceStem(draft) ?? ''), prompt: conceptBrief(draft), typeLabelEn })
  if (draft.name === null && director !== null && director.source === 'llm' && SLUG_RE.test(director.asset.slug)) return { slug: director.asset.slug, pinyin: false }
  return describeSlug({ name: typed, prompt: briefOf(draft), typeLabelEn })
}

export interface BatchNameRow {
  key: string
  prompt: string | null
  /** File name without extension, null for prompts and pasted or generated pictures. */
  stem: string | null
  typeLabelEn: string
}

/** `job` = a task still generating. */
export type SlugHolder = 'asset' | 'job'

export interface BatchSlug {
  slug: string
  typed: boolean
  /** Same slug as another typed row, compared case-insensitively. */
  clash: boolean
  pinyin: boolean
  brief: string | null
  /** Who already holds the wished name (`library:availableSlugs`), null = free or not answered yet. */
  heldBy: SlugHolder | null
  /** Name a taken typed slug will be stored under. */
  storedAs: string | null
}

interface RowWish {
  slug: string
  typed: boolean
  pinyin: boolean
}

function rowWishes(rows: readonly BatchNameRow[], names: Readonly<Record<string, string>>, slugs: Readonly<Record<string, string>>): RowWish[] {
  return rows.map((row) => {
    const typedSlug = slugs[row.key] ?? ''
    const typedName = (names[row.key] ?? '').trim()
    const suggestion = describeSlug(row.prompt !== null ? { name: typedName, prompt: row.prompt, typeLabelEn: row.typeLabelEn } : { name: typedName.length > 0 ? typedName : (row.stem ?? ''), typeLabelEn: row.typeLabelEn })
    const typed = SLUG_RE.test(typedSlug)
    return { slug: typed ? typedSlug : suggestion.slug, typed, pinyin: !typed && suggestion.pinyin }
  })
}

function askingOrder(wishes: readonly RowWish[]): number[] {
  const rows = wishes.map((_, index) => index)
  return [...rows.filter((index) => wishes[index]?.typed === true), ...rows.filter((index) => wishes[index]?.typed !== true)]
}

/** For `library:availableSlugs`, typed names first. `keys` = the row of each wish. */
export function batchSlugWishes(rows: readonly BatchNameRow[], names: Readonly<Record<string, string>>, slugs: Readonly<Record<string, string>>): { wishes: string[]; keys: string[] } {
  const wishes = rowWishes(rows, names, slugs)
  const order = askingOrder(wishes)
  return { wishes: order.map((index) => wishes[index]?.slug ?? ''), keys: order.map((index) => rows[index]?.key ?? '') }
}

/** `answers` match `batchSlugWishes(…).wishes` by index. Rows without one are numbered within the batch. */
export function batchSlugs(
  rows: readonly BatchNameRow[],
  names: Readonly<Record<string, string>>,
  slugs: Readonly<Record<string, string>>,
  answers: ReadonlyArray<AvailableSlug | null> | null = null
): BatchSlug[] {
  const wishes = rowWishes(rows, names, slugs)
  const answerOf = new Map<number, AvailableSlug>()
  askingOrder(wishes).forEach((row, place) => {
    const answer = answers?.[place] ?? null
    if (answer !== null) answerOf.set(row, answer)
  })
  const local = assignSlugs(wishes.map((wish, index) => (wish.typed ? wish : { slug: answerOf.get(index)?.slug ?? wish.slug, typed: false })))
  const holder = (answer: AvailableSlug | undefined): SlugHolder | null => (answer !== undefined && (answer.heldBy === 'asset' || answer.heldBy === 'job') ? answer.heldBy : null)
  return rows.map((row, index) => {
    const wish = wishes[index]
    const answer = answerOf.get(index)
    const typed = wish?.typed ?? false
    const brief = (row.prompt ?? row.stem ?? '').trim().slice(0, ASSET_BRIEF_MAX)
    return {
      slug: local[index]?.slug ?? wish?.slug ?? '',
      typed,
      clash: local[index]?.clash ?? false,
      pinyin: wish?.pinyin ?? false,
      brief: brief.length > 0 ? brief : null,
      heldBy: holder(answer),
      storedAs: typed && answer !== undefined && holder(answer) !== null ? answer.slug : null
    }
  })
}

// batch: the asset type of a row

/** What the offline director answers when no keyword matches (core/director/offline.ts). */
const UNRECOGNISED: AssetTypeId = 'prop_medium'

export function recognisedType(guess: AssetTypeId): AssetTypeId | null {
  return guess === UNRECOGNISED ? null : guess
}

/** Words the asset type is recognised from: prompt line or file name. null = nothing to read (IMG_2026…). */
export function typeBriefOf(row: Pick<BatchNameRow, 'prompt' | 'stem'>): string | null {
  const own = row.prompt !== null ? row.prompt.replace(LIST_MARK, '') : (row.stem ?? '')
  const brief = own.replace(/\s+/g, ' ').trim().slice(0, ASSET_BRIEF_MAX).trim()
  return brief.length === 0 || (row.prompt === null && isMachineName(brief)) ? null : brief
}

export type BatchTypeSource =
  | 'manual'
  | 'all'
  | 'auto'
  | 'panel'

export interface BatchType {
  type: AssetTypeId
  source: BatchTypeSource
  words: string | null
  /** Not recognised yet, `type` is a stand-in. */
  pending: boolean
}

/** Picked by hand, else applied to all, else recognised (missing key = not asked yet), else the panel's. */
export function batchTypes(
  rows: readonly Pick<BatchNameRow, 'key' | 'prompt' | 'stem'>[],
  review: { types: Readonly<Record<string, AssetTypeId>>; typeAll: AssetTypeId | null },
  recognised: ReadonlyMap<string, AssetTypeId | null>,
  panelType: AssetTypeId
): BatchType[] {
  return rows.map((row) => {
    const manual = review.types[row.key]
    if (manual !== undefined) return { type: manual, source: 'manual', words: null, pending: false }
    if (review.typeAll !== null) return { type: review.typeAll, source: 'all', words: null, pending: false }
    const words = typeBriefOf(row)
    if (words === null) return { type: panelType, source: 'panel', words: null, pending: false }
    const type = recognised.get(words)
    if (type === undefined) return { type: panelType, source: 'panel', words: null, pending: true }
    return type === null ? { type: panelType, source: 'panel', words: null, pending: false } : { type, source: 'auto', words, pending: false }
  })
}

// batch: confirmation

/** Sum of the row estimates. `partial` when some rows have no price, null when none has an estimate. */
function sumEstimates(costs: ReadonlyArray<CostEstimate | null>): CostEstimate | null {
  const known = costs.filter((cost): cost is CostEstimate => cost !== null)
  const first = known[0]
  if (first === undefined) return null
  const priced = known.filter((cost) => cost.basis !== 'unknown')
  const sum = (pick: (cost: CostEstimate) => number): number => Math.round(priced.reduce((total, cost) => total + pick(cost), 0) * 100) / 100
  const money = priced.length > 0 && priced.every((cost) => cost.money !== null && cost.money.currency === priced[0]?.money?.currency)
  return {
    provider: first.provider,
    unit: (priced[0] ?? first).unit,
    amount: sum((cost) => cost.amount),
    min: sum((cost) => cost.min),
    max: sum((cost) => cost.max),
    money: money && priced[0]?.money ? { amount: sum((cost) => cost.money?.amount ?? 0), currency: priced[0].money.currency } : null,
    lines: priced.flatMap((cost) => cost.lines),
    basis: priced.length === 0 ? 'unknown' : priced.length < costs.length || priced.some((cost) => cost.basis === 'partial') ? 'partial' : 'list_price'
  }
}

export interface BatchAsks {
  cost: boolean
  /** False when `cost` comes only from a row without an estimate. */
  overLimit: boolean
  rights: boolean
  /** null = no row could be priced */
  estimate: CostEstimate | null
}

/** Compares the batch total with `confirmCostAboveCredits`. PF-ACC-03: cost, PF-ACC-04: content rights. */
export function batchAsks(reports: readonly PreflightReport[], confirmCostAboveCredits: number): BatchAsks {
  const failing = (id: string): boolean => reports.some((report) => report.checks.some((check) => check.id === id && check.status === 'fail'))
  const estimate = sumEstimates(reports.map((report) => report.cost))
  const overLimit = estimate !== null && estimate.basis !== 'unknown' && estimate.amount > 0 && (estimate.unit !== 'credits' || estimate.amount > confirmCostAboveCredits)
  return { cost: overLimit || failing('PF-ACC-03'), overLimit, rights: failing('PF-ACC-04'), estimate }
}

export function directorCurrent(draft: Pick<DraftState, 'prompt' | 'director' | 'directorBrief'>): boolean {
  if (draft.director === null) return false
  const prompt = draft.prompt.trim()
  return prompt === (draft.directorBrief ?? '').trim() || prompt === draft.director.model3d.promptEn.trim()
}

export function cleanTags(tags: readonly string[]): string[] {
  const out: string[] = []
  for (const tag of tags) {
    const value = tag.trim().slice(0, 40)
    if (value.length > 0 && !out.includes(value)) out.push(value)
  }
  return out.slice(0, 32)
}
