// Without a subject (empty, full or missing mask) only picture-level rows are judged. A missing mask also skips
// over-exposure and greyscale, which a white studio background would trigger.

import type { Rect } from '@shared/common'
import type { ImageAutofixId, ImageFinding, ImageFindingId, MaskSource, PrepLimits } from '@shared/domain/image'
import { analyse, reduce, rimStats } from './analysis'
import type { Analysis, RimStats } from './analysis'
import { base64Length } from './encode'
import { alphaBBox, connectedComponents } from './ops/cc'
import { deltaE, histogramQuantile, rgbToLab, saturation } from './ops/color'
import { borderStats } from './ops/flood'
import { dilate, erode } from './ops/morph'
import { flattened, ownAlpha } from './pixels'
import { splitSheetMask } from './sheet'
import type { StoredImage } from './store'
import { ANALYSIS_SIDE, FINDINGS, SUBJECT_ALPHA } from './thresholds'

export interface MaskView {
  alpha: Uint8Array
  source: MaskSource
  rawUncertainty: number | null
  noSubject: boolean
}

export interface Measured {
  findings: ImageFinding[]
  rim: RimStats | null
  shadowOutsideOnly: boolean
}

const ORDER: ImageFindingId[] = [
  'mask.empty',
  'res.below_min',
  'subject.multiple',
  'subject.touches_edge',
  'mask.full',
  'mask.uncertain',
  'bg.busy',
  'bg.low_separation',
  'res.subject_low',
  'sharpness.blurry',
  'exposure.under',
  'exposure.over',
  'lighting.cast_shadow',
  'file.over_limit',
  'subject.too_small',
  'exposure.low_contrast',
  'input.looks_like_sheet',
  'subject.extreme_aspect',
  'color.grayscale'
]
const RANK = { block: 0, warn: 1, info: 2 } as const

export function makeFinding(
  id: ImageFindingId,
  severity: ImageFinding['severity'],
  value: number | null,
  threshold: number | null,
  autofix: ImageAutofixId | null
): ImageFinding {
  return { id, severity, where: 'local', imageId: null, view: null, value, threshold, autofix }
}

export function sortFindings(list: ImageFinding[]): ImageFinding[] {
  return list.sort((a, b) => RANK[a.severity] - RANK[b.severity] || ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
}

export function round(v: number, digits: number): number {
  const k = 10 ** digits
  return Math.round(v * k) / k
}

// single measurements

interface MaskFacts {
  foreground: number
  /** Share of soft pixels (0.1 < a < 0.9) among pixels with a ≥ 0.1. */
  uncertainty: number
  bbox: Rect | null
}

function maskFacts(alpha: Uint8Array, w: number, h: number): MaskFacts {
  let fg = 0
  let soft = 0
  let any = 0
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i]!
    if (a > SUBJECT_ALPHA) fg++
    if (a >= 26) {
      any++
      if (a < 230) soft++
    }
  }
  return { foreground: fg / alpha.length, uncertainty: any > 0 ? soft / any : 0, bbox: alphaBBox(alpha, w, h, SUBJECT_ALPHA) }
}

/** Per frame edge: mask pixels in the outer band / subject's extent along that edge. */
function edgeContact(a: Analysis, box: Rect): [number, number, number, number] {
  const band = Math.min(FINDINGS.edgeBandPx, a.w, a.h)
  let top = 0
  let bottom = 0
  let left = 0
  let right = 0
  for (let x = 0; x < a.w; x++) {
    let t = 0
    let b = 0
    for (let k = 0; k < band; k++) {
      if (a.bin[k * a.w + x]) t = 1
      if (a.bin[(a.h - 1 - k) * a.w + x]) b = 1
    }
    top += t
    bottom += b
  }
  for (let y = 0; y < a.h; y++) {
    let l = 0
    let r = 0
    for (let k = 0; k < band; k++) {
      if (a.bin[y * a.w + k]) l = 1
      if (a.bin[y * a.w + a.w - 1 - k]) r = 1
    }
    left += l
    right += r
  }
  return [Math.min(1, top / box.w), Math.min(1, right / box.h), Math.min(1, bottom / box.w), Math.min(1, left / box.h)]
}

function subjectCount(a: Analysis): number {
  const { comps } = connectedComponents(a.bin, a.w, a.h)
  if (comps.length === 0) return 0
  let fg = 0
  for (const c of comps) fg += c.area
  const largest = comps[0]!.area
  let count = 0
  for (const c of comps) if (c.area >= FINDINGS.componentNoiseFrac * fg && c.area >= FINDINGS.componentCountFrac * largest) count++
  return count
}

