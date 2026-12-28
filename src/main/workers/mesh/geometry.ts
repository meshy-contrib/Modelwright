// `WorkPrim`s are in world space (extracted by scene.ts).

import type { Material } from '@gltf-transform/core'
import type { Variant } from '@gltf-transform/extensions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { normalizeNormals } from './math'

export interface VariantMapping {
  material: Material
  variants: Variant[]
}

export interface WorkPrim {
  material: Material | null
  position: Float32Array
  normal: Float32Array | null
  uv0: Float32Array | null
  uv1: Float32Array | null
  /** Linear RGBA. */
  color: Float32Array | null
  indices: Uint32Array
  /** KHR_materials_variants (红漆 / 蓝漆 of a chair). */
  variants?: VariantMapping[]
}

export function variantsOf(p: WorkPrim): { variants?: VariantMapping[] } {
  return p.variants !== undefined && p.variants.length > 0 ? { variants: p.variants } : {}
}

export function vertexCount(p: WorkPrim): number {
  return p.position.length / 3
}

export function triangleCount(p: WorkPrim): number {
  return p.indices.length / 3
}

export function totalTriangles(prims: readonly WorkPrim[]): number {
  let n = 0
  for (const p of prims) n += p.indices.length / 3
  return n
}

export function totalVertices(prims: readonly WorkPrim[]): number {
  let n = 0
  for (const p of prims) n += p.position.length / 3
  return n
}

export function clonePrim(p: WorkPrim): WorkPrim {
  return {
    material: p.material,
    position: p.position.slice(),
    normal: p.normal ? p.normal.slice() : null,
    uv0: p.uv0 ? p.uv0.slice() : null,
    uv1: p.uv1 ? p.uv1.slice() : null,
    color: p.color ? p.color.slice() : null,
    indices: p.indices.slice(),
    ...variantsOf(p)
  }
}

function attributeList(p: WorkPrim): Array<{ key: 'position' | 'normal' | 'uv0' | 'uv1' | 'color'; size: number; data: Float32Array }> {
  const list: Array<{ key: 'position' | 'normal' | 'uv0' | 'uv1' | 'color'; size: number; data: Float32Array }> = [
    { key: 'position', size: 3, data: p.position }
  ]
  if (p.normal) list.push({ key: 'normal', size: 3, data: p.normal })
  if (p.uv0) list.push({ key: 'uv0', size: 2, data: p.uv0 })
  if (p.uv1) list.push({ key: 'uv1', size: 2, data: p.uv1 })
  if (p.color) list.push({ key: 'color', size: 4, data: p.color })
  return list
}

/** New vertex `i` is a copy of old vertex `source[i]`. `remap`: old vertex -> new vertex. */
function rebuildVertices(p: WorkPrim, source: Uint32Array, count: number, remap: Uint32Array | Int32Array): void {
  for (const attr of attributeList(p)) {
    const out = new Float32Array(count * attr.size)
    for (let i = 0; i < count; i++) {
      const s = source[i]! * attr.size
      const d = i * attr.size
      for (let k = 0; k < attr.size; k++) out[d + k] = attr.data[s + k]!
    }
    p[attr.key] = out
  }
  const idx = p.indices
  for (let i = 0; i < idx.length; i++) idx[i] = remap[idx[i]!]!
}

/** Vertices no triangle uses would count in the bounds. */
export function dropUnusedVertices(p: WorkPrim): void {
  const used = new Uint8Array(vertexCount(p))
  let count = 0
  const idx = p.indices
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i]!
    if (used[v] === 0) {
      used[v] = 1
      count++
    }
  }
  if (count < used.length) compactPrim(p)
}

export function compactPrim(p: WorkPrim): void {
  const n = vertexCount(p)
  const remap = new Int32Array(n).fill(-1)
  const source = new Uint32Array(n)
  let count = 0
  const idx = p.indices
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i]!
    if (remap[v] === -1) {
      remap[v] = count
      source[count++] = v
    }
  }
  if (count === n) {
    let identity = true
    for (let i = 0; i < n; i++) {
      if (remap[i] !== i) {
        identity = false
        break
      }
    }
    if (identity) return
  }
  rebuildVertices(p, source, count, remap)
}

