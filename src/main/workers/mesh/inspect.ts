// Geometry numbers cover the LOD0 renderables, LOD levels and collider proxies have their own fields.

import type { Accessor, Document, Material, Texture } from '@gltf-transform/core'
import { listTextureSlots } from '@gltf-transform/functions'
import type { MeshStats } from '@shared/domain/asset'
import type { WorkPrim } from './geometry'
import { boundsOf, roundVec3, unionBounds } from './math'
import { drawCount, extractNodePrimSources, isLod0Renderable, listMeshNodes, meshTriangles } from './scene'
import { textureUvOf } from './uvSets'
import type { MeshNodeInfo } from './scene'

export interface Analysis {
  stats: MeshStats
  nodes: MeshNodeInfo[]
  prims: WorkPrim[]
  /** Per prim: the UVs its base colour is sampled with, and whether a sampled set is missing. */
  textureUvs: Array<{ uv: Float32Array | null; missing: boolean }>
}

const INFLUENCE_EPSILON = 1e-4

/** From the image header, null without an image or when glTF-Transform's parser throws (truncated image). */
export function textureSize(texture: Texture): { width: number; height: number } | null {
  try {
    const size = texture.getSize()
    return size ? { width: size[0], height: size[1] } : null
  } catch {
    return null
  }
}

export function materialHasTexture(material: Material | null): boolean {
  if (material === null) return false
  return (
    material.getBaseColorTexture() !== null ||
    material.getNormalTexture() !== null ||
    material.getMetallicRoughnessTexture() !== null ||
    material.getOcclusionTexture() !== null ||
    material.getEmissiveTexture() !== null
  )
}

function maxSkinInfluences(nodes: readonly MeshNodeInfo[]): number {
  let max = 0
  const element: number[] = []
  for (const info of nodes) {
    if (info.node.getSkin() === null) continue
    for (const prim of info.mesh.listPrimitives()) {
      const sets: Accessor[] = []
      for (let s = 0; ; s++) {
        const weights = prim.getAttribute(`WEIGHTS_${s}`)
        if (weights === null) break
        sets.push(weights)
      }
      const first = sets[0]
      if (first === undefined) continue
      const count = first.getCount()
      for (let i = 0; i < count; i++) {
        let n = 0
        for (const weights of sets) {
          weights.getElement(i, element)
          for (let k = 0; k < 4; k++) if ((element[k] ?? 0) > INFLUENCE_EPSILON) n++
        }
        if (n > max) max = n
      }
    }
  }
  return max
}

export function analyzeDocument(doc: Document, fileBytes: number): Analysis {
  const root = doc.getRoot()
  const all = listMeshNodes(doc)
  const nodes = all.filter((n) => isLod0Renderable(n.role))

  let triangles = 0
  let drawCalls = 0
  let maxMeshVertices = 0
  const positionAccessors = new Set<Accessor>()
  const meshes = new Set<MeshNodeInfo['mesh']>()
  const materials = new Set<Material>()
  let unassigned = false
  for (const info of nodes) {
    triangles += meshTriangles(info.mesh) * drawCount(info)
    meshes.add(info.mesh)
    let meshVertices = 0
    for (const prim of info.mesh.listPrimitives()) {
      drawCalls++
      const position = prim.getAttribute('POSITION')
      if (position !== null) {
        positionAccessors.add(position)
        meshVertices += position.getCount()
      }
      const material = prim.getMaterial()
      if (material !== null) materials.add(material)
      else unassigned = true
    }
    if (meshVertices > maxMeshVertices) maxMeshVertices = meshVertices
  }
  let vertices = 0
  for (const accessor of positionAccessors) vertices += accessor.getCount()

  const lodTriangles: number[] = [triangles]
  const colliderNodes: MeshStats['colliderNodes'] = []
  for (const info of all) {
    if (info.role.kind === 'collider') {
      colliderNodes.push({ node: info.name, triangles: meshTriangles(info.mesh) * drawCount(info) })
    } else if (info.role.kind === 'lod' && info.role.level > 0) {
      const level = info.role.level
      while (lodTriangles.length <= level) lodTriangles.push(0)
      lodTriangles[level] = (lodTriangles[level] ?? 0) + meshTriangles(info.mesh) * drawCount(info)
    }
  }

  const prims: WorkPrim[] = []
  const textureUvs: Analysis['textureUvs'] = []
  for (const info of nodes) {
    for (const { prim, source } of extractNodePrimSources(info)) {
      prims.push(prim)
      textureUvs.push(textureUvOf(prim, source))
    }
  }

  let bounds: ReturnType<typeof boundsOf> = null
  let uvVertices = 0
  let uvOutside = 0
  let textured = 0
  let texturedWithUv = 0
  let withUv = 0
  for (let index = 0; index < prims.length; index++) {
    const prim = prims[index]!
    bounds = unionBounds(bounds, boundsOf(prim.position))
    const hasTexture = materialHasTexture(prim.material)
    if (hasTexture) textured++
    const sampled = textureUvs[index]!
    const uv = sampled.uv
    if (uv === null || sampled.missing) continue
    withUv++
    if (hasTexture) texturedWithUv++
    uvVertices += uv.length / 2
    for (let i = 0; i < uv.length; i += 2) {
      const u = uv[i]!, v = uv[i + 1]!
      if (u < -1e-4 || u > 1.0001 || v < -1e-4 || v > 1.0001) uvOutside++
    }
  }
  const uvPresent = textured > 0 ? texturedWithUv === textured : prims.length > 0 && withUv === prims.length

  const textures: MeshStats['textures'] = root.listTextures().map((texture, index) => {
    const size = textureSize(texture)
    const uri = texture.getURI()
    return {
      name: texture.getName() || (uri ? uri.replace(/^.*[\\/]/, '') : `texture_${index}`),
      slots: [...new Set(listTextureSlots(texture).map((slot) => slot.replace(/Texture$/, '')))],
      mimeType: texture.getMimeType(),
      width: size?.width ?? 0,
      height: size?.height ?? 0,
      bytes: texture.getImage()?.byteLength ?? 0
    }
  })

  const joints = new Set<unknown>()
  for (const skin of root.listSkins()) for (const joint of skin.listJoints()) joints.add(joint)
  const hasSkin = root.listSkins().length > 0

  const min = bounds?.min ?? [0, 0, 0]
  const max = bounds?.max ?? [0, 0, 0]
  const stats: MeshStats = {
    triangles,
    vertices,
    drawCalls,
    maxMeshVertices,
    lodTriangles,
    colliderNodes,
    uv0: { present: uvPresent, outOfRangeShare: uvVertices > 0 ? uvOutside / uvVertices : 0 },
    polygons: null,
    measuredBy: 'pipeline',
    meshes: meshes.size,
    materials: materials.size + (unassigned ? 1 : 0),
    textures,
    bboxMin: roundVec3(min),
    bboxMax: roundVec3(max),
    size: roundVec3([max[0] - min[0], max[1] - min[1], max[2] - min[2]]),
    hasSkin,
    bones: joints.size,
    maxInfluences: hasSkin ? maxSkinInfluences(nodes) : 0,
    animations: root.listAnimations().length,
    morphTargets: nodes.reduce((most, info) => Math.max(most, ...info.mesh.listPrimitives().map((prim) => prim.listTargets().length)), 0),
    fileBytes
  }
  return { stats, nodes, prims, textureUvs }
}
