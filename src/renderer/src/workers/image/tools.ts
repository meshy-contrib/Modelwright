// Coordinates are image pixels, origin at the top-left corner of the top-left pixel.

import type { Rect } from '@shared/common'
import type { ImageAdjustment } from '../image.api'
import { cleanupMask, keepComponent } from './matting/refine'
import { boxMean } from './ops/box'
import { binarize, connectedComponents } from './ops/cc'
import { histogramQuantile, luma } from './ops/color'
import { wandSelect } from './ops/flood'
import { bitClear, bitGet, bitSet, dilate, erode } from './ops/morph'
import { alphaCoverage, flattened } from './pixels'
import { clipRect, commitEdit, diffRect, masksOf, putImage, putMask, snapshot } from './store'
import type { StoredImage, StoredMask } from './store'
import { FINDINGS, REFINE, SUBJECT_ALPHA, TOOLS } from './thresholds'

const EMPTY_RECT: Rect = { x: 0, y: 0, w: 0, h: 0 }

function commitPlane(mask: StoredMask, next: Uint8Array): Rect {
  const rect = diffRect(mask.alpha, next, mask.width, mask.height)
  if (!rect) return EMPTY_RECT
  snapshot(mask, rect)
  const mixed = mask.flood?.mixed ?? null
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    const o = y * mask.width
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = o + x
      if (mask.alpha[i] !== next[i]) {
        mask.alpha[i] = next[i]!
        if (mixed) bitClear(mixed, i)
      }
    }
  }
  commitEdit(mask)
  return rect
}

// brush

export interface BrushStroke {
  /** x, y, pressure triples. Pressure ≤ 0 = no data, counts as 1. */
  points: Float32Array
  radius: number
  hardness: number
  mode: 'restore' | 'erase'
}

function dab(d: number, r: number, hardness: number): number {
  const edge = Math.min(1, Math.max(0, r + 0.5 - d))
  const inner = r * hardness
  if (d <= inner || r - inner < 0.5) return edge
  if (d >= r) return 0
  const t = 1 - (d - inner) / (r - inner)
  return Math.min(edge, t * t * (3 - 2 * t))
}

export function brushStroke(image: StoredImage, mask: StoredMask, stroke: BrushStroke): Rect {
  const { points: pts, radius, hardness } = stroke
  const W = mask.width
  const H = mask.height
  const count = pts.length / 3
  const pressure = (k: number): number => {
    const p = pts[k * 3 + 2]!
    return p > 0 ? Math.min(1, Math.max(0.05, p)) : 1
  }

  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let k = 0; k < count; k++) {
    const x = pts[k * 3]!
    const y = pts[k * 3 + 1]!
    const r = radius * pressure(k) + 1
    x0 = Math.min(x0, x - r)
    y0 = Math.min(y0, y - r)
    x1 = Math.max(x1, x + r)
    y1 = Math.max(y1, y + r)
  }
  const rect = clipRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, W, H)
  if (!rect) return EMPTY_RECT

  const cover = new Float32Array(rect.w * rect.h)
  const stamp = (cx: number, cy: number, r: number): void => {
    const ax = Math.max(rect.x, Math.floor(cx - r - 1))
    const bx = Math.min(rect.x + rect.w - 1, Math.ceil(cx + r + 1))
    const ay = Math.max(rect.y, Math.floor(cy - r - 1))
    const by = Math.min(rect.y + rect.h - 1, Math.ceil(cy + r + 1))
    for (let y = ay; y <= by; y++) {
      const dy = y + 0.5 - cy
      const o = (y - rect.y) * rect.w - rect.x
      for (let x = ax; x <= bx; x++) {
        const v = dab(Math.hypot(x + 0.5 - cx, dy), r, hardness)
        if (v > cover[o + x]!) cover[o + x] = v
      }
    }
  }
  stamp(pts[0]!, pts[1]!, radius * pressure(0))
  for (let k = 1; k < count; k++) {
    const ax = pts[(k - 1) * 3]!
    const ay = pts[(k - 1) * 3 + 1]!
    const bx = pts[k * 3]!
    const by = pts[k * 3 + 1]!
    const ra = radius * pressure(k - 1)
    const rb = radius * pressure(k)
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, TOOLS.brushSpacing * Math.min(ra, rb))))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      stamp(ax + (bx - ax) * t, ay + (by - ay) * t, ra + (rb - ra) * t)
    }
  }

  const next = mask.alpha.slice()
  const own = image.hasAlpha ? image.rgba : null
  for (let y = 0; y < rect.h; y++) {
    const o = (rect.y + y) * W + rect.x
    for (let x = 0; x < rect.w; x++) {
      const v = cover[y * rect.w + x]!
      if (v <= 0) continue
      const i = o + x
      if (stroke.mode === 'restore') {
        const full = own ? own[i * 4 + 3]! : 255
        const target = Math.round(v * full)
        if (target > next[i]!) next[i] = target
      } else {
        const target = Math.round((1 - v) * 255)
        if (target < next[i]!) next[i] = target
      }
    }
  }
  return commitPlane(mask, next)
}