/** Merges bitwise identical vertices, seams and hard edges stay. */
export function weldPrim(p: WorkPrim): void {
  const n = vertexCount(p)
  if (n === 0) return
  const attrs = attributeList(p)
  let stride = 0
  for (const a of attrs) stride += a.size
  const rows = new Float32Array(n * stride)
  let offset = 0
  for (const a of attrs) {
    for (let i = 0; i < n; i++) {
      // `+ 0` turns -0 into +0
      for (let k = 0; k < a.size; k++) rows[i * stride + offset + k] = a.data[i * a.size + k]! + 0
    }
    offset += a.size
  }
  const bits = new Uint32Array(rows.buffer)
  let tableSize = 1
  while (tableSize < n * 2) tableSize <<= 1
  const mask = tableSize - 1
  const table = new Int32Array(tableSize).fill(-1)
  const remap = new Uint32Array(n)
  const source = new Uint32Array(n)
  let unique = 0
  for (let i = 0; i < n; i++) {
    const base = i * stride
    let h = 2166136261
    for (let k = 0; k < stride; k++) h = Math.imul(h ^ bits[base + k]!, 16777619)
    let slot = (h >>> 0) & mask
    for (;;) {
      const e = table[slot]!
      if (e === -1) {
        table[slot] = i
        remap[i] = unique
        source[unique++] = i
        break
      }
      const eb = e * stride
      let same = true
      for (let k = 0; k < stride; k++) {
        if (bits[eb + k] !== bits[base + k]) {
          same = false
          break
        }
      }
      if (same) {
        remap[i] = remap[e]!
        break
      }
      slot = (slot + 1) & mask
    }
  }
  if (unique < n) rebuildVertices(p, source, unique, remap)
}

/** Area-weighted, shared across vertices at the same position (UV seams do not crease). */
export function computeSmoothNormals(p: WorkPrim): void {
  const n = vertexCount(p)
  const pos = p.position
  const remap = MeshoptSimplifier.generatePositionRemap(pos, 3)
  const acc = new Float64Array(n * 3)
  const idx = p.indices
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (let k = 0; k < 3; k++) {
      const v = remap[idx[t + k]!]! * 3
      acc[v] = acc[v]! + nx
      acc[v + 1] = acc[v + 1]! + ny
      acc[v + 2] = acc[v + 2]! + nz
    }
  }
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const s = remap[i]! * 3
    out[i * 3] = acc[s]!
    out[i * 3 + 1] = acc[s + 1]!
    out[i * 3 + 2] = acc[s + 2]!
  }
  normalizeNormals(out)
  p.normal = out
}

export function flatShadePrim(p: WorkPrim): void {
  const idx = p.indices
  const count = idx.length
  const source = new Uint32Array(count)
  for (let i = 0; i < count; i++) source[i] = idx[i]!
  const identity = new Uint32Array(vertexCount(p))
  for (let i = 0; i < identity.length; i++) identity[i] = i
  rebuildVertices(p, source, count, identity)
  const next = new Uint32Array(count)
  for (let i = 0; i < count; i++) next[i] = i
  p.indices = next
  const pos = p.position
  const normal = new Float32Array(count * 3)
  for (let t = 0; t < count; t += 3) {
    const a = t * 3, b = a + 3, c = a + 6
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (let k = 0; k < 3; k++) {
      normal[a + k * 3] = nx
      normal[a + k * 3 + 1] = ny
      normal[a + k * 3 + 2] = nz
    }
  }
  normalizeNormals(normal)
  p.normal = normal
}

export function reorderPrim(p: WorkPrim): void {
  if (p.indices.length === 0) return
  const [remap, unique] = MeshoptEncoder.reorderMesh(p.indices, true, false)
  // reorderMesh rewrote `p.indices` in place, `remap[old] = new` (0xffffffff for unused vertices)
  const source = new Uint32Array(unique)
  for (let old = 0; old < remap.length; old++) {
    const to = remap[old]!
    if (to !== 0xffffffff) source[to] = old
  }
  const identity = new Uint32Array(unique)
  for (let i = 0; i < unique; i++) identity[i] = i
  rebuildVertices(p, source, unique, identity)
}

/** Gives prims one attribute layout: normals computed where missing, UVs zero-filled, colours white. */
function harmonizeGroup(prims: WorkPrim[]): void {
  const anyUv0 = prims.some((p) => p.uv0 !== null)
  const allUv1 = prims.every((p) => p.uv1 !== null)
  const anyColor = prims.some((p) => p.color !== null)
  for (const p of prims) {
    const n = vertexCount(p)
    if (p.normal === null) computeSmoothNormals(p)
    if (anyUv0 && p.uv0 === null) p.uv0 = new Float32Array(n * 2)
    if (!allUv1) p.uv1 = null
    if (anyColor && p.color === null) p.color = new Float32Array(n * 4).fill(1)
  }
}

function mergePrims(prims: WorkPrim[]): WorkPrim {
  const first = prims[0]!
  if (prims.length === 1) return first
  harmonizeGroup(prims)
  const verts = totalVertices(prims)
  let indexCount = 0
  for (const p of prims) indexCount += p.indices.length
  const out: WorkPrim = {
    material: first.material,
    position: new Float32Array(verts * 3),
    normal: first.normal ? new Float32Array(verts * 3) : null,
    uv0: first.uv0 ? new Float32Array(verts * 2) : null,
    uv1: first.uv1 ? new Float32Array(verts * 2) : null,
    color: first.color ? new Float32Array(verts * 4) : null,
    indices: new Uint32Array(indexCount),
    ...variantsOf(first)
  }
  let v = 0
  let i = 0
  for (const p of prims) {
    out.position.set(p.position, v * 3)
    if (out.normal && p.normal) out.normal.set(p.normal, v * 3)
    if (out.uv0 && p.uv0) out.uv0.set(p.uv0, v * 2)
    if (out.uv1 && p.uv1) out.uv1.set(p.uv1, v * 2)
    if (out.color && p.color) out.color.set(p.color, v * 4)
    for (let k = 0; k < p.indices.length; k++) out.indices[i + k] = p.indices[k]! + v
    v += vertexCount(p)
    i += p.indices.length
  }
  return out
}

