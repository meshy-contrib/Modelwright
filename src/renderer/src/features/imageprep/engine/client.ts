// Typed promise client of the image-prep worker (src/renderer/src/workers/image.worker.ts). Calls run in order.
//  - The worker is terminated after a minute without calls and live handles.
//  - Aborting rejects with `cancelled` and keeps mask edits that already ran.
//  - `decode` and `brush` detach the buffers they are given (`keep: true` sends a copy).

import type { Rect } from '@shared/common'
import type { PartSheetCheckOptions } from '@shared/domain/parts'
import type { ImageFinding, ImagePrepOptions, ImagePrepResult, PrepLimits, ViewScaleMode, ViewSlot } from '@shared/domain/image'
import type { ImageAdjustment, ImagePrepApi, WorkerFix, WorkerImage, WorkerMask } from '@/workers/image.api'
import type { PartSheetReport } from '@/workers/image/partsChecks'
import type { FromWorker, PrepProgress, ToWorker, WorkerMethod } from '@/workers/image/rpc'
import { cancelledError, crashedError, PrepError } from './errors'
import { expandPart, suggestSlots } from './views'

export interface CallOptions {
  signal?: AbortSignal
  onProgress?: (progress: PrepProgress) => void
}

interface SheetTile {
  /** null when the sheet has more panels than slots */
  slot: ViewSlot | null
  imageId: string
}

interface SheetViews {
  confident: boolean
  /** true = slots read off the figures, false = reading order */
  assigned: boolean
  /** In reading order, empty when the picture is not a sheet. */
  tiles: SheetTile[]
}

type ViewRefs = Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>>

export interface ImagePrepEngine {
  // input
  /**
   * PNG / JPEG / WebP / AVIF / BMP / GIF (first frame), EXIF orientation applied, long side capped at 4096.
   * Moves the buffer unless `keep`. Rejects with `unsupported_format`, `decode_failed` or `too_large` (> 64 MB).
   */
  decode(data: ArrayBuffer | Uint8Array | Blob, name: string | null, options?: CallOptions & { keep?: boolean }): Promise<WorkerImage>
  /** PNG when the image has alpha, else JPEG. */
  encodeSource(imageId: string, options?: CallOptions): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number; hasAlpha: boolean }>
  /** Source window in pixels at `width × height`. The caller closes the bitmap. */
  previewRegion(imageId: string, maskId: string | null, region: Rect, width: number, height: number, decontaminate: boolean, options?: CallOptions): Promise<ImageBitmap>
  release(id: string): Promise<void>

  // matting
  /** `auto` = own alpha of a cut-out, else flood fill on a plain border, else the model. */
  removeBackground(imageId: string, matting: ImagePrepOptions['matting'], options?: CallOptions): Promise<WorkerMask>

  // manual edits: each returns the dirty rectangle in image pixels (w = h = 0: nothing changed)
  /** `points` = x, y, pressure triples in image pixels (pressure ≤ 0 = none). The array is moved. */
  brush(maskId: string, stroke: { points: Float32Array; radius: number; hardness: number; mode: 'restore' | 'erase' }, options?: CallOptions): Promise<Rect>
  wand(maskId: string, seed: { x: number; y: number }, opt: { tolerance: number; mode: 'add' | 'subtract' }, options?: CallOptions): Promise<Rect>
  keepComponentAt(maskId: string, at: { x: number; y: number } | 'largest', options?: CallOptions): Promise<Rect>
  morph(maskId: string, op: 'grow' | 'shrink' | 'feather', px: number, options?: CallOptions): Promise<Rect>
  /** 30 levels, null = nothing to undo. */
  undo(maskId: string, options?: CallOptions): Promise<Rect | null>
  /** From the original pixels, null = as they are. */
  adjust(imageId: string, a: ImageAdjustment | null, options?: CallOptions): Promise<void>
  /** Applies and returns levels for the subject, null = the picture stays as it is. */
  autoLevels(imageId: string, maskId: string | null, options?: CallOptions): Promise<ImageAdjustment | null>
  /** Flips the masks too and drops their undo. */
  flipHorizontal(imageId: string, options?: CallOptions): Promise<void>

  // measuring and output
  measure(imageId: string, maskId: string | null, limits: PrepLimits | null, options?: CallOptions): Promise<ImageFinding[]>
  /** Changed part of the mask. */
  applyAutofix(imageId: string, maskId: string, fix: WorkerFix, options?: CallOptions): Promise<Rect | null>
  /** `maskId` null = run matting per `prep.matting` first. */
  prepare(imageId: string, maskId: string | null, prep: ImagePrepOptions, limits: PrepLimits | null, options?: CallOptions): Promise<ImagePrepResult>

  // multi-view
  checkPartSheet(imageId: string, maskId: string, check: PartSheetCheckOptions, options?: CallOptions): Promise<PartSheetReport>
  /** `erase`: image rectangles painted with background and masked out (ruled lines). */
  cropToNew(imageId: string, maskId: string, rect: Rect, erase?: readonly Rect[], options?: CallOptions): Promise<{ imageId: string; maskId: string }>
  splitSheetIntoViews(image: Pick<WorkerImage, 'id' | 'width' | 'height'>, maskId: string, options?: CallOptions): Promise<SheetViews>
  checkViews(views: ViewRefs, scaleMode: ViewScaleMode, limits: PrepLimits | null, options?: CallOptions): Promise<ImageFinding[]>
  prepareViews(views: ViewRefs, prep: ImagePrepOptions, limits: PrepLimits | null, options?: CallOptions): Promise<Partial<Record<ViewSlot, ImagePrepResult>>>
}

