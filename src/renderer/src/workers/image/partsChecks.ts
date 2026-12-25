// Checks on a part sheet (C1, C2, C4, C5): four views of one part in a row, in the prompt's order. Slots come from the
// position, appearance decides which side is which. Thresholds in shared/data/parts.

import { text } from '@shared/common'
import type { LocalizedText, Rect } from '@shared/common'
import { PARTS_THRESHOLDS as T } from '@shared/data/parts'
import type { ViewSlot } from '@shared/domain/image'
import type { CheckLevel, CheckResult, PartSheetCheckOptions, ProfileRule } from '@shared/domain/parts'
import { capital } from '@shared/naming'
import { dilate, erode } from './ops/morph'
import { classifyViews, isSkin, splitSheetMask } from './sheet'
import type { PartView, SheetSplit } from './sheet'

function sentenceOf(items: readonly LocalizedText[]): LocalizedText {
  const en = items.map((item) => item.en).join('; ')
  return text(`${items.map((item) => item.zh).join('；')}。`, `${capital(en)}.`, `${items.map((item) => item.ja).join('。')}。`)
}

export interface PartSlotAssignment {
  /** In `split.parts` order, null = fills no slot. */
  slots: Array<ViewSlot | null>
  mirrored: Partial<Record<ViewSlot, number>>
  sameWay: boolean
}

const ROW_ORDER: readonly ViewSlot[] = ['front', 'left', 'back', 'right']
/** Share of the sheet's width. */
const GROUP_WIDTH_MAX = 0.35
const GROUP_PIECE_MIN_HEIGHT = 0.4

// Shoes, fins and wings split into several pieces per view. Groups them into `count` views at the widest gaps.
function groupIslands(parts: readonly Rect[], count: number, sheetWidth: number): Rect[] | null {
  if (parts.length <= count || count < 1) return null
  const sorted = [...parts].sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2))
  const gaps = sorted.slice(1).map((p, i) => p.x - (sorted[i]!.x + sorted[i]!.w))
  const cuts = gaps
    .map((_, i) => i)
    .sort((a, b) => gaps[b]! - gaps[a]!)
    .slice(0, count - 1)
    .sort((a, b) => a - b)
  if (cuts.some((c) => gaps[c]! <= 0)) return null
  const groups: Rect[][] = []
  let start = 0
  for (const end of [...cuts, sorted.length - 1]) {
    groups.push(sorted.slice(start, end + 1))
    start = end + 1
  }
  const merged = groups.map((g) => {
    const x0 = Math.min(...g.map((r) => r.x)), y0 = Math.min(...g.map((r) => r.y))
    const x1 = Math.max(...g.map((r) => r.x + r.w)), y1 = Math.max(...g.map((r) => r.y + r.h))
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  })
  if (merged.some((r) => r.w > GROUP_WIDTH_MAX * sheetWidth)) return null
  if (groups.some((g) => g.length > 1 && Math.min(...g.map((r) => r.h)) < GROUP_PIECE_MIN_HEIGHT * Math.max(...g.map((r) => r.h)))) return null
  return merged
}

