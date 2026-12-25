// Replaces one embedded picture of a GLB (局部修色). JSON offsets are adjusted, all other bytes are copied as they are.
//
//   splice   swap the bytes and move what lies behind. Needs extensions known to keep no byte offsets.
//   inplace  the new picture fits into the old one's range, the rest is zeroed.
//   append   the new picture goes to the end of the buffer under a new bufferView.

const GLB_MAGIC = 0x46546c67
const CHUNK_JSON = 0x4e4f534a
const CHUNK_BIN = 0x004e4942

type GlbPatchProblem =
  | 'not_glb'
  | 'extra_chunk'
  | 'unknown_required_extension'
  | 'no_image'
  | 'external_image'
  | 'bad_reference'

export class GlbPatchError extends Error {
  constructor(
    readonly problem: GlbPatchProblem,
    message: string
  ) {
    super(message)
    this.name = 'GlbPatchError'
  }
}

interface GltfJson {
  buffers?: Array<{ byteLength: number; uri?: string }>
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; extensions?: Record<string, unknown> }>
  images?: Array<{ bufferView?: number; mimeType?: string; uri?: string; name?: string }>
  textures?: Array<{ source?: number; sampler?: number; extensions?: Record<string, unknown> }>
  samplers?: Array<{ wrapS?: number; wrapT?: number }>
  materials?: Array<Record<string, unknown>>
  extensionsUsed?: string[]
  extensionsRequired?: string[]
}

export interface ParsedGlb {
  json: GltfJson
  bin: Uint8Array | null
}

/** Extensions without byte offsets, apart from bufferView indices and the meshopt field handled below. */
const OFFSET_SAFE = new Set([
  'EXT_meshopt_compression',
  'EXT_mesh_gpu_instancing',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'MSFT_texture_dds',
  'KHR_draco_mesh_compression',
  'KHR_mesh_quantization',
  'KHR_texture_transform',
  'KHR_texture_basisu',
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
  'KHR_materials_volume'
])
const offsetSafe = (name: string): boolean => OFFSET_SAFE.has(name)

export function assertGlbImagePatchSupported(parsed: ParsedGlb): void {
  const unknownRequired = (parsed.json.extensionsRequired ?? []).filter((name) => !offsetSafe(name))
  if (unknownRequired.length > 0) throw new GlbPatchError('unknown_required_extension', `The GLB requires an extension this tool does not know: ${unknownRequired.join(', ')}`)
}

const pad4 = (n: number): number => (n + 3) & ~3

export function parseGlb(bytes: Uint8Array): ParsedGlb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) throw new GlbPatchError('not_glb', 'Not a GLB 2 file')
  const total = view.getUint32(8, true)
  if (total > bytes.byteLength) throw new GlbPatchError('not_glb', 'The GLB is shorter than its header says')
  let offset = 12
  let json: GltfJson | null = null
  let bin: Uint8Array | null = null
  let index = 0
  while (offset + 8 <= total) {
    const length = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + length > total) throw new GlbPatchError('not_glb', 'A GLB chunk runs past the end of the file')
    if (index === 0) {
      if (type !== CHUNK_JSON) throw new GlbPatchError('not_glb', 'The first GLB chunk is not JSON')
      try {
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + length))) as GltfJson
      } catch {
        throw new GlbPatchError('not_glb', 'The GLB JSON chunk cannot be read')
      }
    } else if (index === 1 && type === CHUNK_BIN) bin = bytes.subarray(start, start + length)
    else throw new GlbPatchError('extra_chunk', 'The GLB has a chunk this tool does not know')
    offset = start + pad4(length)
    index++
  }
  if (json === null || typeof json !== 'object') throw new GlbPatchError('not_glb', 'The GLB has no JSON chunk')
  return { json, bin }
}

type EmbeddedImageKind = 'png' | 'jpeg' | 'webp' | 'other'

