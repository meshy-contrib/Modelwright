// Matting methods:
//   auto     the picture's own alpha if it is a cut-out, else flood on a one-colour border, else u2netp
//   flood    removes the background from the border inwards
//   u2netp   the model
//   none     the picture's own alpha
// Flood keeps enclosed background, such as the gap between a figure's legs.

import type { ImagePrepOptions } from '@shared/domain/image'
import { invalidArgument } from './errors'
import { checkpoint, progress } from './job'
import { cleanupMask, refineAlpha, upscaleMask } from './matting/refine'
import { predictMask } from './matting/u2net'
import { alphaBBox } from './ops/cc'
import { luma } from './ops/color'
import { borderStats, floodBorder, floodResult, softShare } from './ops/flood'
import { alphaCoverage, flattened, ownAlpha } from './pixels'
import { putMask } from './store'
import type { StoredImage, StoredMask } from './store'
import { FLOOD, MATTING, REFINE, SHADOW, SUBJECT_ALPHA } from './thresholds'

type MattingOptions = ImagePrepOptions['matting']

const METHODS: ReadonlyArray<MattingOptions['method']> = ['auto', 'flood', 'u2netp', 'none']

function limitToOwnAlpha(image: StoredImage, alpha: Uint8Array): void {
  if (!image.hasAlpha) return
  const src = image.rgba
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) {
    const own = src[p]!
    if (own < 255) alpha[i] = Math.round((alpha[i]! * own) / 255)
  }
}

function fromOwnAlpha(image: StoredImage): StoredMask {
  return putMask({ image, alpha: ownAlpha(image), source: 'input-alpha', refined: true, flood: null, rawUncertainty: null, noSubject: false })
}

// A flood keeps grey cast shadows under the feet. Clears low-chroma grey in the bottom band where the model also sees
// background.
async function dropCastShadow(flat: Uint8ClampedArray, W: number, H: number, alpha: Uint8Array, bg: [number, number, number], from: number, to: number): Promise<void> {
  const box = alphaBBox(alpha, W, H, SUBJECT_ALPHA)
  if (!box) return
  const bgLuma = luma(bg[0], bg[1], bg[2])
  const greyAt = (i: number): boolean => {
    const r = flat[i * 4]!
    const g = flat[i * 4 + 1]!
    const b = flat[i * 4 + 2]!
    if (Math.max(r, g, b) - Math.min(r, g, b) > SHADOW.chroma) return false
    const l = luma(r, g, b)
    return l >= SHADOW.minLuma * bgLuma && l <= SHADOW.maxLuma * bgLuma
  }
  const top = box.y + Math.floor(box.h * (1 - SHADOW.band))
  let band = 0
  let grey = 0
  for (let y = top; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = y * W + x
      if (alpha[i]! <= SUBJECT_ALPHA) continue
      band++
      if (greyAt(i)) grey++
    }
  }
  if (band === 0 || grey / band < SHADOW.minShare) return
  const model = await predictMask(flat, W, H, from, to)
  let removed = false
  for (let y = top; y < box.y + box.h; y++) {
    const my = Math.min(model.h - 1, Math.floor((y * model.h) / H))
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = y * W + x
      if (alpha[i]! <= SUBJECT_ALPHA || !greyAt(i)) continue
      const mx = Math.min(model.w - 1, Math.floor((x * model.w) / W))
      if (model.mask[my * model.w + mx]! < SHADOW.modelBackground) {
        alpha[i] = 0
        removed = true
      }
    }
  }
  if (removed) cleanupMask(alpha, W, H, REFINE.minIslandFrac, 0)
}

export async function makeMask(image: StoredImage, opt: MattingOptions, from: number, to: number): Promise<StoredMask> {
  if (!METHODS.includes(opt.method)) throw invalidArgument(`matting.method: ${String(opt.method)}`)
  const W = image.width
  const H = image.height
  const at = (t: number): number => from + (to - from) * t

  if (opt.method === 'none') return fromOwnAlpha(image)
  if (opt.method === 'auto' && image.hasAlpha && alphaCoverage(image.rgba).transparentShare >= MATTING.inputAlphaMinTransparent) return fromOwnAlpha(image)

  const flat = flattened(image)
  if (opt.method === 'auto' || opt.method === 'flood') {
    progress('flood', at(0))
    const stats = borderStats(flat, W, H)
    if (opt.method === 'flood' || stats.plain) {
      const state = floodBorder(flat, W, H, stats)
      let removed = 0
      for (let i = 0; i < state.region.length; i++) removed += state.region[i]!
      const kept = 1 - removed / state.region.length
      // plausible flood: removed something but not everything, and left a hard edge all around
      const sound = kept >= FLOOD.minForeground && kept <= FLOOD.maxForeground && softShare(flat, state) <= FLOOD.softShareMax
      if (opt.method === 'flood' || sound) {
        await checkpoint()
        const result = floodResult(state)
        // flood edges are exact, only drop specks (dust, JPEG ringing)
        if (opt.refine) cleanupMask(result.alpha, W, H, REFINE.minIslandFrac, 0)
        if (opt.method === 'auto' && opt.refine) await dropCastShadow(flat, W, H, result.alpha, stats.colour, at(0.5), at(0.95))
        limitToOwnAlpha(image, result.alpha)
        progress('flood', at(1))
        return putMask({
          image,
          alpha: result.alpha,
          source: 'flood',
          refined: true,
          flood: { background: result.background, mixed: result.mixed },
          rawUncertainty: null,
          noSubject: false
        })
      }
    }
  }

  const model = await predictMask(flat, W, H, at(0.05), at(0.7))
  progress('refine', at(0.7))
  const alpha = upscaleMask(model.mask, model.w, model.h, flat, W, H, opt.refine)
  await checkpoint()
  if (opt.refine) cleanupMask(alpha, W, H, REFINE.minIslandFrac, REFINE.maxHoleFrac)
  limitToOwnAlpha(image, alpha)
  progress('refine', at(1))
  return putMask({ image, alpha, source: 'u2netp', refined: opt.refine, flood: null, rawUncertainty: model.uncertainty, noSubject: model.noSubject })
}

export function alphaForRender(image: StoredImage, mask: StoredMask, refine: boolean): Uint8Array {
  if (!refine || mask.refined || mask.manualEdits || mask.source !== 'u2netp') return mask.alpha
  const refined = refineAlpha(mask.alpha, flattened(image), image.width, image.height)
  cleanupMask(refined, image.width, image.height, REFINE.minIslandFrac, REFINE.maxHoleFrac)
  limitToOwnAlpha(image, refined)
  return refined
}
