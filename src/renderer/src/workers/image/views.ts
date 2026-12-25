import type { Rect } from '@shared/common'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { ImageFinding, ImageFindingId, ImagePrepOptions, ImagePrepResult, PrepBackground, PrepLimits, ViewScaleMode, ViewSlot } from '@shared/domain/image'
import { reduce } from './analysis'
import { base64Length } from './encode'
import type { EncodeBudget } from './encode'
import { canvasSideFor, frameLayout } from './frame-math'
import { checkpoint } from './job'
import { alphaForRender } from './matte'
import { round } from './metrics'
import { deltaE, rgbToLab } from './ops/color'
import { ownAlpha } from './pixels'
import { budgetOf, pickBackground, prepareImage, subjectBox } from './prepare'
import type { StoredImage, StoredMask } from './store'
import { FRAME, SUBJECT_ALPHA, VIEWS } from './thresholds'
import { alphaBBox } from './ops/cc'

export interface ViewInput {
  slot: ViewSlot
  image: StoredImage
  mask: StoredMask | null
}

function setFinding(id: ImageFindingId, severity: ImageFinding['severity'], view: ViewSlot | null, value: number | null, threshold: number | null): ImageFinding {
  return { id, severity, where: 'local', imageId: null, view, value, threshold, autofix: id === 'file.over_limit' ? 'reencode' : null }
}

interface ViewFacts {
  slot: ViewSlot
  image: StoredImage
  mask: StoredMask | null
  box: Rect
  /** 64-bit average hash of the subject box over white, as two 32-bit halves. */
  hash: [number, number]
  digest: number
  silhouette: Uint8Array
  lab: [number, number, number]
}

const GRID = 96
const STANDING_SLOTS: ReadonlySet<ViewSlot> = new Set<ViewSlot>(['front', 'left', 'back', 'right', 'left_front', 'right_front'])

function facts(v: ViewInput): ViewFacts | null {
  const alpha = v.mask ? v.mask.alpha : ownAlpha(v.image)
  const box = alphaBBox(alpha, v.image.width, v.image.height, SUBJECT_ALPHA)
  if (!box) return null
  const copy = reduce(v.image, alpha, box, 256)
  const cells = new Float64Array(64)
  const counts = new Uint32Array(64)
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let y = 0; y < copy.h; y++) {
    const cy = Math.min(7, Math.floor((y * 8) / copy.h))
    for (let x = 0; x < copy.w; x++) {
      const i = y * copy.w + x
      const k = copy.alpha[i]! / 255
      const cell = cy * 8 + Math.min(7, Math.floor((x * 8) / copy.w))
      cells[cell] = cells[cell]! + copy.luma[i]! * k + 255 * (1 - k)
      counts[cell] = counts[cell]! + 1
      if (copy.bin[i]) {
        r += copy.rgb[i * 3]!
        g += copy.rgb[i * 3 + 1]!
        b += copy.rgb[i * 3 + 2]!
        n++
      }
    }
  }
  let mean = 0
  for (let c = 0; c < 64; c++) {
    cells[c] = cells[c]! / (counts[c]! || 1)
    mean += cells[c]! / 64
  }
  const hash: [number, number] = [0, 0]
  for (let c = 0; c < 64; c++) if (cells[c]! > mean) hash[c >> 5] = (hash[c >> 5]! | (1 << (c & 31))) >>> 0
  const silhouette = new Uint8Array(GRID * GRID)
  for (let y = 0; y < GRID; y++) {
    const sy = Math.min(copy.h - 1, Math.floor(((y + 0.5) * copy.h) / GRID))
    for (let x = 0; x < GRID; x++) silhouette[y * GRID + x] = copy.bin[sy * copy.w + Math.min(copy.w - 1, Math.floor(((x + 0.5) * copy.w) / GRID))]!
  }
  return { slot: v.slot, image: v.image, mask: v.mask, box, hash, digest: pixelDigest(v.image), silhouette, lab: n > 0 ? rgbToLab(r / n, g / n, b / n) : [0, 0, 0] }
}