// C4 for parts other than heads. `noSkin`: hair, garment, shoe and accessory sheets show no skin.
// `profileWidthMax`: a body's side views are narrower than its front.
function checkPartRules(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, parts: readonly Rect[], slots: ReadonlyArray<ViewSlot | null>, options: { noSkin?: boolean; profileWidthMax?: number | null }): CheckResult | null {
  const noSkin = options.noSkin === true
  const widthMax = options.profileWidthMax ?? null
  if (!noSkin && widthMax === null) return null
  const problems: LocalizedText[] = []
  const warnings: LocalizedText[] = []
  let value = 0
  if (noSkin) {
    let subject = 0
    let skin = 0
    for (const p of parts) {
      for (let y = p.y; y < p.y + p.h; y++) {
        const o = y * w
        for (let x = p.x; x < p.x + p.w; x++) {
          if (alpha[o + x]! < 128) continue
          subject++
          const i = (o + x) * 4
          if (isSkin(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)) skin++
        }
      }
    }
    const skinShare = subject > 0 ? +(skin / subject).toFixed(4) : 0
    value = Math.max(value, skinShare)
    if (skinShare > T.noSkinFail) problems.push(text('图中有皮肤，请仅绘制部件本身，不含角色的头、脸和身体，领口和开口处留空', 'skin on the sheet, draw the part alone without the character’s head, face or body and leave its openings empty', '画像に肌が写っています。キャラクターの頭、顔、体を含めずパーツだけを描き、襟元や開口部は空けてください'))
    else if (skinShare > T.noSkinWarn) warnings.push(text('图中有少量肤色，请确认未画入头或身体', 'a little skin color on the sheet, check that no head or body was drawn', '画像に肌色が少しあります。頭や体が描かれていないか確認してください'))
  }
  if (widthMax !== null) {
    const front = slots.indexOf('front')
    const frontWidth = front >= 0 ? (parts[front]?.w ?? 0) : 0
    if (frontWidth > 0) {
      const wide: string[] = []
      let worst = 0
      slots.forEach((slot, i) => {
        if (slot !== 'left' && slot !== 'right') return
        const ratio = (parts[i]?.w ?? 0) / frontWidth
        worst = Math.max(worst, ratio)
        if (ratio > widthMax) wide.push(String(i + 1))
      })
      value = Math.max(value, worst)
      if (wide.length > 0) problems.push(text(`第 ${wide.join('、')} 个不是侧视图，请将第 2、4 个画成严格的正侧面，只见一侧手臂，身体较窄`, `view ${wide.join(', ')} is not a side view, draw views 2 and 4 as true profiles with one arm visible and a narrow body`, `${wide.join('、')} 番目が側面ビューではありません。2 番目と 4 番目は、片腕だけが見える真横からの細い側面にしてください`))
    }
  }
  const all = [...problems, ...warnings]
  return {
    id: 'C4_part',
    level: problems.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass',
    value: +value.toFixed(4),
    text:
      all.length > 0
        ? sentenceOf(all)
        : noSkin && widthMax !== null
          ? text('图中无皮肤，侧视图比正面窄。', 'No skin on the sheet, side views narrower than the front.', '画像に肌はなく、側面ビューは正面より細くなっています。')
          : noSkin
            ? text('图中无皮肤。', 'No skin on the sheet.', '画像に肌はありません。')
            : text('侧视图比正面窄。', 'Side views are narrower than the front.', '側面ビューは正面より細くなっています。')
  }
}
// shares of the figure's width
const SIDE_OFFSET_MIN = 0.05
const JAW_ASYMMETRY_MIN = 0.04
const NOSE_PROTRUSION_MIN = 0.03
/** Shares of a head's height from the top. */
const HEAD_ROWS = { craniumTo: 0.5, foreheadFrom: 0.2, foreheadTo: 0.4, noseFrom: 0.45, noseTo: 0.65, jawFrom: 0.65, jawTo: 0.8 } as const

export type Facing = 'left' | 'right'

