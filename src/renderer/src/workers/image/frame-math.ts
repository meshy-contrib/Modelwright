import type { Rect } from '@shared/common'
import { FRAME } from './thresholds'

export interface FrameRequest {
  size: number
  /** Share of the canvas filled by the subject's longer side. */
  foregroundRatio: number
  allowUpscale: boolean
}

export interface FrameBounds {
  minSide: number
  maxSide: number | null
}

export interface FrameLayout {
  size: number
  /** Source square mapped onto the output, may reach outside the image. */
  window: Rect
  foregroundRatio: number
}

export function clampRatio(ratio: number): number {
  return Number.isFinite(ratio) ? Math.min(FRAME.maxRatio, Math.max(FRAME.smallestRatio, ratio)) : FRAME.defaultRatio
}

export function canvasSideFor(bbox: Rect, foregroundRatio: number): number {
  return Math.max(bbox.w, bbox.h) / clampRatio(foregroundRatio)
}

/** `canvasSide` overrides the source square's side (one scale for all views of a set). */
export function frameLayout(bbox: Rect, request: FrameRequest, bounds: FrameBounds, canvasSide: number | null = null): FrameLayout {
  const ratio = clampRatio(request.foregroundRatio)
  const side = Math.max(1, canvasSide ?? Math.max(bbox.w, bbox.h) / ratio)
  const cap = Math.min(FRAME.maxSize, bounds.maxSide ?? FRAME.maxSize)
  const floor = Math.min(cap, Math.max(1, Math.round(bounds.minSide)))
  let size = Math.min(cap, Math.max(floor, Math.round(request.size)))
  if (!request.allowUpscale && side < size) size = Math.max(floor, Math.round(side))
  const cx = bbox.x + bbox.w / 2
  const cy = bbox.y + bbox.h / 2
  return {
    size,
    window: { x: cx - side / 2, y: cy - side / 2, w: side, h: side },
    foregroundRatio: Math.max(bbox.w, bbox.h) / side
  }
}
