// Convex hull with a vertex cap:
//   1. reduce the mesh to extreme points along evenly spread directions
//   2. grow a hull from a tetrahedron, always adding the point that sticks out the most
//   3. scale it about its centroid until every mesh vertex lies inside

export interface HullMesh {
  position: Float32Array
  indices: Uint32Array
  /** Volume before scaling up, closest to the true hull's. */
  fitVolume: number
}

interface Face {
  a: number
  b: number
  c: number
  nx: number
  ny: number
  nz: number
  d: number
  alive: boolean
}

/** The six axes first (tight AABB), then a Fibonacci spiral. */
function directions(count: number): Float64Array {
  const out = new Float64Array(count * 3)
  const axes = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1]
  const fixed = Math.min(6, count)
  for (let i = 0; i < fixed * 3; i++) out[i] = axes[i]!
  const rest = count - fixed
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < rest; i++) {
    const y = 1 - (2 * (i + 0.5)) / rest
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const t = golden * i
    out[(fixed + i) * 3] = Math.cos(t) * r
    out[(fixed + i) * 3 + 1] = y
    out[(fixed + i) * 3 + 2] = Math.sin(t) * r
  }
  return out
}

function supportPool(position: Float32Array, count: number): Float64Array {
  const n = position.length / 3
  const dirs = directions(count)
  const picked = new Set<number>()
  for (let d = 0; d < count; d++) {
    const dx = dirs[d * 3]!, dy = dirs[d * 3 + 1]!, dz = dirs[d * 3 + 2]!
    let best = -Infinity
    let bestIndex = 0
    for (let i = 0; i < n; i++) {
      const s = position[i * 3]! * dx + position[i * 3 + 1]! * dy + position[i * 3 + 2]! * dz
      if (s > best) {
        best = s
        bestIndex = i
      }
    }
    picked.add(bestIndex)
  }
  const out = new Float64Array(picked.size * 3)
  let k = 0
  for (const i of picked) {
    out[k++] = position[i * 3]!
    out[k++] = position[i * 3 + 1]!
    out[k++] = position[i * 3 + 2]!
  }
  return out
}

function makeFace(points: Float64Array, a: number, b: number, c: number): Face {
  const ax = points[a * 3]!, ay = points[a * 3 + 1]!, az = points[a * 3 + 2]!
  const ux = points[b * 3]! - ax, uy = points[b * 3 + 1]! - ay, uz = points[b * 3 + 2]! - az
  const vx = points[c * 3]! - ax, vy = points[c * 3 + 1]! - ay, vz = points[c * 3 + 2]! - az
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
  const l = Math.hypot(nx, ny, nz) || 1
  nx /= l
  ny /= l
  nz /= l
  return { a, b, c, nx, ny, nz, d: nx * ax + ny * ay + nz * az, alive: true }
}

const distance = (f: Face, points: Float64Array, i: number): number =>
  f.nx * points[i * 3]! + f.ny * points[i * 3 + 1]! + f.nz * points[i * 3 + 2]! - f.d

