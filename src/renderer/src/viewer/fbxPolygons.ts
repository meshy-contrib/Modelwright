// Quads and n-gons of an FBX 7.x file, binary or ASCII. FBXLoader triangulates everything.
// `Vertices` is float64 xyz, `PolygonVertexIndex` int32: a negative `v` closes a polygon with `~v`.
import { unzlibSync } from 'fflate'

export interface FbxPolygonMesh {
  name: string
  modelIds: number[]
  modelNames: string[]
  /** xyz in file units, with the Model's geometric transform applied as in FBXLoader. */
  positions: Float32Array
  /** Unique boundary edges as pairs of indices into `positions`. */
  edges: Uint32Array
  triangles: number
  quads: number
  ngons: number
}

export interface FbxAnimationStack {
  name: string
  start: number | null
  stop: number | null
}

export interface FbxPolygonData {
  animationStacks: FbxAnimationStack[]
  meshes: FbxPolygonMesh[]
}

type FbxValue = number | bigint | string | boolean | Uint8Array | Float64Array | Float32Array | Int32Array | BigInt64Array

interface FbxNode {
  name: string
  props: FbxValue[]
  children: FbxNode[]
}

const KEEP = new Set(['Objects', 'Connections', 'Geometry', 'Model', 'AnimationStack', 'C', 'Properties70', 'P', 'Vertices', 'PolygonVertexIndex', 'a'])

/** FBX time units (KTime) per second. */
const KTIME_PER_SECOND = 46186158000

const BINARY_MAGIC = 'Kaydara FBX Binary  '

export function isBinaryFbx(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 27) return false
  const head = new Uint8Array(buffer, 0, BINARY_MAGIC.length)
  for (let i = 0; i < BINARY_MAGIC.length; i++) if (head[i] !== BINARY_MAGIC.charCodeAt(i)) return false
  return true
}

// binary: 27-byte header, node records with 32-bit offsets (64-bit from version 7500), arrays raw or zlib

function parseBinary(buffer: ArrayBuffer): FbxNode[] {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const size = buffer.byteLength
  const wide = view.getUint32(23, true) >= 7500 // file version
  const recordHeader = wide ? 25 : 13
  const decoder = new TextDecoder()
  let offset = 27

  const word = (): number => {
    if (wide) {
      const v = Number(view.getBigUint64(offset, true))
      offset += 8
      return v
    }
    const v = view.getUint32(offset, true)
    offset += 4
    return v
  }

  const array = (elementSize: number): ArrayBuffer => {
    const length = view.getUint32(offset, true)
    const encoding = view.getUint32(offset + 4, true)
    const stored = view.getUint32(offset + 8, true)
    offset += 12
    const byteLength = length * elementSize
    let out: Uint8Array
    if (encoding === 0) {
      out = bytes.slice(offset, offset + byteLength)
    } else if (encoding === 1) {
      out = unzlibSync(bytes.subarray(offset, offset + stored), { out: new Uint8Array(byteLength) })
    } else {
      throw new Error(`FBX: unknown array encoding ${encoding}`)
    }
    offset += stored
    if (out.byteLength < byteLength) throw new Error('FBX: truncated array property')
    return out.byteOffset === 0 && out.byteLength === out.buffer.byteLength
      ? (out.buffer as ArrayBuffer)
      : (out.buffer.slice(out.byteOffset, out.byteOffset + byteLength) as ArrayBuffer)
  }

  const property = (): FbxValue => {
    const type = bytes[offset++]
    switch (type) {
      case 0x59: { // Y int16
        const v = view.getInt16(offset, true)
        offset += 2
        return v
      }
      case 0x43: { // C bool
        const v = bytes[offset] !== 0
        offset += 1
        return v
      }
      case 0x49: { // I int32
        const v = view.getInt32(offset, true)
        offset += 4
        return v
      }
      case 0x46: { // F float32
        const v = view.getFloat32(offset, true)
        offset += 4
        return v
      }
      case 0x44: { // D float64
        const v = view.getFloat64(offset, true)
        offset += 8
        return v
      }
      case 0x4c: { // L int64
        const v = view.getBigInt64(offset, true)
        offset += 8
        return v
      }
      case 0x66: // f
        return new Float32Array(array(4))
      case 0x64: // d
        return new Float64Array(array(8))
      case 0x69: // i
        return new Int32Array(array(4))
      case 0x6c: // l
        return new BigInt64Array(array(8))
      case 0x62: // b
        return new Uint8Array(array(1))
      case 0x53: // S string
      case 0x52: { // R raw
        const length = view.getUint32(offset, true)
        offset += 4
        const slice = bytes.subarray(offset, offset + length)
        offset += length
        return type === 0x53 ? decoder.decode(slice) : slice
      }
      default:
        throw new Error(`FBX: unknown property type 0x${(type ?? 0).toString(16)} at offset ${offset - 1}`)
    }
  }

  const node = (): FbxNode | null => {
    const end = word()
    const propertyCount = word()
    word()
    const nameLength = bytes[offset++] ?? 0
    if (end === 0) return null // NULL record
    if (end > size || end < offset) throw new Error('FBX: corrupt node record')
    let name = ''
    for (let i = 0; i < nameLength; i++) name += String.fromCharCode(bytes[offset + i] ?? 0)
    offset += nameLength
    const result: FbxNode = { name, props: [], children: [] }
    if (!KEEP.has(name)) {
      offset = end
      return result
    }
    for (let i = 0; i < propertyCount; i++) result.props.push(property())
    while (offset + recordHeader <= end) {
      const child = node()
      if (child === null) break
      if (KEEP.has(child.name)) result.children.push(child)
    }
    offset = end
    return result
  }

  const nodes: FbxNode[] = []
  while (offset + recordHeader <= size) {
    const n = node()
    if (n === null) break
    if (KEEP.has(n.name)) nodes.push(n)
  }
  return nodes
}

