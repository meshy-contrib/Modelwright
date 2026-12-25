import type { Rect } from '@shared/common'
import type { MaskSource } from '@shared/domain/image'
import type { WorkerImage, WorkerMask } from '../image.api'
import { unknownHandle } from './errors'
import { trackCreated } from './job'
import { TOOLS } from './thresholds'

export interface StoredImage {
  id: string
  width: number
  height: number
  /** Straight RGBA, adjustment applied */
  rgba: Uint8ClampedArray
  /** Pixels before the adjustment, null = no adjustment. */
  base: Uint8ClampedArray | null
  hasAlpha: boolean
  mime: string
  bytes: number
  rev: number
}

export interface FloodInfo {
  background: [number, number, number]
  /** One bit per pixel: blend of subject and background. */
  mixed: Uint8Array
}

interface UndoEntry {
  rect: Rect
  data: Uint8Array
  /** Bytes of `flood.mixed` over the rows of `rect`. */
  mixed: Uint8Array | null
  manualEdits: boolean
}

export interface StoredMask {
  id: string
  imageId: string
  width: number
  height: number
  /** 0..255 per pixel, multiplied by the image's own alpha. */
  alpha: Uint8Array
  source: MaskSource
  refined: boolean
  manualEdits: boolean
  flood: FloodInfo | null
  rawUncertainty: number | null
  noSubject: boolean
  undo: UndoEntry[]
}

const images = new Map<string, StoredImage>()
const masks = new Map<string, StoredMask>()
let nextId = 1

export function putImage(init: Omit<StoredImage, 'id' | 'rev' | 'base'>): StoredImage {
  const image: StoredImage = { ...init, id: `wi_${nextId++}`, rev: 1, base: null }
  images.set(image.id, image)
  trackCreated(image.id)
  return image
}

export function putMask(init: {
  image: StoredImage
  alpha: Uint8Array
  source: MaskSource
  refined: boolean
  flood: FloodInfo | null
  rawUncertainty: number | null
  noSubject: boolean
  manualEdits?: boolean
}): StoredMask {
  const mask: StoredMask = {
    id: `wm_${nextId++}`,
    imageId: init.image.id,
    width: init.image.width,
    height: init.image.height,
    alpha: init.alpha,
    source: init.source,
    refined: init.refined,
    manualEdits: init.manualEdits ?? false,
    flood: init.flood,
    rawUncertainty: init.rawUncertainty,
    noSubject: init.noSubject,
    undo: []
  }
  masks.set(mask.id, mask)
  trackCreated(mask.id)
  return mask
}

export function getImage(id: string): StoredImage {
  const image = images.get(id)
  if (!image) throw unknownHandle(id)
  return image
}

export function getMask(id: string): StoredMask {
  const mask = masks.get(id)
  if (!mask) throw unknownHandle(id)
  return mask
}

export function getMaskOf(image: StoredImage, maskId: string): StoredMask {
  const mask = getMask(maskId)
  if (mask.imageId !== image.id || mask.width !== image.width || mask.height !== image.height) throw unknownHandle(maskId)
  return mask
}

export function masksOf(imageId: string): StoredMask[] {
  return [...masks.values()].filter((m) => m.imageId === imageId)
}

export function releaseHandle(id: string): void {
  if (images.delete(id)) {
    for (const m of masksOf(id)) masks.delete(m.id)
    return
  }
  masks.delete(id)
}

export function liveCount(): number {
  return images.size + masks.size
}

export function toWorkerImage(image: StoredImage): WorkerImage {
  return { id: image.id, width: image.width, height: image.height, hasAlpha: image.hasAlpha, mime: image.mime }
}

export function toWorkerMask(mask: StoredMask): WorkerMask {
  return { id: mask.id, source: mask.source }
}

// undo

export function clipRect(r: Rect, width: number, height: number): Rect | null {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(width, Math.ceil(r.x + r.w))
  const y1 = Math.min(height, Math.ceil(r.y + r.h))
  if (x1 <= x0 || y1 <= y0) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

function mixedStart(mask: StoredMask, rect: Rect): number {
  return (rect.y * mask.width) >> 3
}

export function snapshot(mask: StoredMask, rect: Rect): void {
  const data = new Uint8Array(rect.w * rect.h)
  for (let y = 0; y < rect.h; y++) {
    const from = (rect.y + y) * mask.width + rect.x
    data.set(mask.alpha.subarray(from, from + rect.w), y * rect.w)
  }
  const mixed = mask.flood?.mixed.slice(mixedStart(mask, rect), ((rect.y + rect.h) * mask.width + 7) >> 3) ?? null
  mask.undo.push({ rect, data, mixed, manualEdits: mask.manualEdits })
  if (mask.undo.length > TOOLS.undoDepth) mask.undo.shift()
}

export function commitEdit(mask: StoredMask): void {
  mask.manualEdits = true
}

export function undoLast(mask: StoredMask): Rect | null {
  const entry = mask.undo.pop()
  if (!entry) return null
  const { rect, data, mixed } = entry
  for (let y = 0; y < rect.h; y++) {
    mask.alpha.set(data.subarray(y * rect.w, (y + 1) * rect.w), (rect.y + y) * mask.width + rect.x)
  }
  if (mixed) mask.flood?.mixed.set(mixed, mixedStart(mask, rect))
  mask.manualEdits = entry.manualEdits
  return rect
}

export function diffRect(a: Uint8Array, b: Uint8Array, width: number, height: number): Rect | null {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++) {
    const o = y * width
    for (let x = 0; x < width; x++) {
      if (a[o + x] !== b[o + x]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}
