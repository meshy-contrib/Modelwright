// 局部修色: the texels one brush dab touches. A dab floods from the triangle under the cursor across shared edges
// (UV seams included), stays on faces turned like that triangle, and is tested against the view's depth picture.

import type { PaintSurface, TexelBounds } from './surface'

export interface DepthView {
  /** −1 = nothing drawn */
  faceAt(x: number, y: number): number
  /** Along the view direction, 0 = nothing drawn. */
  depthAt(x: number, y: number): number
}

export interface ViewFrame {
  /** World → camera space (looking down −Z), column-major */
  view: ArrayLike<number>
  /** World → clip, column-major */
  viewProjection: ArrayLike<number>
  /** CSS pixels */
  width: number
  height: number
  eye: readonly [number, number, number]
  /** World size of a pixel at distance 1: 2 · tan(fov / 2) / height */
  pixelAtUnitDepth: number
  depth: DepthView
}

export interface DabOptions {
  /** Centre and radius, CSS pixels */
  x: number
  y: number
  radius: number
  /** 0–1, share of the radius at full strength */
  hardness: number
  seed: number
  /** Texels out to radius · `ring` are reported with weight 0. 1 = none */
  ring: number
  normalLimitCos: number
}

export interface DabSink {
  texel(image: number, texel: number, weight: number, triangle: number, x: number, y: number, z: number): void
}

export interface DabStats {
  painted: number
  shared: number
}

const FACING_MIN = 0.08
/** Texels painted into an unpainted neighbour, for bilinear filtering and the first mip levels. */
const EDGE_BAND = 1.5

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

export class DabScratch {
  private stamp = 0
  private marks: Int32Array
  readonly queue: Int32Array
  constructor(triangles: number) {
    this.marks = new Int32Array(triangles)
    this.queue = new Int32Array(triangles)
    this.painted = new Int32Array(triangles)
    this.list = new Int32Array(triangles)
    this.reached = new Int32Array(triangles)
    this.taken = new Int32Array(triangles)
    this.takenFacing = new Float32Array(triangles)
    this.takenFine = new Uint8Array(triangles)
  }
  next(): number {
    this.stamp++
    if (this.stamp === 0x7fffffff) {
      this.marks.fill(0)
      this.painted.fill(0)
      this.reached.fill(0)
      this.stamp = 1
    }
    this.count = 0
    this.takenCount = 0
    return this.stamp
  }
  private reached: Int32Array
  readonly taken: Int32Array
  readonly takenFacing: Float32Array
  readonly takenFine: Uint8Array
  takenCount = 0
  take(triangle: number, stamp: number, facing: number, fine: boolean): void {
    this.reached[triangle] = stamp
    this.taken[this.takenCount] = triangle
    this.takenFacing[this.takenCount] = facing
    this.takenFine[this.takenCount] = fine ? 1 : 0
    this.takenCount++
  }
  wasTaken(triangle: number, stamp: number): boolean {
    return this.reached[triangle] === stamp
  }
  visit(triangle: number, stamp: number): boolean {
    if (this.marks[triangle] === stamp) return false
    this.marks[triangle] = stamp
    return true
  }
  private painted: Int32Array
  readonly list: Int32Array
  count = 0
  tookPaint(triangle: number, stamp: number): void {
    if (this.painted[triangle] === stamp) return
    this.painted[triangle] = stamp
    this.list[this.count++] = triangle
  }
  hasPaint(triangle: number, stamp: number): boolean {
    return this.painted[triangle] === stamp
  }
}

/** World point → screen x, y (CSS px) and view depth. false = behind the camera */
export function project(frame: ViewFrame, x: number, y: number, z: number, out: Float64Array): boolean {
  const m = frame.viewProjection
  const w = (m[3] as number) * x + (m[7] as number) * y + (m[11] as number) * z + (m[15] as number)
  if (w <= 1e-9) return false
  const cx = ((m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number)) / w
  const cy = ((m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number)) / w
  out[0] = (cx * 0.5 + 0.5) * frame.width
  out[1] = (0.5 - cy * 0.5) * frame.height
  const v = frame.view
  out[2] = -((v[2] as number) * x + (v[6] as number) * y + (v[10] as number) * z + (v[14] as number))
  return true
}