// ASCII

const C_TAB = 9
const C_LF = 10
const C_CR = 13
const C_SPACE = 32
const C_QUOTE = 34
const C_STAR = 42
const C_COMMA = 44
const C_COLON = 58
const C_SEMI = 59
const C_OPEN = 123
const C_CLOSE = 125

function parseAscii(text: string): FbxNode[] {
  const length = text.length
  let pos = 0

  const isSpace = (c: number): boolean => c === C_SPACE || c === C_TAB || c === C_CR || c === C_LF
  const skip = (): void => {
    for (;;) {
      while (pos < length && isSpace(text.charCodeAt(pos))) pos++
      if (pos < length && text.charCodeAt(pos) === C_SEMI) {
        while (pos < length && text.charCodeAt(pos) !== C_LF) pos++
        continue
      }
      return
    }
  }
  const skipInline = (): void => {
    while (pos < length && (text.charCodeAt(pos) === C_SPACE || text.charCodeAt(pos) === C_TAB)) pos++
  }
  const skipString = (): void => {
    pos++ // opening quote
    while (pos < length && text.charCodeAt(pos) !== C_QUOTE) pos++
    pos++
  }
  const skipBlock = (): void => {
    let depth = 0
    while (pos < length) {
      const c = text.charCodeAt(pos)
      if (c === C_QUOTE) {
        skipString()
        continue
      }
      if (c === C_OPEN) depth++
      else if (c === C_CLOSE) {
        depth--
        if (depth === 0) {
          pos++
          return
        }
      }
      pos++
    }
  }
  const skipNode = (): void => {
    while (pos < length) {
      const c = text.charCodeAt(pos)
      if (c === C_QUOTE) {
        skipString()
        continue
      }
      if (c === C_OPEN) {
        skipBlock()
        return
      }
      if (c === C_LF) {
        // values continue on the next line after a trailing comma
        let back = pos - 1
        while (back >= 0 && (text.charCodeAt(back) === C_SPACE || text.charCodeAt(back) === C_TAB || text.charCodeAt(back) === C_CR)) back--
        if (back < 0 || text.charCodeAt(back) !== C_COMMA) return
      }
      if (c === C_CLOSE) return
      pos++
    }
  }
  const readName = (): string => {
    const start = pos
    while (pos < length) {
      const c = text.charCodeAt(pos)
      if (c === C_COLON || isSpace(c) || c === C_OPEN || c === C_CLOSE) break
      pos++
    }
    return text.slice(start, pos)
  }
  const readToken = (): string => {
    const start = pos
    while (pos < length) {
      const c = text.charCodeAt(pos)
      if (c === C_COMMA || isSpace(c) || c === C_OPEN || c === C_CLOSE) break
      pos++
    }
    return text.slice(start, pos)
  }

  const readNumbers = (count: number): Float64Array => {
    const out = new Float64Array(count)
    let n = 0
    while (pos < length && n < count) {
      const c = text.charCodeAt(pos)
      if (c === C_COMMA || isSpace(c)) {
        pos++
        continue
      }
      if (c === C_CLOSE) break
      const token = readToken()
      out[n++] = Number(token)
    }
    return out
  }

  const node = (arrayLength: number): FbxNode | null => {
    skip()
    if (pos >= length || text.charCodeAt(pos) === C_CLOSE) return null
    const name = readName()
    if (pos >= length || text.charCodeAt(pos) !== C_COLON) {
      if (name.length === 0) pos++
      return { name: '', props: [], children: [] }
    }
    pos++ // ':'
    const result: FbxNode = { name, props: [], children: [] }
    if (!KEEP.has(name)) {
      skipNode()
      return result
    }
    if (name === 'a' && arrayLength >= 0) {
      result.props.push(readNumbers(arrayLength))
      return result
    }
    let childArrayLength = -1
    let expectValue = true
    for (;;) {
      skipInline()
      if (pos >= length) break
      const c = text.charCodeAt(pos)
      if (c === C_CR || c === C_LF) {
        if (!expectValue || result.props.length === 0) break
        skip()
        continue
      }
      if (c === C_OPEN || c === C_CLOSE) break
      if (c === C_COMMA) {
        pos++
        expectValue = true
        continue
      }
      if (c === C_QUOTE) {
        const start = pos + 1
        skipString()
        result.props.push(text.slice(start, pos - 1))
      } else if (c === C_STAR) {
        pos++
        childArrayLength = Number(readToken())
      } else {
        const token = readToken()
        if (token.length === 0) {
          pos++
          continue
        }
        const value = Number(token)
        result.props.push(Number.isNaN(value) ? token : value)
      }
      expectValue = false
    }
    skipInline()
    if (pos < length && text.charCodeAt(pos) === C_OPEN) {
      pos++
      for (;;) {
        const child = node(childArrayLength)
        if (child === null) break
        if (child.name === 'a' && childArrayLength >= 0) {
          // `Vertices: *24 { a: … }`: lift the array into the parent's properties
          const values = child.props[0]
          if (values !== undefined) result.props.push(values)
        } else if (KEEP.has(child.name)) {
          result.children.push(child)
        }
      }
      skip()
      if (pos < length && text.charCodeAt(pos) === C_CLOSE) pos++
    }
    return result
  }

  const nodes: FbxNode[] = []
  for (;;) {
    const n = node(-1)
    if (n === null) {
      if (pos >= length) break
      pos++ // stray '}'
      continue
    }
    if (KEEP.has(n.name)) nodes.push(n)
  }
  return nodes
}