interface Tone {
  /** 0..255 */
  luma: { mean: number; p5: number; p95: number; clippedFraction: number }
  /** Mean HSV saturation, 0..1. */
  saturation: number
}

function tone(a: Analysis, all: boolean): Tone | null {
  const hist = new Uint32Array(256)
  let n = 0
  let sum = 0
  let sat = 0
  for (let i = 0; i < a.w * a.h; i++) {
    if (!all && !a.bin[i]) continue
    const y = a.luma[i]!
    hist[y] = hist[y]! + 1
    sum += y
    sat += saturation(a.rgb[i * 3]!, a.rgb[i * 3 + 1]!, a.rgb[i * 3 + 2]!)
    n++
  }
  if (n === 0) return null
  let clipped = 0
  for (let v = FINDINGS.clippedLuma; v < 256; v++) clipped += hist[v]!
  return {
    luma: { mean: round(sum / n, 2), p5: histogramQuantile(hist, n, 0.05), p95: histogramQuantile(hist, n, 0.95), clippedFraction: round(clipped / n, 4) },
    saturation: round(sat / n, 4)
  }
}

// Variance and 99th percentile of the 3 × 3 Laplacian, scaled as if the tones were stretched to the full range.
function sharpness(image: StoredImage, alpha: Uint8Array | null, box: Rect | null): { variance: number; p99: number } | null {
  const region = box ?? { x: 0, y: 0, w: image.width, h: image.height }
  const s = reduce(image, alpha, region, ANALYSIS_SIDE)
  const stats = (mask: Uint8Array | null): { variance: number; p99: number; n: number } => {
    const tones = new Uint32Array(256)
    const hist = new Uint32Array(1021)
    let n = 0
    let sum = 0
    let sum2 = 0
    for (let y = 1; y < s.h - 1; y++) {
      for (let x = 1; x < s.w - 1; x++) {
        const i = y * s.w + x
        if (mask && !mask[i]) continue
        const l = s.luma[i - s.w]! + s.luma[i + s.w]! + s.luma[i - 1]! + s.luma[i + 1]! - 4 * s.luma[i]!
        sum += l
        sum2 += l * l
        n++
        const m = Math.min(1020, Math.abs(l))
        hist[m] = hist[m]! + 1
        tones[s.luma[i]!] = tones[s.luma[i]!]! + 1
      }
    }
    if (n === 0) return { variance: 0, p99: 0, n: 0 }
    const range = histogramQuantile(tones, n, 0.995) - histogramQuantile(tones, n, 0.005)
    const gain = Math.min(FINDINGS.blurMaxGain, 255 / Math.max(1, range))
    const k = Math.max(1, gain)
    return { variance: (sum2 / n - (sum / n) ** 2) * k * k, p99: Math.min(1020, histogramQuantile(hist, n, 0.99) * k), n }
  }
  // shrink the mask by 2 px, the cut-out edge is no detail
  let r = stats(alpha ? erode(s.bin, s.w, s.h, 2) : null)
  if (r.n < 64 && alpha) r = stats(s.bin)
  return r.n >= 16 ? { variance: round(r.variance, 2), p99: Math.round(r.p99) } : null
}

interface BackgroundStats {
  stdDev: number
  /** RMS of the channels' standard deviations, catches colourful backgrounds of even luma. */
  colourStdDev: number
  /** Share of background pixels on a strong edge (largest Sobel response of the channels). */
  edgeShare: number
}

