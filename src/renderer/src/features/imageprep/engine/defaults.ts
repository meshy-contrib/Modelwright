import type { ImagePrepOptions, PrepLimits } from '@shared/domain/image'
import type { Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'

export function prepLimitsOf(catalog: Pick<Model3dProviderCatalog, 'image' | 'multiview'>): PrepLimits {
  return { image: catalog.image, multiview: catalog.multiview }
}

const PREP_SIZE_CEILING = 4096

/**
 * `size` in the catalog is the provider's recommendation, `maxSide` its hard limit (Hunyuan 5000). A larger source
 * keeps its longer side up to the caps, a smaller one gets the recommended canvas without upscaling.
 */
function prepCanvasSize(limits: PrepLimits | null, source: { width: number; height: number } | null = null): number {
  const base = limits?.image.size ?? 1024
  if (limits === null || source === null) return base
  const longer = Math.max(source.width, source.height)
  const cap = Math.min(PREP_SIZE_CEILING, limits.image.maxSide ?? PREP_SIZE_CEILING)
  return Math.min(cap, Math.max(base, longer))
}

export function defaultPrepOptions(provider: Model3dProviderId | null, limits: PrepLimits | null, source: { width: number; height: number } | null = null): ImagePrepOptions {
  return {
    provider,
    matting: { method: 'auto', refine: true, decontaminate: true },
    frame: {
      size: prepCanvasSize(limits, source),
      foregroundRatio: limits?.image.foregroundRatio ?? 0.85,
      background: 'auto',
      alphaThreshold: 128,
      allowUpscale: false
    }
  }
}