// wand, components, morphology

export interface WandOptions {
  tolerance: number
  mode: 'add' | 'subtract'
}

export function wandEdit(image: StoredImage, mask: StoredMask, seed: { x: number; y: number }, opt: WandOptions): Rect {
  if (seed.x < 0 || seed.y < 0 || seed.x >= image.width || seed.y >= image.height) return EMPTY_RECT
  const sel = wandSelect(flattened(image), image.width, image.height, { x: Math.floor(seed.x), y: Math.floor(seed.y) }, opt.tolerance)
  const next = mask.alpha.slice()
  const own = image.hasAlpha ? image.rgba : null
  if (opt.mode === 'add') {
    for (let i = 0; i < next.length; i++) if (sel.region[i]) next[i] = own ? own[i * 4 + 3]! : 255
  } else {
    for (let i = 0; i < next.length; i++) if (sel.region[i]) next[i] = 0
    sel.forEachFrontier((i, a) => {
      if (a < next[i]!) next[i] = a
    })
  }
  return commitPlane(mask, next)
}

export function keepComponentEdit(mask: StoredMask, at: { x: number; y: number } | 'largest'): Rect {
  const next = mask.alpha.slice()
  const point = at === 'largest' ? at : { x: Math.floor(at.x), y: Math.floor(at.y) }
  if (point !== 'largest' && (point.x < 0 || point.y < 0 || point.x >= mask.width || point.y >= mask.height)) return EMPTY_RECT
  if (!keepComponent(next, mask.width, mask.height, point)) return EMPTY_RECT
  return commitPlane(mask, next)
}

export function morphEdit(image: StoredImage, mask: StoredMask, op: 'grow' | 'shrink' | 'feather', r: number): Rect {
  const W = mask.width
  const H = mask.height
  let next: Uint8Array
  if (op === 'grow') next = dilate(mask.alpha, W, H, r)
  else if (op === 'shrink') next = erode(mask.alpha, W, H, r)
  else {
    // two box passes of half the radius ≈ a triangle filter
    const half = Math.max(1, Math.round(r / 2))
    const plane = new Float32Array(W * H)
    for (let i = 0; i < plane.length; i++) plane[i] = mask.alpha[i]!
    const soft = boxMean(boxMean(plane, W, H, half), W, H, half)
    next = new Uint8Array(W * H)
    for (let i = 0; i < next.length; i++) next[i] = Math.round(soft[i]!)
  }
  if (image.hasAlpha) {
    const own = image.rgba
    for (let i = 0; i < next.length; i++) if (next[i]! > own[i * 4 + 3]!) next[i] = own[i * 4 + 3]!
  }
  return commitPlane(mask, next)
}

