// Type, pixel size and transparency of PNG / JPEG / WebP, read from the file header without decoding.

import type { ImageMime } from './domain/image'

export interface ImageHeader {
  mime: ImageMime
  /** Before EXIF orientation. */
  width: number
  height: number
  alpha: boolean
}

function u16be(b: Uint8Array, o: number): number {
  return ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0)
}
function u32be(b: Uint8Array, o: number): number {
  return (((b[o] ?? 0) << 24) | ((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0)) >>> 0
}
function u16le(b: Uint8Array, o: number): number {
  return (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8)
}
function u24le(b: Uint8Array, o: number): number {
  return (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16)
}
function ascii(b: Uint8Array, o: number, n: number): string {
  let s = ''
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i] ?? 0)
  return s
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function readPng(b: Uint8Array): ImageHeader | null {
  if (b.length < 33) return null
  for (let i = 0; i < 8; i++) if (b[i] !== PNG_SIGNATURE[i]) return null
  if (ascii(b, 12, 4) !== 'IHDR') return null
  const width = u32be(b, 16)
  const height = u32be(b, 20)
  const colourType = b[25] ?? 0
  let alpha = colourType === 4 || colourType === 6
  if (!alpha) {
    // palette, grey and RGB images carry transparency in a tRNS chunk before the first IDAT
    let offset = 8
    while (offset + 12 <= b.length) {
      const length = u32be(b, offset)
      const type = ascii(b, offset + 4, 4)
      if (type === 'tRNS') {
        alpha = true
        break
      }
      if (type === 'IDAT' || type === 'IEND') break
      offset += 12 + length
    }
  }
  return width > 0 && height > 0 ? { mime: 'image/png', width, height, alpha } : null
}

function readJpeg(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  let offset = 2
  while (offset + 4 <= b.length) {
    if (b[offset] !== 0xff) {
      offset++
      continue
    }
    const marker = b[offset + 1] ?? 0
    // fill bytes and markers without a length field
    if (marker === 0xff) {
      offset++
      continue
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return null // end of image / start of scan before any frame header
    const length = u16be(b, offset + 2)
    if (length < 2) return null
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 > b.length) return null
      const height = u16be(b, offset + 5)
      const width = u16be(b, offset + 7)
      return width > 0 && height > 0 ? { mime: 'image/jpeg', width, height, alpha: false } : null
    }
    offset += 2 + length
  }
  return null
}

function readWebp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null
  const chunk = ascii(b, 12, 4)
  if (chunk === 'VP8X') {
    const flags = b[20] ?? 0
    const width = u24le(b, 24) + 1
    const height = u24le(b, 27) + 1
    return { mime: 'image/webp', width, height, alpha: (flags & 0x10) !== 0 }
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null
    const bits = ((b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24)) >>> 0
    const width = (bits & 0x3fff) + 1
    const height = ((bits >>> 14) & 0x3fff) + 1
    return { mime: 'image/webp', width, height, alpha: ((bits >>> 28) & 1) === 1 }
  }
  if (chunk === 'VP8 ') {
    // key frame: 3-byte tag, start code 9d 01 2a, 14-bit width and height
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null
    const width = u16le(b, 26) & 0x3fff
    const height = u16le(b, 28) & 0x3fff
    return width > 0 && height > 0 ? { mime: 'image/webp', width, height, alpha: false } : null
  }
  return null
}

export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  return readPng(bytes) ?? readJpeg(bytes) ?? readWebp(bytes)
}

export function isWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP'
}

export function extensionForMime(mime: ImageMime): 'png' | 'jpg' | 'webp' {
  return mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp'
}
