// 局部修色: the edits on one picture.
//   base    decoded pixels, read-only
//   heal    per texel: strength of the automatic fill (0–255) and its colour
//   paint   per texel: a colour with its own strength (上色 brush)
//   work    base + heal + paint, shown by the viewer's texture
// Layers live in 64 × 64 tiles made on first touch.

export const TILE = 64
const TILE_TEXELS = TILE * TILE
const BLEED = 2
const NEIGHBOUR_X = [-1, 1, 0, 0, -1, 1, -1, 1]
const NEIGHBOUR_Y = [0, 0, -1, 1, -1, -1, 1, 1]

interface Tile {
  heal: Uint8Array
  fill: Uint8Array
  paint: Uint8Array
}

interface Before {
  heal: Uint8Array
  fill: Uint8Array
  paint: Uint8Array
}

export interface StrokeRecord {
  before: Map<number, Before | null>
  after: Map<number, Before>
}

export class ImageLayers {
  readonly width: number
  readonly height: number
  readonly base: Uint8Array
  readonly work: Uint8Array
  /** Triangles per texel (PaintSurface.ownership), 0 = gutter. */
  owners: Uint8Array | null = null
  private readonly tilesX: number
  private readonly tilesY: number
  private readonly tiles = new Map<number, Tile>()
  /** `reach`: strongest brush weight per texel, 0–255. */
  private stroke: { before: Map<number, Before | null>; reach: Map<number, Uint8Array> } | null = null
  /** Rows of `work` changed since the last `takeDirtyRows`: row → [first x, last x]. */
  private dirty = new Map<number, [number, number]>()
  private shown = new Set<number>()
  private pending = new Set<number>()

  constructor(width: number, height: number, base: Uint8Array) {
    if (base.byteLength !== width * height * 4) throw new Error('the picture does not have width × height RGBA pixels')
    this.width = width
    this.height = height
    this.base = base
    this.work = new Uint8Array(base)
    this.tilesX = Math.ceil(width / TILE)
    this.tilesY = Math.ceil(height / TILE)
  }

  private tileOf(texel: number): number {
    const x = texel % this.width
    const y = (texel - x) / this.width
    return Math.floor(y / TILE) * this.tilesX + Math.floor(x / TILE)
  }

  private within(texel: number): number {
    const x = texel % this.width
    const y = (texel - x) / this.width
    return (y % TILE) * TILE + (x % TILE)
  }

  private touch(texel: number): { tile: Tile; reach: Uint8Array; before: Before | null } {
    if (this.stroke === null) throw new Error('no stroke in progress')
    const id = this.tileOf(texel)
    this.pending.add(id)
    let tile = this.tiles.get(id)
    if (!this.stroke.before.has(id)) {
      this.stroke.before.set(id, tile === undefined ? null : { heal: new Uint8Array(tile.heal), fill: new Uint8Array(tile.fill), paint: new Uint8Array(tile.paint) })
      this.stroke.reach.set(id, new Uint8Array(TILE_TEXELS))
    }
    if (tile === undefined) {
      tile = { heal: new Uint8Array(TILE_TEXELS), fill: new Uint8Array(TILE_TEXELS * 3), paint: new Uint8Array(TILE_TEXELS * 4) }
      this.tiles.set(id, tile)
    }
    return { tile, reach: this.stroke.reach.get(id) as Uint8Array, before: this.stroke.before.get(id) ?? null }
  }

  // strokes

  beginStroke(): void {
    if (this.stroke !== null) throw new Error('a stroke is already in progress')
    this.stroke = { before: new Map(), reach: new Map() }
  }

  /** New strongest weight (0–255) when it rose, −1 otherwise. */
  private raise(reach: Uint8Array, at: number, weight: number): number {
    const value = Math.min(255, Math.round(weight * 255))
    if (value <= (reach[at] as number)) return -1
    reach[at] = value
    return value
  }

  healAt(texel: number, weight: number, r: number, g: number, b: number): boolean {
    const { tile, reach, before } = this.touch(texel)
    const at = this.within(texel)
    const value = this.raise(reach, at, weight)
    if (value < 0) return false
    const was = before === null ? 0 : (before.heal[at] as number)
    const fresh = (tile.heal[at] as number) === 0
    tile.heal[at] = Math.max(was, value)
    // the fill lies under the paint: paint from earlier strokes fades by as much, or it would hide the fill
    if (before !== null) tile.paint[at * 4 + 3] = Math.round((before.paint[at * 4 + 3] as number) * (1 - value / 255))
    if (fresh) {
      tile.fill[at * 3] = r
      tile.fill[at * 3 + 1] = g
      tile.fill[at * 3 + 2] = b
    }
    return true
  }