export function removeIslandsEdit(mask: StoredMask): Rect {
  const next = mask.alpha.slice()
  const { labels, comps } = connectedComponents(binarize(next, 24), mask.width, mask.height)
  if (comps.length === 0) return EMPTY_RECT
  const drop = new Uint8Array(comps.length + 1)
  for (const c of comps) if (c.area < FINDINGS.componentCountFrac * comps[0]!.area) drop[c.id] = 1
  for (let i = 0; i < next.length; i++) if (next[i]! > 0 && (labels[i] === 0 || drop[labels[i]!])) next[i] = 0
  cleanupMask(next, mask.width, mask.height, 0, REFINE.maxHoleFrac)
  return commitPlane(mask, next)
}

export function hardenBottomEdit(image: StoredImage, mask: StoredMask, box: Rect): Rect {
  const next = mask.alpha.slice()
  const from = box.y + Math.floor(box.h * (1 - TOOLS.hardenBand))
  const cut = Math.round(TOOLS.hardenAlpha * 255)
  const own = image.hasAlpha ? image.rgba : null
  for (let y = from; y < box.y + box.h; y++) {
    const o = y * mask.width
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = o + x
      const a = next[i]!
      if (a === 0 || a === 255) continue
      next[i] = a >= cut ? (own ? own[i * 4 + 3]! : 255) : 0
    }
  }
  return commitPlane(mask, next)
}

// colour adjustment

/** From the original pixels, null = as they are. */
export function applyAdjustment(image: StoredImage, a: ImageAdjustment | null): void {
  const original = image.base ?? image.rgba
  if (a === null) {
    if (image.base) {
      image.rgba = image.base
      image.base = null
      image.rev++
    }
    return
  }
  const lut = new Uint8Array(256)
  for (let v = 0; v < 256; v++) {
    const x = Math.min(1, Math.max(0, (v - a.black) / (a.white - a.black)))
    lut[v] = Math.round(Math.pow(x, 1 / a.gamma) * 255)
  }
  const out = new Uint8ClampedArray(original.length)
  for (let p = 0; p < original.length; p += 4) {
    out[p] = lut[original[p]!]!
    out[p + 1] = lut[original[p + 1]!]!
    out[p + 2] = lut[original[p + 2]!]!
    out[p + 3] = original[p + 3]!
  }
  image.base = original
  image.rgba = out
  image.rev++
}

/** 0.5th / 99.5th luma percentile, and a gamma that moves the mean toward normal exposure. null = nothing to stretch. */
export function autoLevels(image: StoredImage, alpha: Uint8Array | null): ImageAdjustment | null {
  const original = image.base ?? image.rgba
  const hist = new Uint32Array(256)
  const strongest = new Uint32Array(256)
  let n = 0
  for (let i = 0, p = 0; p < original.length; i++, p += 4) {
    if (alpha ? alpha[i]! <= SUBJECT_ALPHA : original[p + 3]! <= SUBJECT_ALPHA) continue
    const y = Math.round(luma(original[p]!, original[p + 1]!, original[p + 2]!))
    hist[y] = hist[y]! + 1
    const channel = Math.max(original[p]!, original[p + 1]!, original[p + 2]!)
    strongest[channel] = strongest[channel]! + 1
    n++
  }
  if (n === 0) return null
  const low = histogramQuantile(hist, n, TOOLS.levelsLow)
  const high = histogramQuantile(hist, n, TOOLS.levelsHigh)
  if (high - low < 8) return null
  const range = Math.round(Math.max(high - low, Math.min(TOOLS.levelsMinRange, histogramQuantile(strongest, n, TOOLS.levelsHigh) * TOOLS.levelsDarkRange)))
  const black = Math.min(255 - range, Math.max(0, Math.round((low + high - range) / 2)))
  const white = black + range
  let sum = 0
  for (let v = 0; v < 256; v++) sum += hist[v]! * Math.min(1, Math.max(0, (v - black) / (white - black)))
  const mean = sum / n
  const target = TOOLS.levelsTargetMean / 255
  const gamma = mean > 0.001 && mean < 0.999 ? Math.min(1.5, Math.max(0.67, Math.log(mean) / Math.log(target))) : 1
  const levels = { gamma: Math.round(gamma * 100) / 100, black, white }
  return levels.gamma === 1 && black === 0 && white === 255 ? null : levels
}