interface Pending {
  method: WorkerMethod
  resolve: (value: unknown) => void
  reject: (error: PrepError) => void
  onProgress: ((progress: PrepProgress) => void) | null
  abandoned: boolean
  detach: () => void
}

const IDLE_MS = 60_000

function defaultWorker(): Worker {
  return new Worker(new URL('../../../workers/image.worker.ts', import.meta.url), { type: 'module', name: 'modelwright-imageprep' })
}

function createImagePrepEngine(): ImagePrepEngine {
  let worker: Worker | null = null
  let nextId = 1
  let live = 0
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const pending = new Map<number, Pending>()

  const send = (message: ToWorker, transfer: Transferable[] = []): void => {
    worker?.postMessage(message, transfer)
  }

  const stopIdleTimer = (): void => {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = null
  }

  const shutdown = (reason: PrepError): void => {
    stopIdleTimer()
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
      worker = null
    }
    live = 0
    const waiting = [...pending.values()]
    pending.clear()
    for (const p of waiting) {
      p.detach()
      if (!p.abandoned) p.reject(reason)
    }
  }

  const armIdleTimer = (): void => {
    stopIdleTimer()
    if (!worker || pending.size > 0 || live > 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (pending.size === 0 && live === 0) shutdown(cancelledError())
    }, IDLE_MS)
  }

  const discardResult = (p: Pending, value: unknown): void => {
    const releaseId = (id: unknown): void => {
      if (typeof id === 'string' && id !== '') void request('release', [id]).catch(() => undefined)
    }
    if (value instanceof ImageBitmap) value.close()
    else if (p.method === 'decode' || p.method === 'removeBackground') releaseId((value as { id?: unknown }).id)
    else if (p.method === 'cropToNew') releaseId((value as { imageId?: unknown }).imageId)
  }

  const onMessage = (event: MessageEvent<FromWorker>): void => {
    const message = event.data
    const p = pending.get(message.id)
    if (!p) return
    if (message.t === 'progress') {
      if (!p.abandoned) p.onProgress?.(message.progress)
      return
    }
    pending.delete(message.id)
    p.detach()
    live = message.live
    if (message.ok) {
      if (p.abandoned) discardResult(p, message.value)
      else p.resolve(message.value)
    } else if (!p.abandoned) p.reject(new PrepError(message.error))
    armIdleTimer()
  }

  const ensureWorker = (): Worker => {
    if (worker) return worker
    const created = defaultWorker()
    worker = created
    created.onmessage = onMessage
    created.onerror = (event) => {
      event.preventDefault?.()
      shutdown(crashedError(event.message || 'worker error'))
    }
    created.onmessageerror = () => shutdown(crashedError('message could not be deserialised'))
    // first call: the runtime location has to be set before any matting
    const base = document.baseURI
    const init = { ortBaseUrl: new URL('./vendor/ort/', base).href, modelUrl: new URL('./models/u2netp.onnx', base).href }
    void request('init', [init]).catch(() => undefined)
    return created
  }

  function request<M extends WorkerMethod>(
    method: M,
    args: Parameters<ImagePrepApi[M]>,
    options: CallOptions = {},
    transfer: Transferable[] = []
  ): Promise<Awaited<ReturnType<ImagePrepApi[M]>>> {
    type Value = Awaited<ReturnType<ImagePrepApi[M]>>
    const signal = options.signal
    if (signal?.aborted) return Promise.reject(cancelledError())
    return new Promise<Value>((resolve, reject) => {
      ensureWorker()
      stopIdleTimer()
      const id = nextId++
      const entry: Pending = {
        method,
        resolve: (value) => resolve(value as Value),
        reject,
        onProgress: options.onProgress ?? null,
        abandoned: false,
        detach: () => undefined
      }
      if (signal) {
        const onAbort = (): void => {
          if (entry.abandoned) return
          entry.abandoned = true
          send({ t: 'cancel', id })
          reject(cancelledError())
        }
        signal.addEventListener('abort', onAbort, { once: true })
        entry.detach = () => signal.removeEventListener('abort', onAbort)
      }
      pending.set(id, entry)
      try {
        send({ t: 'call', id, method, args }, transfer)
      } catch (thrown) {
        pending.delete(id)
        entry.detach()
        reject(new PrepError({ code: 'invalid_argument', text: { zh: '参数无效', en: 'Invalid argument', ja: 'パラメーターが無効です' }, detail: String(thrown) }))
      }
    })
  }

  return {
    async decode(data, name, o = {}) {
      let buffer: ArrayBuffer
      if (data instanceof Blob) buffer = await data.arrayBuffer()
      else if (data instanceof ArrayBuffer) buffer = o.keep ? data.slice(0) : data
      else if (!o.keep && data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) buffer = data.buffer
      else buffer = data.slice().buffer
      return request('decode', [buffer, name], o, [buffer])
    },
    encodeSource: (imageId, o) => request('encodeSource', [imageId], o),
    previewRegion: (imageId, maskId, region, width, height, decontaminate, o) => request('previewRegion', [imageId, maskId, region, width, height, decontaminate], o),
    release: (id) => request('release', [id]),

    removeBackground: (imageId, matting, o) => request('removeBackground', [imageId, matting], o),

    brush: (maskId, stroke, o) => request('brush', [maskId, stroke], o, stroke.points.buffer instanceof ArrayBuffer ? [stroke.points.buffer] : []),
    wand: (maskId, seed, opt, o) => request('wand', [maskId, seed, opt], o),
    keepComponentAt: (maskId, at, o) => request('keepComponentAt', [maskId, at], o),
    morph: (maskId, op, px, o) => request('morph', [maskId, op, px], o),
    undo: (maskId, o) => request('undo', [maskId], o),
    adjust: (imageId, a, o) => request('adjust', [imageId, a], o),
    autoLevels: (imageId, maskId, o) => request('autoLevels', [imageId, maskId], o),
    flipHorizontal: (imageId, o) => request('flipHorizontal', [imageId], o),

    measure: (imageId, maskId, limits, o) => request('measure', [imageId, maskId, limits], o),
    applyAutofix: (imageId, maskId, fix, o) => request('applyAutofix', [imageId, maskId, fix], o),
    prepare: (imageId, maskId, prep, limits, o) => request('prepare', [imageId, maskId, prep, limits], o),

    checkPartSheet: (imageId, maskId, check, o) => request('checkPartSheet', [imageId, maskId, check], o),
    cropToNew: (imageId, maskId, rect, erase, o) => request('cropToNew', [imageId, maskId, rect, erase ?? []], o),
    async splitSheetIntoViews(image, maskId, o) {
      const split = await request('splitSheet', [image.id, maskId], o)
      if (split.parts.length < 2) return { confident: false, assigned: false, tiles: [] }
      const slots = split.assigned ? split.slots : suggestSlots(split.parts.length)
      const tiles: SheetTile[] = []
      try {
        for (let i = 0; i < split.parts.length; i++) {
          const rect = expandPart(split.parts, i, { width: image.width, height: image.height }, split.exclusions)
          const made = await request('cropToNew', [image.id, maskId, rect, split.lines], o)
          tiles.push({ slot: slots[i] ?? null, imageId: made.imageId })
        }
      } catch (thrown) {
        for (const tile of tiles) void request('release', [tile.imageId]).catch(() => undefined)
        throw thrown
      }
      return { confident: split.confident, assigned: split.assigned, tiles }
    },
    checkViews: (views, scaleMode, limits, o) => request('checkViews', [views, scaleMode, limits], o),
    prepareViews: (views, prep, limits, o) => request('prepareViews', [views, prep, limits], o)
  }
}

let shared: ImagePrepEngine | null = null

export function getImagePrepEngine(): ImagePrepEngine {
  shared ??= createImagePrepEngine()
  return shared
}
