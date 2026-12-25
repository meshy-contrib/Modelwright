// EXIF orientation of WebP files, which Chromium's createImageBitmap ignores.

const u16 = (b: Uint8Array, at: number, little: boolean): number => (little ? b[at]! | (b[at + 1]! << 8) : (b[at]! << 8) | b[at + 1]!)
const u32 = (b: Uint8Array, at: number, little: boolean): number =>
  (little ? (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) : ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!)) >>> 0

/** Tag 0x0112 of a TIFF-structured EXIF block, 1 when absent. */
function exifOrientation(b: Uint8Array): number {
  // some writers keep the JPEG prefix "Exif\0\0" in the WebP chunk
  let base = 0
  if (b.length >= 6 && b[0] === 0x45 && b[1] === 0x78 && b[2] === 0x69 && b[3] === 0x66 && b[4] === 0 && b[5] === 0) base = 6
  if (base + 8 > b.length) return 1
  const little = b[base] === 0x49 && b[base + 1] === 0x49
  const big = b[base] === 0x4d && b[base + 1] === 0x4d
  if ((!little && !big) || u16(b, base + 2, little) !== 42) return 1
  const ifd = base + u32(b, base + 4, little)
  if (ifd + 2 > b.length) return 1
  const count = u16(b, ifd, little)
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12
    if (entry + 12 > b.length) return 1
    if (u16(b, entry, little) !== 0x0112) continue
    const value = u16(b, entry + 8, little)
    return value >= 1 && value <= 8 ? value : 1
  }
  return 1
}

export function webpExifOrientation(bytes: Uint8Array): number {
  const ascii = (at: number, text: string): boolean => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))
  if (bytes.length < 12 || !ascii(0, 'RIFF') || !ascii(8, 'WEBP')) return 1
  let at = 12
  while (at + 8 <= bytes.length) {
    const size = u32(bytes, at + 4, true)
    if (ascii(at, 'EXIF')) return exifOrientation(bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + size)))
    at += 8 + size + (size & 1)
  }
  return 1
}

/** Upright size, and the canvas transform (a, b, c, d, e, f) to draw the stored picture with. */
export function orientationTransform(orientation: number, width: number, height: number): { width: number; height: number; matrix: [number, number, number, number, number, number] } {
  switch (orientation) {
    case 2:
      return { width, height, matrix: [-1, 0, 0, 1, width, 0] }
    case 3:
      return { width, height, matrix: [-1, 0, 0, -1, width, height] }
    case 4:
      return { width, height, matrix: [1, 0, 0, -1, 0, height] }
    case 5:
      return { width: height, height: width, matrix: [0, 1, 1, 0, 0, 0] }
    case 6:
      return { width: height, height: width, matrix: [0, 1, -1, 0, height, 0] }
    case 7:
      return { width: height, height: width, matrix: [0, -1, -1, 0, height, width] }
    case 8:
      return { width: height, height: width, matrix: [0, -1, 1, 0, 0, width] }
    default:
      return { width, height, matrix: [1, 0, 0, 1, 0, 0] }
  }
}