function pixelDigest(image: StoredImage): number {
  let h = 2166136261
  const px = image.rgba
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i]!, 16777619)
  return (h ^ image.width ^ (image.height << 16)) >>> 0
}

const OPPOSITES: ReadonlyArray<readonly [ViewSlot, ViewSlot]> = [
  ['front', 'back'],
  ['left', 'right'],
  ['left_front', 'right_front']
]
const opposite = (a: ViewSlot, b: ViewSlot): boolean => OPPOSITES.some(([x, y]) => (x === a && y === b) || (x === b && y === a))

function popcount(v: number): number {
  let x = v >>> 0
  let c = 0
  while (x) {
    x &= x - 1
    c++
  }
  return c
}

// Per row, reach to the right minus reach to the left over their sum, around the centroid of the head (top 40 %). The
// strongest band of 12 rows counts. −1 = left, 1 = right.
function sideBias(silhouette: Uint8Array): number {
  let sum = 0
  let n = 0
  const headRows = Math.floor(GRID * 0.4)
  for (let y = 0; y < headRows; y++) {
    for (let x = 0; x < GRID; x++) {
      if (silhouette[y * GRID + x]) {
        sum += x
        n++
      }
    }
  }
  const cx = n > 0 ? sum / n : (GRID - 1) / 2
  const rows: number[] = []
  for (let y = headRows; y < GRID; y++) {
    let first = -1
    let last = -1
    for (let x = 0; x < GRID; x++) {
      if (silhouette[y * GRID + x]) {
        if (first < 0) first = x
        last = x
      }
    }
    if (first < 0) {
      rows.push(0)
      continue
    }
    const left = Math.max(0, cx - first)
    const right = Math.max(0, last - cx)
    rows.push(left + right > 0 ? (right - left) / (right + left) : 0)
  }
  const band = 12
  let peak = 0
  for (let i = 0; i + band <= rows.length; i++) {
    let mean = 0
    for (let k = 0; k < band; k++) mean += rows[i + k]!
    mean /= band
    if (Math.abs(mean) > Math.abs(peak)) peak = mean
  }
  return peak
}

function mirroredIoU(a: Uint8Array, b: Uint8Array): number {
  let inter = 0
  let union = 0
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const p = a[y * GRID + x]!
      const q = b[y * GRID + (GRID - 1 - x)]!
      if (p && q) inter++
      if (p || q) union++
    }
  }
  return union > 0 ? inter / union : 1
}

