// `prepare`: mask → refine → colour spill → crop, centre and pad to a square → encode → measure.

import type { Rect } from '@shared/common'
import type { ImageFinding, ImagePrepOptions, ImagePrepResult, PrepBackground, PrepLimits, ViewSlot } from '@shared/domain/image'
import { analyse, rimStats } from './analysis'
import { encodeWithin } from './encode'
import type { EncodeBudget } from './encode'
import { invalidArgument, PrepFailure } from './errors'
import { frameLayout } from './frame-math'
import type { FrameLayout } from './frame-math'
import { checkpoint, progress } from './job'
import { alphaForRender } from './matte'
import { belowMinimum, makeFinding, measureImage, overLimit, sortFindings } from './metrics'
import type { Measured } from './metrics'
import { alphaBBox } from './ops/cc'
import { deltaE, rgbToLab } from './ops/color'
import { renderCutout } from './render'
import type { Cutout } from './render'
import type { StoredImage, StoredMask } from './store'
import { ENCODE, FINDINGS, FRAME } from './thresholds'

const BACKGROUNDS: ReadonlyArray<PrepBackground | 'auto'> = ['white', 'gray', 'black', 'transparent', 'auto']
const BACKGROUND_RGB: Record<Exclude<PrepBackground, 'transparent'>, [number, number, number]> = {
  white: [255, 255, 255],
  gray: [128, 128, 128],
  black: [0, 0, 0]
}

export interface FrameOverrides {
  canvasSide: number | null
  size: number | null
  background: PrepBackground | null
  budget: EncodeBudget | null
}

export const NO_OVERRIDES: FrameOverrides = { canvasSide: null, size: null, background: null, budget: null }

export interface FramePlan {
  alpha: Uint8Array
  bbox: Rect
  layout: FrameLayout
  background: PrepBackground
  cutout: Cutout
  decontaminate: boolean
}

function checkOptions(options: ImagePrepOptions): void {
  const f = options.frame
  if (!Number.isFinite(f.size) || f.size < 16) throw invalidArgument(`frame.size: ${String(f.size)}`)
  if (!Number.isFinite(f.foregroundRatio)) throw invalidArgument(`frame.foregroundRatio: ${String(f.foregroundRatio)}`)
  if (!Number.isFinite(f.alphaThreshold)) throw invalidArgument(`frame.alphaThreshold: ${String(f.alphaThreshold)}`)
  if (!BACKGROUNDS.includes(f.background)) throw invalidArgument(`frame.background: ${String(f.background)}`)
}

function noSubject(): PrepFailure {
  return new PrepFailure('no_subject', { zh: '未识别到主体，无法构图，请换一种抠图方式或手动涂抹', en: 'No subject was found, so the image cannot be framed. Try another matting method or paint the mask by hand', ja: '被写体が見つからないため、構図を作れません。別の切り抜き方法を試すか、手動で塗ってください' })
}

/** `auto`: white, or mid-grey when the subject's rim is very bright. */
export function pickBackground(image: StoredImage, alpha: Uint8Array): PrepBackground {
  const a = analyse(image, alpha)
  const px = Math.max(1, Math.round((FRAME.rimPx * Math.max(a.w, a.h)) / 1024))
  const rim = rimStats(a, px)
  return rim.innerLuma !== null && rim.innerLuma > FRAME.lightRimLuma * 255 ? 'gray' : 'white'
}

export function budgetOf(limits: PrepLimits | null): EncodeBudget {
  if (!limits) return { png: true, jpeg: false, prefer: 'png', maxBytes: Number.MAX_SAFE_INTEGER, maxBase64Bytes: null }
  const spec = limits.image
  return { png: spec.accept.includes('png'), jpeg: spec.accept.includes('jpeg'), prefer: spec.prefer, maxBytes: spec.maxBytes, maxBase64Bytes: spec.maxBase64Bytes }
}

export function subjectBox(alpha: Uint8Array, w: number, h: number, alphaThreshold: number): Rect {
  const box = alphaBBox(alpha, w, h, Math.min(254, Math.max(0, Math.round(alphaThreshold))))
  if (!box) throw noSubject()
  return box
}

