/** `failed`: the model could not be drawn. */
export type ThumbnailState = 'ready' | 'rendering' | 'failed'

export interface ThumbnailFacts {
  thumbnailUrl: string | null
  thumbnailFailed?: boolean | null
  /** Reason the last render failed. */
  thumbnailError?: string | null
}

export function thumbnailState(of: ThumbnailFacts): ThumbnailState {
  if (of.thumbnailUrl !== null) return 'ready'
  const failed = of.thumbnailFailed === true || (of.thumbnailError !== undefined && of.thumbnailError !== null && of.thumbnailError !== '')
  return failed ? 'failed' : 'rendering'
}
