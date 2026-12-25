// Takes pictures into the draft, one at a time. Progress is in `draft.work`, errors in `draft.imageError`.

import type { ImageId } from '@shared/common'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { InputImage, ViewSlot, ImageFinding } from '@shared/domain/image'
import type { Model3dProviderId } from '@shared/domain/provider'
import { autoPrepareImage } from '@/features/flows'
import { adoptStored, applyStoredFix, checkPreparedViews, discardImages, forgetSessions, limitsOf, openImagePrep, prepareStoredImage, splitSheetIntoPrepared } from '@/features/imageprep'
import type { PreparedInput, PrepFixId } from '@/features/imageprep'
import { isPrepError, noSubjectError } from '@/features/imageprep/engine'
import { translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { toast } from '@/ui'
import { useDraft } from './store'
import type { ImageWork } from './store'

export type ImageTarget = 'image' | ViewSlot | 'batch'
type EditTarget = Exclude<ImageTarget, 'batch'>

let running: AbortController | null = null
let batchRun: { cancelled: boolean; files: Blob[] } | null = null

function isCancelled(thrown: unknown): boolean {
  return isPrepError(thrown, 'cancelled') || asAppError(thrown).kind === 'cancelled'
}

function begin(target: ImageWork['target']): AbortSignal {
  running?.abort()
  if (target !== 'batch' && batchRun !== null) batchRun.cancelled = true
  const controller = new AbortController()
  running = controller
  const draft = useDraft.getState()
  // one failed picture of a batch stays reported while the next ones run
  draft.patch({ work: { target, stage: null, fraction: null }, imageError: target === 'batch' && batchRun !== null ? draft.imageError : null })
  return controller.signal
}

function progress(target: ImageWork['target'], signal: AbortSignal): (p: { stage: string; fraction: number | null }) => void {
  return (p) => {
    if (!signal.aborted) useDraft.getState().patch({ work: { target, stage: p.stage, fraction: p.fraction } })
  }
}

function end(signal: AbortSignal): void {
  if (running?.signal === signal) {
    running = null
    useDraft.getState().patch({ work: null })
  }
}

function fail(target: ImageWork['target'], signal: AbortSignal, thrown: unknown, file?: Blob): void {
  if (signal.aborted || isCancelled(thrown)) return
  const error = isPrepError(thrown, 'no_subject') ? noSubjectError() : asAppError(thrown)
  const draft = useDraft.getState()
  const files = file instanceof File ? [...(draft.imageError?.files ?? []), file.name] : undefined
  draft.patch({ imageError: { target, error, files } })
}

function current(target: EditTarget): PreparedInput | null {
  const draft = useDraft.getState()
  return target === 'image' ? draft.image : (draft.views[target] ?? null)
}

function isViewSlot(target: ImageTarget): target is ViewSlot {
  return target !== 'image' && target !== 'batch'
}

/** Finds `entry` in the draft wherever it was moved to meanwhile, null = removed or replaced. */
function locate(entry: PreparedInput, target: EditTarget): EditTarget | null {
  const draft = useDraft.getState()
  const id = entry.prepared.id
  if (target === 'image') return draft.image?.prepared.id === id ? target : null
  if (draft.views[target]?.prepared.id === id) return target
  return VIEW_SLOTS.find((slot) => draft.views[slot]?.prepared.id === id) ?? null
}

function slotContent(target: ImageTarget): ImageId | null {
  return isViewSlot(target) ? (useDraft.getState().views[target]?.prepared.id ?? null) : null
}

/** Slot for a new picture, following the one it replaces (`before`). null = the slot was refilled meanwhile. */
function destinationOf(target: ImageTarget, before: ImageId | null): ImageTarget | null {
  if (!isViewSlot(target)) return target
  const views = useDraft.getState().views
  const now = views[target]?.prepared.id ?? null
  if (now === before) return target
  if (before !== null) {
    const moved = VIEW_SLOTS.find((slot) => views[slot]?.prepared.id === before)
    if (moved !== undefined) return moved
  }
  return now === null ? target : null
}

function heldByDraft(id: ImageId): boolean {
  const draft = useDraft.getState()
  if (draft.image?.prepared.id === id) return true
  if (Object.values(draft.views).some((view) => view?.prepared.id === id)) return true
  return draft.batchImages.some((item) => item.prepared.id === id)
}

/** `superseded`: the entry this one replaces, its prepared picture is discarded when unused. */
function place(target: ImageTarget, entry: PreparedInput, superseded: PreparedInput | null = null): void {
  const draft = useDraft.getState()
  if (target === 'image') draft.setImage(entry)
  else if (target === 'batch') {
    // the library stores identical pictures once
    if (!draft.batchImages.some((item) => item.prepared.id === entry.prepared.id)) draft.patch({ batchImages: [...draft.batchImages, entry] })
  } else {
    draft.setView(target, entry)
    draft.patch({ sheetNote: null })
  }
  if (superseded !== null && superseded.prepared.id !== entry.prepared.id && !heldByDraft(superseded.prepared.id)) {
    discardImages([superseded.prepared.id])
  }
}

export function cancelIntake(): void {
  if (batchRun !== null) batchRun.cancelled = true
  running?.abort()
  running = null
  useDraft.getState().patch({ work: null })
}

export async function intakeFile(file: Blob, target: ImageTarget, provider: Model3dProviderId): Promise<void> {
  const signal = begin(target)
  const startedAt = Date.now()
  const before = slotContent(target)
  const taken: { sourceId: ImageId | null } = { sourceId: null }
  try {
    const limits = isViewSlot(target) ? await limitsOf(provider, true) : null
    const result = await autoPrepareImage(file, {
      provider,
      ...(limits !== null ? { limits } : {}),
      signal,
      onProgress: progress(target, signal),
      onSourceStored: (source) => {
        adoptStored([source], startedAt)
        taken.sourceId = source.id
      }
    })
    adoptStored([result.prepared], startedAt)
    const destination = signal.aborted ? null : destinationOf(target, before)
    if (destination === null) {
      discardImages([result.prepared.id, result.source.id])
      return
    }
    place(destination, { source: result.source, prepared: result.prepared, findings: result.findings, maskSource: result.maskSource, review: null, reducedFrom: result.reducedFrom })
  } catch (thrown) {
    if (taken.sourceId !== null) discardImages([taken.sourceId])
    fail(target, signal, thrown, file)
  } finally {
    end(signal)
  }
}

export async function intakeBatchFiles(files: readonly Blob[], provider: Model3dProviderId): Promise<void> {
  if (batchRun !== null && !batchRun.cancelled) {
    batchRun.files.push(...files)
    return
  }
  const run = { cancelled: false, files: [...files] }
  batchRun = run
  useDraft.getState().patch({ imageError: null })
  try {
    for (const file of run.files) {
      if (run.cancelled) break
      await intakeFile(file, 'batch', provider)
    }
  } finally {
    if (batchRun === run) batchRun = null
  }
}

/** One picture is the input, several make or extend a batch. */
export async function intakeDropped(files: readonly File[], provider: Model3dProviderId): Promise<void> {
  const draft = useDraft.getState()
  const [first, ...more] = files
  if (first === undefined) return
  if (more.length > 0 || draft.mode === 'batch') {
    draft.setMode('batch')
    await intakeBatchFiles(files, provider)
  } else {
    draft.setMode('image')
    await intakeFile(first, 'image', provider)
  }
}

/** Takes in an image from the library as the single picture. */
export async function intakeStored(image: InputImage, provider: Model3dProviderId): Promise<void> {
  const signal = begin('image')
  const startedAt = Date.now()
  try {
    const entry = await prepareStoredImage(image, provider, { signal, onProgress: progress('image', signal) })
    // drop the prepared copy, keep the original
    if (signal.aborted) dropOwnCopy(image, entry, startedAt)
    else place('image', entry)
  } catch (thrown) {
    fail('image', signal, thrown)
  } finally {
    end(signal)
  }
}

function dropOwnCopy(image: InputImage, entry: PreparedInput, startedAt: number): void {
  if (entry.prepared.id === image.id) return
  adoptStored([entry.prepared], startedAt)
  discardImages([entry.prepared.id])
  forgetSessions([entry.prepared.id])
}

/** Prepares labelled pictures as one operation. Slots whose picture is gone stay empty and count in `lost`. */
export async function intakeViewSet(
  views: Partial<Record<ViewSlot, ImageId | InputImage>>,
  provider: Model3dProviderId
): Promise<{ lost: ViewSlot[] } | null> {
  const signal = begin('views')
  const startedAt = Date.now()
  const prepared: Partial<Record<ViewSlot, PreparedInput>> = {}
  const made: Array<{ image: InputImage; entry: PreparedInput }> = []
  const lost: ViewSlot[] = []
  try {
    const draft = useDraft.getState()
    if (draft.mode !== 'multiview') draft.setMode('multiview')
    const ids = VIEW_SLOTS.flatMap((slot) => {
      const ref = views[slot]
      return ref === undefined || typeof ref !== 'string' ? [] : [ref]
    })
    const fetched = ids.length === 0 ? new Map<ImageId, InputImage>() : new Map((await invoke('images:get', { ids })).images.map((image) => [image.id, image] as const))
    if (signal.aborted) return null
    for (const slot of VIEW_SLOTS) {
      const ref = views[slot]
      if (ref === undefined) continue
      const image = typeof ref === 'string' ? (fetched.get(ref) ?? null) : ref
      if (image === null) {
        lost.push(slot)
        continue
      }
      const entry = await prepareStoredImage(image, provider, { signal, onProgress: progress('views', signal) }, Object.keys(views).length)
      if (signal.aborted) {
        dropOwnCopy(image, entry, startedAt)
        break
      }
      made.push({ image, entry })
      prepared[slot] = entry
    }
    if (signal.aborted) {
      for (const { image, entry } of made) dropOwnCopy(image, entry, startedAt)
      return null
    }
    const count = Object.keys(prepared).length
    if (count === 0) return { lost }
    const findings = count >= 2 ? await checkPreparedViews(prepared, provider, { signal }).catch(() => [] as ImageFinding[]) : []
    if (signal.aborted) {
      for (const { image, entry } of made) dropOwnCopy(image, entry, startedAt)
      return null
    }
    const now = useDraft.getState()
    for (const slot of Object.keys(now.views) as ViewSlot[]) now.setView(slot, null)
    now.patch({ mode: 'multiview', views: prepared, viewFindings: findings, sheetNote: null })
    return { lost }
  } catch (thrown) {
    for (const { image, entry } of made) dropOwnCopy(image, entry, startedAt)
    fail('views', signal, thrown)
    return null
  } finally {
    end(signal)
  }
}

export async function intakeSheet(sheet: Blob | InputImage, provider: Model3dProviderId): Promise<void> {
  const signal = begin('sheet')
  try {
    const split = await splitSheetIntoPrepared(sheet, provider, { signal, onProgress: progress('sheet', signal) })
    if (signal.aborted) return
    const draft = useDraft.getState()
    for (const slot of Object.keys(draft.views) as ViewSlot[]) draft.setView(slot, null)
    draft.patch({
      mode: 'multiview',
      views: split.views,
      viewFindings: split.setFindings,
      sheetNote: { parts: split.parts, placed: Object.keys(split.views).length, confident: split.confident, assigned: split.assigned }
    })
  } catch (thrown) {
    fail('sheet', signal, thrown)
  } finally {
    end(signal)
  }
}

export async function editEntry(target: EditTarget, provider: Model3dProviderId): Promise<void> {
  const entry = current(target)
  if (entry === null) return
  const outcome = await openImagePrep(entry.source ?? entry.prepared, { provider, current: entry, view: target === 'image' ? null : target })
  if (outcome === null) return
  if (outcome.action === 'split') {
    await intakeSheet(outcome.source, provider)
    return
  }
  const where = locate(entry, target)
  if (where === null) {
    if (outcome.prepared.id !== entry.prepared.id) discardImages([outcome.prepared.id])
    return
  }
  if (outcome.prepared.id === entry.prepared.id) {
    if (outcome.review !== entry.review) place(where, { ...entry, review: outcome.review })
    return
  }
  place(where, { source: outcome.source, prepared: outcome.prepared, findings: outcome.findings, maskSource: outcome.maskSource, review: outcome.review, reducedFrom: entry.reducedFrom ?? null }, entry)
}

export async function fixEntry(target: EditTarget, fix: PrepFixId, provider: Model3dProviderId): Promise<void> {
  const entry = current(target)
  if (entry === null) return
  if (fix === 'split-sheet') {
    await intakeSheet(entry.source ?? entry.prepared, provider)
    return
  }
  const signal = begin(target)
  try {
    const fixed = await applyStoredFix(entry, fix, provider, { signal, onProgress: progress(target, signal) }, isViewSlot(target))
    if (fixed === null) {
      toast.info(translate('imageprep:findings.unchanged'), { id: 'imageprep-unchanged' })
      return
    }
    const where = signal.aborted ? null : locate(entry, target)
    if (where === null) {
      if (fixed.prepared.id !== entry.prepared.id) discardImages([fixed.prepared.id])
      return
    }
    place(where, fixed, entry)
  } finally {
    end(signal)
  }
}

/** Entry a pre-flight row is about: by prepared image id, or by view slot for set-level findings. */
export function targetOfImage(imageId: string | null, view: ViewSlot | null = null): { target: EditTarget; entry: PreparedInput } | null {
  const draft = useDraft.getState()
  if (draft.mode === 'image' && draft.image !== null && (imageId === null || draft.image.prepared.id === imageId)) return { target: 'image', entry: draft.image }
  if (draft.mode === 'multiview') {
    for (const [slot, entry] of Object.entries(draft.views) as Array<[ViewSlot, PreparedInput | undefined]>) {
      if (entry !== undefined && (imageId !== null ? entry.prepared.id === imageId : slot === view)) return { target: slot, entry }
    }
  }
  return null
}