export function planFrame(image: StoredImage, mask: StoredMask, options: ImagePrepOptions, limits: PrepLimits | null, over: FrameOverrides): FramePlan {
  checkOptions(options)
  const alpha = alphaForRender(image, mask, options.matting.refine)
  const bbox = subjectBox(alpha, image.width, image.height, options.frame.alphaThreshold)
  // opaque picture without matting: fit it whole
  const wholePicture = mask.source === 'input-alpha' && !image.hasAlpha
  const layout = frameLayout(
    bbox,
    { size: over.size ?? options.frame.size, foregroundRatio: wholePicture ? 1 : options.frame.foregroundRatio, allowUpscale: options.frame.allowUpscale || over.size !== null },
    { minSide: limits?.image.minSide ?? FRAME.genericMinSide, maxSide: limits?.image.maxSide ?? null },
    over.canvasSide
  )
  const background = over.background ?? (options.frame.background === 'auto' ? pickBackground(image, alpha) : options.frame.background)
  return {
    alpha,
    bbox,
    layout,
    background,
    cutout: { image, alpha, flood: alpha === mask.alpha ? mask.flood : null, estimated: mask.source === 'u2netp' },
    decontaminate: options.matting.decontaminate
  }
}

export function renderFrame(plan: FramePlan, side: number): Uint8ClampedArray<ArrayBuffer> {
  return renderCutout(plan.cutout, plan.layout.window, side, side, plan.background, plan.decontaminate)
}

function resultFindings(measured: Measured, plan: FramePlan, side: number, bytes: number, mime: string, limits: PrepLimits | null): ImageFinding[] {
  const replaced = new Set(['res.below_min', 'file.over_limit', 'subject.too_small', 'bg.low_separation'])
  if (measured.shadowOutsideOnly) replaced.add('lighting.cast_shadow')
  const findings = measured.findings.filter((f) => !replaced.has(f.id))
  const low = belowMinimum(side, limits)
  if (low) findings.push(low)
  if (limits) {
    const over = overLimit(bytes, mime, side, side, limits)
    if (over) findings.push(over)
  }
  if (plan.background !== 'transparent' && measured.rim?.inner) {
    const bg = BACKGROUND_RGB[plan.background]
    const dE = deltaE(rgbToLab(measured.rim.inner[0], measured.rim.inner[1], measured.rim.inner[2]), rgbToLab(bg[0], bg[1], bg[2]))
    if (dE < FINDINGS.lowSeparationDeltaE) findings.push(makeFinding('bg.low_separation', 'warn', Math.round(dE * 100) / 100, FINDINGS.lowSeparationDeltaE, null))
  }
  return sortFindings(findings)
}

export async function prepareImage(
  image: StoredImage,
  mask: StoredMask,
  options: ImagePrepOptions,
  limits: PrepLimits | null,
  over: FrameOverrides,
  view: ViewSlot | null,
  from: number,
  to: number
): Promise<ImagePrepResult> {
  const at = (t: number): number => from + (to - from) * t
  progress('frame', at(0))
  const plan = planFrame(image, mask, options, limits, over)
  await checkpoint()
  const transparent = plan.background === 'transparent'
  const floor = Math.max(ENCODE.floorSide, Math.min(plan.layout.size, limits?.image.minSide ?? ENCODE.floorSide))
  const encoded = await encodeWithin((side) => renderFrame(plan, side), plan.layout.size, transparent, over.budget ?? budgetOf(limits), floor, at(0.35), at(0.85))
  await checkpoint()
  progress('measure', at(0.85))
  const measured = measureImage(image, { alpha: plan.alpha, source: mask.source, rawUncertainty: mask.rawUncertainty, noSubject: mask.noSubject }, limits)
  const findings = resultFindings(measured, plan, encoded.side, encoded.bytes.byteLength, encoded.mime, limits)
  if (view) for (const f of findings) f.view = view
  progress('measure', at(1))
  return {
    bytes: encoded.bytes,
    mime: encoded.mime,
    width: encoded.side,
    height: encoded.side,
    hasAlpha: transparent,
    summary: {
      options,
      maskSource: mask.source,
      background: plan.background,
      foregroundRatio: Math.round(plan.layout.foregroundRatio * 10000) / 10000,
      sourceBBox: plan.bbox,
      manualEdits: mask.manualEdits
    },
    findings
  }
}
