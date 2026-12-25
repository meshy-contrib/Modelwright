import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Document, Material } from '@gltf-transform/core'
import type { AppFailure } from '@shared/common'
import { fail } from './errors'
import type { WorkPrim } from './geometry'
import { totalTriangles, totalVertices, vertexCount } from './geometry'
import { decodeRgba, encodePng, resample } from './pixels'
import type { RgbaImage } from './pixels'
import { extractNodePrimSources, isLod0Renderable, listMeshNodes } from './scene'
import { textureUvOf } from './uvSets'

export interface ExportTransform {
  /** 1 for metres, 1000 for millimetres. */
  scale: number
  /** +Y up to +Z up: (x, y, z) -> (x, -z, y). */
  zUp: boolean
}

export const NO_EXPORT_TRANSFORM: ExportTransform = { scale: 1, zUp: false }

/** OBJ and PLY know no texture transform and one UV set: `uv0` is the UVs the base colour is sampled with. */
export function exportPrims(doc: Document): WorkPrim[] {
  return listMeshNodes(doc)
    .filter((info) => isLod0Renderable(info.role))
    .flatMap((info) => extractNodePrimSources(info).map(({ prim, source }) => ({ ...prim, uv0: textureUvOf(prim, source).uv })))
}

/** Vertex colours are linear in glTF, sRGB in OBJ and PLY files. */
function srgb(linear: number): number {
  const v = Math.min(1, Math.max(0, linear))
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
}

function mapPoint(t: ExportTransform, x: number, y: number, z: number, scale: number): [number, number, number] {
  return t.zUp ? [x * scale, -z * scale, y * scale] : [x * scale, y * scale, z * scale]
}

function num(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const s = v.toFixed(6)
  let end = s.length
  while (s.charCodeAt(end - 1) === 48) end--
  if (s.charCodeAt(end - 1) === 46) end--
  const out = s.slice(0, end)
  return out === '-0' ? '0' : out
}

export interface ObjMaterialFiles {
  baseColor: string | null
  normal: string | null
  emissive: string | null
  roughness: string | null
  metallic: string | null
}

function mtlText(materials: ReadonlyArray<{ name: string; material: Material | null; files: ObjMaterialFiles }>): string {
  const lines: string[] = ['# Modelwright']
  for (const { name, material, files } of materials) {
    const base = material?.getBaseColorFactor() ?? [0.8, 0.8, 0.8, 1]
    const emissive = material?.getEmissiveFactor() ?? [0, 0, 0]
    lines.push('', `newmtl ${name}`)
    lines.push(`Kd ${num(base[0])} ${num(base[1])} ${num(base[2])}`)
    lines.push('Ka 0 0 0', 'Ks 0 0 0')
    lines.push(`d ${num(base[3])}`)
    lines.push(`Ke ${num(emissive[0])} ${num(emissive[1])} ${num(emissive[2])}`)
    // PBR extension lines, read by Blender and most modern importers
    lines.push(`Pr ${num(material?.getRoughnessFactor() ?? 1)}`, `Pm ${num(material?.getMetallicFactor() ?? 0)}`)
    lines.push('illum 2')
    if (files.baseColor) lines.push(`map_Kd ${files.baseColor}`)
    if (files.normal) lines.push(`map_Bump ${files.normal}`, `norm ${files.normal}`)
    if (files.emissive) lines.push(`map_Ke ${files.emissive}`)
    if (files.roughness) lines.push(`map_Pr ${files.roughness}`)
    if (files.metallic) lines.push(`map_Pm ${files.metallic}`)
  }
  return lines.join('\n') + '\n'
}

