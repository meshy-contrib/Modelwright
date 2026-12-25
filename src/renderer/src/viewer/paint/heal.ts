// 局部修色, the 修复 brush: each masked texel gets a distance-weighted mix, in linear light, of the surrounding
// colours. Distance is measured on the model in 3D, and only surroundings facing the same way count.

const TO_LINEAR = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
export function toSrgb(linear: number): number {
  const c = linear <= 0 ? 0 : linear >= 1 ? 1 : linear
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255)
}
export const toLinear = (byte: number): number => TO_LINEAR[byte] as number

/** Share of each colour among the surroundings, 0–1, from a 16³ histogram smoothed over neighbouring bins. */
export class ColourShares {
  private readonly bins = new Float32Array(16 * 16 * 16)
  private smooth: Float32Array | null = null
  add(r: number, g: number, b: number): void {
    const at = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    this.bins[at] = (this.bins[at] as number) + 1
    this.smooth = null
  }
  share(r: number, g: number, b: number): number {
    if (this.smooth === null) {
      const out = new Float32Array(this.bins.length)
      let top = 0
      for (let i = 0; i < 16; i++) {
        for (let j = 0; j < 16; j++) {
          for (let k = 0; k < 16; k++) {
            let sum = 0
            for (let di = -1; di <= 1; di++) {
              for (let dj = -1; dj <= 1; dj++) {
                for (let dk = -1; dk <= 1; dk++) {
                  const x = i + di, y = j + dj, z = k + dk
                  if (x < 0 || y < 0 || z < 0 || x > 15 || y > 15 || z > 15) continue
                  sum += (this.bins[(x << 8) | (y << 4) | z] as number) * (di === 0 && dj === 0 && dk === 0 ? 2 : 1)
                }
              }
            }
            out[(i << 8) | (j << 4) | k] = sum
            if (sum > top) top = sum
          }
        }
      }
      if (top > 0) for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / top
      this.smooth = out
    }
    return this.smooth[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)] as number
  }
  /** Two common colours that differ by about a third of the range (dark hair and skin). */
  rivals(): boolean {
    this.share(0, 0, 0)
    const smooth = this.smooth as Float32Array
    let top = 0
    for (let i = 1; i < smooth.length; i++) if ((smooth[i] as number) > (smooth[top] as number)) top = i
    if ((smooth[top] as number) <= 0) return false
    const ti = top >> 8, tj = (top >> 4) & 15, tk = top & 15
    for (let i = 0; i < smooth.length; i++) {
      if ((smooth[i] as number) < 0.35) continue
      if (Math.abs((i >> 8) - ti) + Math.abs(((i >> 4) & 15) - tj) + Math.abs((i & 15) - tk) >= 10) return true
    }
    return false
  }
}

/** Region id per point. Points in the same or touching grid cells of size `cell` share a region. */
export function regionsOf(count: number, position: Float32Array, cell: number): Int32Array {
  const out = new Int32Array(count)
  if (count === 0) return out
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < count; i++) {
    const x = position[i * 3] as number, y = position[i * 3 + 1] as number, z = position[i * 3 + 2] as number
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const size = Math.max(cell, 1e-12)
  // + 3: room for a neighbour on either side
  const nx = Math.floor((maxX - minX) / size) + 3
  const ny = Math.floor((maxY - minY) / size) + 3
  const cells = new Map<number, number>()
  const cellOf = new Int32Array(count)
  const keys: number[] = []
  for (let i = 0; i < count; i++) {
    const ix = Math.floor(((position[i * 3] as number) - minX) / size) + 1
    const iy = Math.floor(((position[i * 3 + 1] as number) - minY) / size) + 1
    const iz = Math.floor(((position[i * 3 + 2] as number) - minZ) / size) + 1
    const key = ix + nx * (iy + ny * iz)
    let id = cells.get(key)
    if (id === undefined) {
      id = keys.length
      cells.set(key, id)
      keys.push(key)
    }
    cellOf[i] = id
  }
  const parent = new Int32Array(keys.length)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = (a: number): number => {
    let root = a
    while (parent[root] !== root) root = parent[root] as number
    while (parent[a] !== root) {
      const next = parent[a] as number
      parent[a] = root
      a = next
    }
    return root
  }
  for (let id = 0; id < keys.length; id++) {
    const key = keys[id] as number
    // half of the 26 neighbours, the other half finds this cell from its side
    for (let dz = 0; dz <= 1; dz++) {
      for (let dy = dz === 0 ? 0 : -1; dy <= 1; dy++) {
        for (let dx = dz === 0 && dy === 0 ? 1 : -1; dx <= 1; dx++) {
          const other = cells.get(key + dx + nx * (dy + ny * dz))
          if (other === undefined) continue
          const a = find(id), b = find(other)
          if (a !== b) parent[a] = b
        }
      }
    }
  }
  for (let i = 0; i < count; i++) out[i] = find(cellOf[i] as number)
  return out
}