// The chin reaches further from the cranium's centre than the nape: by 0.14–0.70 of the width on a profile, within
// 0.02 on a front or back view.
function headFacing(alpha: Uint8Array, w: number, p: Rect): Facing | null {
  const lefts = new Int32Array(p.h).fill(-1)
  const rights = new Int32Array(p.h).fill(-1)
  const widths = new Int32Array(p.h)
  const sums = new Float64Array(p.h)
  for (let y = 0; y < p.h; y++) {
    const o = (p.y + y) * w + p.x
    for (let x = 0; x < p.w; x++) {
      if (alpha[o + x]! <= 127) continue
      if (lefts[y]! < 0) lefts[y] = x
      rights[y] = x
      widths[y] = widths[y]! + 1
      sums[y] = sums[y]! + x
    }
  }
  let craniumWeight = 0, craniumSum = 0
  for (let y = 0; y < Math.floor(p.h * HEAD_ROWS.craniumTo); y++) {
    craniumWeight += widths[y]!
    craniumSum += sums[y]!
  }
  if (craniumWeight === 0) return null
  const cx = craniumSum / craniumWeight
  const rows = (from: number, to: number): number[] => {
    const out: number[] = []
    for (let y = Math.floor(p.h * from); y < Math.floor(p.h * to); y++) if (widths[y]! > 0) out.push(y)
    return out
  }
  const jaw = rows(HEAD_ROWS.jawFrom, HEAD_ROWS.jawTo)
  if (jaw.length === 0) return null
  let left = 0, right = 0
  for (const y of jaw) {
    left += cx - lefts[y]!
    right += rights[y]! - cx
  }
  const asymmetry = (left - right) / jaw.length / p.w
  if (asymmetry > JAW_ASYMMETRY_MIN) return 'left'
  if (asymmetry < -JAW_ASYMMETRY_MIN) return 'right'
  const extent = (band: number[], side: Facing): number => {
    let best = 0
    for (const y of band) best = Math.max(best, side === 'left' ? cx - lefts[y]! : rights[y]! - cx)
    return best
  }
  const forehead = rows(HEAD_ROWS.foreheadFrom, HEAD_ROWS.foreheadTo)
  const nose = rows(HEAD_ROWS.noseFrom, HEAD_ROWS.noseTo)
  if (forehead.length === 0 || nose.length === 0) return null
  const dLeft = (extent(nose, 'left') - extent(forehead, 'left')) / p.w
  const dRight = (extent(nose, 'right') - extent(forehead, 'right')) / p.w
  if (dLeft - dRight > NOSE_PROTRUSION_MIN) return 'left'
  if (dRight - dLeft > NOSE_PROTRUSION_MIN) return 'right'
  return null
}

/** Shares of the figure's height from the top. */
const FEET_ROWS = { shinFrom: 0.6, shinTo: 0.86, footFrom: 0.9 } as const
const TOE_ASYMMETRY_MIN = 0.06

// The toes reach further from the shin's centre than the heel: by 0.10–0.14 of the width on a profile, within 0.02 on
// a front or back view.
function feetFacing(alpha: Uint8Array, w: number, p: Rect): Facing | null {
  let shinSum = 0
  let shinCount = 0
  for (let y = Math.floor(p.h * FEET_ROWS.shinFrom); y < Math.floor(p.h * FEET_ROWS.shinTo); y++) {
    const o = (p.y + y) * w + p.x
    for (let x = 0; x < p.w; x++) {
      if (alpha[o + x]! <= 127) continue
      shinSum += x
      shinCount++
    }
  }
  if (shinCount === 0) return null
  const cx = shinSum / shinCount
  let left = 0
  let right = 0
  let rows = 0
  for (let y = Math.floor(p.h * FEET_ROWS.footFrom); y < p.h; y++) {
    const o = (p.y + y) * w + p.x
    let first = -1
    let last = -1
    for (let x = 0; x < p.w; x++) {
      if (alpha[o + x]! <= 127) continue
      if (first < 0) first = x
      last = x
    }
    if (first < 0) continue
    left += cx - first
    right += last - cx
    rows++
  }
  if (rows === 0) return null
  const asymmetry = (right - left) / rows / p.w
  if (asymmetry > TOE_ASYMMETRY_MIN) return 'right'
  if (asymmetry < -TOE_ASYMMETRY_MIN) return 'left'
  return null
}

/** 3 bits per channel */
const COLOUR_BINS = 512
const DISTINCT_SHARE = 0.01
const DISTINCT_RATIO = 4
const CUE_MASS_MIN = 0.003
/** Share of the profile's width. */
const CUE_OFFSET_MIN = 0.06

