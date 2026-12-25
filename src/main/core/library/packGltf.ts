// Packs a .gltf (or a GLB with outside files) into one GLB. Extra scenes, LODs and colliders are kept.

import { readFile } from 'node:fs/promises'
import { SIDE_FILES_MAX_TOTAL_BYTES, inspectSideFiles, readSideFiles } from '../mesh/sideFiles'

const GLB_MAGIC = 0x46546c67
const CHUNK_JSON = 0x4e4f534a
const CHUNK_BIN = 0x004e4942

interface Json {
  buffers?: Array<{ byteLength: number; uri?: string; extensions?: Record<string, unknown> }>
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; extensions?: Record<string, unknown> }>
  images?: Array<{ uri?: string; bufferView?: number; mimeType?: string }>
  extensionsUsed?: string[]
  [key: string]: unknown
}

/** These extensions name a buffer by index. */
const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression']

const align = (n: number, to: number): number => Math.ceil(n / to) * to

function decodeDataUri(uri: string): Uint8Array | null {
  const comma = uri.indexOf(',')
  if (comma === -1) return null
  const head = uri.slice(5, comma)
  const payload = uri.slice(comma + 1)
  try {
    return /;base64$/i.test(head) ? new Uint8Array(Buffer.from(payload, 'base64')) : new Uint8Array(Buffer.from(decodeURIComponent(payload), 'latin1'))
  } catch {
    return null
  }
}

function pictureType(bytes: Uint8Array, name: string): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  if (bytes[0] === 0xab && bytes[1] === 0x4b && bytes[2] === 0x54 && bytes[3] === 0x58 && bytes[4] === 0x20 && bytes[5] === 0x32 && bytes[6] === 0x30) return 'image/ktx2'
  const lower = name.toLowerCase()
  if (lower.endsWith('.avif')) return 'image/avif'
  if (lower.endsWith('.dds')) return 'image/vnd-ms.dds'
  return null
}

function readContainer(bytes: Uint8Array): { json: Json; bin: Uint8Array | null; isGlb: boolean } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength >= 20 && view.getUint32(0, true) === GLB_MAGIC) {
    if (view.getUint32(4, true) !== 2) return null
    const total = Math.min(view.getUint32(8, true), bytes.byteLength)
    let at = 12
    let json: Json | null = null
    let bin: Uint8Array | null = null
    for (let chunk = 0; at + 8 <= total; chunk++) {
      const length = view.getUint32(at, true)
      const type = view.getUint32(at + 4, true)
      if (at + 8 + length > total) return null
      const data = bytes.subarray(at + 8, at + 8 + length)
      if (chunk === 0) {
        if (type !== CHUNK_JSON) return null
        try {
          json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) as Json
        } catch {
          return null
        }
      } else if (chunk === 1 && type === CHUNK_BIN) bin = data
      else return null
      at += 8 + align(length, 4)
    }
    return json === null || typeof json !== 'object' ? null : { json, bin, isGlb: true }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as Json
    return typeof json === 'object' && json !== null && !Array.isArray(json) ? { json, bin: null, isGlb: false } : null
  } catch {
    return null
  }
}

function glbOf(json: Json, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = align(text.byteLength, 4)
  const binLength = align(bin.byteLength, 4)
  const total = 12 + 8 + jsonLength + (binLength > 0 ? 8 + binLength : 0)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, GLB_MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, CHUNK_JSON, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  if (binLength > 0) {
    view.setUint32(20 + jsonLength, binLength, true)
    view.setUint32(24 + jsonLength, CHUNK_BIN, true)
    out.set(bin, 28 + jsonLength)
  }
  return out
}

const external = (uri: string | undefined): uri is string => typeof uri === 'string' && uri.length > 0