/** Weight of a surrounding colour: 1 for common ones, 0 below about a twelfth of the commonest. */
export function trust(shares: ColourShares, r: number, g: number, b: number): number {
  const t = (shares.share(r, g, b) - 0.08) / 0.27
  const s = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
  return s + 1e-7
}

export interface FillPoints {
  count: number
  position: Float32Array
  normal: Float32Array
}

export interface FillSources extends FillPoints {
  rgb: Uint8Array
}

interface Cells {
  count: number
  position: Float32Array
  normal: Float32Array
  colour: Float32Array
  weight: Float32Array
  size: number
}

function group(sources: FillSources, size: number, shares: ColourShares): Cells {
  const slots = new Map<string, number>()
  let position = new Float64Array(64 * 3)
  let normal = new Float64Array(64 * 3)
  let colour = new Float64Array(64 * 3)
  let weight = new Float64Array(64)
  let count = 0
  for (let i = 0; i < sources.count; i++) {
    const x = sources.position[i * 3] as number
    const y = sources.position[i * 3 + 1] as number
    const z = sources.position[i * 3 + 2] as number
    const nx = sources.normal[i * 3] as number
    const ny = sources.normal[i * 3 + 1] as number
    const nz = sources.normal[i * 3 + 2] as number
    const side = (nx > 0.5 ? 1 : nx < -0.5 ? 2 : 0) + (ny > 0.5 ? 3 : ny < -0.5 ? 6 : 0) + (nz > 0.5 ? 9 : nz < -0.5 ? 18 : 0)
    const key = `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)},${side}`
    let slot = slots.get(key)
    if (slot === undefined) {
      slot = count++
      slots.set(key, slot)
      if (slot >= weight.length) {
        const grow = (old: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
          const next = new Float64Array(old.length * 2)
          next.set(old)
          return next
        }
        position = grow(position)
        normal = grow(normal)
        colour = grow(colour)
        weight = grow(weight)
      }
    }
    const w = trust(shares, sources.rgb[i * 3] as number, sources.rgb[i * 3 + 1] as number, sources.rgb[i * 3 + 2] as number)
    position[slot * 3] = (position[slot * 3] as number) + x * w
    position[slot * 3 + 1] = (position[slot * 3 + 1] as number) + y * w
    position[slot * 3 + 2] = (position[slot * 3 + 2] as number) + z * w
    normal[slot * 3] = (normal[slot * 3] as number) + nx * w
    normal[slot * 3 + 1] = (normal[slot * 3 + 1] as number) + ny * w
    normal[slot * 3 + 2] = (normal[slot * 3 + 2] as number) + nz * w
    colour[slot * 3] = (colour[slot * 3] as number) + toLinear(sources.rgb[i * 3] as number) * w
    colour[slot * 3 + 1] = (colour[slot * 3 + 1] as number) + toLinear(sources.rgb[i * 3 + 1] as number) * w
    colour[slot * 3 + 2] = (colour[slot * 3 + 2] as number) + toLinear(sources.rgb[i * 3 + 2] as number) * w
    weight[slot] = (weight[slot] as number) + w
  }
  const out: Cells = { count, position: new Float32Array(count * 3), normal: new Float32Array(count * 3), colour: new Float32Array(count * 3), weight: new Float32Array(count), size }
  for (let s = 0; s < count; s++) {
    const w = weight[s] as number
    for (let k = 0; k < 3; k++) {
      out.position[s * 3 + k] = (position[s * 3 + k] as number) / w
      out.colour[s * 3 + k] = (colour[s * 3 + k] as number) / w
    }
    const nl = Math.hypot(normal[s * 3] as number, normal[s * 3 + 1] as number, normal[s * 3 + 2] as number) || 1
    for (let k = 0; k < 3; k++) out.normal[s * 3 + k] = (normal[s * 3 + k] as number) / nl
    out.weight[s] = w
  }
  return out
}

