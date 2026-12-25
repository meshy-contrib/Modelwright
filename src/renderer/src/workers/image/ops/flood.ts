// The flood walks a 3 × 3 smoothed distance map with a tolerance taken from the border's noise. Frontier alpha =
// distance from the background colour relative to the subject colour behind it.

import { FLOOD } from '../thresholds'
import { bitSet, dilate, erode } from './morph'

export interface BorderStats {
  colour: [number, number, number]
  /** Largest per-channel standard deviation of the ring pixels in the border colour, 8-bit. */
  stdDev: number
  plain: boolean
}

/** Outer ring, 2 % of the short side. Most of it in one colour is plain, a subject may cross an edge. */
export function borderStats(rgba: Uint8ClampedArray, w: number, h: number): BorderStats {
  const ring = Math.max(2, Math.round(FLOOD.ringFrac * Math.min(w, h)))
  const each = (visit: (p: number) => void): void => {
    for (let y = 0; y < h; y++) {
      if (y < ring || y >= h - ring) {
        for (let x = 0; x < w; x++) visit((y * w + x) * 4)
      } else {
        for (let x = 0; x < Math.min(ring, w); x++) visit((y * w + x) * 4)
        for (let x = Math.max(ring, w - ring); x < w; x++) visit((y * w + x) * 4)
      }
    }
  }
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const
  let n = 0
  each((p) => {
    hist[0][rgba[p]!] = hist[0][rgba[p]!]! + 1
    hist[1][rgba[p + 1]!] = hist[1][rgba[p + 1]!]! + 1
    hist[2][rgba[p + 2]!] = hist[2][rgba[p + 2]!]! + 1
    n++
  })
  const colour: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    let acc = 0
    const hc = hist[c as 0 | 1 | 2]
    for (let v = 0; v < 256; v++) {
      acc += hc[v]!
      if (acc >= n / 2) {
        colour[c] = v
        break
      }
    }
  }
  const reach = 3 * FLOOD.plainStdDev
  const sum = [0, 0, 0]
  const sum2 = [0, 0, 0]
  let inliers = 0
  each((p) => {
    const r = rgba[p]!
    const g = rgba[p + 1]!
    const b = rgba[p + 2]!
    if (Math.abs(r - colour[0]) > reach || Math.abs(g - colour[1]) > reach || Math.abs(b - colour[2]) > reach) return
    sum[0] = sum[0]! + r
    sum[1] = sum[1]! + g
    sum[2] = sum[2]! + b
    sum2[0] = sum2[0]! + r * r
    sum2[1] = sum2[1]! + g * g
    sum2[2] = sum2[2]! + b * b
    inliers++
  })
  let stdDev = 0
  for (let c = 0; c < 3; c++) {
    const mean = sum[c]! / Math.max(1, inliers)
    stdDev = Math.max(stdDev, Math.sqrt(Math.max(0, sum2[c]! / Math.max(1, inliers) - mean * mean)))
  }
  const share = n > 0 ? inliers / n : 0
  return { colour, stdDev, plain: share >= FLOOD.plainShare && stdDev < FLOOD.plainStdDev }
}

function distanceMap(rgba: Uint8ClampedArray, n: number, colour: readonly [number, number, number]): Uint8Array {
  const d = new Uint8Array(n)
  const [br, bg, bb] = colour
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const dr = Math.abs(rgba[p]! - br)
    const dg = Math.abs(rgba[p + 1]! - bg)
    const db = Math.abs(rgba[p + 2]! - bb)
    d[i] = dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db
  }
  return d
}

function smooth3(d: Uint8Array, w: number, h: number): Uint8Array {
  const tmp = new Uint16Array(w * h)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) {
      tmp[o + x] = d[o + (x > 0 ? x - 1 : 0)]! + d[o + x]! + d[o + (x < w - 1 ? x + 1 : x)]!
    }
  }
  for (let y = 0; y < h; y++) {
    const up = (y > 0 ? y - 1 : 0) * w
    const o = y * w
    const down = (y < h - 1 ? y + 1 : y) * w
    for (let x = 0; x < w; x++) out[o + x] = Math.round((tmp[up + x]! + tmp[o + x]! + tmp[down + x]!) / 9)
  }
  return out
}

/** 4-connected region from `seeds` through `plane[i] <= tol`, as a 0 / 1 plane. */
function grow(plane: Uint8Array, w: number, h: number, tol: number, seeds: Int32Array, seedCount: number): Uint8Array {
  const region = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  let sp = 0
  for (let k = 0; k < seedCount; k++) {
    const s = seeds[k]!
    if (!region[s] && plane[s]! <= tol) {
      region[s] = 1
      stack[sp++] = s
    }
  }
  while (sp) {
    const i = stack[--sp]!
    const x = i % w
    if (x > 0 && !region[i - 1] && plane[i - 1]! <= tol) {
      region[i - 1] = 1
      stack[sp++] = i - 1
    }
    if (x < w - 1 && !region[i + 1] && plane[i + 1]! <= tol) {
      region[i + 1] = 1
      stack[sp++] = i + 1
    }
    if (i >= w && !region[i - w] && plane[i - w]! <= tol) {
      region[i - w] = 1
      stack[sp++] = i - w
    }
    if (i < w * (h - 1) && !region[i + w] && plane[i + w]! <= tol) {
      region[i + w] = 1
      stack[sp++] = i + w
    }
  }
  return region
}