function background(a: Analysis): BackgroundStats | null {
  const soft = new Uint8Array(a.w * a.h)
  for (let i = 0; i < soft.length; i++) soft[i] = a.alpha[i]! > 12 ? 1 : 0
  const grown = dilate(soft, a.w, a.h, 3)
  const w = a.w
  const rgb = a.rgb
  let n = 0
  let sum = 0
  let sum2 = 0
  const cs = [0, 0, 0]
  const cs2 = [0, 0, 0]
  let edges = 0
  let inner = 0
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (grown[i]) continue
      const v = a.luma[i]!
      n++
      sum += v
      sum2 += v * v
      for (let c = 0; c < 3; c++) {
        const cv = rgb[i * 3 + c]!
        cs[c] = cs[c]! + cv
        cs2[c] = cs2[c]! + cv * cv
      }
      if (x === 0 || y === 0 || x === w - 1 || y === a.h - 1) continue
      inner++
      let strongest = 0
      for (let c = 0; c < 3; c++) {
        const up = (i - w) * 3 + c
        const mid = i * 3 + c
        const down = (i + w) * 3 + c
        const gx = rgb[up + 3]! + 2 * rgb[mid + 3]! + rgb[down + 3]! - rgb[up - 3]! - 2 * rgb[mid - 3]! - rgb[down - 3]!
        const gy = rgb[down - 3]! + 2 * rgb[down]! + rgb[down + 3]! - rgb[up - 3]! - 2 * rgb[up]! - rgb[up + 3]!
        strongest = Math.max(strongest, (Math.abs(gx) + Math.abs(gy)) / 8)
      }
      if (strongest > FINDINGS.busySobel) edges++
    }
  }
  if (n < 64 || n < 0.01 * w * a.h) return null
  const mean = sum / n
  let colour = 0
  for (let c = 0; c < 3; c++) colour += Math.max(0, cs2[c]! / n - (cs[c]! / n) ** 2) / 3
  return {
    stdDev: round(Math.sqrt(Math.max(0, sum2 / n - mean * mean)), 2),
    colourStdDev: round(Math.sqrt(colour), 2),
    edgeShare: inner > 0 ? round(edges / inner, 4) : 0
  }
}

/** Darker shades of the background near the subject / subject's area, without a 2 px guard ring at the edge. */
function shadowRatio(a: Analysis, box: Rect): number | null {
  const n = a.w * a.h
  const soft = new Uint8Array(n)
  let fg = 0
  for (let i = 0; i < n; i++) {
    soft[i] = a.alpha[i]! > 12 ? 1 : 0
    if (a.bin[i]) fg++
  }
  if (fg === 0) return null
  const reach = Math.max(3, Math.round(FINDINGS.shadowDistFrac * Math.max(box.w, box.h)))
  const guard = dilate(soft, a.w, a.h, 2)
  const near = dilate(soft, a.w, a.h, reach)
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const
  let far = 0
  for (let i = 0; i < n; i++) {
    if (near[i]) continue
    far++
    for (let c = 0; c < 3; c++) {
      const hc = hist[c as 0 | 1 | 2]
      const v = a.rgb[i * 3 + c]!
      hc[v] = hc[v]! + 1
    }
  }
  if (far < 64) return null
  const bg: [number, number, number] = [histogramQuantile(hist[0], far, 0.5), histogramQuantile(hist[1], far, 0.5), histogramQuantile(hist[2], far, 0.5)]
  const bgLab = rgbToLab(bg[0], bg[1], bg[2])
  const darker = FINDINGS.shadowLuma * (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2])
  let candidates = 0
  for (let i = 0; i < n; i++) {
    if (!near[i] || guard[i] || a.luma[i]! >= darker) continue
    const lab = rgbToLab(a.rgb[i * 3]!, a.rgb[i * 3 + 1]!, a.rgb[i * 3 + 2]!)
    if (Math.hypot(lab[1] - bgLab[1], lab[2] - bgLab[2]) < FINDINGS.shadowChroma) candidates++
  }
  return round(candidates / fg, 4)
}

function bottomSoftShare(alpha: Uint8Array, w: number, box: Rect): number {
  const from = box.y + Math.floor(box.h * 0.8)
  let soft = 0
  let any = 0
  for (let y = from; y < box.y + box.h; y++) {
    const o = y * w
    for (let x = box.x; x < box.x + box.w; x++) {
      const a = alpha[o + x]!
      if (a >= 30) {
        any++
        if (a <= 220) soft++
      }
    }
  }
  return any > 0 ? round(soft / any, 4) : 0
}

function looksLikeSheet(a: Analysis): number | null {
  const split = splitSheetMask(a.alpha, a.w, a.h)
  if (!split.confident || split.parts.length < 2) return null
  const labs: Array<[number, number, number]> = []
  for (const p of split.parts) {
    if (p.w < FINDINGS.sheetMinPartFrac * a.w) return null
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let y = p.y; y < p.y + p.h; y++) {
      for (let x = p.x; x < p.x + p.w; x++) {
        const i = y * a.w + x
        if (!a.bin[i]) continue
        r += a.rgb[i * 3]!
        g += a.rgb[i * 3 + 1]!
        b += a.rgb[i * 3 + 2]!
        n++
      }
    }
    if (n === 0) return null
    labs.push(rgbToLab(r / n, g / n, b / n))
  }
  for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) if (deltaE(labs[i]!, labs[j]!) > FINDINGS.sheetMaxColourDeltaE) return null
  return split.parts.length
}

