import { PrepFailure } from './errors'
import { checkpoint, progress } from './job'
import { orientationTransform, webpExifOrientation } from './orientation'
import { alphaCoverage } from './pixels'
import { putImage } from './store'
import type { StoredImage } from './store'
import { DECODE } from './thresholds'

export type Sniffed = { ok: true; mime: string } | { ok: false; label: string }

function ascii(b: Uint8Array, at: number, text: string): boolean {
  if (at + text.length > b.length) return false
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false
  return true
}

function bytesAt(b: Uint8Array, at: number, values: readonly number[]): boolean {
  if (at + values.length > b.length) return false
  for (let i = 0; i < values.length; i++) if (b[at + i] !== values[i]) return false
  return true
}

const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']

function sniff(b: Uint8Array): Sniffed {
  if (bytesAt(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ok: true, mime: 'image/png' }
  if (bytesAt(b, 0, [0xff, 0xd8, 0xff])) return { ok: true, mime: 'image/jpeg' }
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return { ok: true, mime: 'image/gif' }
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return { ok: true, mime: 'image/webp' }
  if (ascii(b, 0, 'BM') && b.length >= 18 && [12, 40, 52, 56, 108, 124].includes(b[14]!) && b[15] === 0) return { ok: true, mime: 'image/bmp' }
  if (ascii(b, 4, 'ftyp')) {
    // ISO base media: major brand, then compatible brands up to the end of the box
    const size = Math.min(b.length, Math.max(16, ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0))
    const brands: string[] = []
    for (let at = 8; at + 4 <= size; at += 4) {
      if (at === 12) continue // minor version
      brands.push(String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!))
    }
    if (brands.includes('avif') || brands.includes('avis')) return { ok: true, mime: 'image/avif' }
    if (brands.some((x) => HEIF_BRANDS.includes(x))) return { ok: false, label: 'HEIC / HEIF' }
    return { ok: false, label: brands[0]?.trim() || 'ISO media' }
  }
  if (bytesAt(b, 0, [0x49, 0x49, 0x2a, 0x00]) || bytesAt(b, 0, [0x4d, 0x4d, 0x00, 0x2a])) return { ok: false, label: 'TIFF / RAW' }
  if (ascii(b, 0, '8BPS')) return { ok: false, label: 'PSD' }
  if (bytesAt(b, 0, [0xff, 0x0a]) || bytesAt(b, 0, [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20])) return { ok: false, label: 'JPEG XL' }
  if (bytesAt(b, 0, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20])) return { ok: false, label: 'JPEG 2000' }
  if (bytesAt(b, 0, [0x76, 0x2f, 0x31, 0x01])) return { ok: false, label: 'OpenEXR' }
  if (bytesAt(b, 0, [0x00, 0x00, 0x01, 0x00])) return { ok: false, label: 'ICO' }
  // text formats: skip BOM and whitespace, look for an XML / SVG opening
  let at = bytesAt(b, 0, [0xef, 0xbb, 0xbf]) ? 3 : 0
  while (at < b.length && at < 64 && (b[at] === 0x20 || b[at] === 0x0a || b[at] === 0x0d || b[at] === 0x09)) at++
  if (ascii(b, at, '<svg') || ascii(b, at, '<?xml')) return { ok: false, label: 'SVG' }
  return { ok: false, label: '' }
}

function unsupported(label: string, name: string | null): PrepFailure {
  const file = name ? `「${name}」` : '该文件'
  const fileEn = name ? `"${name}"` : 'This file'
  const fileJa = name ? `「${name}」` : 'このファイル'
  if (label === '') {
    return new PrepFailure('unsupported_format', {
      zh: `${file}不是可识别的图片，请使用 PNG、JPG、WebP、AVIF、BMP 或 GIF`,
      en: `${fileEn} is not a recognized image. Use PNG, JPG, WebP, AVIF, BMP or GIF`,
      ja: `${fileJa}は画像として認識できません。PNG、JPG、WebP、AVIF、BMP、GIF のいずれかを使ってください`
    })
  }
  return new PrepFailure('unsupported_format', {
    zh: `不支持 ${label} 格式，请先将${file}导出为 PNG 或 JPG`,
    en: `${label} images are not supported. Export ${name ? fileEn : 'the file'} as PNG or JPG first`,
    ja: `${label} 形式には対応していません。先に${fileJa}を PNG または JPG で書き出してください`
  })
}

export async function decodeImage(data: ArrayBuffer, name: string | null): Promise<StoredImage> {
  if (data.byteLength > DECODE.maxBytes) {
    const mb = (data.byteLength / 1048576).toFixed(1)
    throw new PrepFailure('too_large', {
      zh: `图片文件过大（${mb} MB），上限为 ${DECODE.maxBytes / 1048576} MB`,
      en: `The image file is too large (${mb} MB). The limit is ${DECODE.maxBytes / 1048576} MB`,
      ja: `画像ファイルが大きすぎます（${mb} MB）。上限は ${DECODE.maxBytes / 1048576} MB です`
    })
  }
  const kind = sniff(new Uint8Array(data, 0, Math.min(data.byteLength, 4096)))
  if (!kind.ok) throw unsupported(kind.label, name)
  progress('decode', 0)

  const failed = (detail: string): PrepFailure =>
    new PrepFailure(
      'decode_failed',
      {
        zh: `${name ? `「${name}」` : '图片'}无法解码，文件可能已损坏`,
        en: `${name ? `"${name}"` : 'The image'} could not be decoded. The file may be damaged`,
        ja: `${name ? `「${name}」` : '画像'}をデコードできません。ファイルが破損している可能性があります`
      },
      detail
    )

  // `from-image` ignores the EXIF orientation of WebP, those pixels are turned here
  const webpTurn = kind.mime === 'image/webp' ? webpExifOrientation(new Uint8Array(data)) : 1
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([data], { type: kind.mime }), { imageOrientation: webpTurn === 1 ? 'from-image' : 'none', colorSpaceConversion: 'default' })
  } catch (e) {
    throw failed(String(e))
  }
  try {
    await checkpoint()
    progress('decode', 0.5)
    let w = bitmap.width
    let h = bitmap.height
    if (w < 1 || h < 1) throw failed('empty bitmap')
    const long = Math.max(w, h)
    if (long > DECODE.maxSide) {
      const k = DECODE.maxSide / long
      w = Math.max(1, Math.round(w * k))
      h = Math.max(1, Math.round(h * k))
      const small = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
      bitmap.close()
      bitmap = small
    }
    const turned = orientationTransform(webpTurn, w, h)
    const canvas = new OffscreenCanvas(turned.width, turned.height)
    // CPU canvas, exact pixel values
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) throw failed('no 2d context')
    g.setTransform(...turned.matrix)
    g.drawImage(bitmap, 0, 0)
    w = turned.width
    h = turned.height
    const rgba = g.getImageData(0, 0, w, h).data
    canvas.width = 0
    canvas.height = 0
    const { hasAlpha } = alphaCoverage(rgba)
    return putImage({ width: w, height: h, rgba, hasAlpha, mime: kind.mime, bytes: data.byteLength })
  } catch (e) {
    if (e instanceof PrepFailure) throw e
    throw failed(String(e))
  } finally {
    bitmap.close()
  }
}
