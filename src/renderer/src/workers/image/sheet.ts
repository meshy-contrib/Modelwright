// Splits a turnaround sheet at the empty gutters: grids first (row bands, then figures), then a single row.

import type { Rect } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import { binarize, connectedComponents } from './ops/cc'
import { FINDINGS, SHEET, SUBJECT_ALPHA } from './thresholds'

export type SheetLayout = 'row' | 'grid2x2' | 'grid'

export interface SheetSplit {
  /** `row`: left to right, grids: reading order. */
  parts: Rect[]
  layout: SheetLayout
  confident: boolean
  /** Other content of the sheet, such as detail call-outs and framed panels. */
  exclusions: Rect[]
  /** Ruled lines (ground lines, separators). */
  lines: Rect[]
}

export interface SheetSplitOutcome extends SheetSplit {
  slots: Array<ViewSlot | null>
  assigned: boolean
}

export type ViewGuess = ViewSlot | 'front-left' | 'front-right' | 'unknown'

export interface PartView {
  view: ViewGuess
  /** Mirror symmetry 0–1: near 1 for front and back views, well below for profiles. */
  symmetry: number
  skin: number
  /** Position of the skin, −0.5 (left edge) to 0.5 (right edge), 0 without skin. */
  offset: number
}

interface Run {
  from: number
  to: number
}

/** Occupied runs along one axis. Gaps under `minGap` are closed, runs under `minPart` dropped. */
function runsAlong(alpha: Uint8Array, w: number, area: Rect, axis: 'x' | 'y', minGap: number, minPart: number): Run[] {
  const length = axis === 'x' ? area.w : area.h
  const depth = axis === 'x' ? area.h : area.w
  const fill = new Uint32Array(length)
  for (let y = 0; y < area.h; y++) {
    const o = (area.y + y) * w + area.x
    for (let x = 0; x < area.w; x++) {
      if (alpha[o + x]! > SUBJECT_ALPHA) {
        const k = axis === 'x' ? x : y
        fill[k] = fill[k]! + 1
      }
    }
  }
  const empty = Math.max(1, Math.round(SHEET.colFillFrac * depth))
  const merged: Run[] = []
  for (let k = 0; k < length; ) {
    while (k < length && fill[k]! <= empty) k++
    if (k >= length) break
    const from = k
    while (k < length && fill[k]! > empty) k++
    const last = merged[merged.length - 1]
    if (last && from - last.to - 1 < minGap) last.to = k - 1
    else merged.push({ from, to: k - 1 })
  }
  return merged.filter((r) => r.to - r.from + 1 >= minPart)
}

/** Drops short runs before closing gaps, so printed labels do not join two rows. */
function bandsAlongY(alpha: Uint8Array, w: number, h: number, minGap: number, minPart: number): Run[] {
  const fill = new Uint32Array(h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    let n = 0
    for (let x = 0; x < w; x++) if (alpha[o + x]! > SUBJECT_ALPHA) n++
    fill[y] = n
  }
  const empty = Math.max(1, Math.round(SHEET.colFillFrac * w))
  const runs: Run[] = []
  for (let y = 0; y < h; ) {
    while (y < h && fill[y]! <= empty) y++
    if (y >= h) break
    const from = y
    while (y < h && fill[y]! > empty) y++
    runs.push({ from, to: y - 1 })
  }
  const tall = runs.filter((r) => r.to - r.from + 1 >= minPart)
  const merged: Run[] = []
  for (const r of tall) {
    const last = merged[merged.length - 1]
    if (last && r.from - last.to - 1 < minGap) last.to = r.to
    else merged.push({ ...r })
  }
  return merged
}