const SOURCE_CELLS = 900

function groupSources(sources: FillSources, shares: ColourShares): Cells {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < sources.count; i++) {
    const x = sources.position[i * 3] as number, y = sources.position[i * 3 + 1] as number, z = sources.position[i * 3 + 2] as number
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  let size = Math.max(1e-9, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)) / Math.sqrt(SOURCE_CELLS)
  let cells = group(sources, size, shares)
  for (let pass = 0; pass < 4 && cells.count > SOURCE_CELLS * 1.6; pass++) {
    size *= 1.5
    cells = group(sources, size, shares)
  }
  return cells
}

export interface FillResult {
  rgb: Uint8Array
  filled: Uint8Array
  rivals: boolean
}

const TO_SRGB = new Uint8Array(4096)
for (let i = 0; i < 4096; i++) TO_SRGB[i] = toSrgb(i / 4095)
const srgbOf = (linear: number): number => TO_SRGB[linear <= 0 ? 0 : linear >= 1 ? 4095 : Math.round(linear * 4095)] as number

/** Linear RGB in `out`, squared distance to the nearest cell in `out[3]`. */
function mixAt(cells: Cells, soft: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float64Array): boolean {
  let r = 0, g = 0, b = 0, total = 0
  let ar = 0, ag = 0, ab = 0, any = 0
  let nearest = Infinity
  for (let s = 0; s < cells.count; s++) {
    const dx = (cells.position[s * 3] as number) - x
    const dy = (cells.position[s * 3 + 1] as number) - y
    const dz = (cells.position[s * 3 + 2] as number) - z
    const d2 = dx * dx + dy * dy + dz * dz + soft
    if (d2 < nearest) nearest = d2
    const near = (cells.weight[s] as number) / (d2 * Math.sqrt(d2))
    const cr = cells.colour[s * 3] as number, cg = cells.colour[s * 3 + 1] as number, cb = cells.colour[s * 3 + 2] as number
    ar += cr * near
    ag += cg * near
    ab += cb * near
    any += near
    const facing = nx * (cells.normal[s * 3] as number) + ny * (cells.normal[s * 3 + 1] as number) + nz * (cells.normal[s * 3 + 2] as number)
    if (facing <= 0.2) continue
    const w = near * facing * facing
    r += cr * w
    g += cg * w
    b += cb * w
    total += w
  }
  out[3] = nearest - soft
  if (total > 0) {
    out[0] = r / total
    out[1] = g / total
    out[2] = b / total
    return true
  }
  if (any > 0) {
    out[0] = ar / any
    out[1] = ag / any
    out[2] = ab / any
    return true
  }
  return false
}

const sideOf = (nx: number, ny: number, nz: number): number => (nx > 0.5 ? 1 : nx < -0.5 ? 2 : 0) + (ny > 0.5 ? 3 : ny < -0.5 ? 6 : 0) + (nz > 0.5 ? 9 : nz < -0.5 ? 18 : 0)

