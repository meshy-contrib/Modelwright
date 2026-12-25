import * as THREE from 'three'
import { collectMaterialTextures } from './dispose'
import type { FbxPolygonData } from './fbxPolygons'
import type { AnimationInfo, BoundsInfo, LodLevelInfo, ModelStats, PolygonCounts, TextureStats, Vec3Tuple } from './types'

export interface StatsInput {
  fileBytes: number
  meshes: readonly THREE.Mesh[]
  materials: readonly (THREE.Material | THREE.Material[])[]
  isLowerLod: (mesh: THREE.Mesh) => boolean
  bounds: THREE.Box3
  animations: readonly THREE.AnimationClip[]
  lods: LodLevelInfo[]
  colliders: number
  fbxPolygons: FbxPolygonData | null
  failedResources: readonly string[]
}

/** Each FBX geometry counts once per model that uses it, like `triangles`. */
function countFbxPolygons(data: FbxPolygonData): PolygonCounts {
  const counts: PolygonCounts = { triangles: 0, quads: 0, ngons: 0, polygons: 0 }
  for (const mesh of data.meshes) {
    const uses = Math.max(mesh.modelIds.length, 1)
    counts.triangles += mesh.triangles * uses
    counts.quads += mesh.quads * uses
    counts.ngons += mesh.ngons * uses
  }
  counts.polygons = counts.triangles + counts.quads + counts.ngons
  return counts
}

const tuple = (v: THREE.Vector3): Vec3Tuple => [v.x, v.y, v.z]

function imageSize(texture: THREE.Texture): { width: number; height: number } {
  const image = texture.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | null | undefined
  return { width: image?.width ?? image?.videoWidth ?? 0, height: image?.height ?? image?.videoHeight ?? 0 }
}

function computeTextureStats(textures: Iterable<THREE.Texture>): TextureStats {
  // several Texture objects can share one image
  const sources = new Map<object, THREE.Texture>()
  for (const t of textures) if (!sources.has(t.source)) sources.set(t.source, t)
  const stats: TextureStats = { count: sources.size, maxSize: 0 }
  for (const texture of sources.values()) {
    const { width, height } = imageSize(texture)
    stats.maxSize = Math.max(stats.maxSize, width, height)
  }
  return stats
}

function boundsInfo(box: THREE.Box3): BoundsInfo {
  if (box.isEmpty()) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0] }
  return {
    min: tuple(box.min),
    max: tuple(box.max),
    center: tuple(box.getCenter(new THREE.Vector3())),
    size: tuple(box.getSize(new THREE.Vector3()))
  }
}

export function computeStats(input: StatsInput): ModelStats {
  let triangles = 0
  let vertices = 0
  let meshes = 0
  let skinned = false
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  const bones = new Set<THREE.Bone>()

  input.meshes.forEach((mesh, i) => {
    const authored = input.materials[i]
    const list = Array.isArray(authored) ? authored : authored ? [authored] : []
    for (const m of list) {
      materials.add(m)
      collectMaterialTextures(m, textures)
    }
    const sk = mesh as THREE.SkinnedMesh
    if (sk.isSkinnedMesh) {
      skinned = true
      for (const bone of sk.skeleton.bones) bones.add(bone)
    }
    if (input.isLowerLod(mesh)) return
    const geometry = mesh.geometry
    const position = geometry.getAttribute('position')
    if (!position) return
    const instances = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1
    meshes++
    vertices += position.count * instances
    triangles += Math.floor((geometry.index ? geometry.index.count : position.count) / 3) * instances
  })

  const animations: AnimationInfo[] = input.animations.map((clip, index) => ({ index, name: clip.name || `Animation ${index + 1}`, duration: clip.duration }))
  const p = input.fbxPolygons
  return {
    fileBytes: input.fileBytes,
    triangles,
    vertices,
    meshes,
    materials: materials.size,
    textures: computeTextureStats(textures),
    bounds: boundsInfo(input.bounds),
    skinned,
    bones: bones.size,
    animations,
    polygons: p && p.meshes.length > 0 ? countFbxPolygons(p) : null,
    lods: input.lods,
    colliders: input.colliders,
    failedResources: [...input.failedResources]
  }
}
