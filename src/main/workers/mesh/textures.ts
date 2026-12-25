// Data maps (normal, ORM) are re-encoded as PNG. KTX2 / Basis and damaged images are passed through.

import type { Document, Material, Texture } from '@gltf-transform/core'
import { textureSize } from './inspect'
import { decodeRgba, encodePng, fitWithinCap, hasTransparency, imageSize, resample } from './pixels'

export interface TextureStepOptions {
  name: string
  maxSize: number | null
  maskHalf: boolean
  dropNormal: boolean
}

export function asciiName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/** Unique ASCII names. The Unity prefab builder maps slots by them. */
export function uniqueMaterialNames(materials: readonly Material[], assetName: string): void {
  const taken = new Set<string>()
  const single = materials.length === 1
  materials.forEach((material, index) => {
    let base = asciiName(material.getName())
    if (base === '') base = single ? `${assetName}_Mat` : `${assetName}_Mat${index + 1}`
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`
    // these become file names on Windows
    taken.add(name.toLowerCase())
    material.setName(name)
  })
}

export function listUsedMaterials(doc: Document): Material[] {
  const used = new Set<Material>()
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial()
      if (material !== null) used.add(material)
    }
  }
  return [...used]
}

export async function sizeOfTexture(texture: Texture): Promise<{ width: number; height: number } | null> {
  const known = textureSize(texture)
  if (known) return known
  const image = texture.getImage()
  return image ? imageSize(image) : null
}

function setImage(texture: Texture, image: Uint8Array, mimeType: 'image/png' | 'image/jpeg'): void {
  texture.setImage(image).setMimeType(mimeType)
}

/** R = occlusion, G / B = metallic-roughness, 255 where a map is absent. */
async function packOrm(metallicRoughness: Uint8Array | null, occlusion: Uint8Array | null): Promise<{ image: Uint8Array; width: number; height: number } | null> {
  const main = metallicRoughness ?? occlusion
  if (main === null) return null
  const base = await decodeRgba(main)
  const size = { width: base.width, height: base.height }
  const mr = metallicRoughness ? base : null
  const ao = occlusion ? (occlusion === main ? base : await decodeRgba(occlusion, size)) : null
  const pixels = size.width * size.height
  const out = new Uint8Array(pixels * 4)
  for (let i = 0; i < pixels; i++) {
    out[i * 4] = ao ? ao.data[i * 4]! : 255
    out[i * 4 + 1] = mr ? mr.data[i * 4 + 1]! : 255
    out[i * 4 + 2] = mr ? mr.data[i * 4 + 2]! : 255
    out[i * 4 + 3] = 255
  }
  return { image: await encodePng(out, size.width, size.height, true), width: size.width, height: size.height }
}

async function unifyOrm(doc: Document, materials: readonly Material[]): Promise<void> {
  const cache = new Map<string, Texture>()
  const ids = new Map<Texture, number>()
  const idOf = (t: Texture | null): number => {
    if (t === null) return -1
    let id = ids.get(t)
    if (id === undefined) {
      id = ids.size
      ids.set(t, id)
    }
    return id
  }
  for (const material of materials) {
    const mr = material.getMetallicRoughnessTexture()
    const occlusion = material.getOcclusionTexture()
    if (occlusion === null || occlusion === mr) continue
    // different UV sets cannot share one image
    const mrCoord = material.getMetallicRoughnessTextureInfo()?.getTexCoord() ?? 0
    const aoCoord = material.getOcclusionTextureInfo()?.getTexCoord() ?? 0
    if (mr !== null && mrCoord !== aoCoord) continue
    const key = `${idOf(mr)}:${idOf(occlusion)}`
    let packed = cache.get(key)
    if (packed === undefined) {
      let image: Awaited<ReturnType<typeof packOrm>>
      try {
        image = await packOrm(mr?.getImage() ?? null, occlusion.getImage())
      } catch {
        continue
      }
      if (image === null) continue
      packed = doc.createTexture().setImage(image.image).setMimeType('image/png')
      cache.set(key, packed)
    }
    material.setMetallicRoughnessTexture(packed)
    material.setOcclusionTexture(packed)
    const info = material.getMetallicRoughnessTextureInfo()
    const aoInfo = material.getOcclusionTextureInfo()
    if (info && aoInfo) info.setTexCoord(aoCoord)
  }
}

type Slot = 'baseColor' | 'normal' | 'orm' | 'emissive'

function slotsOf(material: Material): Array<[Slot, Texture]> {
  const out: Array<[Slot, Texture]> = []
  const push = (slot: Slot, texture: Texture | null): void => {
    if (texture !== null) out.push([slot, texture])
  }
  push('baseColor', material.getBaseColorTexture())
  push('normal', material.getNormalTexture())
  push('orm', material.getMetallicRoughnessTexture())
  push('orm', material.getOcclusionTexture())
  push('emissive', material.getEmissiveTexture())
  return out
}

const SLOT_SUFFIX: Record<Slot, string> = { baseColor: '_BaseColor', normal: '_Normal', orm: '_ORM', emissive: '_Emissive' }

const URI_EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/ktx2': 'ktx2', 'image/webp': 'webp', 'image/avif': 'avif' }

export function pruneTextures(doc: Document): void {
  const root = doc.getRoot()
  for (const texture of root.listTextures()) {
    const used = texture.listParents().some((parent) => parent !== root)
    if (!used) texture.dispose()
  }
  const mimes = new Set(root.listTextures().map((t) => t.getMimeType()))
  const formatExtensions: Record<string, string> = {
    EXT_texture_webp: 'image/webp',
    EXT_texture_avif: 'image/avif',
    KHR_texture_basisu: 'image/ktx2'
  }
  for (const extension of root.listExtensionsUsed()) {
    const mime = formatExtensions[extension.extensionName]
    if (mime !== undefined && !mimes.has(mime)) extension.dispose()
  }
}

export async function processTextures(doc: Document, materials: readonly Material[], options: TextureStepOptions): Promise<void> {
  uniqueMaterialNames(materials, options.name)

  if (options.dropNormal) for (const material of materials) material.setNormalTexture(null)

  await unifyOrm(doc, materials)

  const usage = new Map<Texture, { slots: Set<Slot>; material: Material }>()
  for (const material of materials) {
    for (const [slot, texture] of slotsOf(material)) {
      const entry = usage.get(texture)
      if (entry) entry.slots.add(slot)
      else usage.set(texture, { slots: new Set([slot]), material })
    }
  }

  const baseSizeAfterCap = async (material: Material): Promise<number | null> => {
    const base = material.getBaseColorTexture()
    const size = base ? await sizeOfTexture(base) : null
    if (size === null) return options.maxSize
    const longest = Math.max(size.width, size.height)
    return options.maxSize === null ? longest : Math.min(longest, options.maxSize)
  }

  for (const [texture, { slots, material }] of usage) {
    const image = texture.getImage()
    if (image === null) continue
    const mime = texture.getMimeType()
    if (mime === 'image/ktx2') continue
    const size = await sizeOfTexture(texture)
    if (size === null) continue
    const isData = slots.has('normal') || slots.has('orm')
    const onlyOrm = slots.size === 1 && slots.has('orm')
    let cap = options.maxSize
    if (onlyOrm && options.maskHalf) {
      const base = await baseSizeAfterCap(material)
      if (base !== null) cap = Math.max(1, Math.floor(base / 2))
    }
    const target = cap === null ? size : fitWithinCap(size.width, size.height, cap)
    const resize = target.width !== size.width || target.height !== size.height
    const foreign = mime !== 'image/png' && mime !== 'image/jpeg'
    if (!resize && !foreign) continue
    // JPEG for opaque colour maps in other formats and for those that were JPEG, else PNG
    let format: 'png' | 'jpeg' = 'png'
    try {
      if (!isData) {
        if (mime === 'image/jpeg') format = 'jpeg'
        else if (foreign && !(await hasTransparency(image))) format = 'jpeg'
      }
      const out = await resample(image, resize ? target : null, format)
      setImage(texture, out, format === 'png' ? 'image/png' : 'image/jpeg')
    } catch {
      continue
    }
  }

  if (options.maxSize !== null) {
    const root = doc.getRoot()
    for (const texture of root.listTextures()) {
      if (usage.has(texture) || !texture.listParents().some((parent) => parent !== root)) continue
      const image = texture.getImage()
      const size = await sizeOfTexture(texture)
      if (image === null || size === null) continue
      const target = fitWithinCap(size.width, size.height, options.maxSize)
      if (target.width === size.width && target.height === size.height) continue
      if (texture.getMimeType() === 'image/ktx2') continue
      try {
        setImage(texture, await resample(image, target, 'png'), 'image/png')
      } catch {
        continue
      }
    }
  }

  // <name>_BaseColor … with one material, <name>_<Material>_BaseColor … with several
  const named = new Set<Texture>()
  for (const material of materials) {
    const prefix = materials.length === 1 ? options.name : `${options.name}_${material.getName()}`
    for (const [slot, texture] of slotsOf(material)) {
      if (named.has(texture)) continue
      named.add(texture)
      const name = `${prefix}${SLOT_SUFFIX[slot]}`
      texture.setName(name)
      texture.setURI(`${name}.${URI_EXTENSION[texture.getMimeType()] ?? 'bin'}`)
    }
  }

  pruneTextures(doc)
}
