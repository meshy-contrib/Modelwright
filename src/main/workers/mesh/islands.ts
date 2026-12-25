// Attribute islands: triangles connected through shared vertices after the bitwise weld, split at UV seams and hard
// edges. A small island (corner cap, window, rivet) is smeared by one collapse across its border.

import { MeshoptSimplifier } from 'meshoptimizer'
import { concatGeometry, vertexCount } from './geometry'
import type { WorkPrim } from './geometry'

/** 1 = vertex of an island below `maxShare` of the surface, or at the same position across its border. */
export function smallIslandVertices(prims: readonly WorkPrim[], maxShare: number): Array<Uint8Array | null> {
  const marks = prims.map((p) => new Uint8Array(vertexCount(p)))
  const areas: Float64Array[] = []
  const roots: Int32Array[] = []
  let total = 0
  for (const prim of prims) {
    const n = vertexCount(prim)
    const parent = new Int32Array(n)
    for (let i = 0; i < n; i++) parent[i] = i
    const find = (x: number): number => {
      let r = x
      while (parent[r] !== r) r = parent[r]!
      while (parent[x] !== r) {
        const next = parent[x]!
        parent[x] = r
        x = next
      }
      return r
    }
    const idx = prim.indices
    for (let t = 0; t + 2 < idx.length; t += 3) {
      parent[find(idx[t]!)] = find(idx[t + 1]!)
      parent[find(idx[t + 1]!)] = find(idx[t + 2]!)
    }
    const area = new Float64Array(n)
    const pos = prim.position
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3
      const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
      const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
      const size = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      if (!Number.isFinite(size)) continue
      area[find(idx[t]!)] = area[find(idx[t]!)]! + size
      total += size
    }
    const root = new Int32Array(n)
    for (let i = 0; i < n; i++) root[i] = find(i)
    areas.push(area)
    roots.push(root)
  }
  if (!(total > 0)) return prims.map(() => null)

  let any = false
  const limit = total * maxShare
  prims.forEach((prim, p) => {
    const mark = marks[p]!
    const area = areas[p]!
    const root = roots[p]!
    const idx = prim.indices
    for (let i = 0; i < idx.length; i++) {
      const v = idx[i]!
      if (area[root[v]!]! < limit) {
        mark[v] = 1
        any = true
      }
    }
  })
  if (!any) return prims.map(() => null)

  const { position, offsets } = concatGeometry(prims)
  const remap = MeshoptSimplifier.generatePositionRemap(position, 3)
  const touched = new Uint8Array(remap.length)
  prims.forEach((_, p) => {
    const mark = marks[p]!
    const base = offsets[p]!
    for (let i = 0; i < mark.length; i++) if (mark[i]) touched[remap[base + i]!] = 1
  })
  return prims.map((_, p) => {
    const mark = marks[p]!
    const base = offsets[p]!
    let used = false
    for (let i = 0; i < mark.length; i++) {
      if (touched[remap[base + i]!]) {
        mark[i] = 1
        used = true
      }
    }
    return used ? mark : null
  })
}
