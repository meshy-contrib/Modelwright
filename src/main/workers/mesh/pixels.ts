// sharp returns 1 to 4 channels depending on the source (grey, grey + alpha, RGB, RGBA).

import sharp from 'sharp'

export interface RgbaImage {
  data: Uint8Array
  width: number
  height: number
}

export async function decodeRgba(image: Uint8Array, size?: { width: number; height: number }): Promise<RgbaImage> {
  let pipeline = sharp(image)
  if (size) pipeline = pipeline.resize(size.width, size.height, { fit: 'fill' })
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true })
  const pixels = info.width * info.height
  const channels = info.channels
  const out = new Uint8Array(pixels * 4)
  for (let i = 0; i < pixels; i++) {
    const s = i * channels
    const d = i * 4
    if (channels >= 3) {
      out[d] = data[s]!
      out[d + 1] = data[s + 1]!
      out[d + 2] = data[s + 2]!
      out[d + 3] = channels === 4 ? data[s + 3]! : 255
    } else {
      const grey = data[s]!
      out[d] = grey
      out[d + 1] = grey
      out[d + 2] = grey
      out[d + 3] = channels === 2 ? data[s + 1]! : 255
    }
  }
  return { data: out, width: info.width, height: info.height }
}

export async function encodePng(rgba: Uint8Array, width: number, height: number, dropAlpha = false): Promise<Uint8Array> {
  let pipeline = sharp(rgba, { raw: { width, height, channels: 4 } })
  if (dropAlpha) pipeline = pipeline.removeAlpha()
  const out = await pipeline.png().toBuffer()
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
}

export { fitWithinCap } from '@shared/mesh/textureFit'

/** Re-encodes as `format`, scaled to `size` when given. */
export async function resample(
  image: Uint8Array,
  size: { width: number; height: number } | null,
  format: 'png' | 'jpeg'
): Promise<Uint8Array> {
  let pipeline = sharp(image)
  if (size) pipeline = pipeline.resize(size.width, size.height, { fit: 'fill' })
  const out = format === 'png' ? await pipeline.png().toBuffer() : await pipeline.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
}

export async function hasTransparency(image: Uint8Array): Promise<boolean> {
  const stats = await sharp(image).stats()
  return !stats.isOpaque
}

/** Read by sharp, for formats glTF-Transform's header parser does not know. */
export async function imageSize(image: Uint8Array): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(image).metadata()
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null
  } catch {
    return null
  }
}
