// 拆件建模: what the mesh worker measures on a part: open edges, shells, size, relief and eye bands (G1–G7).

/** Length of edges above the dihedral threshold over sqrt(surface area), per half of the head. */
export interface ReliefIndex {
  /** G5: eye band of the face half, 40–75 % of the height, central 70 % of the width. null = no triangles there */
  band: number | null
  /** G6: eye band of the other half. */
  backBand: number | null
  /** The index grows as a mesh gets coarser. */
  triangles: number
}

export interface HoleLoop {
  edges: number
  extentShare: number
}

/** G1: open boundary as loops. Small ones are capped by post-processing (`LOCAL_RULES.capHoles`). */
export interface PartHoles {
  /** 飞边: triangles with one open edge and the others over-shared, trimmed before the loops are measured. */
  flapTriangles: number
  count: number
  loops: HoleLoop[]
  /** Open edges in no simple loop (holes touching at a vertex, non-manifold rims). */
  ambiguousEdges: number
}

export interface PartNodeReport {
  name: string
  triangles: number
  boundaryEdges: number
  shells: number
  /** Bounding box in file units, x / y / z. */
  size: [number, number, number]
  holes: PartHoles
  relief: ReliefIndex | null
  /**
   * G6 for the texture: share of texels under the back eye band farther than `PAINT_FEATURE_DISTANCE` from the median
   * colour. null = no readable base colour
   */
  paint: number | null
  /** G7: ripples of the skull, RMS over the mean radius, worst sector at the back. null = too few height bins */
  waviness: number | null
}

export interface PartMeshReport {
  nodes: PartNodeReport[]
}
