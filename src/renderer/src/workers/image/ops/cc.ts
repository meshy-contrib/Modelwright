// 8-connected components on a binary mask.

import type { Rect } from '@shared/common'

export interface Component {
  id: number
  area: number
  bbox: Rect
}

/** `bin[i] !== 0` = foreground. Sorted by area, largest first. */
export function connectedComponents(bin: Uint8Array, w: number, h: number): { labels: Int32Array; comps: Component[] } {
  const labels = new Int32Array(w * h)
  const stack = new Int32Array(w * h)
  const comps: Component[] = []
  for (let s = 0; s < w * h; s++) {
    if (!bin[s] || labels[s]) continue
    const id = comps.length + 1
    let sp = 0
    let area = 0
    let x0 = w
    let y0 = h
    let x1 = 0
    let y1 = 0
    stack[sp++] = s
    labels[s] = id
    while (sp) {
      const i = stack[--sp]!
      const x = i % w
      const y = (i / w) | 0
      area++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          const j = ny * w + nx
          if (bin[j] && !labels[j]) {
            labels[j] = id
            stack[sp++] = j
          }
        }
      }
    }
    comps.push({ id, area, bbox: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } })
  }
  comps.sort((a, b) => b.area - a.area)
  return { labels, comps }
}

export function binarize(alpha: Uint8Array, thr: number): Uint8Array {
  const bin = new Uint8Array(alpha.length)
  for (let i = 0; i < alpha.length; i++) bin[i] = alpha[i]! > thr ? 1 : 0
  return bin
}

export function alphaBBox(alpha: Uint8Array, w: number, h: number, thr: number): Rect | null {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++) {
    const o = y * w
    let first = -1
    let last = -1
    for (let x = 0; x < w; x++) {
      if (alpha[o + x]! > thr) {
        if (first < 0) first = x
        last = x
      }
    }
    if (first >= 0) {
      if (first < x0) x0 = first
      if (last > x1) x1 = last
      if (y < y0) y0 = y
      y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}
