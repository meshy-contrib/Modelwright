// Reference pictures for 拆件建模. Views are known only from a multiview request, a plain picture is the subject.
import type { ImageId, VersionId } from '@shared/common'
import type { OcclusionFlags } from '@shared/data/parts'
import type { AssetVersion } from '@shared/domain/asset'
import type { InputImage, ViewSlot } from '@shared/domain/image'
import { UI_VIEW_SLOTS, VIEW_SLOTS } from '@shared/domain/image'
import type { PartsPlan } from '@shared/domain/parts'
import { isGenerateRequest } from '@shared/domain/provider'
import { inputOf } from '../frame/recipe'

export type PartsSource = PartsPlan['source']

export interface PartsInputs {
  /** `inputs` = no generation found (import, deleted source), the version's own input list. */
  from: 'multiview' | 'image' | 'inputs' | 'none'
  views: Partial<Record<ViewSlot, ImageId>>
  imageIds: ImageId[]
}

const MAX_DEPTH = 64

function recordedSourceOf(version: AssetVersion): VersionId | null {
  const recipe = version.recipe
  switch (recipe.kind) {
    case 'cloud':
      if (isGenerateRequest(recipe.request)) return null
      return recipe.request.source.kind === 'version' ? recipe.request.source.versionId : version.parentId
    case 'postprocess':
      return recipe.sourceVersionId !== undefined ? recipe.sourceVersionId : version.parentId
    case 'local_convert':
    case 'texture_edit':
      return recipe.sourceVersionId
    case 'import':
      return null
  }
}

/** Follows recorded sources to the generation, else uses the version's own input list. */
export function partsInputsOf(version: AssetVersion, versions: readonly AssetVersion[]): PartsInputs {
  const byId = new Map(versions.map((item) => [item.id, item]))
  const seen = new Set<string>()
  let node: AssetVersion | undefined = version
  for (let depth = 0; node !== undefined && depth < MAX_DEPTH && !seen.has(node.id); depth++) {
    seen.add(node.id)
    const recipe = node.recipe
    if (recipe.kind === 'cloud' && isGenerateRequest(recipe.request)) {
      const input = inputOf(recipe.request)
      if (input !== null && input.mode === 'multiview') {
        const imageIds = VIEW_SLOTS.map((slot) => input.views[slot]).filter((id): id is ImageId => id !== undefined)
        return { from: 'multiview', views: { ...input.views }, imageIds }
      }
      if (input !== null && input.mode === 'image') return { from: 'image', views: {}, imageIds: [input.imageId] }
      break
    }
    const next = recordedSourceOf(node)
    node = next === null ? undefined : byId.get(next)
  }
  return version.inputImageIds.length > 0 ? { from: 'inputs', views: {}, imageIds: [...version.inputImageIds] } : { from: 'none', views: {}, imageIds: [] }
}

export function ancestorIdsOf(images: ReadonlyMap<string, InputImage>, asked: ReadonlySet<string> = new Set()): ImageId[] {
  const out: ImageId[] = []
  for (const image of images.values()) {
    const origin = image.origin
    const next = origin.type === 'prepared' ? origin.sourceImageId : origin.type === 'sheet_split' ? origin.sourceImageId : null
    if (next !== null && !images.has(next) && !asked.has(next) && !out.includes(next)) out.push(next)
  }
  return out
}

/** Turnaround sheet the picture was cut from, null = none or deleted. */
function sheetOf(id: ImageId, images: ReadonlyMap<string, InputImage>): ImageId | null {
  let image = images.get(id)
  for (let depth = 0; image !== undefined && depth < 8; depth++) {
    const origin = image.origin
    if (origin.type === 'sheet_split') return images.has(origin.sourceImageId) ? origin.sourceImageId : null
    if (origin.type !== 'prepared' || origin.sourceImageId === null) return null
    image = images.get(origin.sourceImageId)
  }
  return null
}

export type PartsReference =
  | { status: 'ok'; source: PartsSource }
  | { status: 'ambiguous'; options: PartsSource[] }
  | { status: 'none' }

const subjectSource = (id: ImageId): PartsSource => ({ sheetImageId: null, views: {}, subjectImageId: id })