const COARSE_FROM = 3000
const EXACT_NEAR = 24_000

// Large regions: the mix is computed once per small cell and each texel averages the cells around it. Texels next to
// the surroundings, where the mix changes fastest, are computed one by one.
function fillCoarse(targets: FillPoints, cells: Cells, soft: number, rgb: Uint8Array, filled: Uint8Array): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < targets.count; i++) {
    const x = targets.position[i * 3] as number, y = targets.position[i * 3 + 1] as number, z = targets.position[i * 3 + 2] as number
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  const diagonal = Math.max(1e-9, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ))
  let size = diagonal / 55
  let nx = 0, ny = 0, nz = 0
  for (;;) {
    nx = Math.floor((maxX - minX) / size) + 3
    ny = Math.floor((maxY - minY) / size) + 3
    nz = Math.floor((maxZ - minZ) / size) + 3
    if (nx * ny * nz <= 2_000_000) break
    size *= 1.3
  }
  const grids: Array<Int32Array | undefined> = new Array<Int32Array | undefined>(27)
  const cellOf = new Int32Array(targets.count)
  let count = 0
  let sums = new Float64Array(256 * 7) // per cell: position ×3, direction ×3, texels
  for (let i = 0; i < targets.count; i++) {
    const x = targets.position[i * 3] as number, y = targets.position[i * 3 + 1] as number, z = targets.position[i * 3 + 2] as number
    const ux = targets.normal[i * 3] as number, uy = targets.normal[i * 3 + 1] as number, uz = targets.normal[i * 3 + 2] as number
    const side = sideOf(ux, uy, uz)
    let grid = grids[side]
    if (grid === undefined) {
      grid = new Int32Array(nx * ny * nz).fill(-1)
      grids[side] = grid
    }
    const at = Math.floor((x - minX) / size) + 1 + nx * (Math.floor((y - minY) / size) + 1 + ny * (Math.floor((z - minZ) / size) + 1))
    let cell = grid[at] as number
    if (cell < 0) {
      cell = count++
      grid[at] = cell
      if (cell * 7 >= sums.length) {
        const next = new Float64Array(sums.length * 2)
        next.set(sums)
        sums = next
      }
    }
    cellOf[i] = cell
    const o = cell * 7
    sums[o] = (sums[o] as number) + x
    sums[o + 1] = (sums[o + 1] as number) + y
    sums[o + 2] = (sums[o + 2] as number) + z
    sums[o + 3] = (sums[o + 3] as number) + ux
    sums[o + 4] = (sums[o + 4] as number) + uy
    sums[o + 5] = (sums[o + 5] as number) + uz
    sums[o + 6] = (sums[o + 6] as number) + 1
  }
  const middle = new Float32Array(count * 3)
  const colour = new Float32Array(count * 3)
  const has = new Uint8Array(count)
  const nearest = new Float32Array(count)
  const out = new Float64Array(4)
  for (let c = 0; c < count; c++) {
    const o = c * 7
    const n = sums[o + 6] as number
    const x = (sums[o] as number) / n, y = (sums[o + 1] as number) / n, z = (sums[o + 2] as number) / n
    const length = Math.hypot(sums[o + 3] as number, sums[o + 4] as number, sums[o + 5] as number) || 1
    middle[c * 3] = x
    middle[c * 3 + 1] = y
    middle[c * 3 + 2] = z
    if (mixAt(cells, soft, x, y, z, (sums[o + 3] as number) / length, (sums[o + 4] as number) / length, (sums[o + 5] as number) / length, out)) {
      colour[c * 3] = out[0] as number
      colour[c * 3 + 1] = out[1] as number
      colour[c * 3 + 2] = out[2] as number
      has[c] = 1
      nearest[c] = out[3] as number
    } else nearest[c] = Infinity
  }
  // cells within two cells of the surroundings, nearest first, up to EXACT_NEAR texels
  const close: number[] = []
  const limit = (size * 2) ** 2
  for (let c = 0; c < count; c++) if ((nearest[c] as number) < limit) close.push(c)
  close.sort((p, q) => (nearest[p] as number) - (nearest[q] as number))
  const oneByOne = new Uint8Array(count)
  let budget = EXACT_NEAR
  for (const c of close) {
    const texels = sums[c * 7 + 6] as number
    if (texels > budget) break
    budget -= texels
    oneByOne[c] = 1
  }
  // every texel: its own cell and the 26 around it, nearest first
  const reach = (size * 0.3) ** 2
  for (let i = 0; i < targets.count; i++) {
    const x = targets.position[i * 3] as number, y = targets.position[i * 3 + 1] as number, z = targets.position[i * 3 + 2] as number
    if (oneByOne[cellOf[i] as number] === 1) {
      if (mixAt(cells, soft, x, y, z, targets.normal[i * 3] as number, targets.normal[i * 3 + 1] as number, targets.normal[i * 3 + 2] as number, out)) {
        rgb[i * 3] = srgbOf(out[0] as number)
        rgb[i * 3 + 1] = srgbOf(out[1] as number)
        rgb[i * 3 + 2] = srgbOf(out[2] as number)
        filled[i] = 1
      }
      continue
    }
    const grid = grids[sideOf(targets.normal[i * 3] as number, targets.normal[i * 3 + 1] as number, targets.normal[i * 3 + 2] as number)] as Int32Array
    const ix = Math.floor((x - minX) / size) + 1, iy = Math.floor((y - minY) / size) + 1, iz = Math.floor((z - minZ) / size) + 1
    let r = 0, g = 0, b = 0, total = 0
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        const row = nx * (iy + dy + ny * (iz + dz))
        for (let dx = -1; dx <= 1; dx++) {
          const c = grid[ix + dx + row] as number
          if (c < 0 || has[c] === 0) continue
          const ex = (middle[c * 3] as number) - x, ey = (middle[c * 3 + 1] as number) - y, ez = (middle[c * 3 + 2] as number) - z
          const d2 = ex * ex + ey * ey + ez * ez + reach
          const w = 1 / (d2 * d2)
          r += (colour[c * 3] as number) * w
          g += (colour[c * 3 + 1] as number) * w
          b += (colour[c * 3 + 2] as number) * w
          total += w
        }
      }
    }
    if (total > 0) {
      rgb[i * 3] = srgbOf(r / total)
      rgb[i * 3 + 1] = srgbOf(g / total)
      rgb[i * 3 + 2] = srgbOf(b / total)
      filled[i] = 1
    }
  }
}