export function checkViewSet(views: ViewInput[], scaleMode: ViewScaleMode, limits: PrepLimits | null): ImageFinding[] {
  const out: ImageFinding[] = []
  const caps = limits?.multiview ?? null
  if (!views.some((v) => v.slot === 'front')) out.push(setFinding('multiview.front_missing', 'block', 'front', null, null))
  const min = caps ? caps.min : VIEWS.minViews
  if (views.length < min) out.push(setFinding('multiview.too_few', 'block', null, views.length, min))

  const list: ViewFacts[] = []
  for (const v of views) {
    const f = facts(v)
    if (f) list.push(f)
  }

  const duplicates = new Set<ViewSlot>()
  const duplicate = (slot: ViewSlot, distance: number): void => {
    if (duplicates.has(slot)) return
    duplicates.add(slot)
    out.push(setFinding('multiview.duplicate', 'warn', slot, distance, VIEWS.duplicateHamming))
  }
  // same handle or same bytes = duplicate, a similar hash alone is only a look-alike
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!
      const b = list[j]!
      const same = (a.image === b.image && a.mask === b.mask) || (a.digest === b.digest && a.image.width === b.image.width && a.image.height === b.image.height)
      const distance = popcount(a.hash[0] ^ b.hash[0]) + popcount(a.hash[1] ^ b.hash[1])
      if (same) duplicate(b.slot, a.image === b.image ? 0 : distance)
      else if (distance <= VIEWS.duplicateHamming) {
        if (opposite(a.slot, b.slot)) out.push(setFinding('multiview.lookalike', 'info', b.slot, distance, VIEWS.duplicateHamming))
        else duplicate(b.slot, distance)
      }
    }
  }

  const shared = scaleMode === 'sharedHeight' ? Math.max(...list.map((f) => Math.max(f.box.w, f.box.h)), 1) : null
  const height = (f: ViewFacts): number => f.box.h / (shared ?? f.image.height)
  const width = (f: ViewFacts): number => f.box.w / (shared ?? f.image.width)
  // top and bottom views show the subject's depth, not its height
  const standing = list.filter((f) => STANDING_SLOTS.has(f.slot))
  if (standing.length >= 2) {
    const heights = standing.map(height).sort((a, b) => a - b)
    const mid = heights.length >> 1
    const median = heights.length % 2 ? heights[mid]! : (heights[mid - 1]! + heights[mid]!) / 2
    // two views deviate alike, the second one is named
    for (const f of standing.length === 2 ? standing.slice(1) : standing) {
      const deviation = Math.abs(height(f) - median) / median
      if (deviation > VIEWS.heightMismatch) out.push(setFinding('multiview.height_mismatch', 'warn', f.slot, round(deviation, 4), VIEWS.heightMismatch))
    }
  }
  const pairs: Array<[ViewSlot, ViewSlot]> = [
    ['front', 'back'],
    ['left', 'right']
  ]
  for (const [p, q] of pairs) {
    const a = list.find((f) => f.slot === p)
    const b = list.find((f) => f.slot === q)
    if (!a || !b) continue
    const wa = width(a)
    const wb = width(b)
    const difference = Math.abs(wa - wb) / Math.max(wa, wb)
    if (difference > VIEWS.widthMismatch) out.push(setFinding('multiview.width_mismatch', 'warn', q, round(difference, 4), VIEWS.widthMismatch))
    const iou = mirroredIoU(a.silhouette, b.silhouette)
    if (iou < VIEWS.silhouetteIoU) out.push(setFinding('multiview.silhouette_mismatch', 'warn', q, round(iou, 4), VIEWS.silhouetteIoU))
    // a tail on the left of one view sits on the right of the opposite one, the fix flips the second view
    const biasA = sideBias(a.silhouette)
    const biasB = sideBias(b.silhouette)
    const weaker = Math.min(Math.abs(biasA), Math.abs(biasB))
    if (weaker >= VIEWS.sideBiasMin && Math.sign(biasA) === Math.sign(biasB)) {
      out.push({ ...setFinding('multiview.same_side', 'warn', q, round(weaker, 4), VIEWS.sideBiasMin), autofix: 'mirror' })
    }
  }
  let drift = 0
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) drift = Math.max(drift, deltaE(list[i]!.lab, list[j]!.lab))
  if (drift > VIEWS.colourDriftDeltaE) out.push(setFinding('multiview.color_drift', 'info', null, round(drift, 2), VIEWS.colourDriftDeltaE))

  // set limits apply to the source files, derived images have none yet (bytes 0)
  if (limits) {
    const accept = caps?.accept ?? limits.image.accept
    for (const v of views) {
      const ext = v.image.mime === 'image/png' ? 'png' : v.image.mime === 'image/jpeg' ? 'jpeg' : v.image.mime === 'image/webp' ? 'webp' : null
      if (ext === null || !accept.includes(ext)) out.push(setFinding('file.over_limit', 'info', v.slot, null, null))
    }
    if (caps) {
      let total = 0
      let total64 = 0
      for (const v of views) {
        total += v.image.bytes
        total64 += base64Length(v.image.bytes)
      }
      if (caps.maxTotalBytes !== null && total > caps.maxTotalBytes) out.push(setFinding('file.over_limit', 'info', null, total, caps.maxTotalBytes))
      else if (caps.maxTotalBase64Bytes !== null && total64 > caps.maxTotalBase64Bytes) out.push(setFinding('file.over_limit', 'info', null, total64, caps.maxTotalBase64Bytes))
    }
  }
  const rank = { block: 0, warn: 1, info: 2 } as const
  return out.sort((a, b) => rank[a.severity] - rank[b.severity])
}