  paintAt(texel: number, weight: number, r: number, g: number, b: number): boolean {
    const { tile, reach, before } = this.touch(texel)
    const at = this.within(texel)
    const value = this.raise(reach, at, weight)
    if (value < 0) return false
    const a = value / 255
    const wasA = before === null ? 0 : (before.paint[at * 4 + 3] as number) / 255
    const outA = a + wasA * (1 - a)
    const mix = (was: number, now: number): number => Math.round((now * a + was * wasA * (1 - a)) / outA)
    tile.paint[at * 4] = mix(before === null ? 0 : (before.paint[at * 4] as number), r)
    tile.paint[at * 4 + 1] = mix(before === null ? 0 : (before.paint[at * 4 + 1] as number), g)
    tile.paint[at * 4 + 2] = mix(before === null ? 0 : (before.paint[at * 4 + 2] as number), b)
    tile.paint[at * 4 + 3] = Math.round(outA * 255)
    return true
  }

  eraseAt(texel: number, weight: number): boolean {
    const { tile, reach, before } = this.touch(texel)
    const at = this.within(texel)
    const value = this.raise(reach, at, weight)
    if (value < 0) return false
    const keep = 1 - value / 255
    tile.heal[at] = Math.round((before === null ? 0 : (before.heal[at] as number)) * keep)
    tile.paint[at * 4 + 3] = Math.round((before === null ? 0 : (before.paint[at * 4 + 3] as number)) * keep)
    return true
  }

  commitStroke(): StrokeRecord | null {
    const stroke = this.stroke
    this.stroke = null
    if (stroke === null) return null
    const before = new Map<number, Before | null>()
    const after = new Map<number, Before>()
    for (const [id, was] of stroke.before) {
      const tile = this.tiles.get(id) as Tile
      const same = was === null ? tile.heal.every((v) => v === 0) && tile.paint.every((v, i) => i % 4 !== 3 || v === 0) : equal(was.heal, tile.heal) && equal(was.paint, tile.paint)
      if (same) {
        if (was === null) this.tiles.delete(id)
        continue
      }
      before.set(id, was)
      after.set(id, { heal: new Uint8Array(tile.heal), fill: new Uint8Array(tile.fill), paint: new Uint8Array(tile.paint) })
    }
    return before.size === 0 ? null : { before, after }
  }

  cancelStroke(): number[] {
    const stroke = this.stroke
    this.stroke = null
    if (stroke === null) return []
    return this.restore(stroke.before)
  }

  restore(state: Map<number, Before | null>): number[] {
    for (const [id, was] of state) {
      if (was === null) {
        this.tiles.delete(id)
        continue
      }
      let tile = this.tiles.get(id)
      if (tile === undefined) {
        tile = { heal: new Uint8Array(TILE_TEXELS), fill: new Uint8Array(TILE_TEXELS * 3), paint: new Uint8Array(TILE_TEXELS * 4) }
        this.tiles.set(id, tile)
      }
      tile.heal.set(was.heal)
      tile.fill.set(was.fill)
      tile.paint.set(was.paint)
    }
    return [...state.keys()]
  }

  // the fill

  healWeight(texel: number): number {
    const tile = this.tiles.get(this.tileOf(texel))
    return tile === undefined ? 0 : (tile.heal[this.within(texel)] as number)
  }

  paintWeight(texel: number): number {
    const tile = this.tiles.get(this.tileOf(texel))
    return tile === undefined ? 0 : (tile.paint[this.within(texel) * 4 + 3] as number)
  }

  setFill(texel: number, r: number, g: number, b: number): void {
    const tile = this.tiles.get(this.tileOf(texel))
    if (tile === undefined) return
    const at = this.within(texel) * 3
    tile.fill[at] = r
    tile.fill[at + 1] = g
    tile.fill[at + 2] = b
  }

