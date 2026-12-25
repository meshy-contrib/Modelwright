// Mask refinement: guided filter, levels, then islands and holes. Filter coefficients come from a copy of at most
// REFINE.maxSide ("fast guided filter").

import { boxMean, upsampleBilinear } from '../ops/box'
import { binarize, connectedComponents } from '../ops/cc'
import { luma } from '../ops/color'
import { fitWithin, resample } from '../ops/resample'
import { REFINE, SUBJECT_ALPHA } from '../thresholds'

/** Guided filter (He et al.), guide I and input p in 0..1. Returns the box-averaged a and b. */
function guidedCoefficients(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): { a: Float32Array; b: Float32Array } {
  const n = w * h
  const II = new Float32Array(n)
  const Ip = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    II[i] = I[i]! * I[i]!
    Ip[i] = I[i]! * p[i]!
  }
  const mI = boxMean(I, w, h, r)
  const mp = boxMean(p, w, h, r)
  const mII = boxMean(II, w, h, r)
  const mIp = boxMean(Ip, w, h, r)
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    a[i] = (mIp[i]! - mI[i]! * mp[i]!) / (mII[i]! - mI[i]! * mI[i]! + eps)
    b[i] = mp[i]! - a[i]! * mI[i]!
  }
  return { a: boxMean(a, w, h, r), b: boxMean(b, w, h, r) }
}

function smoothstep(v: number, lo: number, hi: number): number {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/** `low`: `lw × lh` floats 0..1 stretched over the picture. `rgba` is opaque. */
export function upscaleMask(low: Float32Array, lw: number, lh: number, rgba: Uint8ClampedArray, w: number, h: number, refine: boolean): Uint8Array {
  const out = new Uint8Array(w * h)
  if (!refine) {
    const up = upsampleBilinear(low, lw, lh, w, h)
    for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, up[i]!)) * 255)
    return out
  }

  const work = fitWithin(w, h, REFINE.maxSide)
  const ws = work.w
  const hs = work.h
  const guide =
    ws === w && hs === h
      ? lumaPlane(rgba, w, h)
      : resample(
          (y, x0, count, row) => {
            let q = (y * w + x0) * 4
            for (let i = 0; i < count; i++, q += 4) row[i] = luma(rgba[q]!, rgba[q + 1]!, rgba[q + 2]!) / 255
          },
          w,
          h,
          1,
          { x: 0, y: 0, w, h },
          ws,
          hs,
          'clamp'
        )
  const p = lw === ws && lh === hs ? low.slice() : upsampleBilinear(low, lw, lh, ws, hs)
  // levels first: half-confident areas become opaque, faint ones go away
  for (let i = 0; i < p.length; i++) p[i] = smoothstep(p[i]!, REFINE.decideLo, REFINE.decideHi)
  const r = Math.max(2, Math.round(REFINE.radiusFrac * Math.max(ws, hs)))
  const { a, b } = guidedCoefficients(guide, p, ws, hs, r, REFINE.eps)
  // the filter only replaces the uncertain band
  const band = boxMean(p, ws, hs, 2 * r)

  const full = ws === w && hs === h
  const aF = full ? a : upsampleBilinear(a, ws, hs, w, h)
  const bF = full ? b : upsampleBilinear(b, ws, hs, w, h)
  const pF = full ? p : upsampleBilinear(p, ws, hs, w, h)
  const bandF = full ? band : upsampleBilinear(band, ws, hs, w, h)
  for (let i = 0, q = 0; i < out.length; i++, q += 4) {
    const bv = bandF[i]!
    let v = pF[i]!
    if (bv > 0.02 && bv < 0.98) {
      const I = luma(rgba[q]!, rgba[q + 1]!, rgba[q + 2]!) / 255
      v = Math.min(1, Math.max(0, aF[i]! * I + bF[i]!))
    }
    out[i] = Math.round(smoothstep(v, REFINE.lo, REFINE.hi) * 255)
  }
  return out
}

function lumaPlane(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const I = new Float32Array(w * h)
  for (let i = 0, q = 0; i < I.length; i++, q += 4) I[i] = luma(rgba[q]!, rgba[q + 1]!, rgba[q + 2]!) / 255
  return I
}

export function refineAlpha(alpha: Uint8Array, rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const work = fitWithin(w, h, REFINE.maxSide)
  const low = new Float32Array(work.w * work.h)
  if (work.w === w && work.h === h) {
    for (let i = 0; i < low.length; i++) low[i] = alpha[i]! / 255
  } else {
    const count = new Uint32Array(low.length)
    const xmap = new Int32Array(w)
    for (let x = 0; x < w; x++) xmap[x] = Math.min(work.w - 1, Math.floor((x * work.w) / w))
    for (let y = 0; y < h; y++) {
      const row = Math.min(work.h - 1, Math.floor((y * work.h) / h)) * work.w
      const o = y * w
      for (let x = 0; x < w; x++) {
        const q = row + xmap[x]!
        low[q] = low[q]! + alpha[o + x]!
        count[q] = count[q]! + 1
      }
    }
    for (let q = 0; q < low.length; q++) low[q] = low[q]! / (255 * (count[q]! || 1))
  }
  return upscaleMask(low, work.w, work.h, rgba, w, h, true)
}

/** Islands are found at a low threshold, together with their soft fringe. In place. */
export function cleanupMask(alpha: Uint8Array, w: number, h: number, minIslandFrac: number, maxHoleFrac: number): void {
  let fgArea = 0
  for (let i = 0; i < alpha.length; i++) if (alpha[i]! > SUBJECT_ALPHA) fgArea++
  if (fgArea === 0) return

  if (minIslandFrac > 0) {
    const { labels, comps } = connectedComponents(binarize(alpha, 24), w, h)
    const drop = new Uint8Array(comps.length + 1)
    let dropped = false
    for (let k = 1; k < comps.length; k++) {
      const c = comps[k]!
      if (c.area < minIslandFrac * fgArea) {
        drop[c.id] = 1
        dropped = true
      }
    }
    if (dropped) for (let i = 0; i < alpha.length; i++) if (drop[labels[i]!]) alpha[i] = 0
  }

  if (maxHoleFrac > 0) {
    const inv = new Uint8Array(alpha.length)
    for (let i = 0; i < alpha.length; i++) inv[i] = alpha[i]! > SUBJECT_ALPHA ? 0 : 1
    const { labels, comps } = connectedComponents(inv, w, h)
    const fill = new Uint8Array(comps.length + 1)
    let filled = false
    for (const c of comps) {
      const touchesFrame = c.bbox.x === 0 || c.bbox.y === 0 || c.bbox.x + c.bbox.w === w || c.bbox.y + c.bbox.h === h
      if (!touchesFrame && c.area < maxHoleFrac * fgArea) {
        fill[c.id] = 1
        filled = true
      }
    }
    if (filled) for (let i = 0; i < alpha.length; i++) if (fill[labels[i]!]) alpha[i] = 255
  }
}

export function keepComponent(alpha: Uint8Array, w: number, h: number, at: { x: number; y: number } | 'largest'): boolean {
  const { labels, comps } = connectedComponents(binarize(alpha, 24), w, h)
  if (comps.length === 0) return false
  let keep = comps[0]!.id
  if (at !== 'largest') {
    const x = Math.min(w - 1, Math.max(0, Math.round(at.x)))
    const y = Math.min(h - 1, Math.max(0, Math.round(at.y)))
    const label = labels[y * w + x]!
    if (label === 0) return false
    keep = label
  }
  for (let i = 0; i < alpha.length; i++) if (labels[i] !== keep) alpha[i] = 0
  return true
}
