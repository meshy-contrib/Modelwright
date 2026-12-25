// Splits a GLB for a Unity delivery: a model with named materials plus external PNG textures. Colliders are dropped.

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { TextureInfo } from '@gltf-transform/core'
import type { Document, Material, Primitive, Texture } from '@gltf-transform/core'
import type { Transform } from '@gltf-transform/extensions'
import { prune } from '@gltf-transform/functions'
import type { AppFailure } from '@shared/common'
import type { UnityMaterialLimit, UnityPackRequest, UnityPackResult } from '@main/core/mesh/types'
import { fail } from './errors'
import { objText } from './exports'
import type { ObjMaterialFiles } from './exports'
import { analyzeDocument } from './inspect'
import { assertInputUntouched, decodeStorage, readModel, writeGlb } from './io'
import { round6 } from './math'
import { decodeRgba, encodePng, fitWithinCap, hasTransparency, resample } from './pixels'
import { dropHiddenScenes, extractRenderables, isRigged, listMeshNodes, stripNodes } from './scene'
import { listUsedMaterials, pruneTextures, sizeOfTexture, uniqueMaterialNames } from './textures'

type PackedTexture = UnityPackResult['textures'][number]
type PackedMaterial = UnityPackResult['materials'][number]

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

type Role = 'baseColor' | 'normal' | 'mask' | 'emission'

const ROLE_ZH: Record<Role, string> = { baseColor: '基础色', normal: '法线', mask: '金属度 / 粗糙度 / AO', emission: '自发光' }
const ROLE_JA: Record<Role, string> = { baseColor: 'ベースカラー', normal: '法線', mask: 'AO / メタリック / ラフネス', emission: 'エミッション' }

function undecodable(material: Material, role: Role): AppFailure {
  return fail(
    'invalid_input',
    `The ${role} texture of material "${material.getName()}" is damaged. Regenerate or repair it, then send to Unity again`,
    `材质「${material.getName()}」的${ROLE_ZH[role]}贴图已损坏。请重新生成或修复贴图后再发送到 Unity`,
    `マテリアル「${material.getName()}」の${ROLE_JA[role]}テクスチャが破損しています。生成し直すか修復してから、Unity に送信してください`,
    { material: material.getName(), role }
  )
}

async function sourceOf(texture: Texture | null, material: Material, role: Role): Promise<{ image: Uint8Array; width: number; height: number } | null> {
  const image = texture?.getImage() ?? null
  if (texture === null || image === null) return null
  if (texture.getMimeType() === 'image/ktx2') {
    throw fail(
      'unsupported',
      `The ${role} texture of material "${material.getName()}" is KTX2 / Basis, so it cannot be sent to Unity. Convert it to PNG or JPEG first`,
      `材质「${material.getName()}」的${ROLE_ZH[role]}贴图为 KTX2 / Basis 格式，无法发送到 Unity。请先将贴图转换为 PNG / JPEG`,
      `マテリアル「${material.getName()}」の${ROLE_JA[role]}テクスチャは KTX2 / Basis 形式のため、Unity に送信できません。先に PNG / JPEG に変換してください`,
      { material: material.getName(), role }
    )
  }
  const size = await sizeOfTexture(texture)
  if (size === null) throw undecodable(material, role)
  return { image, width: size.width, height: size.height }
}

async function decoding<T>(material: Material, role: Role, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch {
    throw undecodable(material, role)
  }
}

/**
 * Unity mask map: R metallic, G occlusion, B 255, A smoothness (1 − roughness), glTF factors baked in.
 * Occlusion strength travels in the sidecar.
 */
async function packUnityMask(
  metallicRoughness: Uint8Array | null,
  occlusion: Uint8Array | null,
  metallicFactor: number,
  roughnessFactor: number,
  size: { width: number; height: number }
): Promise<Uint8Array> {
  const mr = metallicRoughness ? await decodeRgba(metallicRoughness, size) : null
  const ao = occlusion ? (occlusion === metallicRoughness && mr ? mr : await decodeRgba(occlusion, size)) : null
  const pixels = size.width * size.height
  const out = new Uint8Array(pixels * 4)
  for (let i = 0; i < pixels; i++) {
    const metallic = clamp01((mr ? mr.data[i * 4 + 2]! / 255 : 1) * metallicFactor)
    const roughness = clamp01((mr ? mr.data[i * 4 + 1]! / 255 : 1) * roughnessFactor)
    out[i * 4] = Math.round(metallic * 255)
    out[i * 4 + 1] = ao ? ao.data[i * 4]! : 255
    out[i * 4 + 2] = 255
    out[i * 4 + 3] = Math.round((1 - roughness) * 255)
  }
  return encodePng(out, size.width, size.height)
}

