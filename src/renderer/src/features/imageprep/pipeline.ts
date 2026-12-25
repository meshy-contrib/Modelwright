import { AppFailure, appError } from '@shared/common'
import { withoutDismissedSheet } from './sheetDismissals'
import type { ImageId } from '@shared/common'
import { UI_VIEW_SLOTS } from '@shared/domain/image'
import type { ImageFinding, ImageOrigin, ImagePrepOptions, ImagePrepResult, InputImage, PrepLimits, ViewSlot } from '@shared/domain/image'
import type { CheckResult, PartSheetCheckOptions } from '@shared/domain/parts'
import type { ImageReview } from '@shared/domain/prompt'
import type { Model3dProviderId } from '@shared/domain/provider'
import { planSourceStore } from '@/features/flows'
import { invoke } from '@/ipc/client'
import { releaseImages } from '@/lib/imageHolds'
import { resolveAssetUrl } from '@/lib/asset-url'
import { useProvidersStore } from '@/stores'
import type { SheetSplit } from '@/workers/image/sheet'
import { defaultPrepOptions, expandPart, getImagePrepEngine, prepLimitsOf } from './engine'
import type { CallOptions, WorkerImage } from './engine'
import { PrepSession } from './session'
import type { PreparedInput, PrepFixId } from './types'

/** `inSlot`: for a picture of one view slot, its share of the total size when every slot is filled. */
export async function limitsOf(provider: Model3dProviderId, inSlot = false): Promise<PrepLimits | null> {
  const loaded = useProvidersStore.getState().catalogs ?? (await invoke('providers:catalog'))
  const catalog = loaded.model3d.find((entry) => entry.id === provider)
  if (catalog === undefined) return null
  const limits = prepLimitsOf(catalog)
  return inSlot ? sharedLimits(limits, limits.multiview?.max ?? 1) : limits
}

export async function loadImageBytes(image: InputImage, signal?: AbortSignal): Promise<Uint8Array> {
  const url = resolveAssetUrl(image.url)
  try {
    if (url === null) throw new Error('no url')
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  } catch (cause) {
    if (signal?.aborted === true) throw new AppFailure(appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' }))
    throw new AppFailure(
      appError('io', 'Could not read the saved image. The file may have been moved or deleted', { messageZh: '读取已保存的图片失败，文件可能已被移动或删除', messageJa: '保存済みの画像を読み込めませんでした。ファイルが移動または削除された可能性があります', details: String(cause) }),
      { cause }
    )
  }
}

// disposable pictures
// The library stores equal bytes once: a picture may be shared with another slot, Home or a version.
// Those created by this session are deleted once no screen holds them (`images:delete` keeps what a job still uses).

const disposable = new Set<ImageId>()

export function adoptStored(images: readonly InputImage[], startedAt: number): void {
  for (const image of images) if (Date.parse(image.createdAt) >= startedAt) disposable.add(image.id)
}

export function forgetOwnership(): void {
  disposable.clear()
}

/** The file's own bytes, or the decoded picture of a reduced or unsupported file (`planSourceStore`). */
export async function storeSource(file: Blob, bytes: Uint8Array, image: WorkerImage, origin: ImageOrigin | undefined, call: CallOptions = {}): Promise<InputImage> {
  const name = file instanceof File && file.name.length > 0 ? file.name : null
  const plan = planSourceStore(bytes, image)
  const stored =
    plan.store === 'worker' ? await getImagePrepEngine().encodeSource(image.id, call) : { bytes, mime: plan.mime, width: image.width, height: image.height, hasAlpha: image.hasAlpha }
  const startedAt = Date.now()
  const source = await invoke('images:store', {
    kind: 'source',
    bytes: stored.bytes,
    mime: stored.mime,
    width: stored.width,
    height: stored.height,
    hasAlpha: stored.hasAlpha,
    origin: origin ?? (name !== null ? { type: 'file', name } : { type: 'clipboard' }),
    prep: null
  })
  adoptStored([source], startedAt)
  return source
}

async function storeTile(handle: string, origin: ImageOrigin, call: CallOptions): Promise<InputImage> {
  const encoded = await getImagePrepEngine().encodeSource(handle, call)
  const startedAt = Date.now()
  const tile = await invoke('images:store', { kind: 'source', bytes: encoded.bytes, mime: encoded.mime, width: encoded.width, height: encoded.height, hasAlpha: encoded.hasAlpha, origin, prep: null })
  adoptStored([tile], startedAt)
  return tile
}

export async function storePrepared(result: ImagePrepResult, origin: ImageOrigin): Promise<{ prepared: InputImage; findings: ImageFinding[] }> {
  const startedAt = Date.now()
  const prepared = await invoke('images:store', {
    kind: 'prepared',
    bytes: result.bytes,
    mime: result.mime,
    width: result.width,
    height: result.height,
    hasAlpha: result.hasAlpha,
    origin,
    prep: result.summary
  })
  adoptStored([prepared], startedAt)
  return { prepared, findings: withoutDismissedSheet(prepared.id, result.findings.map((finding) => ({ ...finding, imageId: prepared.id }))) }
}

export function discardImages(ids: readonly ImageId[]): void {
  const mine = ids.filter((id) => disposable.has(id))
  if (mine.length === 0) return
  for (const id of releaseImages(mine)) disposable.delete(id)
}

export function rekeyReview(review: ImageReview | null, imageId: ImageId): ImageReview | null {
  return review === null ? null : { ...review, imageId }
}

// live sessions, by prepared image: reopening the editor keeps the mask and its hand edits
// each one keeps the worker alive

const MAX_SESSIONS = 4
const sessions = new Map<ImageId, PrepSession>()

export function rememberSession(preparedId: ImageId, session: PrepSession): void {
  sessions.delete(preparedId)
  sessions.set(preparedId, session)
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    void sessions.get(oldest)?.dispose()
    sessions.delete(oldest)
  }
}