/** Prims without a material use `fallback`. V is flipped: glTF's origin is top left, OBJ's bottom left. */
export function objText(
  prims: readonly WorkPrim[],
  stem: string,
  transform: ExportTransform,
  describe: (material: Material | null) => { name: string; files: ObjMaterialFiles },
  withMtl = true
): { obj: string; mtl: string } {
  const chunks: string[] = withMtl ? ['# Modelwright', `mtllib ${stem}.mtl`, `o ${stem}`] : ['# Modelwright', `o ${stem}`]
  const used = new Map<Material | null, { name: string; material: Material | null; files: ObjMaterialFiles }>()
  const withColor = withMtl && prims.some((p) => p.color !== null)
  let vBase = 1
  let vtBase = 1
  let vnBase = 1
  for (const prim of prims) {
    let entry = used.get(prim.material)
    if (entry === undefined) {
      entry = { ...describe(prim.material), material: prim.material }
      used.set(prim.material, entry)
    }
    const n = vertexCount(prim)
    const lines: string[] = []
    const pos = prim.position
    for (let i = 0; i < n; i++) {
      const p = mapPoint(transform, pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!, transform.scale)
      const rgb = withColor ? [0, 1, 2].map((k) => ` ${num(srgb(prim.color?.[i * 4 + k] ?? 1))}`).join('') : ''
      lines.push(`v ${num(p[0])} ${num(p[1])} ${num(p[2])}${rgb}`)
    }
    if (prim.uv0) {
      const uv = prim.uv0
      for (let i = 0; i < n; i++) lines.push(`vt ${num(uv[i * 2]!)} ${num(1 - uv[i * 2 + 1]!)}`)
    }
    if (prim.normal) {
      const normal = prim.normal
      for (let i = 0; i < n; i++) {
        const q = mapPoint(transform, normal[i * 3]!, normal[i * 3 + 1]!, normal[i * 3 + 2]!, 1)
        lines.push(`vn ${num(q[0])} ${num(q[1])} ${num(q[2])}`)
      }
    }
    lines.push(`usemtl ${entry.name}`)
    const idx = prim.indices
    const hasUv = prim.uv0 !== null
    const hasNormal = prim.normal !== null
    const ref = (i: number): string => {
      const v = i + vBase
      if (hasUv && hasNormal) return `${v}/${i + vtBase}/${i + vnBase}`
      if (hasUv) return `${v}/${i + vtBase}`
      if (hasNormal) return `${v}//${i + vnBase}`
      return String(v)
    }
    for (let t = 0; t < idx.length; t += 3) lines.push(`f ${ref(idx[t]!)} ${ref(idx[t + 1]!)} ${ref(idx[t + 2]!)}`)
    chunks.push(lines.join('\n'))
    vBase += n
    if (hasUv) vtBase += n
    if (hasNormal) vnBase += n
  }
  return { obj: chunks.join('\n') + '\n', mtl: mtlText([...used.values()]) }
}

/** 80-byte header, uint32 triangle count, 50 bytes per triangle (normal, 3 vertices, attribute word). */
export function stlBytes(prims: readonly WorkPrim[], transform: ExportTransform): Uint8Array {
  const triangles = totalTriangles(prims)
  const out = new Uint8Array(84 + triangles * 50)
  const view = new DataView(out.buffer)
  const header = 'Modelwright binary STL'
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i)
  view.setUint32(80, triangles, true)
  let o = 84
  for (const prim of prims) {
    const pos = prim.position
    const idx = prim.indices
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3
      const pa = mapPoint(transform, pos[a]!, pos[a + 1]!, pos[a + 2]!, transform.scale)
      const pb = mapPoint(transform, pos[b]!, pos[b + 1]!, pos[b + 2]!, transform.scale)
      const pc = mapPoint(transform, pos[c]!, pos[c + 1]!, pos[c + 2]!, transform.scale)
      const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2]
      const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l
      ny /= l
      nz /= l
      const values = [nx, ny, nz, pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]
      for (let k = 0; k < 12; k++) view.setFloat32(o + k * 4, values[k]!, true)
      o += 50
    }
  }
  return out
}

