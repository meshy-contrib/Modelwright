import { VIEW_SLOTS } from '@shared/domain/image'
import type { ViewSlot } from '@shared/domain/image'
import type { ImagePrepApi } from '../image.api'
import { applyAutofix } from './autofix'
import { decodeImage } from './decode'
import { encodeSourceImage } from './encode'
import { checkpoint, progress } from './job'
import { makeMask } from './matte'
import { initMatting } from './matting/session'
import { measureImage } from './metrics'
import { NO_OVERRIDES, prepareImage } from './prepare'
import { renderCutout, toBitmap } from './render'
import type { Cutout } from './render'
import { assignViews, classifyViews, splitSheetMask } from './sheet'
import { checkPartSheet } from './partsChecks'
import { getImage, getMask, getMaskOf, releaseHandle, toWorkerImage, toWorkerMask, undoLast } from './store'
import type { StoredImage, StoredMask } from './store'
import { applyAdjustment, autoLevels, brushStroke, cropToNew, flipHorizontal, keepComponentEdit, morphEdit, wandEdit } from './tools'
import { checkViewSet, prepareViewSet } from './views'

function cutoutOf(image: StoredImage, mask: StoredMask | null): Cutout {
  return { image, alpha: mask ? mask.alpha : null, flood: mask ? mask.flood : null, estimated: mask?.source === 'u2netp' }
}

type ViewRefs = Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>>

export const api: ImagePrepApi = {
  init: (cfg) => initMatting(cfg),

  // input
  async decode(data, name) {
    return toWorkerImage(await decodeImage(data, name))
  },
  async encodeSource(imageId) {
    const image = getImage(imageId)
    const file = await encodeSourceImage(image)
    return { bytes: file.bytes, mime: file.mime, width: image.width, height: image.height, hasAlpha: image.hasAlpha }
  },
  async release(id) {
    releaseHandle(id)
  },

  // matting
  async removeBackground(imageId, opt) {
    return toWorkerMask(await makeMask(getImage(imageId), opt, 0, 1))
  },

  // manual edits
  async brush(maskId, stroke) {
    const mask = getMask(maskId)
    return brushStroke(getImage(mask.imageId), mask, stroke)
  },
  async wand(maskId, seed, opt) {
    const mask = getMask(maskId)
    return wandEdit(getImage(mask.imageId), mask, seed, opt)
  },
  async keepComponentAt(maskId, at) {
    return keepComponentEdit(getMask(maskId), at)
  },
  async morph(maskId, op, px) {
    const mask = getMask(maskId)
    return morphEdit(getImage(mask.imageId), mask, op, px)
  },
  async undo(maskId) {
    return undoLast(getMask(maskId))
  },
  async adjust(imageId, a) {
    applyAdjustment(getImage(imageId), a)
  },
  async autoLevels(imageId, maskId) {
    const image = getImage(imageId)
    const levels = autoLevels(image, maskId === null ? null : getMaskOf(image, maskId).alpha)
    applyAdjustment(image, levels)
    return levels
  },
  async flipHorizontal(imageId) {
    flipHorizontal(getImage(imageId))
  },

  // measuring and output
  async measure(imageId, maskId, limits) {
    const image = getImage(imageId)
    const mask = maskId === null ? null : getMaskOf(image, maskId)
    progress('measure', 0)
    return measureImage(image, mask ? { alpha: mask.alpha, source: mask.source, rawUncertainty: mask.rawUncertainty, noSubject: mask.noSubject } : null, limits).findings
  },
  async applyAutofix(imageId, maskId, fix) {
    const image = getImage(imageId)
    return applyAutofix(image, getMaskOf(image, maskId), fix)
  },
  async prepare(imageId, maskId, options, limits) {
    const image = getImage(imageId)
    if (maskId !== null) return prepareImage(image, getMaskOf(image, maskId), options, limits, NO_OVERRIDES, null, 0, 1)
    const mask = await makeMask(image, options.matting, 0, 0.45)
    try {
      await checkpoint()
      return await prepareImage(image, mask, options, limits, NO_OVERRIDES, null, 0.45, 1)
    } finally {
      releaseHandle(mask.id)
    }
  },

  // multi-view
  async splitSheet(imageId, maskId) {
    const image = getImage(imageId)
    const mask = getMaskOf(image, maskId)
    const split = splitSheetMask(mask.alpha, mask.width, mask.height)
    if (split.parts.length < 2) return { ...split, slots: split.parts.map(() => null), assigned: false }
    const assignment = assignViews(classifyViews(image.rgba, mask.alpha, mask.width, split.parts))
    return { ...split, slots: assignment.slots, assigned: assignment.confident }
  },
  async checkPartSheet(imageId, maskId, options) {
    const image = getImage(imageId)
    const mask = getMaskOf(image, maskId)
    return checkPartSheet(image.rgba, mask.alpha, mask.width, mask.height, options)
  },
  async cropToNew(imageId, maskId, rect, erase = []) {
    const image = getImage(imageId)
    const made = cropToNew(image, getMaskOf(image, maskId), rect, erase)
    return { imageId: made.image.id, maskId: made.mask.id }
  },
  async checkViews(views, scaleMode, limits) {
    return checkViewSet(
      VIEW_SLOTS.flatMap((slot) => {
        const ref = (views as ViewRefs)[slot]
        if (!ref) return []
        const image = getImage(ref.imageId)
        return [{ slot, image, mask: ref.maskId === null ? null : getMaskOf(image, ref.maskId) }]
      }),
      scaleMode,
      limits
    )
  },
  async prepareViews(views, options, limits) {
    const temporary: string[] = []
    try {
      const list: Array<{ slot: ViewSlot; image: StoredImage; mask: StoredMask }> = []
      for (const slot of VIEW_SLOTS) {
        const ref = (views as ViewRefs)[slot]
        if (!ref) continue
        const image = getImage(ref.imageId)
        let mask: StoredMask
        if (ref.maskId !== null) mask = getMaskOf(image, ref.maskId)
        else {
          mask = await makeMask(image, options.matting, 0, 0)
          temporary.push(mask.id)
          await checkpoint()
        }
        list.push({ slot, image, mask })
      }
      return await prepareViewSet(list, options, limits)
    } finally {
      for (const id of temporary) releaseHandle(id)
    }
  },

  async previewRegion(imageId, maskId, region, width, height, decontaminate) {
    const image = getImage(imageId)
    const mask = maskId === null ? null : getMaskOf(image, maskId)
    return toBitmap(renderCutout(cutoutOf(image, mask), region, width, height, 'transparent', decontaminate), width, height)
  }
}