/** null when there is nothing to pack or something cannot be carried over. */
export async function packSelfContained(file: string): Promise<Uint8Array | null> {
  const container = readContainer(new Uint8Array(await readFile(file)))
  if (container === null) return null
  const { json } = container
  const buffers = json.buffers ?? []
  const images = json.images ?? []
  const glbBuffer = container.bin !== null && buffers[0] !== undefined && !external(buffers[0].uri)
  const outsideBuffers = buffers.some((b) => external(b.uri))
  const outsideImages = images.some((i) => external(i.uri) && i.bufferView === undefined)
  if (!outsideBuffers && !outsideImages) return container.isGlb ? null : glbOf(json, new Uint8Array(0))

  const report = await inspectSideFiles(json, file)
  if (report.missing.length > 0 || report.outside.length > 0 || report.remote.length > 0 || report.tooMuch !== null) return null
  const resources = await readSideFiles(report)
  const bytesOf = (uri: string): Uint8Array | null => (/^data:/i.test(uri) ? decodeDataUri(uri) : (resources[uri] ?? null))
  // a file named by several entries is placed several times
  let taken = 0
  const withinBudget = (bytes: Uint8Array): boolean => (taken += bytes.byteLength) <= SIDE_FILES_MAX_TOTAL_BYTES

  // meshopt fallback buffers hold no data and stay separate
  const merged: Array<{ index: number; bytes: Uint8Array }> = []
  const kept: number[] = []
  for (const [index, buffer] of buffers.entries()) {
    if (external(buffer.uri)) {
      const bytes = bytesOf(buffer.uri)
      if (bytes === null || bytes.byteLength < buffer.byteLength) return null
      const part = bytes.subarray(0, buffer.byteLength)
      if (!withinBudget(part)) return null
      merged.push({ index, bytes: part })
    } else if (index === 0 && glbBuffer) merged.push({ index, bytes: container.bin!.subarray(0, buffer.byteLength) })
    else kept.push(index)
  }
  // buffer 0 = binary chunk, buffers without data follow
  const binBuffer = merged.length > 0 || outsideImages
  const renumbered = new Map<number, number>()
  merged.forEach(({ index }) => renumbered.set(index, 0))
  kept.forEach((index, k) => renumbered.set(index, (binBuffer ? 1 : 0) + k))
  const moved = [...renumbered].some(([from, to]) => from !== to)
  const unknownExtensions = (json.extensionsUsed ?? []).some((name) => !MESHOPT.includes(name) && !KNOWN_NO_BUFFER_INDEX.has(name))
  if (moved && unknownExtensions) return null

  const parts: Uint8Array[] = []
  let length = 0
  const append = (bytes: Uint8Array, alignment: number): number => {
    const at = align(length, alignment)
    if (at > length) parts.push(new Uint8Array(at - length))
    parts.push(bytes)
    length = at + bytes.byteLength
    return at
  }
  const base = new Map<number, number>()
  for (const { index, bytes } of merged) base.set(index, append(bytes, 16))

  for (const view of json.bufferViews ?? []) {
    const offset = base.get(view.buffer)
    if (offset !== undefined) view.byteOffset = (view.byteOffset ?? 0) + offset
    view.buffer = renumbered.get(view.buffer) ?? view.buffer
    for (const name of MESHOPT) {
      const meshopt = view.extensions?.[name] as { buffer?: number; byteOffset?: number } | undefined
      if (meshopt === undefined || typeof meshopt.buffer !== 'number') continue
      const shift = base.get(meshopt.buffer)
      if (shift !== undefined) meshopt.byteOffset = (meshopt.byteOffset ?? 0) + shift
      meshopt.buffer = renumbered.get(meshopt.buffer) ?? meshopt.buffer
    }
  }

  const views = (json.bufferViews ??= [])
  for (const image of images) {
    if (!external(image.uri) || image.bufferView !== undefined) continue
    const bytes = bytesOf(image.uri)
    if (bytes === null || !withinBudget(bytes)) return null
    const type = image.mimeType ?? pictureType(bytes, image.uri.split(/[?#]/)[0] ?? '')
    if (type === null) return null
    const at = append(bytes, 4)
    views.push({ buffer: 0, byteOffset: at, byteLength: bytes.byteLength })
    image.bufferView = views.length - 1
    image.mimeType = type
    delete image.uri
  }

  const bin = new Uint8Array(align(length, 4))
  let at = 0
  for (const part of parts) {
    bin.set(part, at)
    at += part.byteLength
  }
  const first = merged.length > 0 ? { ...buffers[merged[0]!.index]!, byteLength: bin.byteLength } : { byteLength: bin.byteLength }
  delete (first as { uri?: string }).uri
  const others = kept.map((index) => buffers[index]!)
  json.buffers = binBuffer ? [first, ...others] : others
  if (json.buffers.length === 0) delete json.buffers
  return glbOf(json, binBuffer ? bin : new Uint8Array(0))
}

const KNOWN_NO_BUFFER_INDEX: ReadonlySet<string> = new Set([
  'KHR_draco_mesh_compression',
  'KHR_mesh_quantization',
  'KHR_texture_transform',
  'KHR_texture_basisu',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'MSFT_texture_dds',
  'MSFT_lod',
  'EXT_mesh_gpu_instancing',
  'KHR_lights_punctual',
  'KHR_xmp_json_ld',
  'KHR_animation_pointer',
  'KHR_materials_anisotropy',
  'KHR_materials_clearcoat',
  'KHR_materials_diffuse_transmission',
  'KHR_materials_dispersion',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_iridescence',
  'KHR_materials_pbrSpecularGlossiness',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_unlit',
  'KHR_materials_variants',
  'KHR_materials_volume',
  'EXT_materials_bump',
  'KHR_node_visibility'
])