// geometry

function mirrorRows(data: Uint8Array | Uint8ClampedArray, width: number, ch: number): void {
  const stride = width * ch
  for (let row = 0; row < data.length; row += stride) {
    for (let l = row, r = row + stride - ch; l < r; l += ch, r -= ch) {
      for (let c = 0; c < ch; c++) {
        const v = data[l + c]!
        data[l + c] = data[r + c]!
        data[r + c] = v
      }
    }
  }
}

/** Masks lose their undo history. */
export function flipHorizontal(image: StoredImage): void {
  const { width, height } = image
  mirrorRows(image.rgba, width, 4)
  if (image.base) mirrorRows(image.base, width, 4)
  image.rev++
  for (const mask of masksOf(image.id)) {
    mirrorRows(mask.alpha, width, 1)
    mask.undo = []
    if (!mask.flood) continue
    const mixed = new Uint8Array(mask.flood.mixed.length)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (bitGet(mask.flood.mixed, y * width + x)) bitSet(mixed, (y + 1) * width - 1 - x)
    mask.flood.mixed = mixed
  }
}

function copyRect(src: Uint8Array | Uint8ClampedArray, width: number, rect: Rect, ch: number, out: Uint8Array | Uint8ClampedArray): void {
  for (let y = 0; y < rect.h; y++) {
    const from = ((rect.y + y) * width + rect.x) * ch
    out.set(src.subarray(from, from + rect.w * ch), y * rect.w * ch)
  }
}

function cropBits(src: Uint8Array, width: number, rect: Rect): Uint8Array {
  const out = new Uint8Array((rect.w * rect.h + 7) >> 3)
  for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) if (bitGet(src, (rect.y + y) * width + rect.x + x)) bitSet(out, y * rect.w + x)
  return out
}

/** `erase`: ruled lines of a sheet, painted with the image's first pixel and removed from the mask. */
export function cropToNew(image: StoredImage, mask: StoredMask, rect: Rect, erase: readonly Rect[] = []): { image: StoredImage; mask: StoredMask } {
  const { w, h } = rect
  const rgba = new Uint8ClampedArray(w * h * 4)
  copyRect(image.rgba, image.width, rect, 4, rgba)
  const alpha = new Uint8Array(w * h)
  copyRect(mask.alpha, image.width, rect, 1, alpha)
  if (erase.length > 0) {
    const bg = [image.rgba[0]!, image.rgba[1]!, image.rgba[2]!, image.rgba[3]!] as const
    for (const r of erase) {
      const x0 = Math.max(0, r.x - rect.x)
      const y0 = Math.max(0, r.y - rect.y)
      const x1 = Math.min(w, r.x + r.w - rect.x)
      const y1 = Math.min(h, r.y + r.h - rect.y)
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x
          rgba[i * 4] = bg[0]
          rgba[i * 4 + 1] = bg[1]
          rgba[i * 4 + 2] = bg[2]
          rgba[i * 4 + 3] = bg[3]
          alpha[i] = 0
        }
      }
    }
  }
  const hasAlpha = alphaCoverage(rgba).hasAlpha
  const next = putImage({ width: w, height: h, rgba, hasAlpha, mime: hasAlpha ? 'image/png' : 'image/jpeg', bytes: 0 })
  const nextMask = putMask({
    image: next,
    alpha,
    source: mask.source,
    refined: mask.refined,
    flood: mask.flood ? { background: mask.flood.background, mixed: cropBits(mask.flood.mixed, image.width, rect) } : null,
    rawUncertainty: mask.rawUncertainty,
    noSubject: mask.noSubject,
    manualEdits: mask.manualEdits
  })
  return { image: next, mask: nextMask }
}