export function plyBytes(prims: readonly WorkPrim[], transform: ExportTransform): Uint8Array {
  const vertices = totalVertices(prims)
  const triangles = totalTriangles(prims)
  const withNormal = prims.length > 0 && prims.every((p) => p.normal !== null)
  const withUv = prims.length > 0 && prims.every((p) => p.uv0 !== null)
  const withColor = prims.some((p) => p.color !== null)
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'comment Modelwright',
    `element vertex ${vertices}`,
    'property float x',
    'property float y',
    'property float z',
    ...(withNormal ? ['property float nx', 'property float ny', 'property float nz'] : []),
    ...(withUv ? ['property float s', 'property float t'] : []),
    ...(withColor ? ['property uchar red', 'property uchar green', 'property uchar blue', 'property uchar alpha'] : []),
    `element face ${triangles}`,
    'property list uchar int vertex_indices',
    'end_header',
    ''
  ].join('\n')
  const vertexBytes = 12 + (withNormal ? 12 : 0) + (withUv ? 8 : 0) + (withColor ? 4 : 0)
  const out = new Uint8Array(header.length + vertices * vertexBytes + triangles * 13)
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i)
  const view = new DataView(out.buffer)
  let o = header.length
  for (const prim of prims) {
    const n = vertexCount(prim)
    for (let i = 0; i < n; i++) {
      const p = mapPoint(transform, prim.position[i * 3]!, prim.position[i * 3 + 1]!, prim.position[i * 3 + 2]!, transform.scale)
      view.setFloat32(o, p[0], true)
      view.setFloat32(o + 4, p[1], true)
      view.setFloat32(o + 8, p[2], true)
      o += 12
      if (withNormal && prim.normal) {
        const q = mapPoint(transform, prim.normal[i * 3]!, prim.normal[i * 3 + 1]!, prim.normal[i * 3 + 2]!, 1)
        view.setFloat32(o, q[0], true)
        view.setFloat32(o + 4, q[1], true)
        view.setFloat32(o + 8, q[2], true)
        o += 12
      }
      if (withUv && prim.uv0) {
        view.setFloat32(o, prim.uv0[i * 2]!, true)
        view.setFloat32(o + 4, 1 - prim.uv0[i * 2 + 1]!, true)
        o += 8
      }
      if (withColor) {
        for (let k = 0; k < 4; k++) {
          const c = prim.color ? prim.color[i * 4 + k]! : 1
          out[o + k] = Math.round((k < 3 ? srgb(c) : Math.min(1, Math.max(0, c))) * 255)
        }
        o += 4
      }
    }
  }
  let base = 0
  for (const prim of prims) {
    const idx = prim.indices
    for (let t = 0; t < idx.length; t += 3) {
      out[o] = 3
      view.setInt32(o + 1, idx[t]! + base, true)
      view.setInt32(o + 5, idx[t + 1]! + base, true)
      view.setInt32(o + 9, idx[t + 2]! + base, true)
      o += 13
    }
    base += vertexCount(prim)
  }
  return out
}

/** `ktx2` = KTX2 / Basis, no decoder here. `undecodable` = damaged image data. */
interface UnusableMap {
  material: string
  slot: 'baseColor' | 'normal' | 'emissive' | 'metallicRoughness'
  reason: 'ktx2' | 'undecodable'
}

export type WrittenExport = Array<{ path: string; role: 'model_export' | 'texture'; label: string | null }>

const SLOT_ZH: Record<UnusableMap['slot'], string> = { baseColor: '基础色', normal: '法线', emissive: '自发光', metallicRoughness: '金属度 / 粗糙度' }
const SLOT_JA: Record<UnusableMap['slot'], string> = { baseColor: 'ベースカラー', normal: '法線', emissive: 'エミッション', metallicRoughness: 'メタリック / ラフネス' }

function unusableMapFailure(map: UnusableMap): AppFailure {
  const details = { material: map.material, slot: map.slot }
  if (map.reason === 'ktx2') {
    return fail(
      'unsupported',
      `The ${map.slot} texture of material "${map.material}" is KTX2 / Basis, so an OBJ with textures cannot be exported. Export GLB (keeps the textures) or STL / PLY (no textures) instead`,
      `材质「${map.material}」的${SLOT_ZH[map.slot]}贴图为 KTX2 / Basis 格式，无法导出带贴图的 OBJ。请改为导出 GLB（保留贴图）或 STL / PLY（不含贴图）`,
      `マテリアル「${map.material}」の${SLOT_JA[map.slot]}テクスチャは KTX2 / Basis 形式のため、テクスチャ付きの OBJ を書き出せません。GLB（テクスチャを保持）か STL / PLY（テクスチャなし）で書き出してください`,
      details
    )
  }
  return fail(
    'invalid_input',
    `The ${map.slot} texture of material "${map.material}" is damaged, so an OBJ with textures cannot be exported. Repair the texture, or export STL / PLY (no textures) instead`,
    `材质「${map.material}」的${SLOT_ZH[map.slot]}贴图已损坏，无法导出带贴图的 OBJ。请修复贴图，或改为导出 STL / PLY（不含贴图）`,
    `マテリアル「${map.material}」の${SLOT_JA[map.slot]}テクスチャが破損しているため、テクスチャ付きの OBJ を書き出せません。テクスチャを修復するか、STL / PLY（テクスチャなし）で書き出してください`,
    details
  )
}