const FINE_PIXELS = 2.5
/** pixels */
const SHEET_REACH = 1

function visibleAt(frame: ViewFrame, triangle: number, sx: number, sy: number, z: number, facing: number, surface: PaintSurface): boolean {
  const px = Math.floor(sx)
  const py = Math.floor(sy)
  if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) return false
  const depth = frame.depth
  if (depth.faceAt(px, py) === triangle) return true
  // tolerate a depth difference on the same triangle and its edge neighbours (seams, slivers)
  const pixel = frame.pixelAtUnitDepth * z
  const slope = Math.sqrt(Math.max(0, 1 - facing * facing)) / Math.max(facing, 0.1)
  const tolerance = z * 0.002 + pixel * (1.5 + slope)
  for (let k = 0; k < 5; k++) {
    const qx = px + (k === 1 ? 1 : k === 2 ? -1 : 0)
    const qy = py + (k === 3 ? 1 : k === 4 ? -1 : 0)
    if (qx < 0 || qy < 0 || qx >= frame.width || qy >= frame.height) continue
    const face = depth.faceAt(qx, qy)
    if (face !== triangle && face !== surface.neighbour[triangle * 3] && face !== surface.neighbour[triangle * 3 + 1] && face !== surface.neighbour[triangle * 3 + 2]) continue
    const seen = depth.depthAt(qx, qy)
    if (seen > 0 && Math.abs(seen - z) <= tolerance) return true
  }
  return false
}

// For triangles smaller than a pixel, which shows one of several. Counts as seen when the flood took the shown face,
// both face the same way, and the point is close to that face's plane and depth.
function onSeenSheet(frame: ViewFrame, triangle: number, sx: number, sy: number, depth: number, facing: number, x: number, y: number, z: number, surface: PaintSurface, scratch: DabScratch, stamp: number): boolean {
  const px = Math.floor(sx)
  const py = Math.floor(sy)
  if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) return false
  const picture = frame.depth
  const pixel = frame.pixelAtUnitDepth * depth
  const slope = Math.sqrt(Math.max(0, 1 - facing * facing)) / Math.max(facing, 0.1)
  const sheet = depth * 1e-5 + pixel * (0.5 + 1.5 * slope)
  const reach = pixel * SHEET_REACH
  const n = surface.normal
  const p = surface.position
  const nx = n[triangle * 3] as number, ny = n[triangle * 3 + 1] as number, nz = n[triangle * 3 + 2] as number
  const twoSided = surface.doubleSided[triangle] === 1
  for (let k = 0; k < 5; k++) {
    const qx = px + (k === 1 ? 1 : k === 2 ? -1 : 0)
    const qy = py + (k === 3 ? 1 : k === 4 ? -1 : 0)
    if (qx < 0 || qy < 0 || qx >= frame.width || qy >= frame.height) continue
    const face = picture.faceAt(qx, qy)
    if (face < 0 || !scratch.wasTaken(face, stamp)) continue
    const fx = n[face * 3] as number, fy = n[face * 3 + 1] as number, fz = n[face * 3 + 2] as number
    const along = nx * fx + ny * fy + nz * fz
    if ((twoSided || surface.doubleSided[face] === 1 ? Math.abs(along) : along) < 0.8) continue
    const o = face * 9
    if (Math.abs(fx * (x - (p[o] as number)) + fy * (y - (p[o + 1] as number)) + fz * (z - (p[o + 2] as number))) > reach) continue
    const seen = picture.depthAt(qx, qy)
    if (seen > 0 && Math.abs(seen - depth) <= sheet) return true
  }
  return false
}