/** Calls `apply` with an estimated alpha (0..255) for each pixel just outside `region`. */
function frontier(d: Uint8Array, region: Uint8Array, w: number, h: number, tol: number, apply: (i: number, a: number) => void): void {
  // at least 2: the smoothed flood stops one pixel before the edge
  const band = Math.max(2, Math.round((FLOOD.bandPx * Math.max(w, h)) / 1024))
  const near = dilate(region, w, h, band)
  const reach = band
  const dz = tol / 3
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) {
      const i = o + x
      if (region[i] || !near[i]) continue
      // direction toward the removed region: mean offset of its pixels nearby
      let vx = 0
      let vy = 0
      for (let dy = -reach; dy <= reach; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          if (region[ny * w + nx]) {
            vx += dx
            vy += dy
          }
        }
      }
      const here = d[i]!
      let behind = here
      const len = Math.hypot(vx, vy)
      if (len > 0) {
        // subject colour: strongest distance a few steps further inside
        for (let step = 1; step <= band + 2; step++) {
          const qx = Math.min(w - 1, Math.max(0, Math.round(x - (vx / len) * step)))
          const qy = Math.min(h - 1, Math.max(0, Math.round(y - (vy / len) * step)))
          const q = qy * w + qx
          if (!region[q] && d[q]! > behind) behind = d[q]!
        }
      }
      const a = (here - dz) / (Math.max(behind, dz + 1) - dz)
      apply(i, a >= 0.92 ? 255 : a <= 0 ? 0 : Math.round(a * 255))
    }
  }
}

export interface FloodState {
  w: number
  h: number
  /** Largest channel difference to the background colour. */
  distance: Uint8Array
  smooth: Uint8Array
  region: Uint8Array
  tolerance: number
  background: [number, number, number]
}

export interface FloodResult {
  alpha: Uint8Array
  background: [number, number, number]
  /** One bit per pixel: blend of subject and background. */
  mixed: Uint8Array
}

export function floodBorder(rgba: Uint8ClampedArray, w: number, h: number, stats: BorderStats): FloodState {
  const n = w * h
  const tol = Math.min(FLOOD.tolMax, Math.round(FLOOD.tolBase + FLOOD.tolPerStd * stats.stdDev))
  const d = distanceMap(rgba, n, stats.colour)
  const ds = smooth3(d, w, h)
  const seeds = new Int32Array(2 * (w + h))
  let sc = 0
  for (let x = 0; x < w; x++) {
    seeds[sc++] = x
    seeds[sc++] = (h - 1) * w + x
  }
  for (let y = 1; y < h - 1; y++) {
    seeds[sc++] = y * w
    seeds[sc++] = y * w + w - 1
  }
  return { w, h, distance: d, smooth: ds, region: grow(ds, w, h, tol, seeds, sc), tolerance: tol, background: stats.colour }
}

function isShade(rgba: Uint8ClampedArray, p: number, bg: readonly [number, number, number]): boolean {
  let lo = Infinity
  let hi = 0
  for (let c = 0; c < 3; c++) {
    if (bg[c]! < 32) continue
    const r = rgba[p + c]! / bg[c]!
    if (r < lo) lo = r
    if (r > hi) hi = r
  }
  return hi > 0 && hi - lo <= FLOOD.shadeSpread && lo >= FLOOD.shadeMin && hi <= FLOOD.shadeMax
}

/** Share of the remaining pixels that fade into the background without an edge (soft shadows, gradients). */
export function softShare(rgba: Uint8ClampedArray, state: FloodState): number {
  const { w, h, smooth, region, tolerance, background } = state
  const n = w * h
  const soft = new Uint8Array(n)
  const stack = new Int32Array(n)
  let sp = 0
  let kept = 0
  // walk inwards while the darkness changes by at most the tolerance per pixel
  const visit = (from: number, to: number): void => {
    if (region[to] || soft[to]) return
    if (Math.abs(smooth[to]! - smooth[from]!) > tolerance || !isShade(rgba, to * 4, background)) return
    soft[to] = 1
    stack[sp++] = to
  }
  const spread = (i: number): void => {
    const x = i % w
    if (x > 0) visit(i, i - 1)
    if (x < w - 1) visit(i, i + 1)
    if (i >= w) visit(i, i - w)
    if (i < n - w) visit(i, i + w)
  }
  for (let i = 0; i < n; i++) {
    if (region[i]) spread(i)
    else kept++
  }
  while (sp) spread(stack[--sp]!)
  if (kept === 0) return 0
  // erode by 1 px, the anti-aliased rim of a crisp edge does not count
  const core = erode(soft, w, h, 1)
  let count = 0
  for (let i = 0; i < n; i++) count += core[i]!
  return count / kept
}

export function floodResult(state: FloodState): FloodResult {
  const { w, h, region } = state
  const n = w * h
  const alpha = new Uint8Array(n)
  for (let i = 0; i < n; i++) alpha[i] = region[i] ? 0 : 255
  const mixed = new Uint8Array((n + 7) >> 3)
  frontier(state.distance, region, w, h, state.tolerance, (i, a) => {
    alpha[i] = a
    if (a < 255) bitSet(mixed, i)
  })
  return { alpha, background: state.background, mixed }
}

export interface WandResult {
  region: Uint8Array
  forEachFrontier: (apply: (i: number, a: number) => void) => void
}

/** `seed`: a pixel of the picture. */
export function wandSelect(rgba: Uint8ClampedArray, w: number, h: number, seed: { x: number; y: number }, tolerance: number): WandResult {
  const at = seed.y * w + seed.x
  const d = distanceMap(rgba, w * h, [rgba[at * 4]!, rgba[at * 4 + 1]!, rgba[at * 4 + 2]!])
  const region = grow(d, w, h, tolerance, Int32Array.of(at), 1)
  return { region, forEachFrontier: (apply) => frontier(d, region, w, h, Math.max(1, tolerance), apply) }
}
