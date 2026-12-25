// Carries the colour description of a picture (ICC profile, sRGB, gamma, chromaticity, CICP) over to its repaint.

import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const COLOUR_CHUNKS: ReadonlySet<string> = new Set(['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI'])

interface PngChunk {
  type: string
  bytes: Uint8Array
}

function chunksOf(png: Uint8Array): PngChunk[] | null {
  if (png.byteLength < 8 || PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) return null
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const out: PngChunk[] = []
  let at = 8
  while (at + 12 <= png.byteLength) {
    const length = view.getUint32(at)
    const end = at + 12 + length
    if (end > png.byteLength) return null
    const type = String.fromCharCode(png[at + 4]!, png[at + 5]!, png[at + 6]!, png[at + 7]!)
    out.push({ type, bytes: png.subarray(at, end) })
    at = end
    if (type === 'IEND') break
  }
  return out.length > 0 && out[0]!.type === 'IHDR' ? out : null
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.byteLength)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)))
  return out
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

/** A PNG's own colour chunks, or the ICC profile of a JPEG / WebP as `iCCP`. Empty = plain sRGB. */
export async function colourChunksOf(original: Uint8Array): Promise<Uint8Array[]> {
  const chunks = chunksOf(original)
  if (chunks !== null) return chunks.filter((c) => COLOUR_CHUNKS.has(c.type)).map((c) => c.bytes)
  let icc: Buffer | undefined
  try {
    icc = (await sharp(original, { failOn: 'none' }).metadata()).icc
  } catch {
    return []
  }
  if (icc === undefined || icc.byteLength === 0) return []
  // iCCP: profile name, NUL, compression method 0 (zlib), compressed profile
  return [chunk('iCCP', concat([new TextEncoder().encode('ICC Profile'), Uint8Array.from([0, 0]), deflateSync(icc)]))]
}

export function withColourChunks(png: Uint8Array, colour: readonly Uint8Array[]): Uint8Array {
  const chunks = chunksOf(png)
  if (chunks === null) throw new Error('withColourChunks: not a PNG')
  const kept = chunks.filter((c) => !COLOUR_CHUNKS.has(c.type))
  if (colour.length === 0 && kept.length === chunks.length) return png
  return concat([PNG_SIGNATURE, kept[0]!.bytes, ...colour, ...kept.slice(1).map((c) => c.bytes)])
}