export function joinByMaterial(prims: WorkPrim[]): WorkPrim[] {
  const ids = new Map<object, number>()
  const id = (o: object): number => {
    let n = ids.get(o)
    if (n === undefined) ids.set(o, (n = ids.size))
    return n
  }
  const keyOf = (p: WorkPrim): string =>
    `${p.material === null ? -1 : id(p.material)}|${(p.variants ?? []).map((m) => `${id(m.material)}:${m.variants.map(id).join(',')}`).join(';')}`
  const groups = new Map<string, WorkPrim[]>()
  for (const p of prims) {
    const key = keyOf(p)
    const g = groups.get(key)
    if (g) g.push(p)
    else groups.set(key, [p])
  }
  const out: WorkPrim[] = []
  for (const g of groups.values()) out.push(mergePrims(g))
  return out
}

export function concatGeometry(prims: readonly WorkPrim[]): { position: Float32Array; indices: Uint32Array; offsets: number[] } {
  const verts = totalVertices(prims)
  let indexCount = 0
  for (const p of prims) indexCount += p.indices.length
  const position = new Float32Array(verts * 3)
  const indices = new Uint32Array(indexCount)
  const offsets: number[] = []
  let v = 0
  let i = 0
  for (const p of prims) {
    offsets.push(v)
    position.set(p.position, v * 3)
    for (let k = 0; k < p.indices.length; k++) indices[i + k] = p.indices[k]! + v
    v += vertexCount(p)
    i += p.indices.length
  }
  return { position, indices, offsets }
}

/** Removes non-finite values (validator: ACCESSOR_INVALID_FLOAT) and the triangles on such positions. */
export function sanitizePrim(p: WorkPrim): void {
  const pos = p.position
  const n = vertexCount(p)
  let bad: Uint8Array | null = null
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(pos[i * 3]!) || !Number.isFinite(pos[i * 3 + 1]!) || !Number.isFinite(pos[i * 3 + 2]!)) {
      bad ??= new Uint8Array(n)
      bad[i] = 1
    }
  }
  for (const data of [p.uv0, p.uv1, p.color]) {
    if (!data) continue
    for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i]!)) data[i] = 0
  }
  if (p.normal) normalizeNormals(p.normal)
  if (bad === null) return
  const idx = p.indices
  const kept = new Uint32Array(idx.length)
  let k = 0
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
    if (bad[a] || bad[b] || bad[c]) continue
    kept[k++] = a
    kept[k++] = b
    kept[k++] = c
  }
  p.indices = kept.slice(0, k)
  compactPrim(p)
}

/** Groups (= engine meshes) of at most `maxVertices`. Larger prims are cut into triangle runs. */
export function splitByVertexLimit(prims: WorkPrim[], maxVertices: number): WorkPrim[][] {
  const pieces: WorkPrim[] = []
  for (const p of prims) {
    if (vertexCount(p) <= maxVertices) {
      pieces.push(p)
      continue
    }
    const n = vertexCount(p)
    const stamp = new Int32Array(n).fill(-1)
    const idx = p.indices
    let chunk = 0
    let used = 0
    let start = 0
    const flush = (end: number): void => {
      if (end <= start) return
      const piece: WorkPrim = { ...clonePrim(p), indices: idx.slice(start, end) }
      compactPrim(piece)
      pieces.push(piece)
    }
    for (let t = 0; t < idx.length; t += 3) {
      let fresh = 0
      for (let k = 0; k < 3; k++) if (stamp[idx[t + k]!] !== chunk) fresh++
      if (used + fresh > maxVertices) {
        flush(t)
        start = t
        chunk++
        used = 0
      }
      for (let k = 0; k < 3; k++) {
        const v = idx[t + k]!
        if (stamp[v] !== chunk) {
          stamp[v] = chunk
          used++
        }
      }
    }
    flush(idx.length)
  }
  const groups: WorkPrim[][] = []
  let current: WorkPrim[] = []
  let total = 0
  for (const piece of pieces) {
    const n = vertexCount(piece)
    if (current.length > 0 && total + n > maxVertices) {
      groups.push(current)
      current = []
      total = 0
    }
    current.push(piece)
    total += n
  }
  if (current.length > 0) groups.push(current)
  return groups
}