function takeSession(preparedId: ImageId): PrepSession | null {
  const session = sessions.get(preparedId) ?? null
  sessions.delete(preparedId)
  return session
}

export function forgetSessions(preparedIds?: readonly ImageId[]): void {
  for (const id of preparedIds ?? [...sessions.keys()]) {
    void sessions.get(id)?.dispose()
    sessions.delete(id)
  }
}

export async function sourceOf(prepared: InputImage): Promise<InputImage | null> {
  // a sheet view points at the whole sheet, its own source is `tileImageId` (absent in older versions)
  const origin = prepared.origin
  const sourceId = origin.type === 'prepared' ? origin.sourceImageId : origin.type === 'sheet_split' ? (origin.tileImageId ?? null) : null
  if (sourceId === null) return null
  const { images } = await invoke('images:get', { ids: [sourceId] })
  return images[0] ?? null
}

/** A sheet view reopens with the frame it was given: the views of a sheet share one scale. */
function reopenOptions(prepared: InputImage, provider: Model3dProviderId): ImagePrepOptions | null {
  const prep = prepared.prep
  if (prep === null) return null
  if (prepared.origin.type !== 'sheet_split') return { ...prep.options, provider }
  return { ...prep.options, provider, frame: { ...prep.options.frame, size: prepared.width, foregroundRatio: prep.foregroundRatio, background: prep.background } }
}

/** The live session, else decoded and matted again (hand edits are lost). */
export async function sessionFor(entry: Pick<PreparedInput, 'source' | 'prepared'>, provider: Model3dProviderId, call: CallOptions = {}, inSlot = false): Promise<{ session: PrepSession; resumed: boolean }> {
  const limits = await limitsOf(provider, inSlot)
  const live = takeSession(entry.prepared.id)
  if (live !== null) {
    live.limits = limits
    live.options = { ...live.options, provider }
    return { session: live, resumed: true }
  }
  // views split by older versions have no panel: start from the prepared picture
  const from = entry.source ?? entry.prepared
  const bytes = await loadImageBytes(from, call.signal)
  const kept = entry.source !== null || entry.prepared.origin.type === 'sheet_split' ? reopenOptions(entry.prepared, provider) : null
  const options: ImagePrepOptions = kept ?? defaultPrepOptions(provider, limits, { width: from.width, height: from.height })
  const session = await PrepSession.open(bytes, from.origin.type === 'file' ? from.origin.name : null, options, limits, call)
  try {
    await session.matte(call)
  } catch (thrown) {
    await session.dispose()
    throw thrown
  }
  return { session, resumed: false }
}

// stored images