// extraction

const toNumber = (v: FbxValue | undefined): number => (typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : Number.NaN)

/** "Name\0\1Class" (binary) or "Class::Name" (ASCII) → "Name" */
function objectName(raw: FbxValue | undefined): string {
  if (typeof raw !== 'string') return ''
  const nul = raw.indexOf('\u0000')
  if (nul >= 0) return raw.slice(0, nul)
  const sep = raw.indexOf('::')
  return sep >= 0 ? raw.slice(sep + 2) : raw
}

function child(node: FbxNode, name: string): FbxNode | undefined {
  for (const c of node.children) if (c.name === name) return c
  return undefined
}

/** Values of a `P: "Name", "type", "label", "flags", v…` entry. */
function property70(node: FbxNode, name: string): number[] | null {
  const props = child(node, 'Properties70')
  if (!props) return null
  for (const p of props.children) {
    if (p.name === 'P' && p.props[0] === name) {
      const out: number[] = []
      for (let i = 4; i < p.props.length; i++) out.push(toNumber(p.props[i]))
      return out
    }
  }
  return null
}

/** three.js orders for FBX `RotationOrder` 0..5, as in FBXLoader. */
const EULER_ORDERS = ['ZYX', 'YZX', 'XZY', 'ZXY', 'YXZ', 'XYZ'] as const