/** By magic bytes, the declared mimeType can be wrong. */
function sniffImage(bytes: Uint8Array): EmbeddedImageKind {
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  // RIFF <size> WEBP
  if (bytes.byteLength >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'webp'
  return 'other'
}

/** In the order three's GLTFLoader tries them. Textures without any show their core `source`. */
const SHOWN_SOURCE_EXTENSIONS = ['KHR_texture_basisu', 'EXT_texture_webp', 'EXT_texture_avif'] as const
/** Not shown by the viewer, other readers may use them. */
const OTHER_SOURCE_EXTENSIONS = ['MSFT_texture_dds'] as const
const SOURCE_EXTENSIONS: readonly string[] = [...SHOWN_SOURCE_EXTENSIONS, ...OTHER_SOURCE_EXTENSIONS]

export interface GltfTextureLike {
  source?: number
  extensions?: Record<string, unknown>
}

const extensionSource = (texture: GltfTextureLike, name: string): number | undefined => {
  const extension = texture.extensions?.[name]
  const source = extension !== null && typeof extension === 'object' ? (extension as { source?: unknown }).source : undefined
  return typeof source === 'number' ? source : undefined
}

export function shownImageOf(texture: GltfTextureLike | undefined): number | undefined {
  if (texture === undefined) return undefined
  for (const name of SHOWN_SOURCE_EXTENSIONS) {
    const source = extensionSource(texture, name)
    if (source !== undefined) return source
  }
  return typeof texture.source === 'number' ? texture.source : undefined
}

function imagesOfTexture(texture: GltfTextureLike): number[] {
  const out: number[] = []
  if (typeof texture.source === 'number') out.push(texture.source)
  for (const name of SOURCE_EXTENSIONS) {
    const source = extensionSource(texture, name)
    if (source !== undefined) out.push(source)
  }
  for (const extension of Object.values(texture.extensions ?? {})) {
    const source = extension !== null && typeof extension === 'object' ? (extension as { source?: unknown }).source : undefined
    if (typeof source === 'number' && !out.includes(source)) out.push(source)
  }
  return out
}

interface GlbTextureUse {
  material: number
  slot: string
  texture: number
  texCoord: number
  transformed: boolean
}

interface GlbImageInfo {
  index: number
  name: string | null
  embedded: boolean
  kind: EmbeddedImageKind
  shownBy: number[]
  shownThroughExtension: boolean
  hiddenIn: number[]
  uses: GlbTextureUse[]
  aliases: number[]
}

function textureUsesOf(json: GltfJson): GlbTextureUse[] {
  const out: GlbTextureUse[] = []
  const visit = (material: number, node: unknown, key: string, depth: number): void => {
    if (node === null || typeof node !== 'object' || depth > 6) return
    if (Array.isArray(node)) {
      for (const child of node) visit(material, child, key, depth + 1)
      return
    }
    const record = node as Record<string, unknown>
    if (/texture$/i.test(key) && typeof record['index'] === 'number') {
      const extensions = record['extensions'] as Record<string, unknown> | undefined
      const transform = extensions?.['KHR_texture_transform'] as { offset?: number[]; rotation?: number; scale?: number[]; texCoord?: number } | undefined
      const moved =
        transform !== undefined &&
        ((transform.offset !== undefined && (transform.offset[0] !== 0 || transform.offset[1] !== 0)) ||
          (transform.rotation !== undefined && transform.rotation !== 0) ||
          (transform.scale !== undefined && (transform.scale[0] !== 1 || transform.scale[1] !== 1)))
      const texCoord = transform?.texCoord ?? (typeof record['texCoord'] === 'number' ? (record['texCoord'] as number) : 0)
      out.push({ material, slot: key === 'baseColorTexture' ? 'baseColor' : key, texture: record['index'] as number, texCoord, transformed: moved })
      return
    }
    for (const [childKey, child] of Object.entries(record)) visit(material, child, childKey, depth + 1)
  }
  ;(json.materials ?? []).forEach((material, index) => visit(index, material, '', 0))
  return out
}

export function listGlbImages(parsed: ParsedGlb): GlbImageInfo[] {
  const { json, bin } = parsed
  const images = json.images ?? []
  const textures = json.textures ?? []
  const uses = textureUsesOf(json)
  return images.map((image, index) => {
    const embedded = typeof image.bufferView === 'number' && image.uri === undefined
    let bytes: Uint8Array | null = null
    if (embedded && bin !== null) {
      const view = json.bufferViews?.[image.bufferView as number]
      if (view !== undefined && view.buffer === 0 && json.buffers?.[0]?.uri === undefined) {
        const start = view.byteOffset ?? 0
        if (start + view.byteLength <= bin.byteLength) bytes = bin.subarray(start, start + view.byteLength)
      }
    }
    const shownBy: number[] = []
    const hiddenIn: number[] = []
    let shownThroughExtension = false
    textures.forEach((texture, t) => {
      if (shownImageOf(texture) === index) {
        shownBy.push(t)
        if (SHOWN_SOURCE_EXTENSIONS.some((name) => extensionSource(texture, name) !== undefined)) shownThroughExtension = true
      } else if (imagesOfTexture(texture).includes(index)) hiddenIn.push(t)
    })
    const shown = new Set(shownBy)
    return {
      index,
      name: typeof image.name === 'string' ? image.name : null,
      embedded: bytes !== null,
      kind: bytes === null ? 'other' : sniffImage(bytes),
      shownBy,
      shownThroughExtension,
      hiddenIn,
      uses: uses.filter((use) => shown.has(use.texture)),
      aliases: embedded ? images.flatMap((other, o) => (o !== index && other.bufferView === image.bufferView && other.uri === undefined ? [o] : [])) : []
    }
  })
}

export function glbImageBytes(parsed: ParsedGlb, index: number): Uint8Array {
  const image = parsed.json.images?.[index]
  if (image === undefined) throw new GlbPatchError('no_image', `The GLB has no image ${index}`)
  const view = typeof image.bufferView === 'number' && image.uri === undefined ? parsed.json.bufferViews?.[image.bufferView] : undefined
  if (view === undefined || view.buffer !== 0 || parsed.bin === null || parsed.json.buffers?.[0]?.uri !== undefined) throw new GlbPatchError('external_image', `Image ${index} is not stored inside the GLB`)
  const start = view.byteOffset ?? 0
  if (start + view.byteLength > parsed.bin.byteLength) throw new GlbPatchError('bad_reference', `Image ${index} points outside the GLB's buffer`)
  return parsed.bin.subarray(start, start + view.byteLength)
}

interface Range {
  start: number
  end: number
  shift: (delta: number) => void
  view: number
}

function rangesOfBuffer0(json: GltfJson): Range[] {
  const out: Range[] = []
  ;(json.bufferViews ?? []).forEach((view, index) => {
    if (view.buffer === 0) {
      const start = view.byteOffset ?? 0
      out.push({ start, end: start + view.byteLength, view: index, shift: (delta) => void (view.byteOffset = (view.byteOffset ?? 0) + delta) })
    }
    const meshopt = view.extensions?.['EXT_meshopt_compression'] as { buffer?: number; byteOffset?: number; byteLength?: number } | undefined
    if (meshopt !== undefined && meshopt.buffer === 0 && typeof meshopt.byteLength === 'number') {
      const start = meshopt.byteOffset ?? 0
      out.push({ start, end: start + meshopt.byteLength, view: index, shift: (delta) => void (meshopt.byteOffset = (meshopt.byteOffset ?? 0) + delta) })
    }
  })
  return out
}

function serialise(json: GltfJson, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = pad4(text.byteLength)
  const binLength = pad4(bin.byteLength)
  const total = 12 + 8 + jsonLength + 8 + binLength
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, GLB_MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, CHUNK_JSON, true)
  out.set(text, 20)
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLength)
  const binStart = 20 + jsonLength
  view.setUint32(binStart, binLength, true)
  view.setUint32(binStart + 4, CHUNK_BIN, true)
  out.set(bin, binStart + 8)
  return out
}

