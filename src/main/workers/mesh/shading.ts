// A collapse keeps the surviving vertex's normal, and faces that lost their bevel are then lit like a pillow. Every
// corner takes the original's normal just inside it. Vertices with different answers are split.

import { vertexCount } from './geometry'
import type { WorkPrim } from './geometry'
import type { SurfaceGrid } from './deviation'

const KEEP_WITHIN_DEGREES = 12
const GROUP_WITHIN_DEGREES = 25
/** Sample point between the corner (0) and the triangle's centre (1). */
const INSET = 0.2

/** `slack` is a length: original triangles that much further than the nearest are candidates too. */
export function restoreShading(original: SurfaceGrid, prims: readonly WorkPrim[], slack: number): void {
  const keep = Math.cos((KEEP_WITHIN_DEGREES * Math.PI) / 180)
  const group = Math.cos((GROUP_WITHIN_DEGREES * Math.PI) / 180)
  for (const prim of prims) {
    const normal = prim.normal
    if (normal === null || prim.indices.length === 0) continue
    const pos = prim.position
    const idx = prim.indices
    const n = vertexCount(prim)
    const wanted = new Float32Array(idx.length * 3)
    let any = false
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3
      const cx = (pos[a]! + pos[b]! + pos[c]!) / 3, cy = (pos[a + 1]! + pos[b + 1]! + pos[c + 1]!) / 3, cz = (pos[a + 2]! + pos[b + 2]! + pos[c + 2]!) / 3
      const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
      const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx
      const faceLength = Math.hypot(fx, fy, fz)
      if (!(faceLength > 0)) continue
      for (let k = 0; k < 3; k++) {
        const v = idx[t + k]! * 3
        const px = pos[v]! + (cx - pos[v]!) * INSET, py = pos[v + 1]! + (cy - pos[v + 1]!) * INSET, pz = pos[v + 2]! + (cz - pos[v + 2]!) * INSET
        const nearest = original.nearest(px, py, pz)
        if (nearest === null) continue
        // the candidate that faces most like this triangle. Ones facing away are another surface
        let best = 0
        let x = 0, y = 0, z = 0
        original.near(px, py, pz, Math.sqrt(nearest.d2) + slack, (hit) => {
          const source = original.prims[hit.prim]!
          if (source.normal === null) return
          const i = source.indices[hit.triangle * 3]! * 3, j = source.indices[hit.triangle * 3 + 1]! * 3, l = source.indices[hit.triangle * 3 + 2]! * 3
          const nx = source.normal[i]! * hit.u + source.normal[j]! * hit.v + source.normal[l]! * hit.w
          const ny = source.normal[i + 1]! * hit.u + source.normal[j + 1]! * hit.v + source.normal[l + 1]! * hit.w
          const nz = source.normal[i + 2]! * hit.u + source.normal[j + 2]! * hit.v + source.normal[l + 2]! * hit.w
          const length = Math.hypot(nx, ny, nz)
          if (!(length > 1e-6)) return
          const facing = (nx * fx + ny * fy + nz * fz) / (length * faceLength)
          if (facing > best) {
            best = facing
            x = nx / length
            y = ny / length
            z = nz / length
          }
        })
        if (!(best > 0)) continue
        const o = (t + k) * 3
        wanted[o] = x
        wanted[o + 1] = y
        wanted[o + 2] = z
        any = true
      }
    }
    if (!any) continue

    // corners per vertex, a linked list through `next`
    const head = new Int32Array(n).fill(-1)
    const next = new Int32Array(idx.length).fill(-1)
    for (let corner = idx.length - 1; corner >= 0; corner--) {
      const v = idx[corner]!
      next[corner] = head[v]!
      head[v] = corner
    }
    // new vertices as [copy of vertex, nx, ny, nz]. The first group of a vertex reuses the vertex
    const extra: number[] = []
    const groups: Array<{ x: number; y: number; z: number; corners: number[] }> = []
    for (let v = 0; v < n; v++) {
      let fits = true
      for (let corner = head[v]!; corner !== -1; corner = next[corner]!) {
        const o = corner * 3
        const x = wanted[o]!, y = wanted[o + 1]!, z = wanted[o + 2]!
        if (x === 0 && y === 0 && z === 0) continue
        if (x * normal[v * 3]! + y * normal[v * 3 + 1]! + z * normal[v * 3 + 2]! < keep) {
          fits = false
          break
        }
      }
      if (fits) continue
      groups.length = 0
      for (let corner = head[v]!; corner !== -1; corner = next[corner]!) {
        const o = corner * 3
        const x = wanted[o]!, y = wanted[o + 1]!, z = wanted[o + 2]!
        if (x === 0 && y === 0 && z === 0) continue
        let home: (typeof groups)[number] | undefined
        for (const candidate of groups) {
          const length = Math.hypot(candidate.x, candidate.y, candidate.z)
          if (length > 0 && (x * candidate.x + y * candidate.y + z * candidate.z) / length >= group) {
            home = candidate
            break
          }
        }
        if (home === undefined) groups.push({ x, y, z, corners: [corner] })
        else {
          home.x += x
          home.y += y
          home.z += z
          home.corners.push(corner)
        }
      }
      groups.forEach((g, index) => {
        const length = Math.hypot(g.x, g.y, g.z)
        if (!(length > 0)) return
        if (index === 0) {
          normal[v * 3] = g.x / length
          normal[v * 3 + 1] = g.y / length
          normal[v * 3 + 2] = g.z / length
          return
        }
        const copy = n + extra.length / 4
        extra.push(v, g.x / length, g.y / length, g.z / length)
        for (const corner of g.corners) idx[corner] = copy
      })
    }
    if (extra.length === 0) continue

    const count = extra.length / 4
    const grow = (data: Float32Array | null, size: number): Float32Array | null => {
      if (data === null) return null
      const out = new Float32Array((n + count) * size)
      out.set(data)
      for (let i = 0; i < count; i++) {
        const from = extra[i * 4]! * size
        for (let k = 0; k < size; k++) out[(n + i) * size + k] = data[from + k]!
      }
      return out
    }
    prim.position = grow(prim.position, 3) ?? prim.position
    prim.uv0 = grow(prim.uv0, 2)
    prim.uv1 = grow(prim.uv1, 2)
    prim.color = grow(prim.color, 4)
    const normals = grow(normal, 3) ?? normal
    for (let i = 0; i < count; i++) {
      normals[(n + i) * 3] = extra[i * 4 + 1]!
      normals[(n + i) * 3 + 1] = extra[i * 4 + 2]!
      normals[(n + i) * 3 + 2] = extra[i * 4 + 3]!
    }
    prim.normal = normals
  }
}
