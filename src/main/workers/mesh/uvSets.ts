// The pipeline carries two UV sets per vertex. packUvSets moves the TEXCOORD sets a model needs into those two slots.

import type { Document, Material, Primitive, TextureInfo } from '@gltf-transform/core'
import type { Transform } from '@gltf-transform/extensions'
import { listTextureInfoByMaterial } from '@gltf-transform/functions'
import { AppFailure, appError } from '@shared/common'
import type { WorkPrim } from './geometry'
import { readFloats, variantMappings } from './scene'

const CARRIED_UV_SETS = 2

/** `set`: a KHR_texture_transform texCoord wins over the reference's own. */
export interface TextureCoordRef {
  info: TextureInfo
  transform: Transform | null
  set: number
}

function textureCoordRefs(material: Material): TextureCoordRef[] {
  const out: TextureCoordRef[] = []
  for (const info of listTextureInfoByMaterial(material)) {
    const transform = info.getExtension<Transform>('KHR_texture_transform')
    const override = transform?.getTexCoord() ?? null
    out.push({ info, transform, set: override ?? info.getTexCoord() })
  }
  return out
}

function sampledSets(material: Material): number[] {
  return [...new Set(textureCoordRefs(material).map((ref) => ref.set))].sort((a, b) => a - b)
}

/**
 * Sampled sets plus each reference's own texCoord: readers without KHR_texture_transform use that one, and glTF
 * validation requires it (MESH_PRIMITIVE_TOO_FEW_TEXCOORDS).
 */
function neededSets(material: Material): number[] {
  const sets = new Set<number>()
  for (const ref of textureCoordRefs(material)) {
    sets.add(ref.set)
    sets.add(ref.info.getTexCoord())
  }
  return [...sets].sort((a, b) => a - b)
}

function colourRef(material: Material): TextureCoordRef | null {
  const refs = textureCoordRefs(material)
  const base = material.getBaseColorTextureInfo()
  return (material.getBaseColorTexture() !== null ? refs.find((ref) => ref.info === base) : undefined) ?? refs[0] ?? null
}

function transformed(uv: Float32Array, transform: Transform): Float32Array {
  const [ox, oy] = transform.getOffset()
  const [sx, sy] = transform.getScale()
  const r = transform.getRotation()
  const c = Math.cos(r), s = Math.sin(r)
  const out = new Float32Array(uv.length)
  for (let i = 0; i + 1 < uv.length; i += 2) {
    const x = uv[i]! * sx, y = uv[i + 1]! * sy
    out[i] = c * x + s * y + ox
    out[i + 1] = -s * x + c * y + oy
  }
  return out
}

/**
 * UVs the base colour is sampled with, texture transform applied. `missing`: some texture samples a set the
 * primitive does not have.
 */
export function textureUvOf(prim: WorkPrim, source: Primitive): { uv: Float32Array | null; missing: boolean } {
  const material = prim.material
  const ref = material === null ? null : colourRef(material)
  if (material === null || ref === null) return { uv: prim.uv0, missing: false }
  const missing = sampledSets(material).some((set) => source.getAttribute(`TEXCOORD_${set}`) === null)
  const accessor = ref.set >= CARRIED_UV_SETS ? source.getAttribute(`TEXCOORD_${ref.set}`) : null
  const raw = ref.set === 0 ? prim.uv0 : ref.set === 1 ? prim.uv1 : accessor === null ? null : readFloats(accessor, 2)
  if (raw === null) return { uv: null, missing: true }
  return { uv: ref.transform === null ? raw : transformed(raw, ref.transform), missing }
}

function materialsOfPrimitive(prim: Primitive): Material[] {
  const out: Material[] = []
  const own = prim.getMaterial()
  if (own !== null) out.push(own)
  for (const entry of variantMappings(prim)) out.push(entry.material)
  return out
}

/**
 * Materials that share a primitive move together. Throws `unsupported` when such a group needs more than two sets.
 * Edits the document in place.
 */
export function packUvSets(doc: Document): void {
  const prims: Primitive[] = []
  for (const mesh of doc.getRoot().listMeshes()) prims.push(...mesh.listPrimitives())
  const parent = new Map<Material, Material>()
  const find = (m: Material): Material => {
    let root = m
    while (parent.get(root) !== root) root = parent.get(root) ?? root
    parent.set(m, root)
    return root
  }
  const add = (m: Material): void => {
    if (!parent.has(m)) parent.set(m, m)
  }
  for (const prim of prims) {
    const materials = materialsOfPrimitive(prim)
    materials.forEach(add)
    for (let i = 1; i < materials.length; i++) parent.set(find(materials[i]!), find(materials[0]!))
  }
  const groups = new Map<Material, Material[]>()
  for (const material of parent.keys()) {
    const root = find(material)
    groups.set(root, [...(groups.get(root) ?? []), material])
  }

  const plans: Array<{ materials: Material[]; to: Map<number, number> }> = []
  for (const materials of groups.values()) {
    const sets = [...new Set(materials.flatMap(neededSets))].sort((a, b) => a - b)
    const high = sets.filter((s) => s >= CARRIED_UV_SETS)
    if (high.length === 0) continue
    const free = Array.from({ length: CARRIED_UV_SETS }, (_, i) => i).filter((s) => !sets.includes(s))
    if (high.length > free.length) {
      const names = materials.map((m) => m.getName() || '(unnamed)').join(', ')
      const list = sets.map((s) => `TEXCOORD_${s}`).join(', ')
      throw new AppFailure(
        appError('unsupported', `The materials ${names} use ${sets.length} UV sets (${list}); local post-processing supports at most ${CARRIED_UV_SETS}.`, {
          messageZh: `材质 ${names} 使用 ${sets.length} 组 UV（${list}），本地后处理最多支持 ${CARRIED_UV_SETS} 组。`,
          messageJa: `マテリアル ${names} は ${sets.length} 組の UV（${list}）を使っています。ローカルの後処理で対応できるのは最大 ${CARRIED_UV_SETS} 組です。`,
          details: { reason: 'uv_sets', sets: list }
        })
      )
    }
    plans.push({ materials, to: new Map<number, number>(high.map((set, i) => [set, free[i]!])) })
  }

  for (const { materials, to } of plans) {
    const members = new Set(materials)
    for (const prim of prims) {
      if (!materialsOfPrimitive(prim).some((m) => members.has(m))) continue
      const sources = new Map([...to.keys()].map((set) => [set, prim.getAttribute(`TEXCOORD_${set}`)]))
      for (const [set, slot] of to) {
        const accessor = sources.get(set) ?? null
        if (accessor !== null) prim.setAttribute(`TEXCOORD_${slot}`, accessor)
      }
    }
    for (const material of materials) {
      for (const ref of textureCoordRefs(material)) {
        // transform and reference can name different sets
        const override = ref.transform?.getTexCoord() ?? null
        if (override !== null && to.has(override)) ref.transform!.setTexCoord(to.get(override)!)
        const own = ref.info.getTexCoord()
        if (to.has(own)) ref.info.setTexCoord(to.get(own)!)
      }
    }
  }
}
