// Rescales a binary FBX by rewriting UnitScaleFactor (cm per file unit) in place.
// Tripo returns an FBX rig normalised to 1 m tall with UnitScaleFactor 100.

import { inflateSync } from 'node:zlib'
import { m4Identity, m4Mul } from '@shared/motion/math'
import type { Mat4 } from '@shared/motion/math'

const MAGIC = 'Kaydara FBX Binary  \0'
const VERTICES = 'Vertices'
const VERTEX_ARRAYS_MAX_BYTES = 256 * 1024 * 1024

interface FbxProperty {
  type: string
  value: unknown
  /** Byte offset of the value (after the type code). */
  at: number
}

interface FbxNode {
  name: string
  props: FbxProperty[]
  children: FbxNode[]
}

function readNodes(bytes: Uint8Array): FbxNode[] {
  const text = new TextDecoder('latin1').decode(bytes.subarray(0, 21))
  if (bytes.byteLength < 27 || text !== MAGIC) throw new Error('not a binary FBX file')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // 64-bit record headers since version 7.5
  const wide = view.getUint32(23, true) >= 7500
  const utf8 = new TextDecoder()
  let inflatable = VERTEX_ARRAYS_MAX_BYTES

  /** `vertices`: decode the array. */
  const readProp = (offset: number, vertices: boolean): { prop: FbxProperty; next: number } => {
    const type = String.fromCharCode(bytes[offset] ?? 0)
    const at = offset + 1
    switch (type) {
      case 'Y':
        return { prop: { type, value: view.getInt16(at, true), at }, next: at + 2 }
      case 'C':
        return { prop: { type, value: bytes[at] !== 0, at }, next: at + 1 }
      case 'I':
        return { prop: { type, value: view.getInt32(at, true), at }, next: at + 4 }
      case 'F':
        return { prop: { type, value: view.getFloat32(at, true), at }, next: at + 4 }
      case 'D':
        return { prop: { type, value: view.getFloat64(at, true), at }, next: at + 8 }
      case 'L':
        return { prop: { type, value: view.getBigInt64(at, true), at }, next: at + 8 }
      case 'S':
      case 'R': {
        const length = view.getUint32(at, true)
        const raw = bytes.subarray(at + 4, at + 4 + length)
        return { prop: { type, value: type === 'S' ? utf8.decode(raw) : raw, at }, next: at + 4 + length }
      }
      case 'f':
      case 'd':
      case 'l':
      case 'i':
      case 'b': {
        const count = view.getUint32(at, true)
        const encoding = view.getUint32(at + 4, true)
        const compressed = view.getUint32(at + 8, true)
        let value: unknown = null
        if (type === 'd' && vertices) {
          let raw = bytes.subarray(at + 12, at + 12 + compressed)
          if (encoding === 1) {
            raw = new Uint8Array(inflateSync(raw, { maxOutputLength: Math.max(1, Math.min(count * 8, inflatable)) }))
            inflatable -= raw.byteLength
          }
          const copy = new Uint8Array(raw.byteLength)
          copy.set(raw)
          value = new Float64Array(copy.buffer, 0, Math.min(count, Math.floor(copy.byteLength / 8)))
        }
        return { prop: { type, value, at }, next: at + 12 + compressed }
      }
      default:
        throw new Error(`unknown FBX property type ${JSON.stringify(type)} at ${offset}`)
    }
  }

  /** `limit`: end of the parent record. */
  const readNode = (offset: number, limit: number): { node: FbxNode | null; next: number } => {
    const end = wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true)
    const count = wide ? Number(view.getBigUint64(offset + 8, true)) : view.getUint32(offset + 4, true)
    const header = wide ? 24 : 12
    const nameLength = bytes[offset + header] ?? 0
    if (end === 0) return { node: null, next: offset + header + 1 }
    if (end <= offset || end > limit) throw new Error(`an FBX record at ${offset} ends outside the record that holds it (${end})`)
    const name = new TextDecoder('latin1').decode(bytes.subarray(offset + header + 1, offset + header + 1 + nameLength))
    let at = offset + header + 1 + nameLength
    const props: FbxProperty[] = []
    for (let k = 0; k < count; k++) {
      const { prop, next } = readProp(at, name === VERTICES)
      if (next > end) throw new Error(`an FBX property at ${at} ends outside its record`)
      props.push(prop)
      at = next
    }
    const children: FbxNode[] = []
    while (at < end) {
      const { node, next } = readNode(at, end)
      if (node === null) break
      children.push(node)
      at = next
    }
    return { node: { name, props, children }, next: end }
  }

  const nodes: FbxNode[] = []
  let at = 27
  while (at < bytes.byteLength - (wide ? 25 : 13)) {
    const { node, next } = readNode(at, bytes.byteLength)
    if (node === null) break
    nodes.push(node)
    at = next
  }
  return nodes
}