/** Column-major T * R * S of the geometric transform (Euler degrees), null for identity. */
function geometricMatrix(model: FbxNode | undefined): Float64Array | null {
  if (!model) return null
  const t = property70(model, 'GeometricTranslation')
  const r = property70(model, 'GeometricRotation')
  const s = property70(model, 'GeometricScaling')
  if (!t && !r && !s) return null
  const order = EULER_ORDERS[property70(model, 'RotationOrder')?.[0] ?? 0] ?? 'ZYX'
  const rad = Math.PI / 180
  const [x, y, z] = [(r?.[0] ?? 0) * rad, (r?.[1] ?? 0) * rad, (r?.[2] ?? 0) * rad]
  const rx = [1, 0, 0, 0, Math.cos(x), -Math.sin(x), 0, Math.sin(x), Math.cos(x)]
  const ry = [Math.cos(y), 0, Math.sin(y), 0, 1, 0, -Math.sin(y), 0, Math.cos(y)]
  const rz = [Math.cos(z), -Math.sin(z), 0, Math.sin(z), Math.cos(z), 0, 0, 0, 1]
  const mul = (a: number[], b: number[]): number[] => {
    const o = new Array<number>(9).fill(0)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] = (o[i * 3 + j] ?? 0) + (a[i * 3 + k] ?? 0) * (b[k * 3 + j] ?? 0)
    return o
  }
  const axis: Record<string, number[]> = { X: rx, Y: ry, Z: rz }
  // three's 'ZYX' means R = Rz * Ry * Rx (row-major 3x3 here)
  let m = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  for (const letter of order) m = mul(m, axis[letter] ?? m)
  const sx = s?.[0] ?? 1
  const sy = s?.[1] ?? 1
  const sz = s?.[2] ?? 1
  const e = (i: number): number => m[i] ?? 0
  return new Float64Array([
    e(0) * sx, e(3) * sx, e(6) * sx, 0,
    e(1) * sy, e(4) * sy, e(7) * sy, 0,
    e(2) * sz, e(5) * sz, e(8) * sz, 0,
    t?.[0] ?? 0, t?.[1] ?? 0, t?.[2] ?? 0, 1
  ])
}

interface Topology {
  edges: Uint32Array
  triangles: number
  quads: number
  ngons: number
}

function topology(polygonVertexIndex: ArrayLike<number>, vertexCount: number): Topology {
  const count = polygonVertexIndex.length
  const keys = new Float64Array(count) // one edge per polygon corner
  let used = 0
  let triangles = 0
  let quads = 0
  let ngons = 0
  let start = 0
  const base = Math.max(vertexCount, 1)
  const index = (k: number): number => {
    const v = polygonVertexIndex[k] ?? 0
    return v < 0 ? ~v : v
  }
  for (let k = 0; k < count; k++) {
    if ((polygonVertexIndex[k] ?? 0) >= 0) continue
    const corners = k - start + 1
    if (corners >= 3) {
      if (corners === 3) triangles++
      else if (corners === 4) quads++
      else ngons++
    }
    if (corners >= 2) {
      for (let c = 0; c < corners; c++) {
        if (corners === 2 && c === 1) break // a 2-corner "polygon" is a loose edge
        const a = index(start + c)
        const b = index(start + ((c + 1) % corners))
        if (a === b || a >= base || b >= base) continue
        keys[used++] = a < b ? a * base + b : b * base + a
      }
    }
    start = k + 1
  }
  const sorted = keys.subarray(0, used).sort()
  let unique = 0
  for (let k = 0; k < used; k++) if (k === 0 || sorted[k] !== sorted[k - 1]) unique++
  const edges = new Uint32Array(unique * 2)
  let e = 0
  for (let k = 0; k < used; k++) {
    const key = sorted[k] ?? 0
    if (k > 0 && key === sorted[k - 1]) continue
    const lo = Math.floor(key / base)
    edges[e++] = lo
    edges[e++] = key - lo * base
  }
  return { edges, triangles, quads, ngons }
}