function colourBins(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, p: Rect): Float32Array {
  const bins = new Float32Array(COLOUR_BINS)
  let total = 0
  for (let y = p.y; y < p.y + p.h; y++) {
    const o = y * w
    for (let x = p.x; x < p.x + p.w; x++) {
      if (alpha[o + x]! <= 127) continue
      const i = (o + x) * 4
      bins[((rgba[i]! >> 5) << 6) | ((rgba[i + 1]! >> 5) << 3) | (rgba[i + 2]! >> 5)]! += 1
      total++
    }
  }
  if (total > 0) for (let k = 0; k < COLOUR_BINS; k++) bins[k]! /= total
  return bins
}

/** What the front view alone wears (a bow, a face) sits on the side a profile faces. */
function colourFacing(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, front: Rect, back: Rect, side: Rect): Facing | null {
  const f = colourBins(rgba, alpha, w, front)
  const b = colourBins(rgba, alpha, w, back)
  const frontOnly = new Uint8Array(COLOUR_BINS)
  const backOnly = new Uint8Array(COLOUR_BINS)
  let any = false
  for (let k = 0; k < COLOUR_BINS; k++) {
    if (f[k]! >= DISTINCT_SHARE && f[k]! >= DISTINCT_RATIO * b[k]!) {
      frontOnly[k] = 1
      any = true
    }
    if (b[k]! >= DISTINCT_SHARE && b[k]! >= DISTINCT_RATIO * f[k]!) {
      backOnly[k] = 1
      any = true
    }
  }
  if (!any) return null
  let total = 0
  let sumX = 0
  let fMass = 0
  let fSum = 0
  let bMass = 0
  let bSum = 0
  for (let y = side.y; y < side.y + side.h; y++) {
    const o = y * w
    for (let x = side.x; x < side.x + side.w; x++) {
      if (alpha[o + x]! <= 127) continue
      total++
      sumX += x
      const i = (o + x) * 4
      const k = ((rgba[i]! >> 5) << 6) | ((rgba[i + 1]! >> 5) << 3) | (rgba[i + 2]! >> 5)
      if (frontOnly[k] === 1) {
        fMass++
        fSum += x
      }
      if (backOnly[k] === 1) {
        bMass++
        bSum += x
      }
    }
  }
  if (total === 0 || side.w === 0) return null
  const cx = sumX / total
  const fo = fMass / total >= CUE_MASS_MIN ? (fSum / fMass - cx) / side.w : null
  const bo = bMass / total >= CUE_MASS_MIN ? (bSum / bMass - cx) / side.w : null
  if (fo === null && bo === null) return null
  const score = (fo ?? 0) - (bo ?? 0)
  if (score < -CUE_OFFSET_MIN) return 'left'
  if (score > CUE_OFFSET_MIN) return 'right'
  return null
}

function sideFacings(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, parts: readonly Rect[], rule: ProfileRule): Array<Facing | null> {
  if (parts.length !== 4) return parts.map(() => null)
  return parts.map((p, i) => {
    if (i !== 1 && i !== 3) return null
    const own = rule === 'head' ? headFacing(alpha, w, p) : rule === 'feet' ? feetFacing(alpha, w, p) : null
    return own ?? colourFacing(rgba, alpha, w, parts[0]!, parts[2]!, p)
  })
}