function properties70(node: FbxNode | undefined): Map<string, FbxProperty[]> {
  const out = new Map<string, FbxProperty[]>()
  const block = node?.children.find((child) => child.name === 'Properties70')
  for (const row of block?.children ?? []) {
    if (row.name !== 'P' || row.props.length < 4) continue
    const key = row.props[0]?.value
    if (typeof key === 'string') out.set(key, row.props.slice(4))
  }
  return out
}

function isUnit(values: FbxProperty[] | undefined): boolean {
  if (values === undefined) return true
  return values.every((p) => typeof p.value !== 'number' || Math.abs(p.value - 1) < 1e-6)
}

// node transforms, column-major 4×4 as in FBXLoader

const IDENTITY = m4Identity()

function translation(v: readonly number[]): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, 1]
}

function axisRotation(axis: 0 | 1 | 2, degrees: number): Mat4 {
  const r = (degrees * Math.PI) / 180
  const c = Math.cos(r), s = Math.sin(r)
  if (axis === 0) return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
  if (axis === 1) return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

/** RotationOrder: 0 XYZ, 1 XZY, 2 YZX, 3 YXZ, 4 ZXY, 5 ZYX (first axis first). 6 (spheric) reads as XYZ. */
const ROTATION_ORDERS: ReadonlyArray<readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2]> = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 2, 0],
  [1, 0, 2],
  [2, 0, 1],
  [2, 1, 0]
]

/** Degrees, the first axis of `order` is applied first. */
function eulerRotation(degrees: readonly number[], order: number): Mat4 {
  const axes = ROTATION_ORDERS[order] ?? ROTATION_ORDERS[0]!
  let m = IDENTITY
  for (const axis of axes) m = m4Mul(axisRotation(axis, degrees[axis] ?? 0), m)
  return m
}

function vec3(p: Map<string, FbxProperty[]>, key: string, fallback: number): number[] {
  const values = p.get(key)
  return [0, 1, 2].map((i) => {
    const v = values?.[i]?.value
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback
  })
}

function isZero(v: readonly number[]): boolean {
  return v.every((x) => Math.abs(x) < 1e-12)
}

/** T · Roff · Rp · Rpre · R · Rpost⁻¹ · Rp⁻¹ · Soff, without scaling. */
function localTransform(p: Map<string, FbxProperty[]>): Mat4 {
  const order = Math.round(vec3(p, 'RotationOrder', 0)[0] ?? 0)
  const pivot = vec3(p, 'RotationPivot', 0)
  let m = translation(vec3(p, 'Lcl Translation', 0))
  m = m4Mul(m, translation(vec3(p, 'RotationOffset', 0)))
  if (!isZero(pivot)) m = m4Mul(m, translation(pivot))
  // pre and post rotation are always XYZ
  m = m4Mul(m, eulerRotation(vec3(p, 'PreRotation', 0), 0))
  m = m4Mul(m, eulerRotation(vec3(p, 'Lcl Rotation', 0), order))
  const post = vec3(p, 'PostRotation', 0)
  // transpose = inverse
  if (!isZero(post)) {
    const r = eulerRotation(post, 0)
    m = m4Mul(m, [r[0]!, r[4]!, r[8]!, 0, r[1]!, r[5]!, r[9]!, 0, r[2]!, r[6]!, r[10]!, 0, 0, 0, 0, 1])
  }
  if (!isZero(pivot)) m = m4Mul(m, translation(pivot.map((v) => -v)))
  return m4Mul(m, translation(vec3(p, 'ScalingOffset', 0)))
}

/** GeometricTranslation · GeometricRotation, children do not inherit it. */
function geometricTransform(p: Map<string, FbxProperty[]>): Mat4 {
  const order = Math.round(vec3(p, 'RotationOrder', 0)[0] ?? 0)
  return m4Mul(translation(vec3(p, 'GeometricTranslation', 0)), eulerRotation(vec3(p, 'GeometricRotation', 0), order))
}

function idOf(prop: FbxProperty | undefined): string | null {
  const v = prop?.value
  return typeof v === 'bigint' || typeof v === 'number' ? String(v) : null
}

export interface FbxMeasure {
  /** Centimetres per unit, null when missing (FBX default 1 = cm). */
  unitScaleFactor: number | null
  unitOffset: number | null
  /** Metres, all geometry under its node transforms. null without geometry. */
  size: [number, number, number] | null
  /** A node carries a scale, `size` is unreliable then. */
  scaled: boolean
}

