// Image coordinates are pixels from the top-left corner: the centre of pixel (0, 0) is (0.5, 0.5).

import type { Rect } from '@shared/common'
import type { ImagePrepOptions, PrepLimits } from '@shared/domain/image'
import { frameLayout } from '@/workers/image/frame-math'
import type { FrameLayout } from '@/workers/image/frame-math'
import { FRAME } from '@/workers/image/thresholds'

/** Rounds outwards to whole pixels, null when nothing is left. */
export function clipToImage(rect: Rect, image: { width: number; height: number }): Rect | null {
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(image.width, Math.ceil(rect.x + rect.w))
  const y1 = Math.min(image.height, Math.ceil(rect.y + rect.h))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

export function expandRect(rect: Rect, px: number): Rect {
  return { x: rect.x - px, y: rect.y - px, w: rect.w + 2 * px, h: rect.h + 2 * px }
}

/** Framing of `prepare`: `window` = source square, `size` = output side. */
export function frameOverlay(bbox: Rect, frame: ImagePrepOptions['frame'], limits: PrepLimits | null): FrameLayout {
  return frameLayout(
    bbox,
    { size: frame.size, foregroundRatio: frame.foregroundRatio, allowUpscale: frame.allowUpscale },
    { minSide: limits?.image.minSide ?? FRAME.genericMinSide, maxSide: limits?.image.maxSide ?? null }
  )
}