/** Limits for one of `count` pictures sent together: its share of the total size the provider takes. */
function sharedLimits(limits: PrepLimits | null, count: number): PrepLimits | null {
  const caps = limits?.multiview ?? null
  if (limits === null || caps === null || count < 2) return limits
  const { image } = limits
  const share = (total: number | null): number => (total === null ? Infinity : Math.floor(total / count))
  const base64 = Math.min(image.maxBase64Bytes ?? Infinity, share(caps.maxTotalBase64Bytes))
  return { ...limits, image: { ...image, maxBytes: Math.min(image.maxBytes, share(caps.maxTotalBytes)), maxBase64Bytes: Number.isFinite(base64) ? base64 : null } }
}

/**
 * Prepared pictures are measured again (findings are not stored), others are prepared with defaults and stored.
 * `count` = pictures of the view set this one belongs to.
 */
export async function prepareStoredImage(image: InputImage, provider: Model3dProviderId, call: CallOptions = {}, count = 1): Promise<PreparedInput> {
  const limits = await limitsOf(provider)
  const engine = getImagePrepEngine()
  const bytes = await loadImageBytes(image, call.signal)
  if (image.kind === 'prepared') {
    const handle = await engine.decode(bytes, null, call)
    try {
      const mask = await engine.removeBackground(handle.id, { method: 'auto', refine: false, decontaminate: false }, call)
      const found = await engine.measure(handle.id, mask.id, limits, call)
      const findings = withoutDismissedSheet(image.id, found.filter((finding) => finding.id !== 'subject.too_small').map((finding) => ({ ...finding, imageId: image.id })))
      return { source: await sourceOf(image).catch(() => null), prepared: image, findings, maskSource: image.prep?.maskSource ?? null, review: null }
    } finally {
      void engine.release(handle.id).catch(() => undefined)
    }
  }
  const session = await PrepSession.open(bytes, image.origin.type === 'file' ? image.origin.name : null, defaultPrepOptions(provider, limits, { width: image.width, height: image.height }), sharedLimits(limits, count), call)
  try {
    await session.matte(call)
    const result = await session.prepare(call)
    const stored = await storePrepared(result, { type: 'prepared', sourceImageId: image.id })
    rememberSession(stored.prepared.id, session)
    return { source: image, prepared: stored.prepared, findings: stored.findings, maskSource: result.summary.maskSource, review: null }
  } catch (thrown) {
    await session.dispose()
    throw thrown
  }
}

/** Splitting a sheet makes new pictures, see `splitSheetIntoPrepared`. */
export type SessionFix = Exclude<PrepFixId, 'split-sheet'>

/** False when the fix changes nothing. */
export async function applySessionFix(session: PrepSession, fix: SessionFix, call: CallOptions = {}): Promise<boolean> {
  switch (fix) {
    case 'upscale':
      session.setOptions({ frame: { allowUpscale: true, size: Math.max(session.options.frame.size, session.limits?.image.size ?? 1024) } })
      return true
    case 'use-flood':
      session.setOptions({ matting: { method: 'flood' } })
      await session.matte(call)
      return true
    case 'auto-levels':
      return (await session.autoLevels(true)) !== null
    case 'keep-largest':
      return (await session.apply({ kind: 'keep', at: 'largest' })) !== null
    case 'remove-islands':
    case 'harden-bottom-edge':
      return (await session.apply({ kind: 'fix', fix })) !== null
    case 'mirror':
      await session.flipHorizontal(call)
      return true
  }
}

/** null when the fix changes nothing. */
export async function applyStoredFix(entry: PreparedInput, fix: SessionFix, provider: Model3dProviderId, call: CallOptions = {}, inSlot = false): Promise<PreparedInput | null> {
  const { session } = await sessionFor(entry, provider, call, inSlot)
  try {
    if (!(await applySessionFix(session, fix, call))) {
      rememberSession(entry.prepared.id, session)
      return null
    }
    const result = await session.prepare(call)
    const origin: ImageOrigin = entry.prepared.origin.type === 'sheet_split' ? entry.prepared.origin : { type: 'prepared', sourceImageId: entry.source?.id ?? null }
    const stored = await storePrepared(result, origin)
    rememberSession(stored.prepared.id, session)
    return {
      source: entry.source,
      prepared: stored.prepared,
      findings: stored.findings,
      maskSource: result.summary.maskSource,
      review: rekeyReview(entry.review, stored.prepared.id),
      reducedFrom: entry.reducedFrom ?? null
    }
  } catch (thrown) {
    await session.dispose()
    throw thrown
  }
}