export function measureFbx(bytes: Uint8Array): FbxMeasure {
  const nodes = readNodes(bytes)
  const settings = properties70(nodes.find((n) => n.name === 'GlobalSettings'))
  const unit = settings.get('UnitScaleFactor')?.[0]
  const unitScaleFactor = unit !== undefined && unit.type === 'D' && typeof unit.value === 'number' && unit.value > 0 ? unit.value : null
  const objects = nodes.find((n) => n.name === 'Objects')
  let scaled = false
  const models = new Map<string, Map<string, FbxProperty[]>>()
  const geometries = new Map<string, Float64Array>()
  for (const object of objects?.children ?? []) {
    const id = idOf(object.props[0])
    if (object.name === 'Model') {
      const p = properties70(object)
      if (id !== null) models.set(id, p)
      const kind = object.props[2]?.value
      // scaled bones are posed by the skin
      if ((kind === 'Mesh' || kind === 'Null') && (!isUnit(p.get('Lcl Scaling')) || !isUnit(p.get('GeometricScaling')))) scaled = true
      continue
    }
    if (object.name !== 'Geometry' || id === null) continue
    const vertices = object.children.find((child) => child.name === 'Vertices')?.props[0]?.value
    if (vertices instanceof Float64Array) geometries.set(id, vertices)
  }
  // object → parents
  const parentsOf = new Map<string, string[]>()
  for (const link of nodes.find((n) => n.name === 'Connections')?.children ?? []) {
    if (link.name !== 'C' || link.props[0]?.value !== 'OO') continue
    const child = idOf(link.props[1])
    const parent = idOf(link.props[2])
    if (child === null || parent === null) continue
    parentsOf.set(child, [...(parentsOf.get(child) ?? []), parent])
  }
  const worldOf = (modelId: string, seen: Set<string>): Mat4 => {
    const p = models.get(modelId)
    if (p === undefined || seen.has(modelId)) return IDENTITY
    seen.add(modelId)
    if (!isUnit(p.get('Lcl Scaling'))) scaled = true
    const parent = (parentsOf.get(modelId) ?? []).find((id) => models.has(id))
    const local = localTransform(p)
    return parent === undefined ? local : m4Mul(worldOf(parent, seen), local)
  }

  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const add = (vertices: Float64Array, m: Mat4): void => {
    for (let i = 0; i + 2 < vertices.length; i += 3) {
      const x = vertices[i] ?? 0, y = vertices[i + 1] ?? 0, z = vertices[i + 2] ?? 0
      for (let axis = 0; axis < 3; axis++) {
        const v = m[axis]! * x + m[4 + axis]! * y + m[8 + axis]! * z + m[12 + axis]!
        if (v < (min[axis] ?? Infinity)) min[axis] = v
        if (v > (max[axis] ?? -Infinity)) max[axis] = v
      }
    }
  }
  for (const [id, vertices] of geometries) {
    const owners = (parentsOf.get(id) ?? []).filter((parent) => models.has(parent))
    if (owners.length === 0) add(vertices, IDENTITY)
    for (const owner of owners) {
      const p = models.get(owner)!
      if (!isUnit(p.get('GeometricScaling'))) scaled = true
      add(vertices, m4Mul(worldOf(owner, new Set()), geometricTransform(p)))
    }
  }
  const metres = (unitScaleFactor ?? 1) / 100
  const size: [number, number, number] | null = Number.isFinite(min[0]) ? [((max[0] ?? 0) - (min[0] ?? 0)) * metres, ((max[1] ?? 0) - (min[1] ?? 0)) * metres, ((max[2] ?? 0) - (min[2] ?? 0)) * metres] : null
  return { unitScaleFactor, unitOffset: unit !== undefined && unit.type === 'D' ? unit.at : null, size, scaled }
}

export function scaleFbxUnits(bytes: Uint8Array, factor: number): Uint8Array {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`bad scale factor ${factor}`)
  const measured = measureFbx(bytes)
  if (measured.unitOffset === null || measured.unitScaleFactor === null) throw new Error('the FBX has no UnitScaleFactor to rewrite')
  const out = new Uint8Array(bytes.byteLength)
  out.set(bytes)
  new DataView(out.buffer).setFloat64(measured.unitOffset, measured.unitScaleFactor * factor, true)
  return out
}

/** FBX geometry is often Z-up under a −90° node, compare sizes with sorted axes. */
export function sortedSizes(size: readonly number[]): number[] {
  return [...size].sort((a, b) => a - b)
}