export function fill(targets: FillPoints, sources: FillSources): FillResult {
  const rgb = new Uint8Array(targets.count * 3)
  const filled = new Uint8Array(targets.count)
  if (sources.count === 0 || targets.count === 0) return { rgb, filled, rivals: false }
  const shares = new ColourShares()
  for (let i = 0; i < sources.count; i++) shares.add(sources.rgb[i * 3] as number, sources.rgb[i * 3 + 1] as number, sources.rgb[i * 3 + 2] as number)
  const cells = groupSources(sources, shares)
  const soft = (cells.size * 0.35) ** 2
  if (targets.count >= COARSE_FROM) fillCoarse(targets, cells, soft, rgb, filled)
  else {
    const out = new Float64Array(4)
    for (let i = 0; i < targets.count; i++) {
      if (!mixAt(cells, soft, targets.position[i * 3] as number, targets.position[i * 3 + 1] as number, targets.position[i * 3 + 2] as number, targets.normal[i * 3] as number, targets.normal[i * 3 + 1] as number, targets.normal[i * 3 + 2] as number, out)) continue
      rgb[i * 3] = toSrgb(out[0] as number)
      rgb[i * 3 + 1] = toSrgb(out[1] as number)
      rgb[i * 3 + 2] = toSrgb(out[2] as number)
      filled[i] = 1
    }
  }
  return { rgb, filled, rivals: shares.rivals() }
}
