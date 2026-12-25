// 局部修色: the visible triangles of the model in the shown pose, with UVs, normals, picture and neighbours. Two
// triangles that share an edge in space are neighbours even across a UV seam. Texels owned by two triangles are
// shared (mirrored or stacked UVs), texels owned by none are gutter.

export interface SurfaceMeshInput {
  /** World space, skinning and morphs applied, three per vertex. */
  positions: Float32Array
  /** UV set 0, two per vertex. null = none, the mesh only occludes */
  uvs: Float32Array | null
  /** Triangle list, null = vertices in order. */
  index: ArrayLike<number> | null
  /** Index into `images`, −1 = not paintable. */
  image: number
  doubleSided: boolean
}

export interface SurfaceImage {
  width: number
  height: number
}

export interface TriangleTexels {
  /** y · width + x */
  texel: Uint32Array
  /** Barycentric weights of the first two corners. */
  b0: Float32Array
  b1: Float32Array
}

export interface TexelBounds { minU: number; minV: number; maxU: number; maxV: number }

const EMPTY: TriangleTexels = { texel: new Uint32Array(0), b0: new Float32Array(0), b1: new Float32Array(0) }

const TEXEL_CACHE_TRIANGLES = 150_000

const edge = (ax: number, ay: number, bx: number, by: number, px: number, py: number): number => (bx - ax) * (py - ay) - (by - ay) * (px - ax)

/** Top-left rule for a CCW triangle in a y-down frame. */
const ownsEdge = (ax: number, ay: number, bx: number, by: number): boolean => (ay === by && bx < ax) || by < ay

export class PaintSurface {
  readonly triangles: number
  /** 9 per triangle: corners in world space */
  readonly position: Float32Array
  /** 6 per triangle: u right, v down */
  readonly uv: Float32Array
  /** 3 per triangle, zero when degenerate */
  readonly normal: Float32Array
  readonly image: Int16Array
  readonly doubleSided: Uint8Array
  /** Triangle across edge k → k+1, −1 = none. */
  readonly neighbour: Int32Array
  readonly images: readonly SurfaceImage[]
  private readonly texelCache = new Map<number, TriangleTexels>()