function nameLodMeshes(doc: Document): void {
  for (const info of listMeshNodes(doc)) {
    if (info.role.kind !== 'lod') continue
    let mesh = info.mesh
    const users = mesh.listParents().filter((parent) => parent !== doc.getRoot())
    if (users.length > 1) {
      mesh = mesh.clone()
      info.node.setMesh(mesh)
    }
    mesh.setName(info.name)
  }
}

function textureInfos(material: Material): TextureInfo[] {
  const out: TextureInfo[] = []
  const slots: Array<[Texture | null, TextureInfo | null]> = [
    [material.getBaseColorTexture(), material.getBaseColorTextureInfo()],
    [material.getNormalTexture(), material.getNormalTextureInfo()],
    [material.getOcclusionTexture(), material.getOcclusionTextureInfo()],
    [material.getMetallicRoughnessTexture(), material.getMetallicRoughnessTextureInfo()],
    [material.getEmissiveTexture(), material.getEmissiveTextureInfo()]
  ]
  for (const [texture, info] of slots) if (texture !== null && info !== null) out.push(info)
  return out
}

/** glTF multiplies the base colour by COLOR_0, so any component below 1 shows. */
function tintsVertices(prim: Primitive): boolean {
  const color = prim.getAttribute('COLOR_0')
  if (color === null) return false
  const element: number[] = []
  for (let i = 0; i < color.getCount(); i++) {
    color.getElement(i, element)
    if (element.some((v) => v < 0.996)) return true
  }
  return false
}

/**
 * Features the plugin's Lit material (Standard / URP / HDRP) cannot show: vertex colours, a second UV set, texture
 * transforms, double-sided faces.
 */
function limitsOf(material: Material, prims: readonly Primitive[], nativeDoubleSided: boolean): UnityMaterialLimit[] {
  const limits: UnityMaterialLimit[] = []
  if (prims.some(tintsVertices)) limits.push('vertexColors')
  let uvSet = false
  let uvTransform = false
  for (const info of textureInfos(material)) {
    const transform = info.getExtension<Transform>('KHR_texture_transform')
    const texCoord = transform?.getTexCoord() ?? info.getTexCoord()
    if (texCoord !== 0) uvSet = true
    if (transform !== null) {
      const [ox, oy] = transform.getOffset()
      const [sx, sy] = transform.getScale()
      if (ox !== 0 || oy !== 0 || sx !== 1 || sy !== 1 || transform.getRotation() !== 0) uvTransform = true
    }
  }
  if (uvSet) limits.push('uvSet')
  if (uvTransform) limits.push('uvTransform')
  if (material.getDoubleSided() && !nativeDoubleSided) limits.push('doubleSided')
  return limits
}

function ensureMaterials(doc: Document, slug: string): void {
  let fallback: Material | null = null
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMaterial() !== null) continue
      fallback ??= doc.createMaterial(`${slug}_Mat`)
      prim.setMaterial(fallback)
    }
  }
}

