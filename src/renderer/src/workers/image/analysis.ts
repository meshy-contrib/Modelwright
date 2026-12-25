// Downscaled copy (ANALYSIS_SIDE on the long side) for all measurements, and colours along the subject's edge.

import type { Rect } from '@shared/common'
import { luma } from './ops/color'
import { dilate, erode } from './ops/morph'
import { flattened } from './pixels'
import type { StoredImage } from './store'
import { ANALYSIS_SIDE, SUBJECT_ALPHA } from './thresholds'

export interface Analysis {
  w: number
  h: number
  /** 3 bytes per pixel, flattened over white. */
  rgb: Uint8Array
  /** Rec. 709 luma, rounded */
  luma: Uint8Array
  alpha: Uint8Array
  /** 1 where alpha > SUBJECT_ALPHA */
  bin: Uint8Array
}

export function reduce(image: StoredImage, alpha: Uint8Array | null, region: Rect, maxSide: number): Analysis {
  const src = flattened(image)
  const W = image.width
  const k = Math.min(1, maxSide / Math.max(region.w, region.h))
  const w = Math.max(1, Math.round(region.w * k))
  const h = Math.max(1, Math.round(region.h * k))
  const n = w * h
  const rgb = new Uint8Array(n * 3)
  const out = new Uint8Array(n)
  if (w === region.w && h === region.h) {
    for (let y = 0; y < h; y++) {
      let i = (region.y + y) * W + region.x
      let q = y * w
      for (let x = 0; x < w; x++, i++, q++) {
        rgb[q * 3] = src[i * 4]!
        rgb[q * 3 + 1] = src[i * 4 + 1]!
        rgb[q * 3 + 2] = src[i * 4 + 2]!
        out[q] = alpha ? alpha[i]! : 255
      }
    }
  } else {
    const sum = new Float64Array(n * 4)
    const count = new Uint32Array(n)
    const xmap = new Int32Array(region.w)
    for (let x = 0; x < region.w; x++) xmap[x] = Math.min(w - 1, Math.floor((x * w) / region.w))
    for (let y = 0; y < region.h; y++) {
      const row = Math.min(h - 1, Math.floor((y * h) / region.h)) * w
      let i = (region.y + y) * W + region.x
      for (let x = 0; x < region.w; x++, i++) {
        const q = row + xmap[x]!
        const s = q * 4
        sum[s] = sum[s]! + src[i * 4]!
        sum[s + 1] = sum[s + 1]! + src[i * 4 + 1]!
        sum[s + 2] = sum[s + 2]! + src[i * 4 + 2]!
        sum[s + 3] = sum[s + 3]! + (alpha ? alpha[i]! : 255)
        count[q] = count[q]! + 1
      }
    }
    for (let q = 0; q < n; q++) {
      const c = count[q]! || 1
      rgb[q * 3] = Math.round(sum[q * 4]! / c)
      rgb[q * 3 + 1] = Math.round(sum[q * 4 + 1]! / c)
      rgb[q * 3 + 2] = Math.round(sum[q * 4 + 2]! / c)
      out[q] = Math.round(sum[q * 4 + 3]! / c)
    }
  }
  const lum = new Uint8Array(n)
  const bin = new Uint8Array(n)
  for (let q = 0; q < n; q++) {
    lum[q] = Math.round(luma(rgb[q * 3]!, rgb[q * 3 + 1]!, rgb[q * 3 + 2]!))
    bin[q] = out[q]! > SUBJECT_ALPHA ? 1 : 0
  }
  return { w, h, rgb, luma: lum, alpha: out, bin }
}

export function analyse(image: StoredImage, alpha: Uint8Array | null): Analysis {
  return reduce(image, alpha, { x: 0, y: 0, w: image.width, h: image.height }, ANALYSIS_SIDE)
}

export interface RimStats {
  inner: [number, number, number] | null
  outer: [number, number, number] | null
  innerLuma: number | null
}

function meanColour(a: Analysis, pick: (i: number) => boolean): [number, number, number] | null {
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let i = 0; i < a.w * a.h; i++) {
    if (!pick(i)) continue
    r += a.rgb[i * 3]!
    g += a.rgb[i * 3 + 1]!
    b += a.rgb[i * 3 + 2]!
    n++
  }
  return n > 0 ? [r / n, g / n, b / n] : null
}

/** Two rings of `px` analysis pixels along the subject's edge, without the blended pixels on the edge. */
export function rimStats(a: Analysis, px: number): RimStats {
  const core = erode(a.bin, a.w, a.h, 1)
  const deep = erode(a.bin, a.w, a.h, 1 + px)
  let inner = meanColour(a, (i) => core[i] === 1 && deep[i] === 0)
  // subject thinner than the skipped row
  if (!inner) inner = meanColour(a, (i) => a.bin[i] === 1)
  const soft = new Uint8Array(a.w * a.h)
  for (let i = 0; i < soft.length; i++) soft[i] = a.alpha[i]! > 12 ? 1 : 0
  const near = dilate(soft, a.w, a.h, 1)
  const far = dilate(soft, a.w, a.h, 1 + px)
  const outer = meanColour(a, (i) => far[i] === 1 && near[i] === 0)
  return { inner, outer, innerLuma: inner ? luma(inner[0], inner[1], inner[2]) : null }
}
