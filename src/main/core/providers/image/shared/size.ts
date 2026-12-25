import type { ImageAspectRatio, ImageResolutionTier } from '@shared/domain/image'

/** width / height */
export const ASPECT_VALUE: Record<ImageAspectRatio, number> = {
  '1:1': 1,
  '3:4': 3 / 4,
  '4:3': 4 / 3,
  '2:3': 2 / 3,
  '3:2': 3 / 2,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
  '21:9': 21 / 9,
  '3:1': 3,
  '4:1': 4
}

/** Edge of the square a tier stands for, in pixels. */
const TIER_EDGE: Record<ImageResolutionTier, number> = { '1K': 1024, '1.5K': 1536, '2K': 2048, '4K': 4096 }

export function tierPixels(tier: ImageResolutionTier): number {
  return TIER_EDGE[tier] * TIER_EDGE[tier]
}

export interface PixelRule {
  minPixels: number
  maxPixels: number
  multipleOf: number
  /** null = limited by the pixel budget alone */
  maxEdge: number | null
  maxAspect?: number
}

export function pixelSize(tier: ImageResolutionTier, aspect: ImageAspectRatio, rule: PixelRule): { width: number; height: number } {
  const ratio = ASPECT_VALUE[aspect]
  const step = Math.max(1, rule.multipleOf)
  const area = Math.min(rule.maxPixels, Math.max(rule.minPixels, tierPixels(tier)))
  let w = Math.sqrt(area * ratio)
  let h = Math.sqrt(area / ratio)
  if (rule.maxEdge !== null && Math.max(w, h) > rule.maxEdge) {
    const scale = rule.maxEdge / Math.max(w, h)
    w *= scale
    h *= scale
  }
  let width = Math.max(step, Math.round(w / step) * step)
  let height = Math.max(step, Math.round(h / step) * step)
  while (width * height > rule.maxPixels && (width > step || height > step)) {
    if (width >= height) width -= step
    else height -= step
  }
  while (width * height < rule.minPixels) {
    if (rule.maxEdge !== null && width >= rule.maxEdge && height >= rule.maxEdge) break
    if (width <= height && (rule.maxEdge === null || width < rule.maxEdge)) width += step
    else if (rule.maxEdge === null || height < rule.maxEdge) height += step
    else width += step
  }
  if (rule.maxAspect !== undefined) {
    while (Math.max(width, height) / Math.min(width, height) > rule.maxAspect && Math.max(width, height) > step) {
      if (width >= height) width -= step
      else height -= step
    }
  }
  return { width, height }
}

export function sizeString(size: { width: number; height: number }, separator = 'x'): string {
  return `${size.width}${separator}${size.height}`
}