/** Greyscale PNG of one channel (glTF metallic-roughness: roughness = G, metallic = B). */
async function channelPng(rgba: RgbaImage, channel: 1 | 2): Promise<Uint8Array> {
  const pixels = rgba.width * rgba.height
  const out = new Uint8Array(pixels * 4)
  for (let i = 0; i < pixels; i++) {
    const v = rgba.data[i * 4 + channel]!
    out[i * 4] = v
    out[i * 4 + 1] = v
    out[i * 4 + 2] = v
    out[i * 4 + 3] = 255
  }
  return encodePng(out, rgba.width, rgba.height, true)
}

/** Maps that cannot be written are left out, or throw in `strict` mode. A failed export removes its files. */
export async function writeObjWithTextures(
  prims: readonly WorkPrim[],
  dir: string,
  stem: string,
  transform: ExportTransform,
  materialName: (material: Material | null) => string,
  strict = false
): Promise<WrittenExport> {
  const materials = new Set<Material | null>()
  for (const prim of prims) materials.add(prim.material)
  const single = materials.size <= 1
  const files: WrittenExport = []
  const created: string[] = []
  const described = new Map<Material | null, { name: string; files: ObjMaterialFiles }>()
  const written = new Map<string, string>()
  const unusable = (map: UnusableMap): void => {
    if (strict) throw unusableMapFailure(map)
  }
  const encode = async <T>(map: Omit<UnusableMap, 'reason'>, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work()
    } catch {
      unusable({ ...map, reason: 'undecodable' })
      return null
    }
  }
  const put = async (name: string, data: Uint8Array | string): Promise<string> => {
    const file = path.join(dir, name)
    created.push(file)
    await writeFile(file, data)
    return file
  }
  try {
    for (const material of materials) {
      const name = materialName(material)
      const prefix = single ? stem : `${stem}_${name}`
      const out: ObjMaterialFiles = { baseColor: null, normal: null, emissive: null, roughness: null, metallic: null }
      const emit = async (slot: 'baseColor' | 'normal' | 'emissive', suffix: string): Promise<void> => {
        const texture =
          material === null ? null : slot === 'baseColor' ? material.getBaseColorTexture() : slot === 'normal' ? material.getNormalTexture() : material.getEmissiveTexture()
        const image = texture?.getImage() ?? null
        if (texture === null || image === null) return
        const mimeType = texture.getMimeType()
        if (mimeType === 'image/ktx2') {
          unusable({ material: name, slot, reason: 'ktx2' })
          return
        }
        const fileStem = `${prefix}${suffix}`
        let file = written.get(fileStem)
        if (file === undefined) {
          const keep = mimeType === 'image/png' || mimeType === 'image/jpeg'
          const bytes = keep ? image : await encode({ material: name, slot }, () => resample(image, null, 'png'))
          if (bytes === null) return
          file = `${fileStem}.${mimeType === 'image/jpeg' ? 'jpg' : 'png'}`
          files.push({ path: await put(file, bytes), role: 'texture', label: slot })
          written.set(fileStem, file)
        }
        out[slot] = file
      }
      await emit('baseColor', '_BaseColor')
      await emit('normal', '_Normal')
      await emit('emissive', '_Emissive')
      const mr = material?.getMetallicRoughnessTexture() ?? null
      const mrImage = mr?.getImage() ?? null
      if (mr !== null && mrImage !== null) {
        if (mr.getMimeType() === 'image/ktx2') {
          unusable({ material: name, slot: 'metallicRoughness', reason: 'ktx2' })
        } else {
          const channels = await encode({ material: name, slot: 'metallicRoughness' }, async () => {
            const rgba = await decodeRgba(mrImage)
            return { roughness: await channelPng(rgba, 1), metallic: await channelPng(rgba, 2) }
          })
          if (channels !== null) {
            out.roughness = `${prefix}_Roughness.png`
            out.metallic = `${prefix}_Metallic.png`
            files.push({ path: await put(out.roughness, channels.roughness), role: 'texture', label: 'roughness' })
            files.push({ path: await put(out.metallic, channels.metallic), role: 'texture', label: 'metallic' })
          }
        }
      }
      described.set(material, { name, files: out })
    }
    const text = objText(prims, stem, transform, (material) => described.get(material) ?? { name: materialName(material), files: { baseColor: null, normal: null, emissive: null, roughness: null, metallic: null } })
    const objPath = await put(`${stem}.obj`, text.obj)
    const mtlPath = await put(`${stem}.mtl`, text.mtl)
    return [{ path: objPath, role: 'model_export', label: 'obj' }, { path: mtlPath, role: 'model_export', label: 'mtl' }, ...files]
  } catch (cause) {
    await Promise.allSettled(created.map((file) => rm(file, { force: true })))
    throw cause
  }
}
