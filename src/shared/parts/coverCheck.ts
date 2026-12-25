// Checks that a hair part covers the scalp and leaves the face visible (头发与头的配合), from pixel counts of
// several views. Zones are shares of the head part's bounds in its own frame: +x forward, +y up, +z across.
import type { FaceRegion } from '../domain/parts'

/** Q-version head: brows at 69 % of the height, chin at 16 %, cheeks within ±36 % of the width. */
export const DEFAULT_FACE_REGION: FaceRegion = { bottom: 0.15, top: 0.68, halfWidth: 0.36 }

export type HeadZone = 'face' | 'scalp' | 'other'

const FACING = 0.2

/** Zone of a triangle from its centre (v up, w across, shares of the bounds) and the forward part of its normal.
 *  `other` = sides at face height, ears, neck and nape. */
export function headZone(v: number, w: number, normalForward: number, region: FaceRegion): HeadZone {
  if (normalForward > FACING && v >= region.bottom && v <= region.top && Math.abs(w - 0.5) <= region.halfWidth) return 'face'
  if (v > region.top) return 'scalp'
  if (normalForward < -FACING && v > (region.bottom + region.top) / 2) return 'scalp'
  return 'other'
}

export interface CoverViewCount {
  id: string
  front: boolean
  face: number
  faceVisible: number
  scalp: number
  scalpShown: number
}

export interface CoverMetrics {
  /** Share of the face still visible in the front views, null when none was seen. */
  faceVisible: number | null
  /** Share of the scalp that shows through, null when none was seen. */
  scalpShown: number | null
  faceSamples: number
  scalpSamples: number
}

/** `unknown`: too little face or scalp was seen, for example with an inverted face region. */
export type CoverVerdict = 'pass' | 'warn' | 'fail' | 'unknown'

export const COVER = { pass: { face: 0.9, scalp: 0.05 }, warn: { face: 0.75, scalp: 0.15 } } as const
export const MIN_SAMPLES = 200

export function coverMetrics(views: readonly CoverViewCount[]): CoverMetrics {
  let face = 0, faceVisible = 0, scalp = 0, scalpShown = 0
  for (const view of views) {
    if (view.front) {
      face += view.face
      faceVisible += view.faceVisible
    }
    scalp += view.scalp
    scalpShown += view.scalpShown
  }
  return { faceVisible: face > 0 ? faceVisible / face : null, scalpShown: scalp > 0 ? scalpShown / scalp : null, faceSamples: face, scalpSamples: scalp }
}

export function coverVerdict(metrics: CoverMetrics): CoverVerdict {
  if (metrics.faceVisible === null || metrics.scalpShown === null || metrics.faceSamples < MIN_SAMPLES || metrics.scalpSamples < MIN_SAMPLES) return 'unknown'
  if (metrics.faceVisible >= COVER.pass.face && metrics.scalpShown <= COVER.pass.scalp) return 'pass'
  if (metrics.faceVisible >= COVER.warn.face && metrics.scalpShown <= COVER.warn.scalp) return 'warn'
  return 'fail'
}

/** See-through materials are rendered solid, the measured cover is an upper bound. */
export function limitedVerdict(verdict: CoverVerdict, limits: { transparent: boolean }): CoverVerdict {
  return limits.transparent && verdict === 'pass' ? 'warn' : verdict
}

export function faceRegionProblem(region: FaceRegion): 'order' | 'width' | null {
  if (!(region.bottom < region.top)) return 'order'
  if (!(region.halfWidth > 0) || region.halfWidth > 0.5) return 'width'
  return null
}
