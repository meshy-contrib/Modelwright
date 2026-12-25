import type { StoredImage } from './store'

const flatCache = new WeakMap<StoredImage, { rev: number; flat: Uint8ClampedArray }>()

/** RGBA flattened over white. Opaque images are returned without a copy. */
export function flattened(image: StoredImage): Uint8ClampedArray {
  if (!image.hasAlpha) return image.rgba
  const hit = flatCache.get(image)
  if (hit && hit.rev === image.rev) return hit.flat
  const src = image.rgba
  const flat = new Uint8ClampedArray(src.length)
  for (let p = 0; p < src.length; p += 4) {
    const a = src[p + 3]!
    if (a === 255) {
      flat[p] = src[p]!
      flat[p + 1] = src[p + 1]!
      flat[p + 2] = src[p + 2]!
    } else {
      const k = a / 255
      const white = 255 * (1 - k)
      flat[p] = src[p]! * k + white
      flat[p + 1] = src[p + 1]! * k + white
      flat[p + 2] = src[p + 2]! * k + white
    }
    flat[p + 3] = 255
  }
  flatCache.set(image, { rev: image.rev, flat })
  return flat
}

export function ownAlpha(image: StoredImage): Uint8Array {
  const n = image.width * image.height
  const alpha = new Uint8Array(n)
  if (!image.hasAlpha) {
    alpha.fill(255)
    return alpha
  }
  const src = image.rgba
  for (let i = 0, p = 3; i < n; i++, p += 4) alpha[i] = src[p]!
  return alpha
}

export function alphaCoverage(rgba: Uint8ClampedArray): { hasAlpha: boolean; transparentShare: number } {
  let soft = 0
  let clear = 0
  const n = rgba.length >> 2
  for (let p = 3; p < rgba.length; p += 4) {
    const a = rgba[p]!
    if (a < 255) {
      soft++
      if (a < 128) clear++
    }
  }
  return { hasAlpha: soft > 0, transparentShare: n > 0 ? clear / n : 0 }
}
