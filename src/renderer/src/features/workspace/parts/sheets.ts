// Request and state machine of the part sheets (拆件建模, step two). Pure, run.ts does the calls.
import type { ImageId } from '@shared/common'
import { partSheetPrompt } from '@shared/data/parts'
import { liveImageModelId } from '@shared/data/retiredModels'
import type { ConceptEditRequest, ConceptImageRef, ImageAspectRatio, ImageModelDescriptor, ImageProviderCatalog, ImageResolutionTier, ViewSlot } from '@shared/domain/image'
import type { CheckResult, PartEntry, PartSheet, PartsPlan, SheetKind, SheetResult, SheetStatus, SheetTrial } from '@shared/domain/parts'
import { worstLevel } from '@shared/domain/parts'
import type { ImageProviderId } from '@shared/domain/provider'
import type { ImageSettings } from '@shared/domain/settings'

export interface ConceptModel {
  providerId: ImageProviderId
  modelId: string
  descriptor: ImageModelDescriptor
}

/** The default provider's model from the catalog. null = no provider, or the catalog is still loading. */
export function conceptModelOf(settings: ImageSettings, catalogs: readonly ImageProviderCatalog[] | null): ConceptModel | null {
  const providerId = settings.defaultProvider
  if (providerId === null || catalogs === null) return null
  const catalog = catalogs.find((entry) => entry.id === providerId)
  if (catalog === undefined) return null
  const asked = providerId === 'openai-compat' ? settings.openaiCompat.model : providerId === 'tripo-image' ? settings.tripoImage.model : settings.gemini.model
  // replace a retired model on the provider's own endpoint
  const modelId = providerId === 'openai-compat' ? liveImageModelId(asked, settings.openaiCompat, Date.now()) : asked
  for (const profile of catalog.profiles) {
    const found = profile.models.find((model) => model.id === modelId)
    if (found !== undefined) return { providerId, modelId, descriptor: found }
  }
  return catalog.unlistedModel === null ? null : { providerId, modelId, descriptor: catalog.unlistedModel }
}

// the request

const SHEET_RATIO: ImageAspectRatio = '4:1'
const VIEW_ORDER: readonly ViewSlot[] = ['front', 'left', 'back', 'right']
const TIER_ORDER: readonly ImageResolutionTier[] = ['4K', '2K', '1.5K', '1K']

export type PartSheetRequestProblem =
  | 'no_provider'
  | 'no_ratio' // the model cannot draw 4:1
  | 'no_refs_allowed'
  | 'no_reference'
  | 'prompt_too_long'

export interface PartSheetRequestInput {
  plan: PartsPlan
  part: PartEntry
  kind: SheetKind
  attempt: number
  locale: 'zh' | 'en'
  model: ConceptModel | null
  note?: string | null
}

export type PartSheetRequestOutcome = { ok: true; request: ConceptEditRequest } | { ok: false; problem: PartSheetRequestProblem }

/** Same seed for every attempt, a redo changes only the note. */
function sheetSeed(planId: string, partId: string, kind: SheetKind): number {
  let hash = 2166136261
  for (const char of `${planId}:${partId}:${kind}`) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash % 2147483647
}

export function sheetRequestId(planId: string, partId: string, kind: SheetKind, attempt: number): string {
  return `parts:${planId}:${partId}:${kind}:${attempt}`
}

function bestTier(tiers: readonly ImageResolutionTier[]): ImageResolutionTier {
  return TIER_ORDER.find((tier) => tiers.includes(tier)) ?? tiers[0] ?? '1K'
}

/** The whole-body sheet alone, else the views with front as subject, else the plain picture as subject. */
function referenceRefs(source: PartsPlan['source'], maxRefs: number): ConceptImageRef[] {
  if (maxRefs < 1) return []
  if (source.sheetImageId !== null) return [{ imageId: source.sheetImageId, role: 'subject' }]
  const refs: ConceptImageRef[] = []
  for (const slot of VIEW_ORDER) {
    const id = source.views[slot]
    if (id === undefined) continue
    refs.push({ imageId: id, role: refs.length === 0 ? 'subject' : 'view' })
  }
  if (refs.length > 0) return refs.slice(0, maxRefs)
  const subject = source.subjectImageId ?? null
  return subject === null ? [] : [{ imageId: subject, role: 'subject' }]
}

export function partSheetRequest(input: PartSheetRequestInput): PartSheetRequestOutcome {
  const { plan, part, kind, model } = input
  if (model === null) return { ok: false, problem: 'no_provider' }
  const { descriptor } = model
  if (!descriptor.aspectRatios.includes(SHEET_RATIO)) return { ok: false, problem: 'no_ratio' }
  if (descriptor.maxRefs < 1) return { ok: false, problem: 'no_refs_allowed' }
  const refs = referenceRefs(plan.source, descriptor.maxRefs)
  if (refs.length === 0) return { ok: false, problem: 'no_reference' }
  const others = plan.parts.filter((entry) => entry.enabled && entry.spec.id !== part.spec.id).map((entry) => entry.spec)
  const prompt = partSheetPrompt({ part: part.spec, kind, others, locale: input.locale, note: input.note ?? null })
  if (descriptor.maxPromptChars !== null && prompt.length > descriptor.maxPromptChars) return { ok: false, problem: 'prompt_too_long' }
  return {
    ok: true,
    request: {
      requestId: sheetRequestId(plan.id, part.spec.id, kind, input.attempt),
      provider: model.providerId,
      model: model.modelId,
      aspectRatio: SHEET_RATIO,
      resolutionTier: bestTier(descriptor.tiers),
      background: 'opaque',
      count: 1,
      seed: sheetSeed(plan.id, part.spec.id, kind),
      quality: 'standard',
      assetType: plan.assetType,
      style: plan.style,
      task: 'edit',
      template: 'custom',
      refs,
      prompt,
      negativePrompt: null,
      view: null,
      pose: null
    }
  }
}

