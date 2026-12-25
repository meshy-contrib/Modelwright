// Writes the finished prims as a new scene graph:
//   <name>                      root, identity
//   ├─ <name>_LOD0 … _LODn      one mesh node per level (per part / per vertex-limit chunk)
//   └─ Colliders
//      └─ UCX_<name>_00 / UMC_<name>
// Only materials and textures of the input survive.

import type { Document, Primitive } from '@gltf-transform/core'
import { KHRMaterialsVariants } from '@gltf-transform/extensions'
import type { Vec3 } from '@shared/common'
import { COLLIDER_ROOT_NODE, lodNodeName } from '@shared/domain/postprocess'
import type { LodInfo } from '@shared/domain/postprocess'
import type { ColliderMesh } from './colliders'
import { splitByVertexLimit, triangleCount, vertexCount } from './geometry'
import type { WorkPrim } from './geometry'
import type { BuiltLevel } from './lods'

const SCENE_EXTENSIONS = new Set(['KHR_lights_punctual', 'EXT_mesh_gpu_instancing', 'KHR_materials_variants', 'KHR_node_visibility'])

/** The maximum value of the index type is glTF's primitive-restart marker. */
const MAX_UINT16_VERTICES = 65535

export interface BuildPart {
  name: string
  /** Node translation, vertices are relative to it. */
  pivot: Vec3
}

export interface PlannedNode {
  name: string
  pivot: Vec3
  prims: WorkPrim[]
}

export interface PlannedLevel {
  level: number
  screenHeight: number
  nodes: PlannedNode[]
  triangles: number
}

export function planLevels(parts: readonly BuildPart[], levels: readonly BuiltLevel[], maxVertsPerMesh: number | null): PlannedLevel[] {
  return levels.map((level) => {
    const planned: PlannedLevel = { level: level.level, screenHeight: level.screenHeight, nodes: [], triangles: 0 }
    parts.forEach((part, partIndex) => {
      const prims = (level.parts[partIndex] ?? []).filter((p) => p.indices.length > 0)
      if (prims.length === 0) return
      const groups = maxVertsPerMesh !== null ? splitByVertexLimit(prims, maxVertsPerMesh) : [prims]
      groups.forEach((group, groupIndex) => {
        // node names have to end in _LOD<n>
        const base = groups.length > 1 ? `${part.name}_S${groupIndex + 1}` : part.name
        planned.nodes.push({ name: lodNodeName(base, level.level), pivot: part.pivot, prims: group })
        for (const prim of group) planned.triangles += triangleCount(prim)
      })
    })
    return planned
  })
}

export function lodInfoOf(levels: readonly PlannedLevel[]): LodInfo[] {
  return levels.map((l) => ({ level: l.level, nodes: l.nodes.map((n) => n.name), triangles: l.triangles, screenHeight: l.screenHeight }))
}

function clearScene(doc: Document, keepVariants = false): void {
  const root = doc.getRoot()
  for (const animation of root.listAnimations()) animation.dispose()
  for (const skin of root.listSkins()) skin.dispose()
  for (const node of root.listNodes()) node.dispose()
  for (const mesh of root.listMeshes()) mesh.dispose()
  for (const camera of root.listCameras()) camera.dispose()
  for (const accessor of root.listAccessors()) accessor.dispose()
  for (const buffer of root.listBuffers()) buffer.dispose()
  for (const extension of root.listExtensionsUsed()) {
    if (keepVariants && extension.extensionName === KHRMaterialsVariants.EXTENSION_NAME) continue
    if (SCENE_EXTENSIONS.has(extension.extensionName)) extension.dispose()
  }
  for (const scene of root.listScenes().slice(1)) scene.dispose()
}

function addVariants(doc: Document, out: Primitive, prim: WorkPrim): void {
  if (prim.variants === undefined || prim.variants.length === 0) return
  const extension = doc.createExtension(KHRMaterialsVariants)
  const list = extension.createMappingList()
  for (const entry of prim.variants) {
    const mapping = extension.createMapping().setMaterial(entry.material)
    for (const variant of entry.variants) mapping.addVariant(variant)
    list.addMapping(mapping)
  }
  out.setExtension(KHRMaterialsVariants.EXTENSION_NAME, list)
}

function addPrimitive(doc: Document, mesh: ReturnType<Document['createMesh']>, prim: WorkPrim, pivot: Vec3): void {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  const n = vertexCount(prim)
  const position = new Float32Array(prim.position.length)
  for (let i = 0; i < position.length; i += 3) {
    position[i] = prim.position[i]! - pivot[0]
    position[i + 1] = prim.position[i + 1]! - pivot[1]
    position[i + 2] = prim.position[i + 2]! - pivot[2]
  }
  const out = doc.createPrimitive().setMaterial(prim.material)
  out.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(position).setBuffer(buffer))
  if (prim.normal) out.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(prim.normal.slice()).setBuffer(buffer))
  if (prim.uv0) out.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(prim.uv0.slice()).setBuffer(buffer))
  if (prim.uv1) out.setAttribute('TEXCOORD_1', doc.createAccessor().setType('VEC2').setArray(prim.uv1.slice()).setBuffer(buffer))
  if (prim.color) {
    const bytes = new Uint8Array(prim.color.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, prim.color[i]!)) * 255)
    out.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setNormalized(true).setArray(bytes).setBuffer(buffer))
  }
  const indices = n <= MAX_UINT16_VERTICES ? Uint16Array.from(prim.indices) : prim.indices.slice()
  out.setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer))
  addVariants(doc, out, prim)
  mesh.addPrimitive(out)
}

export function writeScene(doc: Document, name: string, levels: readonly PlannedLevel[], colliders: readonly ColliderMesh[]): void {
  clearScene(doc, levels.some((level) => level.nodes.some((node) => node.prims.some((prim) => (prim.variants?.length ?? 0) > 0))))
  const root = doc.getRoot()
  const scene = root.listScenes()[0] ?? doc.createScene()
  scene.setName(name)
  root.setDefaultScene(scene)
  const buffer = doc.createBuffer()
  const rootNode = doc.createNode(name)
  scene.addChild(rootNode)

  for (const level of levels) {
    for (const planned of level.nodes) {
      // glTFast names multi-primitive child objects after the mesh
      const mesh = doc.createMesh(planned.name)
      for (const prim of planned.prims) addPrimitive(doc, mesh, prim, planned.pivot)
      rootNode.addChild(doc.createNode(planned.name).setMesh(mesh).setTranslation(planned.pivot))
    }
  }

  if (colliders.length > 0) {
    const holder = doc.createNode(COLLIDER_ROOT_NODE)
    rootNode.addChild(holder)
    for (const collider of colliders) {
      const count = collider.position.length / 3
      const indices = count <= MAX_UINT16_VERTICES ? Uint16Array.from(collider.indices) : collider.indices.slice()
      const prim = doc
        .createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(collider.position.slice()).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer))
      holder.addChild(doc.createNode(collider.node).setMesh(doc.createMesh(collider.node).addPrimitive(prim)))
    }
  }
}
