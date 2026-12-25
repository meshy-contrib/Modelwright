// Replaces the contour line image models draw around a figure with the colour behind it. On a texture sheet that line
// is projected onto surfaces the side views do not see (inner thighs) and shows as a dark band. All steps are
// 4-connected and within `depth` pixels of the background.

import { luma } from './color'

export interface OutlineParams {
  /** Checked band as a share of the picture's height, and its ceiling in pixels. */
  depthFrac: number
  maxDepth: number
  /** Luma step (0..255) to the deeper neighbour that continues a dark run. */
  inherit: number
  /** Luma step to the colour behind the run that makes a pixel part of the line. */
  dark: number
  /** The same for the layer of anti-aliased residue behind the line. */
  clean: number
  /** Outer rim (px) where light anti-aliased pixels do not break the chain. */
  rim: number
  /** Longest run counted as line, as a multiple of the typical thickness (at least `minCap`). */
  capFactor: number
  minCap: number
}

const REACH = 1
const DARK = 2
const REPLACE = 4
const CLEAN = 8

class IntList {
  private buf = new Int32Array(1024)
  n = 0
  push(v: number): void {
    if (this.n === this.buf.length) {
      const next = new Int32Array(this.buf.length * 2)
      next.set(this.buf)
      this.buf = next
    }
    this.buf[this.n++] = v
  }
  view(): Int32Array {
    return this.buf.subarray(0, this.n)
  }
}