/** Makes `index` the only picture of every texture that shows it. */
function showOnlyImage(json: GltfJson, index: number): void {
  let changed = false
  for (const texture of json.textures ?? []) {
    if (shownImageOf(texture) !== index) continue
    if (texture.source === index && SOURCE_EXTENSIONS.every((name) => texture.extensions?.[name] === undefined)) continue
    texture.source = index
    if (texture.extensions !== undefined) {
      for (const name of SOURCE_EXTENSIONS) delete texture.extensions[name]
      if (Object.keys(texture.extensions).length === 0) delete texture.extensions
    }
    changed = true
  }
  if (!changed) return
  const stillUsed = (name: string): boolean => (json.textures ?? []).some((texture) => texture.extensions?.[name] !== undefined)
  for (const key of ['extensionsUsed', 'extensionsRequired'] as const) {
    const list = json[key]
    if (list === undefined) continue
    const kept = list.filter((name) => !SOURCE_EXTENSIONS.includes(name) || stillUsed(name))
    if (kept.length > 0) json[key] = kept
    else delete json[key]
  }
}

/** `picture` = encoded PNG or JPEG. `showOnly` also runs `showOnlyImage`. */
export function replaceGlbImage(bytes: Uint8Array, index: number, picture: Uint8Array, mimeType: 'image/png' | 'image/jpeg', options: { showOnly?: boolean } = {}): Uint8Array {
  const parsed = parseGlb(bytes)
  assertGlbImagePatchSupported(parsed)
  const json = JSON.parse(JSON.stringify(parsed.json)) as GltfJson
  if (options.showOnly === true) showOnlyImage(json, index)
  const bin = parsed.bin
  const image = json.images?.[index]
  if (image === undefined) throw new GlbPatchError('no_image', `The GLB has no image ${index}`)
  const viewIndex = typeof image.bufferView === 'number' && image.uri === undefined ? image.bufferView : -1
  const view = json.bufferViews?.[viewIndex]
  if (view === undefined || view.buffer !== 0 || bin === null || json.buffers?.[0] === undefined || json.buffers[0].uri !== undefined) {
    throw new GlbPatchError('external_image', `Image ${index} is not stored inside the GLB`)
  }
  const start = view.byteOffset ?? 0
  const end = start + view.byteLength
  if (end > bin.byteLength) throw new GlbPatchError('bad_reference', `Image ${index} points outside the GLB's buffer`)
  const sharers = (json.images ?? []).flatMap((other, o) => (other.bufferView === viewIndex && other.uri === undefined ? [o] : []))
  const ranges = rangesOfBuffer0(json)
  for (const range of ranges) if (range.end > bin.byteLength) throw new GlbPatchError('bad_reference', 'A bufferView points outside the GLB buffer')
  const allKnown = (json.extensionsUsed ?? []).every(offsetSafe)
  // bytes that another view reads too have to stay
  const shared = ranges.some((range) => range.view !== viewIndex && range.start < end && range.end > start)

  if (allKnown && !shared) {
    // splice, padded so that everything behind moves by a multiple of four
    let inserted = picture.byteLength
    while ((inserted - (end - start)) % 4 !== 0) inserted++
    const delta = inserted - (end - start)
    const next = new Uint8Array(bin.byteLength + delta)
    next.set(bin.subarray(0, start), 0)
    next.set(picture, start)
    next.set(bin.subarray(end), start + inserted)
    for (const range of ranges) if (range.view !== viewIndex && range.start >= end) range.shift(delta)
    view.byteLength = picture.byteLength
    json.buffers[0].byteLength = next.byteLength
    for (const sharer of sharers) (json.images as NonNullable<GltfJson['images']>)[sharer]!.mimeType = mimeType
    return serialise(json, next)
  }

  if (!shared && picture.byteLength <= end - start) {
    const next = new Uint8Array(bin)
    next.set(picture, start)
    next.fill(0, start + picture.byteLength, end)
    view.byteLength = picture.byteLength
    for (const sharer of sharers) (json.images as NonNullable<GltfJson['images']>)[sharer]!.mimeType = mimeType
    return serialise(json, next)
  }

  const at = pad4(bin.byteLength)
  const next = new Uint8Array(at + picture.byteLength)
  next.set(bin, 0)
  next.set(picture, at)
  const views = (json.bufferViews ??= [])
  views.push({ buffer: 0, byteOffset: at, byteLength: picture.byteLength })
  const added = views.length - 1
  for (const sharer of sharers) {
    const entry = (json.images as NonNullable<GltfJson['images']>)[sharer]!
    entry.bufferView = added
    entry.mimeType = mimeType
  }
  json.buffers[0].byteLength = next.byteLength
  return serialise(json, next)
}

