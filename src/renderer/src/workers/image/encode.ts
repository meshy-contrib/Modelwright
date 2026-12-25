// PNG goes through fast-png: a canvas is premultiplied and loses colour under low alpha. Opaque pictures are written as
// RGB, since some image-to-3D services skip background removal when there is an alpha channel.

import { encode as encodePngFile } from 'fast-png'
import { PrepFailure } from './errors'
import { checkpoint, progress } from './job'
import type { StoredImage } from './store'
import { ENCODE } from './thresholds'

export interface Encoded {
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  side: number
}

export interface EncodeBudget {
  png: boolean
  jpeg: boolean
  prefer: 'png' | 'jpeg'
  maxBytes: number
  maxBase64Bytes: number | null
}

export function base64Length(n: number): number {
  return 4 * Math.ceil(n / 3)
}

function fitsBudget(bytes: number, budget: EncodeBudget): boolean {
  return bytes <= budget.maxBytes && (budget.maxBase64Bytes === null || base64Length(bytes) <= budget.maxBase64Bytes)
}

/** fast-png returns a view into a larger work buffer. */
function tight(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
}

function encodePng(rgba: Uint8ClampedArray, width: number, height: number, alpha: boolean): Uint8Array {
  if (alpha) return tight(encodePngFile({ width, height, data: rgba, channels: 4, depth: 8 }))
  const n = width * height
  const rgb = new Uint8Array(n * 3)
  for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) {
    rgb[q] = rgba[p]!
    rgb[q + 1] = rgba[p + 1]!
    rgb[q + 2] = rgba[p + 2]!
  }
  return tight(encodePngFile({ width, height, data: rgb, channels: 3, depth: 8 }))
}

function jpegCanvas(rgba: Uint8ClampedArray, width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!g) throw new PrepFailure('internal', { zh: '图片处理失败', en: 'Image processing failed', ja: '画像を処理できませんでした' }, 'no 2d context')
  const data = new ImageData(width, height)
  data.data.set(rgba)
  g.putImageData(data, 0, 0)
  return canvas
}

async function canvasJpeg(canvas: OffscreenCanvas, quality: number): Promise<Uint8Array> {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
  return new Uint8Array(await blob.arrayBuffer())
}

async function encodeJpeg(rgba: Uint8ClampedArray, width: number, height: number, quality: number): Promise<Uint8Array> {
  const canvas = jpegCanvas(rgba, width, height)
  try {
    return await canvasJpeg(canvas, quality)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

function megabytes(n: number): string {
  return (n / 1048576).toFixed(n < 1048576 ? 2 : 1)
}

/** PNG, JPEG at falling quality when opaque, then again at 0.8 × the side. `render` returns straight RGBA. */
export async function encodeWithin(
  render: (side: number) => Uint8ClampedArray,
  side: number,
  transparent: boolean,
  budget: EncodeBudget,
  floorSide: number,
  from: number,
  to: number
): Promise<Encoded> {
  const canPng = budget.png
  const canJpeg = budget.jpeg && !transparent
  if (!canPng && !canJpeg) {
    throw new PrepFailure(
      'encode_failed',
      transparent
        ? { zh: '所选生成服务不接受 PNG，无法输出透明背景，请改用纯色背景', en: 'The provider does not accept PNG, so the background cannot be transparent. Choose a solid background', ja: '選択した生成サービスは PNG を受け付けないため、透明背景は使えません。単色の背景を選んでください' }
        : { zh: '所选生成服务不接受 PNG 或 JPG', en: 'The provider accepts neither PNG nor JPG', ja: '選択した生成サービスは PNG も JPG も受け付けません' }
    )
  }
  const order: Array<'png' | 'jpeg'> = budget.prefer === 'jpeg' && canJpeg ? ['jpeg', 'png'] : ['png', 'jpeg']
  let smallest = Infinity
  let current = side
  let pixels: Uint8ClampedArray | null = null
  for (let round = 0; ; round++) {
    progress('encode', Math.min(to, from + (to - from) * (1 - Math.pow(0.6, round))))
    pixels = pixels ?? render(current)
    for (const format of order) {
      if (format === 'png' && canPng) {
        const bytes = encodePng(pixels, current, current, transparent)
        smallest = Math.min(smallest, bytes.byteLength)
        if (fitsBudget(bytes.byteLength, budget)) return { bytes, mime: 'image/png', side: current }
        await checkpoint()
      } else if (format === 'jpeg' && canJpeg) {
        const canvas = jpegCanvas(pixels, current, current)
        try {
          for (const quality of ENCODE.jpegQualities) {
            const bytes = await canvasJpeg(canvas, quality)
            smallest = Math.min(smallest, bytes.byteLength)
            if (fitsBudget(bytes.byteLength, budget)) return { bytes, mime: 'image/jpeg', side: current }
            await checkpoint()
          }
        } finally {
          canvas.width = 0
          canvas.height = 0
        }
      }
    }
    const next = Math.round(current * ENCODE.downscale)
    if (next < floorSide || next === current) {
      const limit = budget.maxBase64Bytes !== null ? Math.min(budget.maxBytes, Math.floor((budget.maxBase64Bytes * 3) / 4)) : budget.maxBytes
      throw new PrepFailure(
        'encode_failed',
        {
          zh: `无法将图片压缩到生成服务的大小上限（${megabytes(limit)} MB）以内`,
          en: `Could not compress the image below the provider’s size limit (${megabytes(limit)} MB)`,
          ja: `画像を生成サービスのサイズ上限（${megabytes(limit)} MB）以下に圧縮できませんでした`
        },
        `smallest attempt ${smallest} bytes at ${current}px, floor ${floorSide}px`
      )
    }
    current = next
    pixels = null
  }
}

export async function encodeSourceImage(image: StoredImage): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }> {
  progress('encode', 0)
  if (image.hasAlpha) return { bytes: encodePng(image.rgba, image.width, image.height, true), mime: 'image/png' }
  return { bytes: await encodeJpeg(image.rgba, image.width, image.height, ENCODE.sourceJpegQuality), mime: 'image/jpeg' }
}