/** Throws when the buffer is not an FBX; `meshes` is empty for an FBX without mesh geometry. */
export function extractFbxPolygons(buffer: ArrayBuffer): FbxPolygonData {
  let nodes: FbxNode[]
  if (isBinaryFbx(buffer)) {
    nodes = parseBinary(buffer)
  } else {
    const text = new TextDecoder().decode(buffer)
    if (!/FBXHeaderExtension|FBXVersion|^\s*; FBX/.test(text.slice(0, 4096))) throw new Error('not an FBX file')
    nodes = parseAscii(text)
  }

  const top = (name: string): FbxNode | undefined => nodes.find((n) => n.name === name)
  const objects = top('Objects')
  const connections = top('Connections')

  const models = new Map<number, FbxNode>()
  const geometries: FbxNode[] = []
  const animationStacks: FbxAnimationStack[] = []
  const seconds = (node: FbxNode, name: string): number | null => {
    const value = property70(node, name)?.[0]
    return value !== undefined && Number.isFinite(value) ? value / KTIME_PER_SECOND : null
  }
  for (const n of objects?.children ?? []) {
    if (n.name === 'Model') models.set(toNumber(n.props[0]), n)
    else if (n.name === 'Geometry' && n.props[2] === 'Mesh') geometries.push(n)
    else if (n.name === 'AnimationStack') animationStacks.push({ name: objectName(n.props[1]), start: seconds(n, 'LocalStart'), stop: seconds(n, 'LocalStop') })
  }
  const parents = new Map<number, number[]>()
  for (const c of connections?.children ?? []) {
    if (c.name !== 'C' || c.props[0] !== 'OO') continue
    const from = toNumber(c.props[1])
    const to = toNumber(c.props[2])
    const list = parents.get(from)
    if (list) list.push(to)
    else parents.set(from, [to])
  }

  const meshes: FbxPolygonMesh[] = []
  for (const g of geometries) {
    const vertices = child(g, 'Vertices')?.props[0]
    const indices = child(g, 'PolygonVertexIndex')?.props[0]
    if (!(vertices instanceof Float64Array || vertices instanceof Float32Array)) continue
    if (!(indices instanceof Int32Array || indices instanceof Float64Array)) continue
    const modelIds = (parents.get(toNumber(g.props[0])) ?? []).filter((id) => models.has(id))
    const vertexCount = Math.floor(vertices.length / 3)
    const positions = new Float32Array(vertexCount * 3)
    const m = geometricMatrix(models.get(modelIds[0] ?? Number.NaN))
    if (m) {
      const e = (i: number): number => m[i] ?? 0
      for (let v = 0; v < vertexCount; v++) {
        const x = vertices[v * 3] ?? 0
        const y = vertices[v * 3 + 1] ?? 0
        const z = vertices[v * 3 + 2] ?? 0
        positions[v * 3] = e(0) * x + e(4) * y + e(8) * z + e(12)
        positions[v * 3 + 1] = e(1) * x + e(5) * y + e(9) * z + e(13)
        positions[v * 3 + 2] = e(2) * x + e(6) * y + e(10) * z + e(14)
      }
    } else {
      positions.set(vertices.subarray(0, vertexCount * 3))
    }
    const topo = topology(indices, vertexCount)
    meshes.push({
      name: objectName(g.props[1]),
      modelIds,
      modelNames: modelIds.map((id) => objectName(models.get(id)?.props[1])),
      positions,
      edges: topo.edges,
      triangles: topo.triangles,
      quads: topo.quads,
      ngons: topo.ngons
    })
  }
  return { animationStacks, meshes }
}