// C1: front, side, back, side. Each profile goes by its own facing or the opposite of the other's. Without any, the
// prompt's order stands (figure 2 = left) with a warning.
function assignPartViews(split: SheetSplit, views: readonly PartView[], facings: ReadonlyArray<Facing | null>, symmetric: boolean): { assignment: PartSlotAssignment; check: CheckResult } {
  const n = split.parts.length
  if (n !== 4 || split.layout !== 'row') {
    return {
      assignment: { slots: split.parts.map(() => null), mirrored: {}, sameWay: false },
      check: {
        id: 'C1_views',
        level: 'fail',
        value: n,
        text: text(`识别到 ${n} 个视图。部件图应为排成一行的四个视图。`, `Found ${n} views. A part sheet is four views in one row.`, `${n} 個のビューを認識しました。パーツ画像は横 1 列に 4 ビューが必要です。`)
      }
    }
  }
  const slots: Array<ViewSlot | null> = [...ROW_ORDER]
  const side1 = views[1]?.offset ?? 0
  const side2 = views[3]?.offset ?? 0
  const read1 = facings[1] ?? null
  const read2 = facings[3] ?? null
  let decidedBy: 'rule' | 'order' = 'order'
  if (read1 !== null && read2 !== null && read1 !== read2) {
    slots[1] = read1
    slots[3] = read2
    decidedBy = 'rule'
  } else if (read1 !== null && read2 === null) {
    slots[1] = read1
    slots[3] = read1 === 'left' ? 'right' : 'left'
    decidedBy = 'rule'
  } else if (read1 === null && read2 !== null) {
    slots[3] = read2
    slots[1] = read2 === 'left' ? 'right' : 'left'
    decidedBy = 'rule'
  }
  const disagree: number[] = []
  views.forEach((v, i) => {
    const slot = slots[i]
    if (slot === null || v.view === 'unknown') return
    if ((slot === 'front' || slot === 'back') && (v.view === 'left' || v.view === 'right')) disagree.push(i + 1)
    if ((slot === 'left' || slot === 'right') && (v.view === 'front' || v.view === 'back') && v.symmetry > 0.97) disagree.push(i + 1)
  })
  // same facing twice: one side is missing. The skin cue counts when the outlines are unclear.
  const outlinesOpposite = read1 !== null && read2 !== null && read1 !== read2
  const skinSameWay = Math.abs(side1) > SIDE_OFFSET_MIN && Math.abs(side2) > SIDE_OFFSET_MIN && Math.sign(side1) === Math.sign(side2)
  const cueConflict = outlinesOpposite && skinSameWay
  const sameWay = (read1 !== null && read1 === read2) || (!outlinesOpposite && skinSameWay)
  // symmetric part: keep figure 2, fill the other side with its mirror image, drop figure 4
  const mirrored: Partial<Record<ViewSlot, number>> = {}
  if (sameWay && symmetric) {
    const kept: ViewSlot = read1 ?? 'left'
    const other: ViewSlot = kept === 'left' ? 'right' : 'left'
    slots[1] = kept
    slots[3] = null
    mirrored[other] = 1
  }
  const sides =
    decidedBy === 'rule'
      ? slots[1] === 'left'
        ? text('四个视图已归位，第 2 个为左视图。', 'Four views placed. View 2 is the left view.', '4 つのビューを割り当てました。2 番目が左ビューです。')
        : text('四个视图已归位，第 2 个为右视图，第 4 个为左视图。', 'Four views placed. View 2 is the right view, view 4 the left.', '4 つのビューを割り当てました。2 番目が右ビュー、4 番目が左ビューです。')
      : text('无法判断两个侧视图的朝向，请核对第 2 个是否朝左。', 'The direction of the side views is unclear. Check that view 2 faces left.', '2 つの側面ビューの向きを判定できませんでした。2 番目が左を向いているか確認してください。')
  const unlike = disagree.length > 0 ? text(`第 ${disagree.join('、')} 个视图的外观与位置不符，请核对。`, `View ${disagree.join(', ')} does not look right for its position. Check it.`, `${disagree.join('、')} 番目のビューの見た目が位置と合っていません。確認してください。`) : null
  const conflict = cueConflict
    ? text('两个侧视图的朝向不明确，请核对第 2、4 个视图。', 'The direction of the two side views is unclear. Check views 2 and 4.', '2 つの側面ビューの向きがはっきりしません。2 番目と 4 番目のビューを確認してください。')
    : null
  const notes = [conflict, unlike].filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  const looks = notes.length === 0 ? null : text(notes.map((entry) => entry.zh).join(''), notes.map((entry) => entry.en).join(' '), notes.map((entry) => entry.ja).join(''))
  return {
    assignment: { slots, mirrored, sameWay },
    check: {
      id: 'C1_views',
      level: sameWay ? (symmetric ? 'warn' : 'fail') : disagree.length > 0 || cueConflict || decidedBy === 'order' ? 'warn' : 'pass',
      value: n,
      text: sameWay
        ? symmetric
          ? text(`两个侧视图朝向相同，${slots[1] === 'left' ? '右' : '左'}视图已用第 2 个视图的镜像代替。`, `Both side views face the same way. The ${slots[1] === 'left' ? 'right' : 'left'} view is view 2 mirrored.`, `2 つの側面ビューが同じ向きです。${slots[1] === 'left' ? '右' : '左'}ビューには 2 番目のビューの鏡像を使います。`)
          : text('两个侧视图朝向相同，左视图和右视图应朝向相反。', 'Both side views face the same way. The left and right views must face opposite ways.', '2 つの側面ビューが同じ向きです。左ビューと右ビューは反対向きにしてください。')
        : looks === null
          ? sides
          : text(`${sides.zh}${looks.zh}`, `${sides.en} ${looks.en}`, `${sides.ja}${looks.ja}`)
    }
  }
}