function mimeExtension(mime: string): 'png' | 'jpeg' | 'webp' | null {
  return mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : mime === 'image/webp' ? 'webp' : null
}

export function overLimit(bytes: number, mime: string, width: number, height: number, limits: PrepLimits): ImageFinding | null {
  const spec = limits.image
  if (bytes > spec.maxBytes) return makeFinding('file.over_limit', 'info', bytes, spec.maxBytes, 'reencode')
  if (spec.maxBase64Bytes !== null && base64Length(bytes) > spec.maxBase64Bytes) {
    return makeFinding('file.over_limit', 'info', base64Length(bytes), spec.maxBase64Bytes, 'reencode')
  }
  if (spec.maxSide !== null && Math.max(width, height) > spec.maxSide) return makeFinding('file.over_limit', 'info', Math.max(width, height), spec.maxSide, 'reencode')
  const ext = mimeExtension(mime)
  if (ext === null || !spec.accept.includes(ext)) return makeFinding('file.over_limit', 'info', null, null, 'reencode')
  return null
}

export function belowMinimum(side: number, limits: PrepLimits | null): ImageFinding | null {
  if (limits && side < limits.image.minSide) return makeFinding('res.below_min', 'block', side, limits.image.minSide, null)
  if (side < FINDINGS.recommendedMinSide) return makeFinding('res.below_min', 'warn', side, FINDINGS.recommendedMinSide, null)
  return null
}

// the whole measurement