function incrementalHull(points: Float64Array, maxVertices: number): Face[] | null {
  const n = points.length / 3
  if (n < 4) return null
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, points[i * 3]!)
    maxX = Math.max(maxX, points[i * 3]!)
    minY = Math.min(minY, points[i * 3 + 1]!)
    maxY = Math.max(maxY, points[i * 3 + 1]!)
    minZ = Math.min(minZ, points[i * 3 + 2]!)
    maxZ = Math.max(maxZ, points[i * 3 + 2]!)
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
  if (!(diagonal > 0)) return null
  const eps = diagonal * 1e-7

  // tetrahedron: two far-apart points, the farthest from their line, the farthest from that plane
  let p0 = 0
  for (let i = 1; i < n; i++) if (points[i * 3]! < points[p0 * 3]!) p0 = i
  const dist2 = (i: number, j: number): number =>
    (points[i * 3]! - points[j * 3]!) ** 2 + (points[i * 3 + 1]! - points[j * 3 + 1]!) ** 2 + (points[i * 3 + 2]! - points[j * 3 + 2]!) ** 2
  let p1 = p0
  for (let i = 0; i < n; i++) if (dist2(i, p0) > dist2(p1, p0)) p1 = i
  if (p1 === p0) return null
  const ex = points[p1 * 3]! - points[p0 * 3]!, ey = points[p1 * 3 + 1]! - points[p0 * 3 + 1]!, ez = points[p1 * 3 + 2]! - points[p0 * 3 + 2]!
  let p2 = -1
  let bestLine = eps * eps
  for (let i = 0; i < n; i++) {
    const wx = points[i * 3]! - points[p0 * 3]!, wy = points[i * 3 + 1]! - points[p0 * 3 + 1]!, wz = points[i * 3 + 2]! - points[p0 * 3 + 2]!
    const cx = ey * wz - ez * wy, cy = ez * wx - ex * wz, cz = ex * wy - ey * wx
    const area2 = (cx * cx + cy * cy + cz * cz) / (ex * ex + ey * ey + ez * ez)
    if (area2 > bestLine) {
      bestLine = area2
      p2 = i
    }
  }
  if (p2 === -1) return null
  const base = makeFace(points, p0, p1, p2)
  let p3 = -1
  let bestPlane = Math.max(eps, diagonal * 1e-5)
  for (let i = 0; i < n; i++) {
    const d = Math.abs(distance(base, points, i))
    if (d > bestPlane) {
      bestPlane = d
      p3 = i
    }
  }
  if (p3 === -1) return null

  const faces: Face[] = []
  const cx = (points[p0 * 3]! + points[p1 * 3]! + points[p2 * 3]! + points[p3 * 3]!) / 4
  const cy = (points[p0 * 3 + 1]! + points[p1 * 3 + 1]! + points[p2 * 3 + 1]! + points[p3 * 3 + 1]!) / 4
  const cz = (points[p0 * 3 + 2]! + points[p1 * 3 + 2]! + points[p2 * 3 + 2]! + points[p3 * 3 + 2]!) / 4
  const addOriented = (a: number, b: number, c: number): void => {
    const f = makeFace(points, a, b, c)
    if (f.nx * cx + f.ny * cy + f.nz * cz - f.d > 0) faces.push(makeFace(points, a, c, b))
    else faces.push(f)
  }
  addOriented(p0, p1, p2)
  addOriented(p0, p1, p3)
  addOriented(p0, p2, p3)
  addOriented(p1, p2, p3)

  const inHull = new Uint8Array(n)
  inHull[p0] = inHull[p1] = inHull[p2] = inHull[p3] = 1
  const skipped = new Uint8Array(n)
  const hullVertexCount = (): number => {
    const used = new Set<number>()
    for (const f of faces) {
      if (!f.alive) continue
      used.add(f.a)
      used.add(f.b)
      used.add(f.c)
    }
    return used.size
  }

  const insert = (p: number, tolerance: number): boolean => {
    const visible: Face[] = []
    for (const f of faces) if (f.alive && distance(f, points, p) > tolerance) visible.push(f)
    if (visible.length === 0) return false
    const edges = new Set<number>()
    for (const f of visible) {
      edges.add(f.a * n + f.b)
      edges.add(f.b * n + f.c)
      edges.add(f.c * n + f.a)
    }
    const next = new Map<number, number>()
    let horizon = 0
    for (const key of edges) {
      const from = Math.floor(key / n)
      const to = key % n
      if (edges.has(to * n + from)) continue
      if (next.has(from)) return false
      next.set(from, to)
      horizon++
    }
    if (horizon < 3) return false
    const start = next.keys().next().value
    if (start === undefined) return false
    let walked = 0
    let at = start
    do {
      const to = next.get(at)
      if (to === undefined) return false
      at = to
      walked++
    } while (at !== start && walked <= horizon)
    if (at !== start || walked !== horizon) return false
    for (const f of visible) f.alive = false
    for (const [from, to] of next) faces.push(makeFace(points, from, to, p))
    return true
  }

  for (;;) {
    if (hullVertexCount() >= maxVertices) break
    let farthest = -1
    let farthestDistance = eps * 10
    for (let i = 0; i < n; i++) {
      if (inHull[i] || skipped[i]) continue
      let outside = -Infinity
      for (const f of faces) {
        if (!f.alive) continue
        const d = distance(f, points, i)
        if (d > outside) outside = d
      }
      if (outside > farthestDistance) {
        farthestDistance = outside
        farthest = i
      }
    }
    if (farthest === -1) break
    // faces `p` lies on (within eps) go too, else fans get zero-area triangles
    if (insert(farthest, -eps) || insert(farthest, eps)) inHull[farthest] = 1
    else skipped[farthest] = 1
  }
  return faces.filter((f) => f.alive)
}

/** Contains every input vertex. null for fewer than four points or a flat / linear cloud. */
export function convexHull(position: Float32Array, maxVertices: number): HullMesh | null {
  const cap = Math.max(4, Math.floor(maxVertices))
  if (position.length < 12) return null
  const pool = supportPool(position, 256)
  const faces = incrementalHull(pool, cap)
  if (faces === null || faces.length < 4) return null

  const remap = new Map<number, number>()
  const verts: number[] = []
  const indices = new Uint32Array(faces.length * 3)
  const local = (i: number): number => {
    let to = remap.get(i)
    if (to === undefined) {
      to = verts.length / 3
      remap.set(i, to)
      verts.push(pool[i * 3]!, pool[i * 3 + 1]!, pool[i * 3 + 2]!)
    }
    return to
  }
  faces.forEach((f, k) => {
    indices[k * 3] = local(f.a)
    indices[k * 3 + 1] = local(f.b)
    indices[k * 3 + 2] = local(f.c)
  })
  const count = verts.length / 3
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < count; i++) {
    cx += verts[i * 3]!
    cy += verts[i * 3 + 1]!
    cz += verts[i * 3 + 2]!
  }
  cx /= count
  cy /= count
  cz /= count

  let scale = 1
  const n = position.length / 3
  for (const f of faces) {
    const depth = f.d - (f.nx * cx + f.ny * cy + f.nz * cz)
    if (!(depth > 0)) continue
    let far = -Infinity
    for (let i = 0; i < n; i++) {
      const s = f.nx * position[i * 3]! + f.ny * position[i * 3 + 1]! + f.nz * position[i * 3 + 2]!
      if (s > far) far = s
    }
    const needed = (far - (f.nx * cx + f.ny * cy + f.nz * cz)) / depth
    if (needed > scale) scale = needed
  }
  // margin for float32 rounding of the stored hull
  scale *= 1.0005
  const out = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    out[i * 3] = cx + (verts[i * 3]! - cx) * scale
    out[i * 3 + 1] = cy + (verts[i * 3 + 1]! - cy) * scale
    out[i * 3 + 2] = cz + (verts[i * 3 + 2]! - cz) * scale
  }
  let volume = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3
    const ax = out[a]! - cx, ay = out[a + 1]! - cy, az = out[a + 2]! - cz
    const bx = out[b]! - cx, by = out[b + 1]! - cy, bz = out[b + 2]! - cz
    const dx = out[c]! - cx, dy = out[c + 1]! - cy, dz = out[c + 2]! - cz
    volume += (ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx)) / 6
  }
  return { position: out, indices, fitVolume: Math.abs(volume) / scale ** 3 }
}