export async function packForUnity(request: UnityPackRequest): Promise<UnityPackResult> {
  for (const part of [request.texturePrefix, ...Object.values(request.textureSuffixes)]) {
    if (!/^[A-Za-z0-9_.-]*$/.test(part)) {
      throw fail('invalid_input', `Texture name prefixes and suffixes can only contain letters, digits, underscores, dots and hyphens ("${part}")`, '贴图命名的前缀和后缀只能包含英文字母、数字、下划线、点和连字符', 'テクスチャ名の接頭辞と接尾辞に使えるのは半角英字、数字、アンダースコア、ドット、ハイフンのみです', { part })
    }
  }
  assertInputUntouched(request.inputPath, request.outputDir, ['glb', 'obj'].map((ext) => path.join(request.outputDir, `${request.slug}.${ext}`)))
  const { doc } = await readModel(request.inputPath)
  await decodeStorage(doc)
  await dropHiddenScenes(doc)
  await mkdir(request.outputDir, { recursive: true })

  const keepLods = request.keepLods && request.format === 'glb'
  stripNodes(doc, keepLods)
  await doc.transform(prune({ keepAttributes: true, keepIndices: true, keepSolidTextures: true, keepLeaves: true, keepExtras: true }))
  nameLodMeshes(doc)
  ensureMaterials(doc, request.slug)
  const materials = listUsedMaterials(doc)
  uniqueMaterialNames(materials, request.slug)
  // a GLB keeps the glTF material where the native one falls short (glTFast renders it), FBX / OBJ just report it
  const primsOf = new Map<Material, Primitive[]>()
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial()
      if (material !== null) primsOf.set(material, [...(primsOf.get(material) ?? []), prim])
    }
  }
  const limitsByMaterial = new Map(materials.map((material) => [material, limitsOf(material, primsOf.get(material) ?? [], request.nativeDoubleSided === true)]))
  const keepsOwn = (material: Material): boolean => request.format === 'glb' && (limitsByMaterial.get(material)?.length ?? 0) > 0

  const textures: PackedTexture[] = []
  const packed: PackedMaterial[] = []
  const files = new Map<string, string>()
  const ids = new Map<Texture, number>()
  const idOf = (texture: Texture | null): number => {
    if (texture === null) return -1
    let id = ids.get(texture)
    if (id === undefined) {
      id = ids.size
      ids.set(texture, id)
    }
    return id
  }
  const single = materials.length === 1
  const cap = request.textureMaxSize

  // "Rock" + "_N" and "Rock_N" + "" collide; compared case-insensitively for Windows and macOS
  const taken = new Set<string>()
  const claim = (stem: string): string => {
    let file = `${stem}.png`
    for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${stem}_${n}.png`
    taken.add(file.toLowerCase())
    return file
  }

  const emit = async (texture: Texture | null, role: 'baseColor' | 'normal' | 'emission', material: Material, prefix: string): Promise<string | null> => {
    const source = await sourceOf(texture, material, role)
    if (texture === null || source === null) return null
    const key = `${role}:${idOf(texture)}`
    const known = files.get(key)
    if (known !== undefined) return known
    const target = cap === null ? { width: source.width, height: source.height } : fitWithinCap(source.width, source.height, cap)
    const resize = target.width !== source.width || target.height !== source.height
    const { bytes, hasAlpha } = await decoding(material, role, async () => ({
      bytes: !resize && texture.getMimeType() === 'image/png' ? source.image : await resample(source.image, resize ? target : null, 'png'),
      hasAlpha: role === 'baseColor' ? await hasTransparency(source.image) : false
    }))
    const file = claim(`${prefix}${request.textureSuffixes[role]}`)
    await writeFile(path.join(request.outputDir, file), bytes)
    files.set(key, file)
    textures.push({ file, role, hasAlpha })
    return file
  }

  // with a zero factor the emissive texture contributes nothing in glTF
  const isEmissive = (material: Material): boolean => material.getEmissiveFactor().some((v) => v > 0)

  for (const material of materials) {
    const prefix = `${request.texturePrefix}${request.slug}${single ? '' : `_${material.getName()}`}`
    const emissiveFactor = material.getEmissiveFactor()
    const emissive = isEmissive(material)
    const baseColor = await emit(material.getBaseColorTexture(), 'baseColor', material, prefix)
    const normal = await emit(material.getNormalTexture(), 'normal', material, prefix)
    const emission = emissive ? await emit(material.getEmissiveTexture(), 'emission', material, prefix) : null

    let mask: string | null = null
    let maskHasOcclusion = false
    const mr = material.getMetallicRoughnessTexture()
    const occlusion = material.getOcclusionTexture()
    const mrSource = await sourceOf(mr, material, 'mask')
    const aoSource = occlusion === mr ? mrSource : await sourceOf(occlusion, material, 'mask')
    const main = mrSource ?? aoSource
    if (main !== null) {
      const metallicFactor = material.getMetallicFactor()
      const roughnessFactor = material.getRoughnessFactor()
      const key = `mask:${mrSource ? idOf(mr) : -1}:${aoSource ? idOf(occlusion) : -1}:${metallicFactor}:${roughnessFactor}`
      const known = files.get(key)
      if (known !== undefined) {
        mask = known
      } else {
        const target = cap === null ? { width: main.width, height: main.height } : fitWithinCap(main.width, main.height, cap)
        const png = await decoding(material, 'mask', () => packUnityMask(mrSource?.image ?? null, aoSource?.image ?? null, metallicFactor, roughnessFactor, target))
        mask = claim(`${prefix}${request.textureSuffixes.mask}`)
        await writeFile(path.join(request.outputDir, mask), png)
        files.set(key, mask)
        textures.push({ file: mask, role: 'mask', hasAlpha: true })
      }
      maskHasOcclusion = aoSource !== null
    }

    const base = material.getBaseColorFactor()
    packed.push({
      sourceName: material.getName(),
      baseColor,
      normal,
      mask,
      emission,
      baseColorFactor: [round6(base[0]), round6(base[1]), round6(base[2]), round6(base[3])],
      metallicFactor: round6(material.getMetallicFactor()),
      roughnessFactor: round6(material.getRoughnessFactor()),
      emissiveFactor: [round6(emissiveFactor[0]), round6(emissiveFactor[1]), round6(emissiveFactor[2])],
      normalScale: round6(material.getNormalScale()),
      occlusionStrength: round6(material.getOcclusionStrength()),
      maskHasOcclusion,
      alphaMode: material.getAlphaMode(),
      alphaCutoff: round6(material.getAlphaCutoff()),
      doubleSided: material.getDoubleSided(),
      keepImported: keepsOwn(material),
      limits: limitsByMaterial.get(material) ?? []
    })
  }

  const analysis = analyzeDocument(doc, 0)
  const lodNodes: string[][] = []
  if (keepLods) {
    for (const info of listMeshNodes(doc)) {
      if (info.role.kind !== 'lod') continue
      const level = info.role.level
      while (lodNodes.length <= level) lodNodes.push([])
      lodNodes[level]!.push(info.name)
    }
  }

  let modelFile: string | null = null
  if (request.format === 'obj') {
    if (isRigged(doc)) {
      throw fail('unsupported', 'OBJ does not support skeletons or animations. Use GLB or FBX', 'OBJ 不支持骨骼和动画，请改用 GLB 或 FBX', 'OBJ はボーンとアニメーションに対応していません。GLB か FBX を使ってください')
    }
    const prims = extractRenderables(doc)
    const none: ObjMaterialFiles = { baseColor: null, normal: null, emissive: null, roughness: null, metallic: null }
    const text = objText(prims, request.slug, { scale: 1, zUp: false }, (m) => ({ name: m!.getName(), files: none }), false)
    modelFile = `${request.slug}.obj`
    await writeFile(path.join(request.outputDir, modelFile), text.obj, 'utf8')
  } else if (request.format === 'glb') {
    // textures stay in the file for materials that keep their glTF version
    const kept = materials
      .filter((material) => request.keepTextures === true || keepsOwn(material))
      .flatMap((material) => [material, ...material.listExtensions()])
      .flatMap((owner) => doc.getGraph().listChildren(owner))
    for (const texture of doc.getRoot().listTextures()) {
      if (!kept.includes(texture)) {
        texture.dispose()
        continue
      }
      const image = texture.getImage()
      const size = image === null ? null : await sizeOfTexture(texture)
      if (image === null || size === null) continue
      const target = cap === null ? size : fitWithinCap(size.width, size.height, cap)
      const resize = target.width !== size.width || target.height !== size.height
      const mime = texture.getMimeType()
      if (!resize && (mime === 'image/png' || mime === 'image/jpeg')) continue
      // a KTX2 or damaged texture stays as it is
      const png = await resample(image, resize ? target : null, 'png').catch(() => null)
      if (png === null) continue
      texture.setImage(png).setMimeType('image/png')
      const uri = texture.getURI()
      if (uri.length > 0) texture.setURI(uri.replace(/\.[A-Za-z0-9]+$/, '') + '.png')
    }
    pruneTextures(doc)
    const transforms = kept.some((child) => child instanceof TextureInfo && child.getExtension('KHR_texture_transform') !== null)
    for (const extension of doc.getRoot().listExtensionsUsed()) {
      if (extension.extensionName === 'KHR_texture_transform' && !transforms) extension.dispose()
    }
    modelFile = `${request.slug}.glb`
    await writeGlb(doc, path.join(request.outputDir, modelFile), 'Modelwright')
  }

  return {
    modelFile,
    triangles: analysis.stats.triangles,
    vertices: analysis.stats.vertices,
    boundsMin: analysis.stats.bboxMin,
    boundsMax: analysis.stats.bboxMax,
    materials: packed,
    textures,
    lodNodes: lodNodes.length > 1 ? lodNodes : []
  }
}