/** Priority: one turnaround sheet, front / left / back / right views, then the subject picture. */
export function resolvePartsSource(inputs: PartsInputs, images: ReadonlyMap<string, InputImage>): PartsReference {
  if (inputs.from === 'multiview') {
    const views: Partial<Record<ViewSlot, ImageId>> = {}
    for (const slot of UI_VIEW_SLOTS) {
      const id = inputs.views[slot]
      if (id !== undefined) views[slot] = id
    }
    const ids = Object.values(views)
    if (ids.length === 0) {
      const first = inputs.imageIds[0]
      return first === undefined ? { status: 'none' } : { status: 'ok', source: subjectSource(first) }
    }
    const sheets = new Set(ids.map((id) => sheetOf(id, images)))
    const [only] = [...sheets]
    if (sheets.size === 1 && only !== null && only !== undefined) return { status: 'ok', source: { sheetImageId: only, views, subjectImageId: null } }
    return { status: 'ok', source: { sheetImageId: null, views, subjectImageId: null } }
  }
  if (inputs.from === 'image') {
    const id = inputs.imageIds[0]
    if (id === undefined) return { status: 'none' }
    const sheet = sheetOf(id, images)
    return sheet !== null ? { status: 'ok', source: { sheetImageId: sheet, views: {}, subjectImageId: null } } : { status: 'ok', source: subjectSource(id) }
  }
  if (inputs.from === 'inputs') {
    const sheets: ImageId[] = []
    for (const id of inputs.imageIds) {
      const sheet = sheetOf(id, images)
      if (sheet !== null && !sheets.includes(sheet)) sheets.push(sheet)
    }
    if (sheets.length > 1) return { status: 'ambiguous', options: sheets.map((sheet) => ({ sheetImageId: sheet, views: {}, subjectImageId: null })) }
    const [sheet] = sheets
    if (sheet !== undefined) return { status: 'ok', source: { sheetImageId: sheet, views: {}, subjectImageId: null } }
    const first = inputs.imageIds[0]
    return first === undefined ? { status: 'none' } : { status: 'ok', source: subjectSource(first) }
  }
  return { status: 'none' }
}

export function basisOf(source: PartsSource): 'sheet' | 'views' | 'subject' | null {
  if (source.sheetImageId !== null) return 'sheet'
  if (UI_VIEW_SLOTS.some((slot) => source.views[slot] !== undefined)) return 'views'
  return (source.subjectImageId ?? null) !== null ? 'subject' : null
}

/** Top, bottom or three-quarter views of an old plan that has nothing else, unusable for part sheets. */
export function leftoverViewIds(source: PartsSource): ImageId[] {
  if (basisOf(source) !== null) return []
  return VIEW_SLOTS.map((slot) => source.views[slot]).filter((id): id is ImageId => id !== undefined)
}

export function withLeftoverSubject(source: PartsSource, existing: ReadonlySet<string>): PartsSource | null {
  const id = leftoverViewIds(source).find((candidate) => existing.has(candidate))
  return id === undefined ? null : { ...source, subjectImageId: id }
}

export function sourcePictures(source: PartsSource): Array<{ id: ImageId; view: ViewSlot | null }> {
  if (source.sheetImageId !== null) return [{ id: source.sheetImageId, view: null }]
  const views = UI_VIEW_SLOTS.flatMap((slot) => {
    const id = source.views[slot]
    return id === undefined ? [] : [{ id, view: slot as ViewSlot }]
  })
  if (views.length > 0) return views
  const subject = source.subjectImageId ?? null
  return subject === null ? [] : [{ id: subject, view: null }]
}

export function flagsOf(plan: PartsPlan): OcclusionFlags {
  const codes = new Set(plan.verdict.reasons.map((reason) => reason.code))
  return {
    hairOverFace: codes.has('hair_over_face'),
    looseGarment: codes.has('loose_garment'),
    accessories: plan.parts.filter((part) => part.origin === 'user' && part.spec.id.startsWith('acc_')).map((part) => part.spec.id.slice('acc_'.length))
  }
}

export const NO_FLAGS: OcclusionFlags = { hairOverFace: false, looseGarment: false, accessories: [] }