function checkHeights(parts: readonly Rect[]): CheckResult {
  if (parts.length < 2) return { id: 'C2_height', level: 'fail', value: null, text: text('视图不足，无法比较高度。', 'Too few views to compare heights.', 'ビューが足りず、高さを比較できません。') }
  const hs = parts.map((p) => p.h)
  const mean = hs.reduce((s, h) => s + h, 0) / hs.length
  const sd = Math.sqrt(hs.reduce((s, h) => s + (h - mean) ** 2, 0) / hs.length)
  const cv = mean > 0 ? sd / mean : 1
  const level = cv <= T.heightCv ? 'pass' : cv <= T.heightCv * 2 ? 'warn' : 'fail'
  return {
    id: 'C2_height',
    level,
    value: +cv.toFixed(4),
    text:
      level === 'pass'
        ? text('四个视图高度一致。', 'The four views have the same height.', '4 つのビューの高さが揃っています。')
        : text('四个视图高度不一致，应画成同样高。', 'The four views differ in height. Draw them equally tall.', '4 つのビューの高さが揃っていません。同じ高さで描いてください。')
  }
}

/**
 * C5. `alpha` is the matte (255 = subject).
 *  - stray: subject pixels outside all figure boxes
 *  - notch: rows much narrower than those above and below, an erased band. The bottom quarter is skipped (necks)
 *  - haze: tinted pixels around a figure that the matte calls background
 */
function checkClean(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, h: number, parts: readonly Rect[], compareProfiles: boolean): CheckResult {
  const grown = parts.map((p) => grow(p, Math.round(Math.max(p.w, p.h) * 0.02), w, h))
  let subject = 0
  let stray = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x]! < 128) continue
      subject++
      if (!grown.some((g) => inside(g, x, y))) stray++
    }
  }
  const strayShare = subject > 0 ? stray / subject : 0

  const tintAt = (i: number): number => Math.max(255 - rgba[i * 4]!, 255 - rgba[i * 4 + 1]!, 255 - rgba[i * 4 + 2]!)

  // The silhouettes of views 2 and 4 have to overlap once mirrored. Erased bands and ghosts of hair break that.
  let notchDepth = 0
  if (compareProfiles && parts.length === 4) notchDepth = +(1 - mirroredOverlap(alpha, w, parts[1]!, parts[3]!)).toFixed(3)

  let hazeShare = 0
  let hazePart = 0
  parts.forEach((p, index) => {
    const band = grow(p, Math.round(Math.max(p.w, p.h) * 0.1), w, h)
    let area = 0
    let tinted = 0
    for (let y = band.y; y < band.y + band.h; y++) {
      for (let x = band.x; x < band.x + band.w; x++) {
        const i = y * w + x
        if (alpha[i]! >= 128) continue
        area++
        const tint = tintAt(i)
        if (tint >= T.hazeTintMin && tint <= T.hazeTintMax) tinted++
      }
    }
    const share = area > 0 ? tinted / area : 0
    if (share > hazeShare) {
      hazeShare = share
      hazePart = index + 1
    }
  })

  const problems: LocalizedText[] = []
  const warnings: LocalizedText[] = []
  if (strayShare > T.strayArea) problems.push(text('四个视图之外有多余的碎块', 'stray pieces outside the four views', '4 つのビューの外に余分な破片があります'))
  if (notchDepth > T.notchDepth) problems.push(text('两个侧视图的轮廓不一致，一侧有缺损或残影', 'the outlines of the two side views do not match, one side is damaged or ghosted', '2 つの側面ビューの輪郭が一致せず、片側に欠けか残像があります'))
  else if (notchDepth > T.notchWarn) warnings.push(text('两个侧视图的轮廓略有不同，请核对', 'the outlines of the two side views differ slightly, check them', '2 つの側面ビューの輪郭が少し異なります。確認してください'))
  if (hazeShare > T.hazeShare) warnings.push(text(`第 ${hazePart} 个视图周围有浅色光晕或残影`, `haze or ghosting around view ${hazePart}`, `${hazePart} 番目のビューの周囲に薄いにじみか残像があります`))
  const all = [...problems, ...warnings]
  return {
    id: 'C5_clean',
    level: problems.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass',
    value: Math.max(strayShare, notchDepth, hazeShare),
    text: all.length > 0 ? sentenceOf(all) : text('画面干净。', 'The sheet is clean.', '画像に問題はありません。')
  }
}