// state machine: an attempt is a `trial`, its picture becomes the result after the checks

export type SheetEvent =
  | { type: 'drawing'; attempt: number }
  | { type: 'drawn'; attempt: number; imageId: ImageId }
  | { type: 'checked'; attempt: number; views: Partial<Record<ViewSlot, ImageId>>; checks: CheckResult[] }
  | { type: 'failed'; attempt: number }
  | { type: 'rechecked'; views: Partial<Record<ViewSlot, ImageId>>; checks: CheckResult[] }
  | { type: 'approved' }
  /** 恢复上一张: swaps the result with `previous`. */
  | { type: 'restore' }

export function adviceOf(checks: readonly CheckResult[], locale: 'zh' | 'en' | 'ja'): string | null {
  const failed = checks.filter((check) => check.level === 'fail').map((check) => check.text[locale] ?? check.text.en)
  return failed.length === 0 ? null : failed.join(locale === 'en' ? ' ' : '')
}

export function trialOf(sheet: PartSheet): SheetTrial | null {
  return sheet.trial ?? null
}

function statusOfChecks(checks: readonly CheckResult[]): SheetStatus {
  return worstLevel(checks) === 'pass' ? 'approved' : 'review'
}

/** Older plans kept `drawing` / `checking` and the attempt's picture on the sheet itself. */
function normalizeSheet(sheet: PartSheet): PartSheet {
  if (sheet.status !== 'drawing' && sheet.status !== 'checking') return sheet
  const empty = { status: 'failed' as const, imageId: null, views: null, checks: [] }
  if (sheet.trial !== undefined && sheet.trial !== null) return { ...sheet, ...empty, imageId: sheet.status === 'checking' ? sheet.imageId : null }
  if (sheet.attempt < 1) return { ...sheet, ...empty }
  return { ...sheet, ...empty, trial: { attempt: sheet.attempt, imageId: sheet.status === 'checking' ? sheet.imageId : null } }
}

export function normalizePlan(plan: PartsPlan): PartsPlan {
  let changed = false
  const parts = plan.parts.map((part) => {
    const geometry = normalizeSheet(part.sheets.geometry)
    const texture = normalizeSheet(part.sheets.texture)
    if (geometry === part.sheets.geometry && texture === part.sheets.texture) return part
    changed = true
    return { ...part, sheets: { geometry, texture } }
  })
  return changed ? { ...plan, parts } : plan
}

function nextSheet(sheet: PartSheet, event: SheetEvent, locale: 'zh' | 'en'): PartSheet {
  const trial = trialOf(sheet)
  switch (event.type) {
    case 'drawing':
      if (trial !== null || event.attempt <= sheet.attempt) return sheet
      return { ...sheet, attempt: event.attempt, trial: { attempt: event.attempt, imageId: null } }
    case 'drawn':
      if (trial === null || trial.attempt !== event.attempt || trial.imageId === event.imageId) return sheet
      return { ...sheet, trial: { ...trial, imageId: event.imageId } }
    case 'checked': {
      if (trial === null || trial.attempt !== event.attempt || trial.imageId === null) return sheet
      const previous: SheetResult | null = sheet.imageId !== null ? { status: sheet.status, imageId: sheet.imageId, views: sheet.views, checks: sheet.checks } : (sheet.previous ?? null)
      return { ...sheet, status: statusOfChecks(event.checks), imageId: trial.imageId, views: event.views, checks: event.checks, note: adviceOf(event.checks, locale), previous, trial: null }
    }
    case 'failed':
      if (trial === null || trial.attempt !== event.attempt) return sheet
      return { ...sheet, status: sheet.imageId === null ? 'failed' : sheet.status, trial: null }
    case 'rechecked':
      if (trial !== null || sheet.imageId === null) return sheet
      return { ...sheet, status: statusOfChecks(event.checks), views: event.views, checks: event.checks, note: adviceOf(event.checks, locale) ?? sheet.note }
    case 'approved':
      if (trial !== null || sheet.imageId === null) return sheet
      return { ...sheet, status: 'approved' }
    case 'restore': {
      const previous = sheet.previous ?? null
      if (trial !== null || previous === null) return sheet
      const current: SheetResult | null = sheet.imageId !== null ? { status: sheet.status, imageId: sheet.imageId, views: sheet.views, checks: sheet.checks } : null
      return { ...sheet, status: previous.status, imageId: previous.imageId, views: previous.views, checks: previous.checks, note: adviceOf(previous.checks, locale), previous: current }
    }
  }
}

export function needsDrawing(sheet: PartSheet): boolean {
  return trialOf(sheet) === null && (sheet.status === 'pending' || sheet.status === 'redo' || sheet.status === 'failed')
}

/** Applies one event to the sheet. Returns the same object when the event does not apply. */
export function advanceSheet(plan: PartsPlan, partId: string, kind: SheetKind, event: SheetEvent, locale: 'zh' | 'en' = 'zh'): PartsPlan {
  const index = plan.parts.findIndex((entry) => entry.spec.id === partId)
  const entry = plan.parts[index]
  if (entry === undefined) return plan
  const before = entry.sheets[kind]
  const next = nextSheet(before, event, locale)
  if (next === before) return plan
  return { ...plan, parts: plan.parts.map((item, i) => (i === index ? { ...item, sheets: { ...item.sheets, [kind]: next } } : item)) }
}