/** UV bounds of the face clipped to the dab's screen rectangle, undefined = scan the whole face. */
function dabBounds(surface: PaintSurface, triangle: number, frame: ViewFrame, x: number, y: number, radius: number): TexelBounds | undefined {
  const p = surface.position, uv = surface.uv, m = frame.viewProjection
  // [u, v, clip x, clip y, clip w]
  let polygon: number[][] = []
  for (let k = 0; k < 3; k++) {
    const at = triangle * 9 + k * 3
    const px = p[at] as number, py = p[at + 1] as number, pz = p[at + 2] as number
    const cx = (m[0] as number) * px + (m[4] as number) * py + (m[8] as number) * pz + (m[12] as number)
    const cy = (m[1] as number) * px + (m[5] as number) * py + (m[9] as number) * pz + (m[13] as number)
    const cw = (m[3] as number) * px + (m[7] as number) * py + (m[11] as number) * pz + (m[15] as number)
    // straddles the camera
    if (cw <= 1e-6 || !Number.isFinite(cx + cy + cw)) return undefined
    polygon.push([uv[triangle * 6 + k * 2] as number, uv[triangle * 6 + k * 2 + 1] as number, cx, cy, cw])
  }
  const r = radius + 1
  const left = 2 * (x - r) / frame.width - 1, right = 2 * (x + r) / frame.width - 1
  const bottom = 1 - 2 * (y + r) / frame.height, top = 1 - 2 * (y - r) / frame.height
  const planes = [
    (v: number[]): number => (v[2] as number) - left * (v[4] as number),
    (v: number[]): number => right * (v[4] as number) - (v[2] as number),
    (v: number[]): number => (v[3] as number) - bottom * (v[4] as number),
    (v: number[]): number => top * (v[4] as number) - (v[3] as number)
  ]
  for (const plane of planes) {
    if (polygon.length === 0) break
    const clipped: number[][] = []
    let previous = polygon[polygon.length - 1] as number[]
    let pd = plane(previous)
    for (const current of polygon) {
      const cd = plane(current)
      if ((pd >= 0) !== (cd >= 0)) {
        const t = pd / (pd - cd)
        clipped.push(previous.map((v, i) => v + t * ((current[i] as number) - v)))
      }
      if (cd >= 0) clipped.push(current)
      previous = current
      pd = cd
    }
    polygon = clipped
  }
  if (polygon.length === 0) return { minU: Infinity, minV: Infinity, maxU: -Infinity, maxV: -Infinity }
  return {
    minU: Math.min(...polygon.map((v) => v[0] as number)), maxU: Math.max(...polygon.map((v) => v[0] as number)),
    minV: Math.min(...polygon.map((v) => v[1] as number)), maxV: Math.max(...polygon.map((v) => v[1] as number))
  }
}