  constructor(meshes: readonly SurfaceMeshInput[], images: readonly SurfaceImage[]) {
    this.images = images
    let count = 0
    for (const mesh of meshes) count += mesh.index !== null ? Math.floor(mesh.index.length / 3) : Math.floor(mesh.positions.length / 9)
    this.triangles = count
    this.position = new Float32Array(count * 9)
    this.uv = new Float32Array(count * 6)
    this.normal = new Float32Array(count * 3)
    this.image = new Int16Array(count).fill(-1)
    this.doubleSided = new Uint8Array(count)
    this.neighbour = new Int32Array(count * 3).fill(-1)

    let t = 0
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (const mesh of meshes) {
      const n = mesh.index !== null ? Math.floor(mesh.index.length / 3) : Math.floor(mesh.positions.length / 9)
      for (let i = 0; i < n; i++, t++) {
        for (let k = 0; k < 3; k++) {
          const v = mesh.index !== null ? (mesh.index[i * 3 + k] as number) : i * 3 + k
          const x = mesh.positions[v * 3] as number
          const y = mesh.positions[v * 3 + 1] as number
          const z = mesh.positions[v * 3 + 2] as number
          this.position[t * 9 + k * 3] = x
          this.position[t * 9 + k * 3 + 1] = y
          this.position[t * 9 + k * 3 + 2] = z
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (z < minZ) minZ = z
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
          if (z > maxZ) maxZ = z
          if (mesh.uvs !== null) {
            this.uv[t * 6 + k * 2] = mesh.uvs[v * 2] as number
            this.uv[t * 6 + k * 2 + 1] = mesh.uvs[v * 2 + 1] as number
          }
        }
        this.image[t] = mesh.uvs !== null ? mesh.image : -1
        this.doubleSided[t] = mesh.doubleSided ? 1 : 0
        const p = this.position
        const o = t * 9
        const ux = (p[o + 3] as number) - (p[o] as number), uy = (p[o + 4] as number) - (p[o + 1] as number), uz = (p[o + 5] as number) - (p[o + 2] as number)
        const vx = (p[o + 6] as number) - (p[o] as number), vy = (p[o + 7] as number) - (p[o + 1] as number), vz = (p[o + 8] as number) - (p[o + 2] as number)
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const length = Math.hypot(nx, ny, nz)
        if (length > 1e-20) {
          this.normal[t * 3] = nx / length
          this.normal[t * 3 + 1] = ny / length
          this.normal[t * 3 + 2] = nz / length
        }
      }
    }

    // corners closer than a millionth of the model's size are one point
    const size = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-9)
    const quantum = size * 1e-6
    // open-addressing hash tables in typed arrays
    const corners = count * 3
    const corner = new Int32Array(corners)
    let capacity = 16
    while (capacity < corners * 1.3) capacity *= 2
    const slots = new Int32Array(capacity).fill(-1) // slot → point id
    const pointX = new Int32Array(corners), pointY = new Int32Array(corners), pointZ = new Int32Array(corners)
    let points = 0
    for (let i = 0; i < corners; i++) {
      const qx = Math.round(((this.position[i * 3] as number) - minX) / quantum)
      const qy = Math.round(((this.position[i * 3 + 1] as number) - minY) / quantum)
      const qz = Math.round(((this.position[i * 3 + 2] as number) - minZ) / quantum)
      let slot = (Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791)) & (capacity - 1)
      let id = slots[slot] as number
      while (id !== -1 && (pointX[id] !== qx || pointY[id] !== qy || pointZ[id] !== qz)) {
        slot = (slot + 1) & (capacity - 1)
        id = slots[slot] as number
      }
      if (id === -1) {
        id = points++
        slots[slot] = id
        pointX[id] = qx
        pointY[id] = qy
        pointZ[id] = qz
      }
      corner[i] = id
    }
    // slot → triangle · 3 + edge of the edge's first owner
    let edgeCapacity = 16
    while (edgeCapacity < corners * 1.3) edgeCapacity *= 2
    const edgeSlots = new Int32Array(edgeCapacity).fill(-1)
    for (let tri = 0; tri < count; tri++) {
      for (let k = 0; k < 3; k++) {
        const a = corner[tri * 3 + k] as number
        const b = corner[tri * 3 + ((k + 1) % 3)] as number
        if (a === b) continue
        let slot = (Math.imul(Math.min(a, b), 73856093) ^ Math.imul(Math.max(a, b), 19349663)) & (edgeCapacity - 1)
        for (;;) {
          const first = edgeSlots[slot] as number
          if (first === -1) {
            edgeSlots[slot] = tri * 3 + k
            break
          }
          const other = Math.floor(first / 3)
          const otherEdge = first % 3
          const oa = corner[first] as number
          const ob = corner[other * 3 + ((otherEdge + 1) % 3)] as number
          if ((oa === a && ob === b) || (oa === b && ob === a)) {
            // third owners (non-manifold fins) are ignored
            if (this.neighbour[other * 3 + otherEdge] === -1 && other !== tri) {
              this.neighbour[other * 3 + otherEdge] = tri
              this.neighbour[tri * 3 + k] = other
            }
            break
          }
          slot = (slot + 1) & (edgeCapacity - 1)
        }
      }
    }
  }

  texels(triangle: number, bounds?: () => TexelBounds | undefined): TriangleTexels {
    const cached = this.texelCache.get(triangle)
    if (cached !== undefined) return cached
    const slot = this.image[triangle] as number
    if (slot < 0) return EMPTY
    const picture = this.images[slot] as SurfaceImage
    const o = triangle * 6
    const du = Math.max(this.uv[o] as number, this.uv[o + 2] as number, this.uv[o + 4] as number) - Math.min(this.uv[o] as number, this.uv[o + 2] as number, this.uv[o + 4] as number)
    const dv = Math.max(this.uv[o + 1] as number, this.uv[o + 3] as number, this.uv[o + 5] as number) - Math.min(this.uv[o + 1] as number, this.uv[o + 3] as number, this.uv[o + 5] as number)
    const small = (du * picture.width + 1) * (dv * picture.height + 1) <= 4096
    const made = this.rasterise(triangle, undefined, small ? undefined : bounds?.())
    if (small) {
      if (this.texelCache.size >= TEXEL_CACHE_TRIANGLES) this.texelCache.clear()
      this.texelCache.set(triangle, made)
    }
    return made
  }

  private rasterise(triangle: number, into?: (texel: number) => void, bounds?: TexelBounds): TriangleTexels {
    const slot = this.image[triangle] as number
    if (slot < 0) return EMPTY
    const picture = this.images[slot] as SurfaceImage
    const w = picture.width
    const h = picture.height
    const o = triangle * 6
    // in texels, centres at half-integers
    let ax = (this.uv[o] as number) * w, ay = (this.uv[o + 1] as number) * h
    let bx = (this.uv[o + 2] as number) * w, by = (this.uv[o + 3] as number) * h
    let cx = (this.uv[o + 4] as number) * w, cy = (this.uv[o + 5] as number) * h
    if (!Number.isFinite(ax + ay + bx + by + cx + cy)) return EMPTY
    let area = edge(ax, ay, bx, by, cx, cy)
    if (Math.abs(area) < 1e-9) return EMPTY
    let flipped = false
    if (area < 0) {
      ;[bx, cx] = [cx, bx]
      ;[by, cy] = [cy, by]
      area = -area
      flipped = true
    }
    let x0 = Math.ceil(Math.min(ax, bx, cx) - 0.5)
    let x1 = Math.floor(Math.max(ax, bx, cx) - 0.5)
    let y0 = Math.ceil(Math.min(ay, by, cy) - 0.5)
    let y1 = Math.floor(Math.max(ay, by, cy) - 0.5)
    // larger than the picture: broken or tiled UVs
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > w * h) return EMPTY
    if (bounds !== undefined) {
      // 2 texels of slack for float32 weights
      x0 = Math.max(x0, Math.ceil(bounds.minU * w - 0.5) - 2)
      x1 = Math.min(x1, Math.floor(bounds.maxU * w - 0.5) + 2)
      y0 = Math.max(y0, Math.ceil(bounds.minV * h - 0.5) - 2)
      y1 = Math.min(y1, Math.floor(bounds.maxV * h - 0.5) + 2)
    }
    const ownAB = ownsEdge(ax, ay, bx, by), ownBC = ownsEdge(bx, by, cx, cy), ownCA = ownsEdge(cx, cy, ax, ay)
    if (into !== undefined) {
      // One contiguous span per row: solve the edge inequalities, then check both ends with the top-left rule.
      const edgeX = [ax, bx, cx], edgeY = [ay, by, cy]
      const edgeDx = [bx - ax, cx - bx, ax - cx], edgeDy = [by - ay, cy - by, ay - cy]
      const owns = [ownAB, ownBC, ownCA]
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5
        let lo = x0, hi = x1
        for (let k = 0; k < 3; k++) {
          const a = -(edgeDy[k] as number)
          const b = (edgeDx[k] as number) * (py - (edgeY[k] as number)) + (edgeDy[k] as number) * ((edgeX[k] as number) - 0.5)
          if (a > 0) lo = Math.max(lo, Math.ceil(-b / a) - 1)
          else if (a < 0) hi = Math.min(hi, Math.floor(-b / a) + 1)
          else if (b < 0 || (b === 0 && !owns[k])) { hi = lo - 1; break }
        }
        const inside = (x: number): boolean => {
          const px = x + 0.5
          const ab = edge(ax, ay, bx, by, px, py), bc = edge(bx, by, cx, cy, px, py), ca = edge(cx, cy, ax, ay, px, py)
          return ab >= 0 && bc >= 0 && ca >= 0 && (ab !== 0 || ownAB) && (bc !== 0 || ownBC) && (ca !== 0 || ownCA)
        }
        while (lo <= hi && !inside(lo)) lo++
        while (hi >= lo && !inside(hi)) hi--
        const row = (((y % h) + h) % h) * w
        let wrappedX = ((lo % w) + w) % w
        for (let x = lo; x <= hi; x++) {
          into(row + wrappedX)
          if (++wrappedX === w) wrappedX = 0
        }
      }
      return EMPTY
    }
    const texel: number[] = []
    const w0: number[] = []
    const w1: number[] = []
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5
        const eAB = edge(ax, ay, bx, by, px, py) // weight of c
        const eBC = edge(bx, by, cx, cy, px, py) // weight of a
        const eCA = edge(cx, cy, ax, ay, px, py) // weight of b
        if (eAB < 0 || eBC < 0 || eCA < 0) continue
        if ((eAB === 0 && !ownAB) || (eBC === 0 && !ownBC) || (eCA === 0 && !ownCA)) continue
        const wrappedX = ((x % w) + w) % w
        const wrappedY = ((y % h) + h) % h
        const id = wrappedY * w + wrappedX
        texel.push(id)
        const wa = eBC / area
        const wb = eCA / area
        const wc = eAB / area
        w0.push(wa)
        w1.push(flipped ? wc : wb)
      }
    }
    return { texel: Uint32Array.from(texel), b0: Float32Array.from(w0), b1: Float32Array.from(w1) }
  }

  /** Triangles per texel (0 = gutter, 2+ = shared), capped at 3. */
  ownership(image: number): Uint8Array {
    const picture = this.images[image] as SurfaceImage
    const owners = new Uint8Array(picture.width * picture.height)
    const add = (texel: number): void => {
      if ((owners[texel] as number) < 3) owners[texel] = (owners[texel] as number) + 1
    }
    // tiled or broken mappings beyond this budget count as shared everywhere
    const budget = picture.width * picture.height * 24
    let cost = 0
    for (let triangle = 0; triangle < this.triangles && cost <= budget; triangle++) {
      if (this.image[triangle] !== image) continue
      const o = triangle * 6
      const du = Math.max(this.uv[o] as number, this.uv[o + 2] as number, this.uv[o + 4] as number) - Math.min(this.uv[o] as number, this.uv[o + 2] as number, this.uv[o + 4] as number)
      const dv = Math.max(this.uv[o + 1] as number, this.uv[o + 3] as number, this.uv[o + 5] as number) - Math.min(this.uv[o + 1] as number, this.uv[o + 3] as number, this.uv[o + 5] as number)
      const area = (du * picture.width + 1) * (dv * picture.height + 1)
      if (Number.isFinite(area)) cost += Math.min(area, picture.width * picture.height)
    }
    if (cost > budget) {
      owners.fill(2)
      return owners
    }
    for (let triangle = 0; triangle < this.triangles; triangle++) if (this.image[triangle] === image) this.rasterise(triangle, add)
    return owners
  }

  /** World position from the first two barycentric weights. */
  pointAt(triangle: number, b0: number, b1: number, out: Float32Array | number[], at = 0): void {
    const p = this.position
    const o = triangle * 9
    const b2 = 1 - b0 - b1
    out[at] = (p[o] as number) * b0 + (p[o + 3] as number) * b1 + (p[o + 6] as number) * b2
    out[at + 1] = (p[o + 1] as number) * b0 + (p[o + 4] as number) * b1 + (p[o + 7] as number) * b2
    out[at + 2] = (p[o + 2] as number) * b0 + (p[o + 5] as number) * b1 + (p[o + 8] as number) * b2
  }

  /** Ray–triangle hit, back faces included: the first two barycentric weights. */
  hit(triangle: number, origin: readonly number[], direction: readonly number[]): { b0: number; b1: number } | null {
    const p = this.position
    const o = triangle * 9
    const ax = p[o] as number, ay = p[o + 1] as number, az = p[o + 2] as number
    const e1x = (p[o + 3] as number) - ax, e1y = (p[o + 4] as number) - ay, e1z = (p[o + 5] as number) - az
    const e2x = (p[o + 6] as number) - ax, e2y = (p[o + 7] as number) - ay, e2z = (p[o + 8] as number) - az
    const dx = direction[0] as number, dy = direction[1] as number, dz = direction[2] as number
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
    const det = e1x * px + e1y * py + e1z * pz
    if (Math.abs(det) < 1e-18) return null
    const inv = 1 / det
    const tx = (origin[0] as number) - ax, ty = (origin[1] as number) - ay, tz = (origin[2] as number) - az
    const u = (tx * px + ty * py + tz * pz) * inv
    if (u < -1e-6 || u > 1 + 1e-6) return null
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
    const v = (dx * qx + dy * qy + dz * qz) * inv
    if (v < -1e-6 || u + v > 1 + 1e-6) return null
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv
    if (t <= 0) return null
    return { b0: 1 - u - v, b1: u }
  }

  texelAt(triangle: number, b0: number, b1: number): number {
    const slot = this.image[triangle] as number
    if (slot < 0) return -1
    const picture = this.images[slot] as SurfaceImage
    const o = triangle * 6
    const b2 = 1 - b0 - b1
    const u = (this.uv[o] as number) * b0 + (this.uv[o + 2] as number) * b1 + (this.uv[o + 4] as number) * b2
    const v = (this.uv[o + 1] as number) * b0 + (this.uv[o + 3] as number) * b1 + (this.uv[o + 5] as number) * b2
    const x = Math.floor(u * picture.width)
    const y = Math.floor(v * picture.height)
    const wx = ((x % picture.width) + picture.width) % picture.width
    const wy = ((y % picture.height) + picture.height) % picture.height
    return wy * picture.width + wx
  }

  /** `narrow`: the clicked face covers no texel centre, a single texel is returned. */
  samplePatch(triangle: number, centre: number, radius = 1): { texels: Uint32Array; narrow: boolean } {
    const slot = this.image[triangle] as number
    if (slot < 0 || centre < 0) return { texels: new Uint32Array(0), narrow: false }
    const picture = this.images[slot] as SurfaceImage
    const cx = centre % picture.width
    const cy = Math.floor(centre / picture.width)
    const requested = new Set<number>()
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const x = ((cx + dx) % picture.width + picture.width) % picture.width
        const y = ((cy + dy) % picture.height + picture.height) % picture.height
        requested.add(y * picture.width + x)
      }
    }
    const uv = this.uv
    const at = triangle * 6
    const ax = (uv[at] as number) * picture.width, ay = (uv[at + 1] as number) * picture.height
    let bx = (uv[at + 2] as number) * picture.width, by = (uv[at + 3] as number) * picture.height
    let dx = (uv[at + 4] as number) * picture.width, dy = (uv[at + 5] as number) * picture.height
    let area = edge(ax, ay, bx, by, dx, dy)
    if (area < 0) {
      ;[bx, dx] = [dx, bx]
      ;[by, dy] = [dy, by]
      area = -area
    }
    const picked = new Set<number>()
    if (Number.isFinite(area) && area > 1e-9) {
      const minX = Math.min(ax, bx, dx), maxX = Math.max(ax, bx, dx)
      const minY = Math.min(ay, by, dy), maxY = Math.max(ay, by, dy)
      const ownAB = ownsEdge(ax, ay, bx, by), ownBD = ownsEdge(bx, by, dx, dy), ownDA = ownsEdge(dx, dy, ax, ay)
      for (const texel of requested) {
        const px = texel % picture.width + 0.5, py = Math.floor(texel / picture.width) + 0.5
        const x0 = Math.ceil((minX - px) / picture.width), x1 = Math.floor((maxX - px) / picture.width)
        const y0 = Math.ceil((minY - py) / picture.height), y1 = Math.floor((maxY - py) / picture.height)
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) continue
        for (let oy = y0; oy <= y1 && !picked.has(texel); oy++) {
          for (let ox = x0; ox <= x1; ox++) {
            const x = px + ox * picture.width, y = py + oy * picture.height
            const eAB = edge(ax, ay, bx, by, x, y), eBD = edge(bx, by, dx, dy, x, y), eDA = edge(dx, dy, ax, ay, x, y)
            if (eAB < 0 || eBD < 0 || eDA < 0) continue
            if ((eAB === 0 && !ownAB) || (eBD === 0 && !ownBD) || (eDA === 0 && !ownDA)) continue
            picked.add(texel)
            break
          }
        }
      }
    }
    if (picked.size === 0) return { texels: Uint32Array.of(centre), narrow: true }
    return { texels: Uint32Array.from(picked), narrow: false }
  }
}
