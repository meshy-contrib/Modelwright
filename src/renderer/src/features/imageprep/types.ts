import type { ImageFinding, ImageOrigin, InputImage, MaskSource, ViewSlot } from '@shared/domain/image'
import type { ImageReview } from '@shared/domain/prompt'
import type { Model3dProviderId } from '@shared/domain/provider'

export interface PreparedInput {
  /** null when only the prepared picture is known */
  source: InputImage | null
  prepared: InputImage
  findings: ImageFinding[]
  maskSource: MaskSource | null
  /** "AI 检查", keyed to `prepared.id`. null = none was run. */
  review: ImageReview | null
  /** Original size of a file above 4096 px, whose source is stored reduced. */
  reducedFrom?: { width: number; height: number } | null
}

export type ImagePrepSource = File | Blob | InputImage

export interface OpenImagePrepOptions {
  provider?: Model3dProviderId
  /** Default `{ type: 'file', name }` for a File, else clipboard. */
  origin?: ImageOrigin
  view?: ViewSlot | null
  current?: PreparedInput | null
}

export type ImagePrepOutcome =
  | ({ action: 'use' } & PreparedInput)
  | { action: 'split'; source: InputImage }

export type PrepFixId = 'keep-largest' | 'remove-islands' | 'auto-levels' | 'harden-bottom-edge' | 'use-flood' | 'upscale' | 'split-sheet' | 'mirror'