export function dab(surface: PaintSurface, frame: ViewFrame, options: DabOptions, scratch: DabScratch, owners: readonly Uint8Array[], sink: DabSink): DabStats {
  const stats: DabStats = { painted: 0, shared: 0 }
  const seed = options.seed
  if (seed < 0 || seed >= surface.triangles) return stats
  const outer = options.radius * Math.max(1, options.ring)
  const outer2 = outer * outer
  const full = options.radius * Math.min(1, Math.max(0, options.hardness))
  const p = surface.position
  const n = surface.normal
  const sx = n[seed * 3] as number, sy = n[seed * 3 + 1] as number, sz = n[seed * 3 + 2] as number
  const stamp = scratch.next()
  const queue = scratch.queue
  let head = 0
  let tail = 0
  scratch.visit(seed, stamp)
  queue[tail++] = seed
  const a = new Float64Array(3)
  const b = new Float64Array(3)
  const c = new Float64Array(3)
  const q = new Float64Array(3)
  const point = [0, 0, 0]
  const [ex, ey, ez] = frame.eye

  // flood: the seed's sheet under the brush
  while (head < tail) {
    const triangle = queue[head++] as number
    const o = triangle * 9
    const mx = ((p[o] as number) + (p[o + 3] as number) + (p[o + 6] as number)) / 3
    const my = ((p[o + 1] as number) + (p[o + 4] as number) + (p[o + 7] as number)) / 3
    const mz = ((p[o + 2] as number) + (p[o + 5] as number) + (p[o + 8] as number)) / 3
    let vx = ex - mx, vy = ey - my, vz = ez - mz
    const vl = Math.hypot(vx, vy, vz) || 1
    vx /= vl
    vy /= vl
    vz /= vl
    const nx = n[triangle * 3] as number, ny = n[triangle * 3 + 1] as number, nz = n[triangle * 3 + 2] as number
    let facing = nx * vx + ny * vy + nz * vz
    const twoSided = surface.doubleSided[triangle] === 1
    if (twoSided) facing = Math.abs(facing)
    if (facing <= 0.02) continue
    const along = nx * sx + ny * sy + nz * sz
    if ((twoSided ? Math.abs(along) : along) < options.normalLimitCos && triangle !== seed) continue
    if (!project(frame, p[o] as number, p[o + 1] as number, p[o + 2] as number, a)) continue
    if (!project(frame, p[o + 3] as number, p[o + 4] as number, p[o + 5] as number, b)) continue
    if (!project(frame, p[o + 6] as number, p[o + 7] as number, p[o + 8] as number, c)) continue
    const minX = Math.min(a[0] as number, b[0] as number, c[0] as number)
    const maxX = Math.max(a[0] as number, b[0] as number, c[0] as number)
    const minY = Math.min(a[1] as number, b[1] as number, c[1] as number)
    const maxY = Math.max(a[1] as number, b[1] as number, c[1] as number)
    const dx = options.x < minX ? minX - options.x : options.x > maxX ? options.x - maxX : 0
    const dy = options.y < minY ? minY - options.y : options.y > maxY ? options.y - maxY : 0
    if (dx * dx + dy * dy > outer2 && triangle !== seed) continue
    scratch.take(triangle, stamp, facing, maxX - minX <= FINE_PIXELS && maxY - minY <= FINE_PIXELS)

    for (let k = 0; k < 3; k++) {
      const next = surface.neighbour[triangle * 3 + k] as number
      if (next >= 0 && scratch.visit(next, stamp)) queue[tail++] = next
    }
  }

  // their texels
  for (let at = 0; at < scratch.takenCount; at++) {
    const triangle = scratch.taken[at] as number
    const facing = scratch.takenFacing[at] as number
    const fine = scratch.takenFine[at] === 1
    const image = surface.image[triangle] as number
    if (image < 0) continue
    const owned = owners[image] as Uint8Array
    const texels = surface.texels(triangle, () => dabBounds(surface, triangle, frame, options.x, options.y, outer))
    const fade = smooth((facing - FACING_MIN) / 0.2)
    if (fade <= 0) continue
    for (let i = 0; i < texels.texel.length; i++) {
      surface.pointAt(triangle, texels.b0[i] as number, texels.b1[i] as number, point)
      if (!project(frame, point[0] as number, point[1] as number, point[2] as number, q)) continue
      const ddx = (q[0] as number) - options.x
      const ddy = (q[1] as number) - options.y
      const d2 = ddx * ddx + ddy * ddy
      if (d2 > outer2) continue
      if (
        !visibleAt(frame, triangle, q[0] as number, q[1] as number, q[2] as number, facing, surface) &&
        !(fine && onSeenSheet(frame, triangle, q[0] as number, q[1] as number, q[2] as number, facing, point[0] as number, point[1] as number, point[2] as number, surface, scratch, stamp))
      ) {
        continue
      }
      const texel = texels.texel[i] as number
      if ((owned[texel] as number) >= 2) {
        stats.shared++
        continue
      }
      const d = Math.sqrt(d2)
      if (d <= options.radius) {
        const weight = (d <= full ? 1 : 1 - smooth((d - full) / Math.max(1e-6, options.radius - full))) * fade
        if (weight > 0.004) {
          sink.texel(image, texel, weight, triangle, point[0] as number, point[1] as number, point[2] as number)
          stats.painted++
          scratch.tookPaint(triangle, stamp)
          continue
        }
      }
      if (fade >= 0.5) {
        sink.texel(image, texel, 0, triangle, point[0] as number, point[1] as number, point[2] as number)
      }
    }
  }

  // first texels of hidden neighbours, texture filtering mixes them in along the edge
  const uv = surface.uv
  const painted = scratch.count
  for (let i = 0; i < painted; i++) {
    const triangle = scratch.list[i] as number
    const image = surface.image[triangle] as number
    const picture = surface.images[image] as { width: number; height: number }
    const owned = owners[image] as Uint8Array
    for (let k = 0; k < 3; k++) {
      const next = surface.neighbour[triangle * 3 + k] as number
      if (next < 0 || scratch.hasPaint(next, stamp) || surface.image[next] !== image) continue
      const no = next * 9
      let wx = ex - ((p[no] as number) + (p[no + 3] as number) + (p[no + 6] as number)) / 3
      let wy = ey - ((p[no + 1] as number) + (p[no + 4] as number) + (p[no + 7] as number)) / 3
      let wz = ez - ((p[no + 2] as number) + (p[no + 5] as number) + (p[no + 8] as number)) / 3
      const wl = Math.hypot(wx, wy, wz) || 1
      wx /= wl
      wy /= wl
      wz /= wl
      let turned = (n[next * 3] as number) * wx + (n[next * 3 + 1] as number) * wy + (n[next * 3 + 2] as number) * wz
      if (surface.doubleSided[next] === 1) turned = Math.abs(turned)
      if (turned > FACING_MIN) continue
      let j = 0
      while (j < 3 && surface.neighbour[next * 3 + j] !== triangle) j++
      if (j === 3) continue
      const t0 = triangle * 6 + k * 2, t1 = triangle * 6 + ((k + 1) % 3) * 2
      const n0 = next * 6 + j * 2, n1 = next * 6 + ((j + 1) % 3) * 2
      const same = (p: number, q: number): boolean => Math.abs((uv[p] as number) - (uv[q] as number)) < 1e-5 && Math.abs((uv[p + 1] as number) - (uv[q + 1] as number)) < 1e-5
      if (!((same(t0, n1) && same(t1, n0)) || (same(t0, n0) && same(t1, n1)))) continue
      // distance from the shared edge in texels: opposite corner's weight × triangle height
      const ax = (uv[n0] as number) * picture.width, ay = (uv[n0 + 1] as number) * picture.height
      const bx = (uv[n1] as number) * picture.width, by = (uv[n1 + 1] as number) * picture.height
      const far = next * 6 + ((j + 2) % 3) * 2
      const cx = (uv[far] as number) * picture.width, cy = (uv[far + 1] as number) * picture.height
      const length = Math.hypot(bx - ax, by - ay)
      if (length < 1e-9) continue
      const height = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / length
      const opposite = (j + 2) % 3
      const texels = surface.texels(next, () => dabBounds(surface, next, frame, options.x, options.y, options.radius))
      for (let t = 0; t < texels.texel.length; t++) {
        const b0 = texels.b0[t] as number, b1 = texels.b1[t] as number
        const w = opposite === 0 ? b0 : opposite === 1 ? b1 : 1 - b0 - b1
        if (w * height > EDGE_BAND) continue
        const texel = texels.texel[t] as number
        if ((owned[texel] as number) >= 2) continue
        surface.pointAt(next, b0, b1, point)
        if (!project(frame, point[0] as number, point[1] as number, point[2] as number, q)) continue
        const d = Math.hypot((q[0] as number) - options.x, (q[1] as number) - options.y)
        if (d > options.radius) continue
        const weight = d <= full ? 1 : 1 - smooth((d - full) / Math.max(1e-6, options.radius - full))
        if (weight > 0.004) {
          sink.texel(image, texel, weight, next, point[0] as number, point[1] as number, point[2] as number)
          stats.painted++
        }
      }
    }
  }
  return stats
}
