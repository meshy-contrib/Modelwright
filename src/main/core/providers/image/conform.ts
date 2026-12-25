import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { AppFailure, appError } from '@shared/common'
import type { ImageMime, ImageRefSpec, InputImage } from '@shared/domain/image'
import type { ResolvedImageRef } from './types'
import { extensionOf } from './shared/sniff'

const MAX_BYTE_ROUNDS = 6

function paddedSize(width: number, height: number, aspect: { min: number; max: number } | null): { width: number; height: number } {
  if (aspect === null || width <= 0 || height <= 0) return { width, height }
  const ratio = width / height
  if (ratio > aspect.max) return { width, height: Math.ceil(width / aspect.max) }
  if (ratio < aspect.min) return { width: Math.ceil(height * aspect.min), height }
  return { width, height }
}

/** Returns the original file when it already fits, else a copy at `<tempDir>/ref-<imageId>.<ext>`. */
export async function conformReference(
  image: InputImage,
  absPath: string,
  role: ResolvedImageRef['role'],
  spec: ImageRefSpec | null,
  tempDir: string
): Promise<ResolvedImageRef> {
  const original: ResolvedImageRef = {
    imageId: image.id,
    path: absPath,
    mime: image.mime,
    width: image.width,
    height: image.height,
    hasAlpha: image.hasAlpha,
    bytes: image.bytes,
    role
  }
  if (spec === null) return original

  // every model takes PNG
  const mime: ImageMime = spec.accept.includes(image.mime) ? image.mime : 'image/png'
  const padded = paddedSize(image.width, image.height, spec.aspect)
  const needsPad = padded.width !== image.width || padded.height !== image.height
  const overPixels = spec.maxPixels !== null && padded.width * padded.height > spec.maxPixels
  const overBytes = spec.maxBytes !== null && image.bytes > spec.maxBytes
  if (mime === image.mime && !needsPad && !overPixels && !overBytes) return original

  const keepAlpha = image.hasAlpha && mime !== 'image/jpeg'
  const background = keepAlpha ? { r: 255, g: 255, b: 255, alpha: 0 } : { r: 255, g: 255, b: 255, alpha: 1 }
  let scale = overPixels && spec.maxPixels !== null ? Math.sqrt(spec.maxPixels / (padded.width * padded.height)) : 1
  // sharp keeps a handle on files it opens by path, which blocks move and delete on Windows
  const source = await readFile(absPath)

  for (let round = 0; round < MAX_BYTE_ROUNDS; round++) {
    const width = Math.max(1, Math.floor(image.width * scale))
    const height = Math.max(1, Math.floor(image.height * scale))
    let pipeline = sharp(source, { failOn: 'none' }).rotate()
    if (scale < 1) pipeline = pipeline.resize(width, height, { fit: 'fill' })
    if (needsPad) {
      const target = paddedSize(width, height, spec.aspect)
      const padX = Math.max(0, target.width - width)
      const padY = Math.max(0, target.height - height)
      pipeline = pipeline.extend({
        left: Math.floor(padX / 2),
        right: Math.ceil(padX / 2),
        top: Math.floor(padY / 2),
        bottom: Math.ceil(padY / 2),
        background
      })
    }
    if (!keepAlpha) pipeline = pipeline.flatten({ background: '#ffffff' })
    if (mime === 'image/png') pipeline = pipeline.png({ compressionLevel: 9 })
    else if (mime === 'image/jpeg') pipeline = pipeline.jpeg({ quality: 92, mozjpeg: true })
    else pipeline = pipeline.webp({ quality: 92 })

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true })
    if (spec.maxBytes === null || data.byteLength <= spec.maxBytes) {
      const path = join(tempDir, `ref-${image.id}.${extensionOf(mime)}`)
      await writeFile(path, data)
      return { imageId: image.id, path, mime, width: info.width, height: info.height, hasAlpha: info.channels === 4, bytes: data.byteLength, role }
    }
    // encoded size falls roughly with the pixel count; aim a little under the cap
    scale *= Math.sqrt(spec.maxBytes / data.byteLength) * 0.92
  }

  throw new AppFailure(
    appError('validation', 'The reference image cannot be compressed to the size this model allows. Use a smaller image.', {
      messageZh: '参考图无法压缩到该模型允许的大小，请更换更小的参考图',
      messageJa: '参考画像を、このモデルの上限サイズまで圧縮できません。小さい画像に変更してください。'
    })
  )
}