// multi-view

interface SheetSplitResult {
  views: Partial<Record<ViewSlot, PreparedInput>>
  setFindings: ImageFinding[]
  confident: boolean
  /** true = slots read off the figures, false = reading order */
  assigned: boolean
  parts: number
}

function notASheet(): AppFailure {
  return new AppFailure(
    appError('validation', 'No separate views were found. Leave clear gaps between the views of the sheet.', {
      messageZh: '未找到相互分开的多个视图。设定图的各视图之间需留有明显空白。',
      messageJa: '分かれた複数のビューが見つかりませんでした。設定画の各ビューの間に、はっきりした余白が必要です。'
    })
  )
}

export async function splitSheetIntoPrepared(sheet: File | Blob | InputImage, provider: Model3dProviderId, call: CallOptions = {}): Promise<SheetSplitResult> {
  const engine = getImagePrepEngine()
  const limits = await limitsOf(provider)
  const isStored = !(sheet instanceof Blob)
  const bytes = isStored ? await loadImageBytes(sheet, call.signal) : new Uint8Array(await sheet.arrayBuffer())
  const name = isStored ? (sheet.origin.type === 'file' ? sheet.origin.name : null) : sheet instanceof File ? sheet.name : null
  const image = await engine.decode(bytes, name, { ...call, keep: true })
  const tiles: string[] = []
  try {
    const mask = await engine.removeBackground(image.id, { method: 'auto', refine: true, decontaminate: true }, call)
    const split = await engine.splitSheetIntoViews(image, mask.id, call)
    for (const tile of split.tiles) tiles.push(tile.imageId)
    if (split.tiles.length < 2) throw notASheet()
    const offered = limits?.multiview ?? null
    const refs: Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>> = {}
    for (const tile of split.tiles) {
      const slot = tile.slot
      if (slot === null || !(UI_VIEW_SLOTS as readonly ViewSlot[]).includes(slot) || refs[slot] !== undefined) continue
      if (offered !== null && offered.views.length > 0 && !offered.views.includes(slot)) continue
      // matted again per tile: the sheet mask is soft around call-outs
      refs[slot] = { imageId: tile.imageId, maskId: null }
    }
    const options = defaultPrepOptions(provider, limits)
    const prepared = await engine.prepareViews(refs, options, limits, call)
    const setFindings = await engine.checkViews(refs, 'sharedHeight', limits, call)
    const stored = isStored ? sheet : await storeSource(sheet, bytes, image, undefined, call)
    const views: Partial<Record<ViewSlot, PreparedInput>> = {}
    for (const slot of UI_VIEW_SLOTS) {
      const result = prepared[slot]
      const ref = refs[slot]
      if (result === undefined || ref === undefined) continue
      // the cut panel is the source of the view (see `reopenOptions`)
      const tile = await storeTile(ref.imageId, { type: 'sheet_split', sourceImageId: stored.id, view: slot }, call)
      const saved = await storePrepared(result, { type: 'sheet_split', sourceImageId: stored.id, view: slot, tileImageId: tile.id })
      views[slot] = { source: tile, prepared: saved.prepared, findings: saved.findings.filter((finding) => finding.id !== 'input.looks_like_sheet'), maskSource: result.summary.maskSource, review: null }
    }
    return { views, setFindings, confident: split.confident, assigned: split.assigned, parts: split.tiles.length }
  } finally {
    for (const id of tiles) void engine.release(id).catch(() => undefined)
    void engine.release(image.id).catch(() => undefined)
  }
}

export async function checkPreparedViews(
  views: Partial<Record<ViewSlot, PreparedInput>>,
  provider: Model3dProviderId,
  call: CallOptions = {}
): Promise<ImageFinding[]> {
  const engine = getImagePrepEngine()
  const limits = await limitsOf(provider)
  const handles: string[] = []
  try {
    const refs: Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>> = {}
    for (const [slot, entry] of Object.entries(views) as Array<[ViewSlot, PreparedInput | undefined]>) {
      if (entry === undefined) continue
      const image = await engine.decode(await loadImageBytes(entry.prepared, call.signal), null, call)
      handles.push(image.id)
      const mask = await engine.removeBackground(image.id, { method: 'auto', refine: false, decontaminate: false }, call)
      refs[slot] = { imageId: image.id, maskId: mask.id }
    }
    if (Object.keys(refs).length < 2) return []
    return (await engine.checkViews(refs, 'independent', limits, call)).filter((finding) => finding.id.startsWith('multiview.'))
  } finally {
    for (const id of handles) void engine.release(id).catch(() => undefined)
  }
}