export function measureImage(image: StoredImage, mask: MaskView | null, limits: PrepLimits | null): Measured {
  const W = image.width
  const H = image.height
  const view: MaskView | null = mask ?? (image.hasAlpha ? { alpha: ownAlpha(image), source: 'input-alpha', rawUncertainty: null, noSubject: false } : null)
  const plainBorder = borderStats(flattened(image), W, H).plain
  const findings: ImageFinding[] = []

  const low = belowMinimum(Math.min(W, H), limits)
  if (low) findings.push(low)
  if (limits) {
    const over = overLimit(image.bytes, image.mime, W, H, limits)
    if (over) findings.push(over)
  }

  const pictureLevel = (t: Tone | null, sharp: { variance: number; p99: number } | null, subjectKnown: boolean): void => {
    if (sharp && sharp.variance < FINDINGS.blurVariance && sharp.p99 < FINDINGS.blurP99) {
      findings.push(makeFinding('sharpness.blurry', 'warn', sharp.variance, FINDINGS.blurVariance, null))
    }
    if (!t) return
    const levelled = image.base !== null
    if (t.luma.mean < FINDINGS.underMean && t.luma.p95 < FINDINGS.underP95) {
      findings.push(makeFinding('exposure.under', 'warn', t.luma.mean, FINDINGS.underMean, levelled ? null : 'auto-levels'))
    }
    if (subjectKnown) {
      if (t.luma.clippedFraction > FINDINGS.overClipped) findings.push(makeFinding('exposure.over', 'warn', t.luma.clippedFraction, FINDINGS.overClipped, null))
      else if (t.luma.mean > FINDINGS.overMean) findings.push(makeFinding('exposure.over', 'warn', t.luma.mean, FINDINGS.overMean, null))
    }
    if (!levelled && t.luma.p95 - t.luma.p5 < FINDINGS.lowContrast) {
      findings.push(makeFinding('exposure.low_contrast', 'info', t.luma.p95 - t.luma.p5, FINDINGS.lowContrast, 'auto-levels'))
    }
    if (subjectKnown && t.saturation < FINDINGS.grayscaleSaturation) {
      findings.push(makeFinding('color.grayscale', 'info', t.saturation, FINDINGS.grayscaleSaturation, null))
    }
  }

  if (!view) {
    const a = analyse(image, null)
    pictureLevel(tone(a, true), sharpness(image, null, null), false)
    return { findings: sortFindings(findings), rim: null, shadowOutsideOnly: false }
  }

  const facts = maskFacts(view.alpha, W, H)
  const bbox = facts.bbox
  const fromModel = view.source === 'u2netp'
  const floodFix: ImageAutofixId | null = fromModel && plainBorder ? 'use-flood' : null
  const foregroundFraction = round(facts.foreground, 5)
  const maskUncertainty = round(view.rawUncertainty ?? facts.uncertainty, 4)

  if (!bbox || facts.foreground < FINDINGS.maskEmpty || view.noSubject) {
    findings.push(makeFinding('mask.empty', 'block', foregroundFraction, FINDINGS.maskEmpty, floodFix))
    return { findings: sortFindings(findings), rim: null, shadowOutsideOnly: false }
  }

  const a = analyse(image, view.alpha)
  const box = alphaBBox(a.alpha, a.w, a.h, SUBJECT_ALPHA) ?? { x: 0, y: 0, w: a.w, h: a.h }
  const long = Math.max(bbox.w, bbox.h)
  const short = Math.min(bbox.w, bbox.h)
  const rim = rimStats(a, FINDINGS.rimPx)
  const bg = view.source === 'input-alpha' ? null : background(a)
  // CIE76 ΔE between subject rim and background rim
  const separation =
    view.source !== 'input-alpha' && rim.inner && rim.outer
      ? round(deltaE(rgbToLab(rim.inner[0], rim.inner[1], rim.inner[2]), rgbToLab(rim.outer[0], rim.outer[1], rim.outer[2])), 2)
      : null
  const t = tone(a, false)
  const sharp = sharpness(image, view.alpha, bbox)

  if (facts.foreground > FINDINGS.maskFull) {
    findings.push(makeFinding('mask.full', 'warn', foregroundFraction, FINDINGS.maskFull, floodFix))
    pictureLevel(t, sharp, false)
    return { findings: sortFindings(findings), rim, shadowOutsideOnly: false }
  }

  if (long < FINDINGS.subjectLowPx) findings.push(makeFinding('res.subject_low', 'warn', long, FINDINGS.subjectLowPx, null))
  const contact = round(Math.max(...edgeContact(a, box)), 4)
  if (contact > FINDINGS.edgeContact) findings.push(makeFinding('subject.touches_edge', 'warn', contact, FINDINGS.edgeContact, null))
  const sideRatio = long / Math.max(W, H)
  const areaRatio = round((bbox.w * bbox.h) / (W * H), 5)
  if (sideRatio < FINDINGS.tooSmallSide) findings.push(makeFinding('subject.too_small', 'info', round(sideRatio, 4), FINDINGS.tooSmallSide, 'crop-reframe'))
  else if (areaRatio < FINDINGS.tooSmallArea) findings.push(makeFinding('subject.too_small', 'info', areaRatio, FINDINGS.tooSmallArea, 'crop-reframe'))
  const subjects = subjectCount(a)
  if (subjects >= 2) findings.push(makeFinding('subject.multiple', 'warn', subjects, 2, 'keep-largest'))
  if (maskUncertainty > FINDINGS.maskUncertain) findings.push(makeFinding('mask.uncertain', 'warn', maskUncertainty, FINDINGS.maskUncertain, floodFix))
  const spread = bg ? Math.max(bg.stdDev, bg.colourStdDev) : 0
  const busy = bg !== null && (spread > FINDINGS.busyStdDev || bg.edgeShare > FINDINGS.busyEdgeShare)
  if (bg && busy) {
    if (spread > FINDINGS.busyStdDev) findings.push(makeFinding('bg.busy', 'warn', spread, FINDINGS.busyStdDev, null))
    else findings.push(makeFinding('bg.busy', 'warn', bg.edgeShare, FINDINGS.busyEdgeShare, null))
  }
  if (separation !== null && separation < FINDINGS.lowSeparationDeltaE) {
    findings.push(makeFinding('bg.low_separation', 'warn', separation, FINDINGS.lowSeparationDeltaE, null))
  }
  pictureLevel(t, sharp, true)
  let shadowOutsideOnly = false
  if (bg && !busy) {
    const ratio = shadowRatio(a, box)
    const soft = bottomSoftShare(view.alpha, W, bbox)
    if (soft > FINDINGS.shadowBottomSoft && maskUncertainty <= FINDINGS.maskUncertain) {
      findings.push(makeFinding('lighting.cast_shadow', 'warn', soft, FINDINGS.shadowBottomSoft, 'harden-bottom-edge'))
    } else if (ratio !== null && ratio > FINDINGS.shadowRatio) {
      findings.push(makeFinding('lighting.cast_shadow', 'warn', ratio, FINDINGS.shadowRatio, null))
      shadowOutsideOnly = true
    }
  }
  const sheet = looksLikeSheet(a)
  if (sheet !== null) findings.push(makeFinding('input.looks_like_sheet', 'info', sheet, 2, 'split-sheet'))
  if (short > 0 && long / short > FINDINGS.extremeAspect) findings.push(makeFinding('subject.extreme_aspect', 'info', round(long / short, 2), FINDINGS.extremeAspect, null))
  return { findings: sortFindings(findings), rim, shadowOutsideOnly }
}