  /** Base with the 上色 layer, without the fill. */
  unhealed(texel: number, out: Uint8Array | number[], at = 0): void {
    const d = texel * 4
    let r = this.base[d] as number, g = this.base[d + 1] as number, b = this.base[d + 2] as number
    const tile = this.tiles.get(this.tileOf(texel))
    if (tile !== undefined) {
      const p = this.within(texel) * 4
      const a = (tile.paint[p + 3] as number) / 255
      if (a > 0) {
        r = Math.round(r + ((tile.paint[p] as number) - r) * a)
        g = Math.round(g + ((tile.paint[p + 1] as number) - g) * a)
        b = Math.round(b + ((tile.paint[p + 2] as number) - b) * a)
      }
    }
    out[at] = r
    out[at + 1] = g
    out[at + 2] = b
  }

  // compositing

  private markRow(y: number, x0: number, x1: number): void {
    const row = this.dirty.get(y)
    if (row === undefined) this.dirty.set(y, [x0, x1])
    else {
      if (x0 < row[0]) row[0] = x0
      if (x1 > row[1]) row[1] = x1
    }
  }

  composite(ids: Iterable<number>): void {
    const todo = new Set<number>()
    for (const id of ids) {
      const tx = id % this.tilesX
      const ty = Math.floor(id / this.tilesX)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx
          const ny = ty + dy
          if (nx >= 0 && ny >= 0 && nx < this.tilesX && ny < this.tilesY) todo.add(ny * this.tilesX + nx)
        }
      }
    }
    // 1. texels from the layers
    for (const id of todo) this.compose(id)
    // 2. gutter bleed, two rings, for bilinear filtering and the first mip levels
    if (this.owners !== null) {
      const writes: number[] = []
      for (let ring = 1; ring <= BLEED; ring++) {
        writes.length = 0
        for (const id of todo) this.collectBleed(id, ring, writes)
        const work = this.work
        for (let i = 0; i < writes.length; i += 2) {
          const texel = writes[i] as number
          const d = texel * 4
          const from = (writes[i + 1] as number) * 4
          if (work[d] !== work[from] || work[d + 1] !== work[from + 1] || work[d + 2] !== work[from + 2]) {
            work[d] = work[from] as number
            work[d + 1] = work[from + 1] as number
            work[d + 2] = work[from + 2] as number
            const x = texel % this.width
            this.markRow((texel - x) / this.width, x, x)
          }
        }
      }
    }
    for (const id of todo) {
      if (this.differs(id)) this.shown.add(id)
      else this.shown.delete(id)
    }
  }

  private compose(id: number): void {
    const x0 = (id % this.tilesX) * TILE
    const y0 = Math.floor(id / this.tilesX) * TILE
    const x1 = Math.min(this.width, x0 + TILE)
    const y1 = Math.min(this.height, y0 + TILE)
    const tile = this.tiles.get(id)
    const base = this.base
    const work = this.work
    for (let y = y0; y < y1; y++) {
      let first = -1
      let last = -1
      for (let x = x0; x < x1; x++) {
        const d = (y * this.width + x) * 4
        let r = base[d] as number, g = base[d + 1] as number, b = base[d + 2] as number
        if (tile !== undefined) {
          const at = (y - y0) * TILE + (x - x0)
          const heal = (tile.heal[at] as number) / 255
          if (heal > 0) {
            r = r + ((tile.fill[at * 3] as number) - r) * heal
            g = g + ((tile.fill[at * 3 + 1] as number) - g) * heal
            b = b + ((tile.fill[at * 3 + 2] as number) - b) * heal
          }
          const a = (tile.paint[at * 4 + 3] as number) / 255
          if (a > 0) {
            r = r + ((tile.paint[at * 4] as number) - r) * a
            g = g + ((tile.paint[at * 4 + 1] as number) - g) * a
            b = b + ((tile.paint[at * 4 + 2] as number) - b) * a
          }
          r = Math.round(r)
          g = Math.round(g)
          b = Math.round(b)
        }
        if (work[d] !== r || work[d + 1] !== g || work[d + 2] !== b) {
          work[d] = r
          work[d + 1] = g
          work[d + 2] = b
          if (first < 0) first = x
          last = x
        }
      }
      if (first >= 0) this.markRow(y, first, last)
    }
  }

  private changedByLayers(x: number, y: number): boolean {
    const tile = this.tiles.get(Math.floor(y / TILE) * this.tilesX + Math.floor(x / TILE))
    if (tile === undefined) return false
    const at = (y % TILE) * TILE + (x % TILE)
    return (tile.heal[at] as number) > 0 || (tile.paint[at * 4 + 3] as number) > 0
  }

  private firstRingSource(x: number, y: number): number {
    const owners = this.owners as Uint8Array
    for (let k = 0; k < 8; k++) {
      const nx = x + (NEIGHBOUR_X[k] as number)
      const ny = y + (NEIGHBOUR_Y[k] as number)
      if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue
      if ((owners[ny * this.width + nx] as number) !== 0 && this.changedByLayers(nx, ny)) return ny * this.width + nx
    }
    return -1
  }

  private collectBleed(id: number, ring: number, out: number[]): void {
    const owners = this.owners as Uint8Array
    const x0 = (id % this.tilesX) * TILE
    const y0 = Math.floor(id / this.tilesX) * TILE
    const x1 = Math.min(this.width, x0 + TILE)
    const y1 = Math.min(this.height, y0 + TILE)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const texel = y * this.width + x
        if ((owners[texel] as number) !== 0) continue
        const direct = this.firstRingSource(x, y)
        if (ring === 1) {
          if (direct >= 0) out.push(texel, direct)
          continue
        }
        if (direct >= 0) continue
        for (let k = 0; k < 8; k++) {
          const nx = x + (NEIGHBOUR_X[k] as number)
          const ny = y + (NEIGHBOUR_Y[k] as number)
          if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue
          const n = ny * this.width + nx
          if ((owners[n] as number) === 0 && this.firstRingSource(nx, ny) >= 0) {
            out.push(texel, n)
            break
          }
        }
      }
    }
  }

  private differs(id: number): boolean {
    const x0 = (id % this.tilesX) * TILE
    const y0 = Math.floor(id / this.tilesX) * TILE
    const x1 = Math.min(this.width, x0 + TILE)
    const y1 = Math.min(this.height, y0 + TILE)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const d = (y * this.width + x) * 4
        if (this.work[d] !== this.base[d] || this.work[d + 1] !== this.base[d + 1] || this.work[d + 2] !== this.base[d + 2]) return true
      }
    }
    return false
  }

  compositePending(): void {
    if (this.pending.size === 0) return
    const ids = [...this.pending]
    this.pending.clear()
    this.composite(ids)
  }

  healTiles(): number[] {
    return [...this.tiles.keys()]
  }

  takeDirtyRows(): Map<number, [number, number]> {
    const rows = this.dirty
    this.dirty = new Map()
    return rows
  }

  get hasEdits(): boolean {
    return this.shown.size > 0
  }

  changes(): { runs: Uint32Array; rgb: Uint8Array } {
    const rows = new Map<number, Array<[number, number]>>() // y → tile spans [x0, x1)
    for (const id of this.shown) {
      const x0 = (id % this.tilesX) * TILE
      const y0 = Math.floor(id / this.tilesX) * TILE
      for (let y = y0; y < Math.min(this.height, y0 + TILE); y++) {
        let spans = rows.get(y)
        if (spans === undefined) rows.set(y, (spans = []))
        spans.push([x0, Math.min(this.width, x0 + TILE)])
      }
    }
    const runs: number[] = []
    const rgb: number[] = []
    for (const y of [...rows.keys()].sort((a, b) => a - b)) {
      const spans = (rows.get(y) as Array<[number, number]>).sort((a, b) => a[0] - b[0])
      let start = -1
      let length = 0
      const close = (): void => {
        if (start >= 0) runs.push(start, length)
        start = -1
        length = 0
      }
      let previous = -1
      for (const [x0, x1] of spans) {
        for (let x = x0; x < x1; x++) {
          const texel = y * this.width + x
          const d = texel * 4
          const changed = this.work[d] !== this.base[d] || this.work[d + 1] !== this.base[d + 1] || this.work[d + 2] !== this.base[d + 2]
          if (!changed || texel !== previous + 1) close()
          if (changed) {
            if (start < 0) start = texel
            length++
            rgb.push(this.work[d] as number, this.work[d + 1] as number, this.work[d + 2] as number)
            previous = texel
          }
        }
      }
      close()
    }
    return { runs: Uint32Array.from(runs), rgb: Uint8Array.from(rgb) }
  }
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