/** Intersection over union of two figures scaled to one height, the second mirrored. */
function mirroredOverlap(alpha: Uint8Array, w: number, a: Rect, b: Rect): number {
  const H = 200
  const scaleA = a.h / H, scaleB = b.h / H
  const W = Math.round(Math.max(a.w / scaleA, b.w / scaleB))
  let inter = 0
  let union = 0
  for (let yy = 0; yy < H; yy++) {
    for (let xx = 0; xx < W; xx++) {
      const ax = a.x + Math.floor(xx * scaleA), ay = a.y + Math.floor(yy * scaleA)
      const inA = ax < a.x + a.w && alpha[ay * w + ax]! >= 128
      const bx = b.x + b.w - 1 - Math.floor(xx * scaleB), by = b.y + Math.floor(yy * scaleB)
      const inB = bx >= b.x && alpha[by * w + bx]! >= 128
      if (inA && inB) inter++
      if (inA || inB) union++
    }
  }
  return union > 0 ? inter / union : 0
}

function grow(r: Rect, by: number, w: number, h: number): Rect {
  const x = Math.max(0, r.x - by)
  const y = Math.max(0, r.y - by)
  return { x, y, w: Math.min(w, r.x + r.w + by) - x, h: Math.min(h, r.y + r.h + by) - y }
}

function inside(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
}

// one sheet, all checks

export interface PartSheetReport {
  split: SheetSplit
  assignment: PartSlotAssignment
  checks: CheckResult[]
}

// C4: blank face

/** Figure width in pixels for the analysis (sheets have about 2000 px per figure). */
const STROKE_ANALYSIS_WIDTH = 450
const STROKE_DARK_DROP = 60

/** Share of dark, thin pixels inside a figure. An opening (erode, dilate) removes lines and keeps shaded areas. */
function strokeShare(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, p: Rect): number {
  const factor = Math.max(1, Math.round(p.w / STROKE_ANALYSIS_WIDTH))
  const sw = Math.floor(p.w / factor), sh = Math.floor(p.h / factor)
  if (sw < 8 || sh < 8) return 0
  const lum = new Float32Array(sw * sh)
  const inside = new Uint8Array(sw * sh)
  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      let sum = 0
      let all = 1
      for (let dy = 0; dy < factor; dy++) {
        const row = (p.y + sy * factor + dy) * w + p.x + sx * factor
        for (let dx = 0; dx < factor; dx++) {
          const i = row + dx
          if (alpha[i]! <= 127) all = 0
          const o = i * 4
          sum += rgba[o]! * 0.299 + rgba[o + 1]! * 0.587 + rgba[o + 2]! * 0.114
        }
      }
      lum[sy * sw + sx] = sum / (factor * factor)
      inside[sy * sw + sx] = all
    }
  }
  const interior = erode(inside, sw, sh, Math.max(2, Math.round(sw * 0.015)))
  const values: number[] = []
  for (let i = 0; i < interior.length; i++) if (interior[i]) values.push(lum[i]!)
  if (values.length === 0) return 0
  values.sort((a, b) => a - b)
  const median = values[values.length >> 1]!
  const dark = new Uint8Array(sw * sh)
  for (let i = 0; i < dark.length; i++) dark[i] = interior[i] && lum[i]! < median - STROKE_DARK_DROP ? 1 : 0
  const r = Math.max(2, Math.round(sw * 0.0075))
  const opened = dilate(erode(dark, sw, sh, r), sw, sh, r)
  let thin = 0
  for (let i = 0; i < dark.length; i++) if (dark[i] && !opened[i]) thin++
  return thin / values.length
}

