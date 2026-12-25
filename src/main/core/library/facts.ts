// For FBX / OBJ, which the mesh worker cannot read. FBXLoader caps influences at 4.

import type { MeshStats } from '@shared/domain/asset'
import type { RendererModelFacts } from '@shared/ipc/contract'

export function isQuadDominant(polygons: MeshStats['polygons']): boolean {
  if (polygons === null) return false
  const total = polygons.triangles + polygons.quads + polygons.ngons
  return polygons.quads > 0 && polygons.quads * 2 > total
}

/** `drawCalls` (lower bound) and `maxMeshVertices` (upper bound) are estimates. */
export function meshStatsFromRendererFacts(facts: RendererModelFacts, fileBytes: number): MeshStats {
  const [minX, minY, minZ] = facts.bboxMin
  const [maxX, maxY, maxZ] = facts.bboxMax
  return {
    triangles: facts.triangles,
    vertices: facts.vertices,
    drawCalls: Math.max(facts.meshes, facts.materials),
    maxMeshVertices: facts.vertices,
    lodTriangles: [facts.triangles],
    colliderNodes: [],
    uv0: { present: true, outOfRangeShare: 0 },
    polygons: facts.polygons,
    measuredBy: 'renderer',
    meshes: facts.meshes,
    materials: facts.materials,
    textures: [],
    bboxMin: [minX, minY, minZ],
    bboxMax: [maxX, maxY, maxZ],
    size: [Math.max(0, maxX - minX), Math.max(0, maxY - minY), Math.max(0, maxZ - minZ)],
    hasSkin: facts.hasSkin,
    bones: facts.bones,
    maxInfluences: facts.hasSkin ? 4 : 0,
    animations: facts.animations,
    fileBytes
  }
}
