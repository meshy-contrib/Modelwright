// 局部修色: types shared by src/main/core/textureEdit and src/renderer/src/viewer/paint.

import type { ImageEditBlock } from '../mesh/glbImagePatch'
import type { AssetVersion } from './asset'

/** Pixels. A 4K RGBA copy takes 64 MiB. */
export const TEXTURE_EDIT_MAX_SIDE = 4096

/** Texels one painting session loads at once, about 12 bytes of memory each. Holds six 2K pictures. */
export const TEXTURE_EDIT_SESSION_TEXELS = 28_000_000

export type TextureEditBlock = ImageEditBlock | 'unreadable' | 'too_large' | 'bit_depth' | 'orientation'

export interface TextureEditImage {
  index: number
  name: string | null
  width: number
  height: number
  block: TextureEditBlock
  materials: Array<{ index: number; name: string | null }>
}

export interface TextureEditOpened {
  sessionId: string
  images: TextureEditImage[]
}

/**
 * Changed texels of a picture. `runs` = pairs of (first texel, count), texel = y * width + x with row 0 on top.
 * `rgb` = three bytes per texel in the order of the runs.
 */
export interface TextureEditSaveRequest {
  sessionId: string
  /** Repeating a (session, revision) returns the version of the first save. */
  revision: number
  images: Array<{ index: number; runs: Uint32Array; rgb: Uint8Array }>
}

export interface TextureEditSaved {
  version: AssetVersion
  madeCurrent: boolean
  bytesBefore: number
  bytesAfter: number
}