export type ImageEditBlock = 'external' | 'format' | 'not_base_colour' | 'other_slot' | 'uv_set' | 'uv_transform' | 'transparent' | 'extension_source' | 'sampler' | 'shared_image' | null

export function imageEditBlock(parsed: ParsedGlb, info: GlbImageInfo): ImageEditBlock {
  if (!info.embedded) return 'external'
  if (info.kind === 'other') return info.shownThroughExtension ? 'extension_source' : 'format'
  const images = listGlbImages(parsed)
  const coupled = [info, ...info.aliases.flatMap((index) => images[index] === undefined ? [] : [images[index]!])]
  // an unknown extension can name a picture of its own
  const textures = parsed.json.textures ?? []
  const foreign = coupled.some((image) =>
    image.shownBy.some((t) =>
      Object.entries(textures[t]?.extensions ?? {}).some(([name, extension]) => !SOURCE_EXTENSIONS.includes(name) && extension !== null && typeof extension === 'object' && typeof (extension as { source?: unknown }).source === 'number')
    )
  )
  if (foreign) return 'extension_source'
  const uses = coupled.flatMap((image) => image.uses)
  const base = uses.filter((use) => use.slot === 'baseColor')
  if (base.length === 0) return 'not_base_colour'
  if (uses.length !== base.length) return 'other_slot'
  if (base.some((use) => use.texCoord !== 0)) return 'uv_set'
  if (base.some((use) => use.transformed)) return 'uv_transform'
  const materials = parsed.json.materials ?? []
  if (base.some((use) => { const mode = materials[use.material]?.['alphaMode']; return mode === 'BLEND' || mode === 'MASK' })) return 'transparent'
  if (base.some((use) => {
    const texture = parsed.json.textures?.[use.texture]
    const sampler = texture?.sampler === undefined ? undefined : parsed.json.samplers?.[texture.sampler]
    return (sampler?.wrapS ?? 10497) !== 10497 || (sampler?.wrapT ?? 10497) !== 10497
  })) return 'sampler'
  // aliases share the bytes under another image index
  if (info.aliases.length > 0) return 'shared_image'
  if (coupled.some((image) => image.hiddenIn.length > 0)) return 'shared_image'
  return null
}