// Figures as connected regions, since a tail may reach into the next figure's columns. Small regions join the figure
// they overlap, others (labels, specks) are dropped.
function figuresInBand(alpha: Uint8Array, w: number, band: Rect, minWidth: number, callouts: boolean): { kept: Rect[]; dropped: Rect[] } {
  const step = Math.max(1, Math.ceil(Math.max(band.w, band.h) / 768))
  const sw = Math.ceil(band.w / step)
  const sh = Math.ceil(band.h / step)
  const small = new Uint8Array(sw * sh)
  for (let y = 0; y < sh; y++) {
    const sy = band.y + Math.min(band.h - 1, y * step)
    for (let x = 0; x < sw; x++) small[y * sw + x] = alpha[sy * w + band.x + Math.min(band.w - 1, x * step)]!
  }
  const { comps } = connectedComponents(binarize(small, SUBJECT_ALPHA), sw, sh)
  if (comps.length === 0) return { kept: [], dropped: [] }
  const largest = comps[0]!.area
  const big = comps.filter((c) => c.area >= SHEET.figureMinAreaFrac * largest).sort((a, b) => a.bbox.x - b.bbox.x)
  const groups: Rect[] = big.map((c) => ({ ...c.bbox }))
  const strays: Rect[] = []
  for (const c of comps) {
    if (c.area >= SHEET.figureMinAreaFrac * largest) continue
    const cx = c.bbox.x + c.bbox.w / 2
    const g = groups.find((r) => cx >= r.x && cx < r.x + r.w)
    if (!g) {
      strays.push({ ...c.bbox })
      continue
    }
    const x1 = Math.max(g.x + g.w, c.bbox.x + c.bbox.w)
    const y1 = Math.max(g.y + g.h, c.bbox.y + c.bbox.h)
    g.x = Math.min(g.x, c.bbox.x)
    g.y = Math.min(g.y, c.bbox.y)
    g.w = x1 - g.x
    g.h = y1 - g.y
  }
  const out: Rect[] = []
  const dropped: Rect[] = []
  const toFull = (g: Rect): Rect => ({
    x: band.x + g.x * step,
    y: band.y + g.y * step,
    w: Math.min(band.x + band.w, band.x + (g.x + g.w) * step) - (band.x + g.x * step),
    h: Math.min(band.y + band.h, band.y + (g.y + g.h) * step) - (band.y + g.y * step)
  })
  for (const s of strays) {
    const box = tightBox(alpha, w, toFull(s))
    if (box) dropped.push(box)
  }
  for (const g of groups) {
    const box = tightBox(alpha, w, toFull(g))
    if (!box) continue
    // call-outs are cut off along a straight edge, figures touch their box at a few points
    if (box.w >= minWidth && (!callouts || edgeRunMax(alpha, w, box) < SHEET.panelEdgeRunMin)) out.push(box)
    else dropped.push(box)
  }
  return { kept: out.sort((a, b) => a.x - b.x), dropped }
}

function edgeRunMax(alpha: Uint8Array, w: number, box: Rect): number {
  let best = 0
  const edge = (length: number, at: (k: number) => number): void => {
    let run = 0
    for (let k = 0; k < length; k++) {
      if (alpha[at(k)]! > SUBJECT_ALPHA) {
        run++
        if (run / length > best) best = run / length
      } else run = 0
    }
  }
  edge(box.w, (k) => box.y * w + box.x + k)
  edge(box.h, (k) => (box.y + k) * w + box.x)
  edge(box.h, (k) => (box.y + k) * w + box.x + box.w - 1)
  return best
}

