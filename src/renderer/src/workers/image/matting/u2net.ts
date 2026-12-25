// u2netp pre- and post-processing: 320 × 320 over white, ImageNet mean / std, first output min-max normalised.
// A second pass zooms in on the subject of the first, the result is the union of both.

import type { Rect } from '@shared/common'
import { checkpoint, progress } from '../job'
import { upsampleBilinear } from '../ops/box'
import { fitWithin, resample } from '../ops/resample'
import { MATTING, REFINE } from '../thresholds'
import { infer } from './session'

export interface ModelMask {
  mask: Float32Array
  w: number
  h: number
  noSubject: boolean
  /** Share of soft pixels (0.1 < a < 0.9) among pixels with a ≥ 0.1, before levels. */
  uncertainty: number
}

function toInput(rgba: Uint8ClampedArray, w: number, h: number, window: Rect): Float32Array {
  const S = MATTING.inputSize
  const rgb = resample(
    (y, x0, count, row) => {
      let p = (y * w + x0) * 4
      for (let i = 0; i < count; i++, p += 4) {
        row[i * 3] = rgba[p]!
        row[i * 3 + 1] = rgba[p + 1]!
        row[i * 3 + 2] = rgba[p + 2]!
      }
    },
    w,
    h,
    3,
    window,
    S,
    S,
    'clamp'
  )
  const n = S * S
  const out = new Float32Array(3 * n)
  const [m0, m1, m2] = MATTING.mean
  const [s0, s1, s2] = MATTING.std
  for (let i = 0; i < n; i++) {
    const r = Math.min(255, Math.max(0, rgb[i * 3]!)) / 255
    const g = Math.min(255, Math.max(0, rgb[i * 3 + 1]!)) / 255
    const b = Math.min(255, Math.max(0, rgb[i * 3 + 2]!)) / 255
    out[i] = (r - m0) / s0
    out[i + n] = (g - m1) / s1
    out[i + 2 * n] = (b - m2) / s2
  }
  return out
}

async function pass(rgba: Uint8ClampedArray, w: number, h: number, window: Rect): Promise<{ mask: Float32Array; rawMax: number }> {
  const m = await infer(toInput(rgba, w, h, window))
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < m.length; i++) {
    const v = m[i]!
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (hi - lo > 1e-6) {
    const k = 1 / (hi - lo)
    for (let i = 0; i < m.length; i++) m[i] = (m[i]! - lo) * k
  }
  return { mask: m, rawMax: hi }
}

function zoomWindow(mask: Float32Array, w: number, h: number): Rect | null {
  const S: number = MATTING.inputSize
  let x0 = S
  let y0 = S
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (mask[y * S + x]! <= 0.5) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  if (x1 < 0) return null
  const bx = (x0 * w) / S
  const by = (y0 * h) / S
  const bw = ((x1 - x0 + 1) * w) / S
  const bh = ((y1 - y0 + 1) * h) / S
  const margin = MATTING.zoomMargin * Math.max(bw, bh)
  let ww = bw + 2 * margin
  let wh = bh + 2 * margin
  ww = Math.max(ww, wh / MATTING.zoomMaxAspect)
  wh = Math.max(wh, ww / MATTING.zoomMaxAspect)
  const left = Math.max(0, Math.floor(bx + bw / 2 - ww / 2))
  const top = Math.max(0, Math.floor(by + bh / 2 - wh / 2))
  const right = Math.min(w, Math.ceil(bx + bw / 2 + ww / 2))
  const bottom = Math.min(h, Math.ceil(by + bh / 2 + wh / 2))
  const window = { x: left, y: top, w: right - left, h: bottom - top }
  if (window.w < 8 || window.h < 8) return null
  return Math.max(w / window.w, h / window.h) >= MATTING.zoomMin ? window : null
}

export async function predictMask(rgba: Uint8ClampedArray, w: number, h: number, from: number, to: number): Promise<ModelMask> {
  const S = MATTING.inputSize
  const work = fitWithin(w, h, REFINE.maxSide)
  await checkpoint()
  progress('inference', from)
  const first = await pass(rgba, w, h, { x: 0, y: 0, w, h })
  await checkpoint()
  const noSubject = first.rawMax < MATTING.noSubjectMax
  const mask = upsampleBilinear(first.mask, S, S, work.w, work.h)
  const window = noSubject ? null : zoomWindow(first.mask, w, h)
  if (window) {
    progress('inference', from + (to - from) * 0.5)
    const second = await pass(rgba, w, h, window)
    await checkpoint()
    const px = Math.round((window.x * work.w) / w)
    const py = Math.round((window.y * work.h) / h)
    const pw = Math.max(1, Math.min(work.w - px, Math.round((window.w * work.w) / w)))
    const ph = Math.max(1, Math.min(work.h - py, Math.round((window.h * work.h) / h)))
    const zoomed = upsampleBilinear(second.mask, S, S, pw, ph)
    for (let y = 0; y < ph; y++) {
      const o = (py + y) * work.w + px
      for (let x = 0; x < pw; x++) {
        const v = zoomed[y * pw + x]!
        if (v > mask[o + x]!) mask[o + x] = v
      }
    }
  }
  progress('inference', to)
  let soft = 0
  let any = 0
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i]!
    if (v >= 0.1) {
      any++
      if (v < 0.9) soft++
    }
  }
  return { mask, w: work.w, h: work.h, noSubject, uncertainty: any > 0 ? soft / any : 0 }
}