// 拆件建模: part sheets

interface PartSheetSplit {
  /** By slot, empty when the sheet is not one row of four. */
  views: Partial<Record<ViewSlot, ImageId>>
  checks: CheckResult[]
}

/**
 * Slots go by position. `symmetricSides`: the two profiles have to mirror each other (C5). Anything but one row of
 * four fails C1 and has no views.
 */
export async function splitSheetForParts(sheet: InputImage, provider: Model3dProviderId, check: PartSheetCheckOptions, call: CallOptions = {}): Promise<PartSheetSplit> {
  const engine = getImagePrepEngine()
  const limits = await limitsOf(provider)
  const bytes = await loadImageBytes(sheet, call.signal)
  const image = await engine.decode(bytes, null, { ...call, keep: true })
  const tiles: string[] = []
  try {
    const mask = await engine.removeBackground(image.id, { method: 'auto', refine: true, decontaminate: true }, call)
    // image models scatter small blocks around a flat-colour sheet: drop pieces under a tenth of the largest figure
    await engine.applyAutofix(image.id, mask.id, 'remove-islands', call)
    // the texture step projects the contour line onto surfaces no view shows
    if (check.stripOutline === true) await engine.applyAutofix(image.id, mask.id, 'strip-outline', call)
    const report = await engine.checkPartSheet(image.id, mask.id, check, call)
    if (report.split.parts.length !== 4 || report.split.layout !== 'row') return { views: {}, checks: report.checks }
    // cut along the figures of the check: a part can be drawn in pieces (a pair of shoes)
    const cut = await cutViews(engine, image, mask.id, report.split, call)
    for (const tile of cut) tiles.push(tile.imageId)
    const refs: Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>> = {}
    cut.forEach((tile, index) => {
      const slot = report.assignment.slots[index] ?? null
      if (slot !== null && refs[slot] === undefined) refs[slot] = { imageId: tile.imageId, maskId: null }
    })
    const options = defaultPrepOptions(provider, limits)
    const prepared = await engine.prepareViews(refs, options, limits, call)
    const views: Partial<Record<ViewSlot, ImageId>> = {}
    const stored: Partial<Record<ViewSlot, InputImage>> = {}
    for (const slot of UI_VIEW_SLOTS) {
      const result = prepared[slot]
      if (result === undefined) continue
      const saved = await storePrepared(result, { type: 'sheet_split', sourceImageId: sheet.id, view: slot })
      views[slot] = saved.prepared.id
      stored[slot] = saved.prepared
    }
    // both profiles face the same way: the other side is a mirror image, prepared like the rest
    for (const [slot, index] of Object.entries(report.assignment.mirrored) as Array<[ViewSlot, number]>) {
      const keptSlot = report.assignment.slots[index] ?? null
      const kept = keptSlot === null ? undefined : stored[keptSlot]
      if (kept === undefined) continue
      const { session } = await sessionFor({ source: null, prepared: kept }, provider, call, true)
      try {
        await session.flipHorizontal(call)
        const flipped = await session.prepare(call)
        const saved = await storePrepared(flipped, { type: 'sheet_split', sourceImageId: sheet.id, view: slot })
        views[slot] = saved.prepared.id
      } finally {
        await session.dispose().catch(() => undefined)
      }
    }
    return { views, checks: report.checks }
  } finally {
    for (const id of tiles) void engine.release(id).catch(() => undefined)
    void engine.release(image.id).catch(() => undefined)
  }
}

async function cutViews(engine: ReturnType<typeof getImagePrepEngine>, image: WorkerImage, maskId: string, split: SheetSplit, call: CallOptions): Promise<Array<{ imageId: string }>> {
  const out: Array<{ imageId: string }> = []
  try {
    for (let i = 0; i < split.parts.length; i++) {
      const rect = expandPart(split.parts, i, { width: image.width, height: image.height }, split.exclusions)
      const made = await engine.cropToNew(image.id, maskId, rect, split.lines, call)
      out.push({ imageId: made.imageId })
    }
  } catch (thrown) {
    for (const tile of out) void engine.release(tile.imageId).catch(() => undefined)
    throw thrown
  }
  return out
}