function tightBox(alpha: Uint8Array, w: number, area: Rect): Rect | null {
  let x0 = area.x + area.w
  let y0 = area.y + area.h
  let x1 = -1
  let y1 = -1
  for (let y = area.y; y < area.y + area.h; y++) {
    const o = y * w
    for (let x = area.x; x < area.x + area.w; x++) {
      if (alpha[o + x]! > SUBJECT_ALPHA) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

function similarHeights(parts: Rect[]): boolean {
  let lo = Infinity
  let hi = 0
  for (const p of parts) {
    lo = Math.min(lo, p.h)
    hi = Math.max(hi, p.h)
  }
  return hi > 0 && (hi - lo) / hi <= FINDINGS.sheetHeightTolerance
}

function profileSymmetry(alpha: Uint8Array, w: number, box: Rect): number {
  const fill = new Uint32Array(box.w)
  for (let y = 0; y < box.h; y++) {
    const o = (box.y + y) * w + box.x
    for (let x = 0; x < box.w; x++) if (alpha[o + x]! > SUBJECT_ALPHA) fill[x] = fill[x]! + 1
  }
  let total = 0
  let mirrored = 0
  for (let x = 0; x < box.w; x++) {
    total += fill[x]!
    mirrored += Math.min(fill[x]!, fill[box.w - 1 - x]!)
  }
  return total > 0 ? mirrored / total : 0
}

// One figure cut in two by a light seam: the facing edges run side by side on most rows.
function cutApart(alpha: Uint8Array, w: number, parts: readonly Rect[]): boolean {
  if (parts.length < 2) return false
  for (const p of parts) if (profileSymmetry(alpha, w, p) >= SHEET.symmetricMin) return false
  const byX = [...parts].sort((a, b) => a.x - b.x)
  for (let i = 0; i + 1 < byX.length; i++) {
    const a = byX[i]!
    const b = byX[i + 1]!
    const y0 = Math.max(a.y, b.y)
    const y1 = Math.min(a.y + a.h, b.y + b.h)
    const rows = SHEET.cutRowsFrac * Math.min(a.h, b.h)
    if (y1 - y0 < rows) continue
    const gaps: number[] = []
    for (let y = y0; y < y1; y++) {
      const o = y * w
      let right = -1
      for (let x = a.x + a.w - 1; x >= a.x; x--) {
        if (alpha[o + x]! > SUBJECT_ALPHA) {
          right = x
          break
        }
      }
      if (right < 0) continue
      let left = -1
      for (let x = b.x; x < b.x + b.w; x++) {
        if (alpha[o + x]! > SUBJECT_ALPHA) {
          left = x
          break
        }
      }
      if (left >= 0) gaps.push(Math.max(0, left - right - 1))
    }
    if (gaps.length < rows) continue
    let narrowest = Infinity
    for (const g of gaps) narrowest = Math.min(narrowest, g)
    const tolerance = Math.max(2, Math.round(SHEET.cutGapTolFrac * Math.min(a.w, b.w)))
    let together = 0
    for (const g of gaps) if (g <= narrowest + tolerance) together++
    if (together >= SHEET.cutRowsFrac * gaps.length) return true
  }
  return false
}

function viewsOfOneObject(alpha: Uint8Array, w: number, parts: Rect[]): boolean {
  return similarHeights(parts) && !cutApart(alpha, w, parts)
}

function columnBoxes(alpha: Uint8Array, w: number, area: Rect, runs: Run[]): Rect[] {
  const out: Rect[] = []
  for (const r of runs) {
    const box = tightBox(alpha, w, { x: area.x + r.from, y: area.y, w: r.to - r.from + 1, h: area.h })
    if (box) out.push(box)
  }
  return out
}

function mergeDown(parts: Rect[]): Rect[] {
  const list = [...parts]
  while (list.length > SHEET.maxParts) {
    let best = 0
    let bestGap = Infinity
    for (let i = 0; i + 1 < list.length; i++) {
      const gap = list[i + 1]!.x - (list[i]!.x + list[i]!.w)
      if (gap < bestGap) {
        bestGap = gap
        best = i
      }
    }
    const a = list[best]!
    const b = list[best + 1]!
    const x0 = Math.min(a.x, b.x)
    const y0 = Math.min(a.y, b.y)
    const x1 = Math.max(a.x + a.w, b.x + b.w)
    const y1 = Math.max(a.y + a.h, b.y + b.h)
    list.splice(best, 2, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
  }
  return list
}

/** Drops low and flat cells: a face call-out is as tall as a chibi figure but twice as wide. */
function figureCells(cells: readonly Rect[], callouts: boolean): Rect[] {
  let maxH = 0
  for (const c of cells) maxH = Math.max(maxH, c.h)
  const tall = cells.filter((c) => c.h >= SHEET.figureMinHeightFrac * maxH)
  if (tall.length < 2 || !callouts) return tall
  const aspects = tall.map((c) => c.h / Math.max(1, c.w)).sort((a, b) => a - b)
  // true median: the upper middle of four views is a profile
  const mid = aspects.length >> 1
  const median = aspects.length % 2 === 1 ? aspects[mid]! : (aspects[mid - 1]! + aspects[mid]!) / 2
  return tall.filter((c) => c.h / Math.max(1, c.w) >= SHEET.figureMinAspectFrac * median)
}

export function isSkin(r: number, g: number, b: number): boolean {
  if (r < 140 || r < g || g < b) return false
  const warmth = r - b
  if (warmth < 25 || warmth > 120) return false
  if (g - b < 5) return false
  return r - Math.min(g, b) <= 110
}

// Relative to the other figures of the sheet. Front and back views are symmetric, skin in the head region means front.
// On turned figures the skin is on the side they face, furthest out on the profile.
export function classifyViews(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, parts: readonly Rect[]): PartView[] {
  const measured = parts.map((p) => {
    const headRows = Math.max(1, Math.round(p.h * SHEET.headFrac))
    let headMask = 0
    let skinCount = 0
    let skinX = 0
    for (let y = 0; y < headRows && y < p.h; y++) {
      const o = (p.y + y) * w + p.x
      for (let x = 0; x < p.w; x++) {
        if (alpha[o + x]! <= SUBJECT_ALPHA) continue
        headMask++
        const i = (o + x) * 4
        if (isSkin(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)) {
          skinCount++
          skinX += x
        }
      }
    }
    return {
      symmetry: profileSymmetry(alpha, w, p),
      skin: headMask > 0 ? skinCount / headMask : 0,
      offset: skinCount > 0 ? (skinX / skinCount - (p.w - 1) / 2) / p.w : 0
    }
  })
  let maxSkin = 0
  for (const m of measured) maxSkin = Math.max(maxSkin, m.skin)
  const hasFace = (m: { skin: number }): boolean => m.skin >= Math.max(SHEET.faceSkinMin, SHEET.faceSkinShare * maxSkin)
  const views: ViewGuess[] = measured.map((m) => {
    if (!hasFace(m)) return m.symmetry >= SHEET.symmetricMin ? 'back' : 'unknown'
    if (Math.abs(m.offset) < SHEET.sideOffsetMin) return m.symmetry >= SHEET.symmetricMin ? 'front' : 'unknown'
    return m.offset < 0 ? 'left' : 'right'
  })
  for (const side of ['left', 'right'] as const) {
    let best = -1
    for (let i = 0; i < views.length; i++) if (views[i] === side && (best < 0 || Math.abs(measured[i]!.offset) > Math.abs(measured[best]!.offset))) best = i
    for (let i = 0; i < views.length; i++) if (views[i] === side && i !== best) views[i] = side === 'left' ? 'front-left' : 'front-right'
  }
  return measured.map((m, i) => ({ view: views[i]!, ...m }))
}

export interface ViewAssignment {
  slots: Array<ViewSlot | null>
  confident: boolean
}

/** The clearest front (most skin), back (most symmetric, least skin) and profiles. */
export function assignViews(views: readonly PartView[]): ViewAssignment {
  const slots: Array<ViewSlot | null> = views.map(() => null)
  let conflict = false
  const pick = (slot: ViewSlot, better: (a: PartView, b: PartView) => boolean): void => {
    let best = -1
    for (let i = 0; i < views.length; i++) {
      if (views[i]!.view !== slot) continue
      if (best >= 0) conflict = true
      if (best < 0 || better(views[i]!, views[best]!)) best = i
    }
    if (best >= 0) slots[best] = slot
  }
  pick('front', (a, b) => a.skin > b.skin)
  pick('back', (a, b) => a.symmetry - a.skin > b.symmetry - b.skin)
  pick('left', (a, b) => a.symmetry < b.symmetry)
  pick('right', (a, b) => a.symmetry < b.symmetry)
  let filled = slots.filter((slot) => slot !== null).length
  // the one unread figure is the front, its silhouette may be asymmetric (a tail, a bag)
  if (!slots.includes('front') && filled >= 2 && !conflict) {
    const unread = views.flatMap((v, i) => (v.view === 'unknown' && slots[i] === null ? [i] : []))
    if (unread.length === 1) {
      slots[unread[0]!] = 'front'
      filled++
    }
  }
  return { slots, confident: slots.includes('front') && filled >= 2 && !conflict }
}

// Lines are rows or columns whose longest run of mask spans most of the sheet, in thin bands.
function stripRuleLines(alpha: Uint8Array, w: number, h: number): { alpha: Uint8Array; lines: Rect[] } {
  const longestRun = (at: (i: number) => number, n: number): number => {
    let best = 0
    let run = 0
    for (let i = 0; i < n; i++) {
      if (at(i) > 0) {
        run++
        if (run > best) best = run
      } else run = 0
    }
    return best
  }
  const bandsOf = (flags: readonly boolean[], maxThick: number): Array<[number, number]> => {
    const out: Array<[number, number]> = []
    let start = -1
    for (let i = 0; i <= flags.length; i++) {
      const on = i < flags.length && flags[i] === true
      if (on && start < 0) start = i
      if (!on && start >= 0) {
        if (i - start <= maxThick) out.push([start, i - 1])
        start = -1
      }
    }
    return out
  }
  const rows: boolean[] = []
  for (let y = 0; y < h; y++) rows.push(longestRun((x) => alpha[y * w + x]!, w) >= SHEET.ruleLineSpanFrac * w)
  const cols: boolean[] = []
  for (let x = 0; x < w; x++) cols.push(longestRun((y) => alpha[y * w + x]!, h) >= SHEET.ruleLineSpanFrac * h)
  const rowBands = bandsOf(rows, Math.max(2, Math.round(SHEET.ruleLineMaxFrac * h)))
  const colBands = bandsOf(cols, Math.max(2, Math.round(SHEET.ruleLineMaxFrac * w)))
  if (rowBands.length === 0 && colBands.length === 0) return { alpha, lines: [] }
  const out = new Uint8Array(alpha)
  const lines: Rect[] = []
  for (const [from, to] of rowBands) {
    out.fill(0, from * w, (to + 1) * w)
    lines.push({ x: 0, y: from, w, h: to - from + 1 })
  }
  for (const [from, to] of colBands) {
    for (let y = 0; y < h; y++) out.fill(0, y * w + from, y * w + to + 1)
    lines.push({ x: from, y: 0, w: to - from + 1, h })
  }
  return { alpha: out, lines }
}

/** `partSheet`: four tall figures of one part, without the rules for ruled lines and call-outs. */
export function splitSheetMask(source: Uint8Array, w: number, h: number, partSheet = false): SheetSplit {
  const { alpha, lines } = partSheet ? { alpha: source, lines: [] as Rect[] } : stripRuleLines(source, w, h)
  const full: Rect = { x: 0, y: 0, w, h }
  const minPartX = Math.max(1, Math.round(SHEET.minPartFrac * w))
  const minPartY = Math.max(1, Math.round(SHEET.minPartFrac * h))

  // 1. row bands, then the figures of each band. Call-outs and labels are dropped.
  {
    const bands = bandsAlongY(alpha, w, h, Math.max(2, Math.round(SHEET.minGapFracs[0] * h)), minPartY)
    const rows = bands.map((b) => ({ x: 0, y: b.from, w, h: b.to - b.from + 1 }))
    const cells = rows.map((row) => figuresInBand(alpha, w, row, minPartX, !partSheet))
    const all = cells.flatMap((row) => row.kept)
    const figures = figureCells(all, !partSheet)
    if (figures.length >= 2 && figures.length <= SHEET.maxParts) {
      const layout: SheetLayout = bands.length === 1 ? 'row' : bands.length === 2 && cells.every((row) => row.kept.length === 2) && figures.length === 4 ? 'grid2x2' : 'grid'
      const exclusions = [...all.filter((c) => !figures.includes(c)), ...cells.flatMap((row) => row.dropped), ...rows]
      return { parts: figures, layout, confident: viewsOfOneObject(alpha, w, figures), exclusions, lines }
    }
  }

  // 2. one row: raise the gutter width until there are at most `maxParts`
  let last: Rect[] = []
  for (const frac of SHEET.minGapFracs) {
    last = columnBoxes(alpha, w, full, runsAlong(alpha, w, full, 'x', Math.max(2, Math.round(frac * w)), minPartX))
    if (last.length <= SHEET.maxParts) return { parts: last, layout: 'row', confident: last.length === 1 || viewsOfOneObject(alpha, w, last), exclusions: [], lines }
  }
  return { parts: mergeDown(last), layout: 'row', confident: false, exclusions: [], lines }
}
