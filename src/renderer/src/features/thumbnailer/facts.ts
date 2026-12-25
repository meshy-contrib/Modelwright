import type { RendererModelFacts } from '@shared/ipc/contract'
import type { ModelStats } from '@/viewer'

/** Facts of FBX / OBJ versions: LOD0 after triangulation, bounds in metres in glTF space. */
export function factsFromStats(stats: ModelStats): RendererModelFacts {
  return {
    triangles: stats.triangles,
    vertices: stats.vertices,
    meshes: stats.meshes,
    materials: stats.materials,
    polygons: stats.polygons === null ? null : { triangles: stats.polygons.triangles, quads: stats.polygons.quads, ngons: stats.polygons.ngons },
    bboxMin: [...stats.bounds.min],
    bboxMax: [...stats.bounds.max],
    hasSkin: stats.skinned,
    bones: stats.bones,
    animations: stats.animations.length,
    textures: stats.textures.count
  }
}
