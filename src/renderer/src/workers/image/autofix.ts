import type { Rect } from '@shared/common'
import type { WorkerFix } from '../image.api'
import { alphaBBox } from './ops/cc'
import { paint, stripOutline } from './ops/outline'
import type { StoredImage, StoredMask } from './store'
import { OUTLINE, SUBJECT_ALPHA } from './thresholds'
import { hardenBottomEdit, removeIslandsEdit } from './tools'

/** Changes the image or the mask in place. Returns the changed part of the mask, null for the picture. */
export function applyAutofix(image: StoredImage, mask: StoredMask, fix: WorkerFix): Rect | null {
  switch (fix) {
    case 'remove-islands':
      return removeIslandsEdit(mask)
    case 'strip-outline': {
      const pairs = stripOutline(image.rgba, mask.alpha, image.width, image.height, SUBJECT_ALPHA, OUTLINE)
      paint(image.rgba, pairs)
      if (image.base) paint(image.base, pairs)
      image.rev++
      return null
    }
    case 'harden-bottom-edge': {
      const box = alphaBBox(mask.alpha, mask.width, mask.height, 12)
      return box && hardenBottomEdit(image, mask, box)
    }
  }
}