/** Pixel index, reference index, pixel, reference, … (`paint`). */
export function stripOutline(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, h: number, figureAlpha: number, p: OutlineParams): Int32Array {
  const n = w * h
  if (n === 0) return new Int32Array(0)
  const depth = Math.max(p.rim + 2, Math.min(p.maxDepth, 250, Math.round(h * p.depthFrac)))

  // 1. distance layers from the background
  const dist = new Uint8Array(n)
  const layers: Int32Array[] = [new Int32Array(0)]
  const rim = new IntList()
  for (let i = 0; i < n; i++) {
    if (alpha[i]! < figureAlpha) continue
    const x = i % w
    const up = i >= w && alpha[i - w]! < figureAlpha
    const down = i + w < n && alpha[i + w]! < figureAlpha
    const left = x > 0 && alpha[i - 1]! < figureAlpha
    const right = x + 1 < w && alpha[i + 1]! < figureAlpha
    if (up || down || left || right) {
      dist[i] = 1
      rim.push(i)
    }
  }
  if (rim.n === 0) return new Int32Array(0)
  layers.push(rim.view())
  for (let d = 1; d < depth; d++) {
    const layer = layers[d]!
    const next = new IntList()
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      const x = i % w
      const j0 = i - w
      const j1 = i + w
      const j2 = i - 1
      const j3 = i + 1
      if (i >= w && dist[j0] === 0 && alpha[j0]! >= figureAlpha) {
        dist[j0] = d + 1
        next.push(j0)
      }
      if (j1 < n && dist[j1] === 0 && alpha[j1]! >= figureAlpha) {
        dist[j1] = d + 1
        next.push(j1)
      }
      if (x > 0 && dist[j2] === 0 && alpha[j2]! >= figureAlpha) {
        dist[j2] = d + 1
        next.push(j2)
      }
      if (x + 1 < w && dist[j3] === 0 && alpha[j3]! >= figureAlpha) {
        dist[j3] = d + 1
        next.push(j3)
      }
    }
    if (next.n === 0) break
    layers.push(next.view())
  }
  const last = layers.length - 1

  const lum = new Uint8Array(n)
  for (let d = 1; d <= last; d++) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      lum[i] = Math.round(luma(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!))
    }
  }

  // 2. from the deepest layer outwards: the colour behind each pixel (−1 = its own) and the dark run to it
  const ref = new Int32Array(n).fill(-1)
  const run = new Uint8Array(n)
  for (let d = last - 1; d >= 1; d--) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      const x = i % w
      let best = -1
      let bestLum = -1
      let bestRun = 0
      const consider = (j: number): void => {
        if (dist[j] !== d + 1) return
        const r = ref[j]! < 0 ? j : ref[j]!
        const l = lum[r]!
        if (l > bestLum) {
          bestLum = l
          best = r
          bestRun = run[j]!
        }
      }
      if (i >= w) consider(i - w)
      if (i + w < n) consider(i + w)
      if (x > 0) consider(i - 1)
      if (x + 1 < w) consider(i + 1)
      if (best >= 0 && lum[i]! < bestLum - p.inherit) {
        ref[i] = best
        run[i] = Math.min(255, bestRun + 1)
      }
    }
  }

  // 3. typical thickness: median run of the dark rim pixels
  const hist = new Int32Array(256)
  let darkRim = 0
  for (let d = 1; d <= Math.min(p.rim, last); d++) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      const r = run[i]!
      if (r > 0 && lum[i]! < lum[ref[i]!]! - p.dark) {
        hist[r] = hist[r]! + 1
        darkRim++
      }
    }
  }
  if (darkRim === 0) return new Int32Array(0)
  let thickness = 0
  for (let seen = 0, r = 1; r < 256; r++) {
    seen += hist[r]!
    if (seen * 2 >= darkRim) {
      thickness = r
      break
    }
  }
  const cap = Math.min(depth, Math.max(p.minCap, Math.round(thickness * p.capFactor)))

  // 4. the line: dark pixels chained to the rim. `run` becomes the longest run on the chain, longer runs than `cap` are
  // kept (hair, shoes).
  const flags = new Uint8Array(n)
  for (let d = 1; d <= last; d++) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      const x = i % w
      const dark = run[i]! > 0 && lum[i]! < lum[ref[i]!]! - p.dark
      if (dark) flags[i] = DARK
      if (d <= p.rim) {
        flags[i] = flags[i]! | REACH
      } else if (dark) {
        let thick = -1
        const consider = (j: number): void => {
          if (dist[j] === d - 1 && (flags[j]! & REACH) !== 0 && run[j]! > thick) thick = run[j]!
        }
        if (i >= w) consider(i - w)
        if (i + w < n) consider(i + w)
        if (x > 0) consider(i - 1)
        if (x + 1 < w) consider(i + 1)
        if (thick >= 0) {
          flags[i] = flags[i]! | REACH
          if (thick > run[i]!) run[i] = thick
        }
      }
      if ((flags[i]! & (REACH | DARK)) === (REACH | DARK) && run[i]! <= cap) flags[i] = flags[i]! | REPLACE
    }
  }
  let count = 0
  for (let d = 1; d <= last; d++) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      if ((flags[i]! & REPLACE) !== 0) {
        count++
        continue
      }
      if (d < 2 || run[i] === 0 || lum[i]! >= lum[ref[i]!]! - p.clean) continue
      const x = i % w
      const touches =
        (i >= w && dist[i - w] === d - 1 && (flags[i - w]! & REPLACE) !== 0) ||
        (i + w < n && dist[i + w] === d - 1 && (flags[i + w]! & REPLACE) !== 0) ||
        (x > 0 && dist[i - 1] === d - 1 && (flags[i - 1]! & REPLACE) !== 0) ||
        (x + 1 < w && dist[i + 1] === d - 1 && (flags[i + 1]! & REPLACE) !== 0)
      if (touches) {
        flags[i] = flags[i]! | CLEAN
        count++
      }
    }
  }
  const pairs = new Int32Array(count * 2)
  let o = 0
  for (let d = 1; d <= last; d++) {
    const layer = layers[d]!
    for (let k = 0; k < layer.length; k++) {
      const i = layer[k]!
      if ((flags[i]! & (REPLACE | CLEAN)) === 0) continue
      pairs[o++] = i
      pairs[o++] = ref[i]!
    }
  }
  return pairs
}

export function paint(plane: Uint8ClampedArray, pairs: Int32Array): void {
  for (let k = 0; k < pairs.length; k += 2) {
    const i = pairs[k]! * 4
    const r = pairs[k + 1]! * 4
    plane[i] = plane[r]!
    plane[i + 1] = plane[r + 1]!
    plane[i + 2] = plane[r + 2]!
  }
}