/** Views that are too big for the set's total get an equal share of it. */
export async function prepareViewSet(
  views: Array<{ slot: ViewSlot; image: StoredImage; mask: StoredMask }>,
  options: ImagePrepOptions,
  limits: PrepLimits | null
): Promise<Partial<Record<ViewSlot, ImagePrepResult>>> {
  const ordered = VIEW_SLOTS.flatMap((slot) => views.filter((v) => v.slot === slot))
  const out: Partial<Record<ViewSlot, ImagePrepResult>> = {}
  if (ordered.length === 0) return out
  const caps = limits?.multiview ?? null
  const bounds = { minSide: limits?.image.minSide ?? FRAME.genericMinSide, maxSide: limits?.image.maxSide ?? null }

  const planned = ordered.map((v) => {
    const alpha = alphaForRender(v.image, v.mask, options.matting.refine)
    return { ...v, alpha, box: subjectBox(alpha, v.image.width, v.image.height, options.frame.alphaThreshold) }
  })
  const canvasSide = Math.max(...planned.map((p) => canvasSideFor(p.box, options.frame.foregroundRatio)))
  const request = { size: options.frame.size, foregroundRatio: options.frame.foregroundRatio, allowUpscale: options.frame.allowUpscale }
  const size = Math.min(...planned.map((p) => frameLayout(p.box, request, bounds, canvasSide).size))
  let background: PrepBackground
  if (options.frame.background === 'auto') background = planned.some((p) => pickBackground(p.image, p.alpha) === 'gray') ? 'gray' : 'white'
  else background = options.frame.background
  await checkpoint()

  const base = budgetOf(limits)
  if (caps?.accept) {
    base.png = caps.accept.includes('png')
    base.jpeg = caps.accept.includes('jpeg')
    if (!base[base.prefer]) base.prefer = base.png ? 'png' : 'jpeg'
  }
  const totalBytes = caps?.maxTotalBytes ?? null
  const total64 = caps?.maxTotalBase64Bytes ?? null
  const run = async (index: number, budget: EncodeBudget, side: number): Promise<ImagePrepResult> => {
    const p = planned[index]!
    const from = index / planned.length
    return prepareImage(p.image, p.mask, options, limits, { canvasSide, size: side, background, budget }, p.slot, from, from + 1 / planned.length)
  }
  const results: ImagePrepResult[] = []
  for (let i = 0; i < planned.length; i++) {
    results.push(
      await run(
        i,
        {
          ...base,
          maxBytes: Math.min(base.maxBytes, totalBytes ?? base.maxBytes),
          maxBase64Bytes: total64 === null ? base.maxBase64Bytes : Math.min(base.maxBase64Bytes ?? total64, total64)
        },
        size
      )
    )
  }
  const n = planned.length
  const shareBytes = totalBytes === null ? base.maxBytes : Math.min(base.maxBytes, Math.floor(totalBytes / n))
  const share64 = total64 === null ? base.maxBase64Bytes : Math.min(base.maxBase64Bytes ?? total64, Math.floor(total64 / n))
  const sum = (): number => results.reduce((t, r) => t + r.bytes.byteLength, 0)
  const sum64 = (): number => results.reduce((t, r) => t + base64Length(r.bytes.byteLength), 0)
  if ((totalBytes !== null && sum() > totalBytes) || (total64 !== null && sum64() > total64)) {
    for (let i = 0; i < n; i++) {
      const bytes = results[i]!.bytes.byteLength
      if (bytes > shareBytes || (share64 !== null && base64Length(bytes) > share64)) results[i] = await run(i, { ...base, maxBytes: shareBytes, maxBase64Bytes: share64 }, size)
    }
  }
  const smallest = Math.min(...results.map((r) => r.width))
  for (let i = 0; i < n; i++) {
    if (results[i]!.width !== smallest) results[i] = await run(i, { ...base, maxBytes: shareBytes, maxBase64Bytes: share64 }, smallest)
  }
  planned.forEach((p, i) => {
    out[p.slot] = results[i]!
  })
  return out
}