function checkFaceStrokes(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, parts: readonly Rect[], slots: ReadonlyArray<ViewSlot | null>): CheckResult {
  const shares = parts.map((p) => strokeShare(rgba, alpha, w, p))
  const rank = { pass: 0, warn: 1, fail: 2 } as const
  let level: CheckLevel = 'pass'
  let worst: { index: number; share: number; limit: number } | null = null
  for (let i = 0; i < parts.length; i++) {
    const slot = slots[i] ?? null
    if (slot === null || slot === 'back') continue
    const limits = slot === 'front' ? T.faceStrokesFront : T.faceStrokesSide
    const share = shares[i]!
    const own: CheckLevel = share > limits.fail ? 'fail' : share > limits.warn ? 'warn' : 'pass'
    if (rank[own] > rank[level] || (own !== 'pass' && worst !== null && share / limits.fail > worst.share / worst.limit)) {
      if (rank[own] > rank[level]) level = own
      worst = { index: i, share, limit: limits.fail }
    }
  }
  const front = slots.indexOf('front')
  const frontShare = front >= 0 ? (shares[front] ?? 0) : 0
  return {
    id: 'C4_part',
    level,
    value: worst === null ? frontShare : worst.share,
    text:
      level === 'pass'
        ? text('面部无线条。', 'No lines on the face.', '顔に線はありません。')
        : text(
            `第 ${(worst?.index ?? 0) + 1} 个视图的面部有线条，请画成没有五官线条的光滑人台脸。`,
            `Lines on the face of view ${(worst?.index ?? 0) + 1}. Draw a smooth mannequin face without eye, brow or mouth lines.`,
            `${(worst?.index ?? 0) + 1} 番目のビューの顔に線があります。目、眉、口の線がない滑らかなマネキンの顔にしてください。`
          )
  }
}

export function checkPartSheet(rgba: Uint8ClampedArray, alpha: Uint8Array, w: number, h: number, options: PartSheetCheckOptions): PartSheetReport {
  const raw = splitSheetMask(alpha, w, h, true)
  const grouped = raw.layout === 'row' ? groupIslands(raw.parts, 4, w) : null
  const split: SheetSplit = grouped ? { ...raw, parts: grouped } : raw
  const views = classifyViews(rgba, alpha, w, split.parts)
  const facings = sideFacings(rgba, alpha, w, split.parts, options.profileRule)
  const c1 = assignPartViews(split, views, facings, options.symmetricSides)
  const checks: CheckResult[] = [c1.check]
  if (split.parts.length > 0) {
    checks.push(checkHeights(split.parts))
    checks.push(checkClean(rgba, alpha, w, h, split.parts, options.symmetricSides && !c1.assignment.sameWay))
    if (options.blankFace) {
      checks.push(checkFaceStrokes(rgba, alpha, w, split.parts, c1.assignment.slots))
    } else {
      const rules = checkPartRules(rgba, alpha, w, split.parts, c1.assignment.slots, options)
      if (rules) checks.push(rules)
    }
  }
  return { split, assignment: c1.assignment, checks }
}
