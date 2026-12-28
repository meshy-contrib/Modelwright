// Face smoothing for generated anime characters (面部平滑): eyes, brows and mouths carved into the mesh are laid
// back onto a surface fitted to the skin around them. Distances are shares of the head's height.
// The Unity plugin has the same algorithm in Editor/Import/FaceSmoother.cs, keep the two in step.
//
//  1. weld vertices by position
//  2. find the head: head-bone weights, else the slices above the neck
//  3. classify colours: skin, hair mass (the most common other colour), rest
//  4. features = regions on the front that are neither skin nor hair, close ones grouped
//  5. fit a quadric to the skin rings outside each group and project the group onto it
//  6. recompute normals of moved vertices

export interface FaceSmoothInput {
  /** xyz per vertex, +Y up, modified in place. */
  position: Float32Array
  normal: Float32Array | null
  /** glTF convention, (0, 0) = first pixel of the image. */
  uv: Float32Array | null
  indices: Uint32Array
  /** Base colour at a texture coordinate, sRGB 0–255 with the material factor applied. */
  sampleColour: ((u: number, v: number, out: Float32Array) => void) | null
  /** 0–1 per vertex, weight of the head bone and its children. null = find the head by shape. */
  headWeight: Float32Array | null
}

const FEATURE = {
  /** Rings outside a feature that form the ramp. */
  rimRings: 8,
  /** First and last skin ring used for the fit. */
  supportFrom: 10,
  supportRings: 18,
  /** Features this many steps apart are one group. */
  groupGap: 4,
  /** Higher above the fitted surface = an accessory (share of head height). */
  maxRise: 0.08,
  /** Deeper below it = a cavity such as an open mouth. */
  maxDepth: 0.12,
  minMove: 0.0008,
  maxMove: 0.08,
  maxShare: 0.3,
  minVertices: 12
} as const

const SKIN = {
  /** HSV limits of light anime skin, hue 335–360° and 0–55°. */
  saturationMin: 0.025,
  saturationMax: 0.5,
  valueMin: 0.42,
  hueMax: 55,
  hueMinWrap: 335,
  /** RGB distance (0–255) from the most common non-skin colour that still counts as hair. */
  hairDistance: 70,
  hueStep: 20,
  svStep: 0.2,
  /** Hair mass: regions with this share of the head's vertices, or that reach into the top `hairTopShare` of the head. */
  hairMassShare: 0.03,
  hairTopShare: 0.3,
  frontMin: -0.1,
  headWeightMin: 0.5,
  /** Widest neck slice relative to the head's widest slice. */
  neckMaxShare: 0.78,
  /** The body widens again below the neck by this factor. */
  shoulderMinGrow: 1.15,
  /** Head height limits as shares of the model height (chibi heads are half the character). */
  headMinShare: 0.08,
  headMaxShare: 0.6,
  headFallbackShare: 0.25,
  slices: 64,
  holeMaxShare: 0.6,
  supportMin: 24,
  /** Rings flattened in full with the feature (inner wall of the lid). */
  coreRings: 1,
  fairMaxIterations: 2000,
  fairTolerance: 1e-7
} as const

/** `remap[i]` = canonical vertex of i, `canon` = one instance per canonical vertex. */
export function weldByPosition(position: Float32Array): { remap: Uint32Array; canon: Uint32Array } {
  const n = position.length / 3
  const remap = new Uint32Array(n)
  const canonList: number[] = []
  const seen = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const key = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`
    let c = seen.get(key)
    if (c === undefined) {
      c = canonList.length
      seen.set(key, c)
      canonList.push(i)
    }
    remap[i] = c
  }
  return { remap, canon: Uint32Array.from(canonList) }
}

/** CSR: neighbours of i are list[start[i]..start[i+1]). */
export interface Adjacency {
  start: Uint32Array
  list: Uint32Array
}

export function adjacency(indices: Uint32Array, remap: Uint32Array, count: number): Adjacency {
  const degree = new Uint32Array(count + 1)
  const pairs: number[] = []
  const edgeSeen = new Set<number>()
  const push = (a: number, b: number): void => {
    if (a === b) return
    const key = a < b ? a * count + b : b * count + a
    if (edgeSeen.has(key)) return
    edgeSeen.add(key)
    pairs.push(a, b)
    degree[a + 1]!++
    degree[b + 1]!++
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]!]!, b = remap[indices[t + 1]!]!, c = remap[indices[t + 2]!]!
    push(a, b)
    push(b, c)
    push(c, a)
  }
  for (let i = 1; i <= count; i++) degree[i] = degree[i]! + degree[i - 1]!
  const fill = degree.slice(0, count)
  const list = new Uint32Array(pairs.length)
  for (let k = 0; k < pairs.length; k += 2) {
    const a = pairs[k]!, b = pairs[k + 1]!
    list[fill[a]!++] = b
    list[fill[b]!++] = a
  }
  return { start: degree, list }
}

function canonicalNormals(position: Float32Array, indices: Uint32Array, remap: Uint32Array, count: number): Float32Array {
  const acc = new Float64Array(count * 3)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3
    const ux = position[b]! - position[a]!, uy = position[b + 1]! - position[a + 1]!, uz = position[b + 2]! - position[a + 2]!
    const vx = position[c]! - position[a]!, vy = position[c + 1]! - position[a + 1]!, vz = position[c + 2]! - position[a + 2]!
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (let k = 0; k < 3; k++) {
      const v = remap[indices[t + k]!]! * 3
      acc[v] = acc[v]! + nx
      acc[v + 1] = acc[v + 1]! + ny
      acc[v + 2] = acc[v + 2]! + nz
    }
  }
  const out = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const x = acc[i * 3]!, y = acc[i * 3 + 1]!, z = acc[i * 3 + 2]!
    const len = Math.hypot(x, y, z)
    if (len > 0) {
      out[i * 3] = x / len
      out[i * 3 + 1] = y / len
      out[i * 3 + 2] = z / len
    }
  }
  return out
}

function hsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const d = max - min
  const v = max / 255
  const s = max > 0 ? d / max : 0
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, s, v]
}

export function isLightSkin(r: number, g: number, b: number): boolean {
  const [h, s, v] = hsv(r, g, b)
  if (v < SKIN.valueMin || s < SKIN.saturationMin || s > SKIN.saturationMax) return false
  return h <= SKIN.hueMax || h >= SKIN.hueMinWrap
}

interface Head {
  mask: Uint8Array
  count: number
  top: number
  bottom: number
}

function findHead(position: Float32Array, canon: Uint32Array, headWeight: Float32Array | null): Head | null {
  const count = canon.length
  const mask = new Uint8Array(count)
  let minY = Infinity, maxY = -Infinity
  for (let i = 0; i < count; i++) {
    const y = position[canon[i]! * 3 + 1]!
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const height = maxY - minY
  if (!(height > 0)) return null
  let n = 0
  let top = -Infinity, bottom = Infinity
  if (headWeight !== null) {
    for (let i = 0; i < count; i++) {
      if (headWeight[canon[i]!]! < SKIN.headWeightMin) continue
      mask[i] = 1
      n++
      const y = position[canon[i]! * 3 + 1]!
      if (y > top) top = y
      if (y < bottom) bottom = y
    }
  } else {
    // width per slice from the top, the neck is the narrowest slice below the widest that widens again
    const S = SKIN.slices
    const minX = new Float64Array(S).fill(Infinity), maxX = new Float64Array(S).fill(-Infinity)
    const minZ = new Float64Array(S).fill(Infinity), maxZ = new Float64Array(S).fill(-Infinity)
    for (let i = 0; i < count; i++) {
      const o = canon[i]! * 3
      const s = Math.min(S - 1, Math.floor(((maxY - position[o + 1]!) / height) * S))
      const x = position[o]!, z = position[o + 2]!
      if (x < minX[s]!) minX[s] = x
      if (x > maxX[s]!) maxX[s] = x
      if (z < minZ[s]!) minZ[s] = z
      if (z > maxZ[s]!) maxZ[s] = z
    }
    const width = new Float64Array(S)
    for (let s = 0; s < S; s++) width[s] = maxX[s]! > minX[s]! ? Math.max(maxX[s]! - minX[s]!, maxZ[s]! - minZ[s]!) : 0
    const sMin = Math.ceil(SKIN.headMinShare * S), sMax = Math.floor(SKIN.headMaxShare * S)
    let widest = 0
    let neck = -1
    for (let s = 1; s < sMax; s++) {
      if (width[s]! > width[widest]!) widest = s
      if (s < sMin || s <= widest) continue
      if (width[s]! > SKIN.neckMaxShare * width[widest]!) continue
      let below = 0
      for (let k = s + 1; k < Math.min(S, s + Math.ceil(0.12 * S)); k++) below = Math.max(below, width[k]!)
      if (below >= SKIN.shoulderMinGrow * width[s]! && width[s]! <= width[s - 1]! && (s + 1 >= S || width[s]! <= width[s + 1]!)) {
        neck = s
        break
      }
    }
    const headShare = neck >= 0 ? neck / S : SKIN.headFallbackShare
    bottom = maxY - headShare * height
    top = maxY
    for (let i = 0; i < count; i++) {
      if (position[canon[i]! * 3 + 1]! < bottom) continue
      mask[i] = 1
      n++
    }
  }
  if (n < 50 || !(top > bottom)) return null
  return { mask, count: n, top, bottom }
}

function components(inSet: Uint8Array, adj: Adjacency): { id: Int32Array; sizes: number[] } {
  const count = inSet.length
  const id = new Int32Array(count)
  const sizes: number[] = [0]
  const queue = new Uint32Array(count)
  for (let seed = 0; seed < count; seed++) {
    if (!inSet[seed] || id[seed] !== 0) continue
    const comp = sizes.length
    let head = 0, tail = 0
    queue[tail++] = seed
    id[seed] = comp
    let size = 0
    while (head < tail) {
      const v = queue[head++]!
      size++
      for (let k = adj.start[v]!; k < adj.start[v + 1]!; k++) {
        const w = adj.list[k]!
        if (!inSet[w] || id[w] !== 0) continue
        id[w] = comp
        queue[tail++] = w
      }
    }
    sizes.push(size)
  }
  return { id, sizes }
}

/** 6 × 6 Gaussian elimination with partial pivoting, in place. false = singular */
function solve6(a: Float64Array, b: Float64Array): boolean {
  const n = 6
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r * n + col]!) > Math.abs(a[pivot * n + col]!)) pivot = r
    if (Math.abs(a[pivot * n + col]!) < 1e-18) return false
    if (pivot !== col) {
      for (let c = 0; c < n; c++) {
        const t = a[col * n + c]!
        a[col * n + c] = a[pivot * n + c]!
        a[pivot * n + c] = t
      }
      const t = b[col]!
      b[col] = b[pivot]!
      b[pivot] = t
    }
    for (let r = col + 1; r < n; r++) {
      const f = a[r * n + col]! / a[col * n + col]!
      if (f === 0) continue
      for (let c = col; c < n; c++) a[r * n + c] = a[r * n + c]! - f * a[col * n + c]!
      b[r] = b[r]! - f * b[col]!
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]!
    for (let c = r + 1; c < n; c++) s -= a[r * n + c]! * b[c]!
    b[r] = s / a[r * n + r]!
  }
  return true
}

/**
 * Dirichlet problem on the graph Laplacian over `nodes`, xyz at once, by conjugate gradients:
 *   degree(i) · x_i − Σ_{j ∈ nodes, j ~ i} x_j = Σ_{j ∉ nodes, j ~ i, counts(j)} fixed(j)
 * Positive definite as long as a node has a counted neighbour outside the set.
 */
function solveLaplace(
  nodes: readonly number[],
  slot: Int32Array,
  adj: Adjacency,
  counts: (w: number) => boolean,
  fixed: (w: number, c: number) => number,
  scale: number
): Float64Array {
  const n = nodes.length
  for (let i = 0; i < n; i++) slot[nodes[i]!] = i
  const deg = new Float64Array(n)
  const rowStart = new Int32Array(n + 1)
  const cols: number[] = []
  const b = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    const v = nodes[i]!
    let d = 0
    for (let k = adj.start[v]!; k < adj.start[v + 1]!; k++) {
      const w = adj.list[k]!
      const s = slot[w]!
      if (s >= 0) {
        cols.push(s)
        d++
      } else if (counts(w)) {
        d++
        for (let c = 0; c < 3; c++) b[i * 3 + c] = b[i * 3 + c]! + fixed(w, c)
      }
    }
    deg[i] = d
    rowStart[i + 1] = cols.length
  }
  const col = Int32Array.from(cols)
  const x = new Float64Array(n * 3)
  const apply = (p: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < n; i++) {
      let ax = deg[i]! * p[i * 3]!, ay = deg[i]! * p[i * 3 + 1]!, az = deg[i]! * p[i * 3 + 2]!
      for (let k = rowStart[i]!; k < rowStart[i + 1]!; k++) {
        const j = col[k]!
        ax -= p[j * 3]!
        ay -= p[j * 3 + 1]!
        az -= p[j * 3 + 2]!
      }
      out[i * 3] = ax
      out[i * 3 + 1] = ay
      out[i * 3 + 2] = az
    }
  }
  const r = b.slice(), p = b.slice(), ap = new Float64Array(n * 3)
  const rr = [0, 0, 0]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) rr[c] = rr[c]! + r[i * 3 + c]! * r[i * 3 + c]!
  const tol = (SKIN.fairTolerance * scale) ** 2 * Math.max(1, n)
  const maxIter = Math.min(SKIN.fairMaxIterations, 3 * n + 10)
  for (let it = 0; it < maxIter; it++) {
    if (rr[0]! <= tol && rr[1]! <= tol && rr[2]! <= tol) break
    apply(p, ap)
    const pap = [0, 0, 0]
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) pap[c] = pap[c]! + p[i * 3 + c]! * ap[i * 3 + c]!
    const alpha = [0, 1, 2].map((c) => (pap[c]! > 0 ? rr[c]! / pap[c]! : 0))
    const rrNew = [0, 0, 0]
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        x[i * 3 + c] = x[i * 3 + c]! + alpha[c]! * p[i * 3 + c]!
        r[i * 3 + c] = r[i * 3 + c]! - alpha[c]! * ap[i * 3 + c]!
        rrNew[c] = rrNew[c]! + r[i * 3 + c]! * r[i * 3 + c]!
      }
    }
    const beta = [0, 1, 2].map((c) => (rr[c]! > 0 ? rrNew[c]! / rr[c]! : 0))
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = r[i * 3 + c]! + beta[c]! * p[i * 3 + c]!
    rr[0] = rrNew[0]!
    rr[1] = rrNew[1]!
    rr[2] = rrNew[2]!
  }
  for (let i = 0; i < n; i++) slot[nodes[i]!] = -1
  return x
}

/** Returns the number of welded vertices moved, 0 without a head, skin or painted feature. */
export function smoothFace(input: FaceSmoothInput): number {
  const { position, indices } = input
  if (input.uv === null || input.sampleColour === null) return 0
  const { remap, canon } = weldByPosition(position)
  const count = canon.length
  const adj = adjacency(indices, remap, count)
  const head = findHead(position, canon, input.headWeight)
  if (head === null) return 0
  const headHeight = head.top - head.bottom

  const rgb = new Float32Array(3)
  const colour = new Float32Array(count * 3)
  const skin = new Uint8Array(count)
  let skinCount = 0
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i < count; i++) {
    if (!head.mask[i]) continue
    const v = canon[i]!
    input.sampleColour(input.uv[v * 2]!, input.uv[v * 2 + 1]!, rgb)
    colour[i * 3] = rgb[0]!
    colour[i * 3 + 1] = rgb[1]!
    colour[i * 3 + 2] = rgb[2]!
    if (isLightSkin(rgb[0]!, rgb[1]!, rgb[2]!)) {
      skin[i] = 1
      skinCount++
      continue
    }
    const [h, s, val] = hsv(rgb[0]!, rgb[1]!, rgb[2]!)
    const key = Math.floor(h / SKIN.hueStep) * 100 + Math.floor(s / SKIN.svStep) * 10 + Math.floor(val / SKIN.svStep)
    const bin = bins.get(key)
    if (bin) {
      bin.n++
      bin.r += rgb[0]!
      bin.g += rgb[1]!
      bin.b += rgb[2]!
    } else bins.set(key, { n: 1, r: rgb[0]!, g: rgb[1]!, b: rgb[2]! })
  }
  if (skinCount < 30) return 0
  let hairBin: { n: number; r: number; g: number; b: number } | null = null
  for (const bin of bins.values()) if (hairBin === null || bin.n > hairBin.n) hairBin = bin
  const hairMass = new Uint8Array(count)
  if (hairBin !== null && hairBin.n >= 0.05 * head.count) {
    const hr = hairBin.r / hairBin.n, hg = hairBin.g / hairBin.n, hb = hairBin.b / hairBin.n
    const hairColoured = new Uint8Array(count)
    for (let i = 0; i < count; i++) {
      if (!head.mask[i] || skin[i]) continue
      if (Math.hypot(colour[i * 3]! - hr, colour[i * 3 + 1]! - hg, colour[i * 3 + 2]! - hb) <= SKIN.hairDistance) hairColoured[i] = 1
    }
    const comps = components(hairColoured, adj)
    const topLine = head.top - SKIN.hairTopShare * headHeight
    const reachesTop = new Uint8Array(comps.sizes.length)
    for (let i = 0; i < count; i++) if (hairColoured[i] && position[canon[i]! * 3 + 1]! >= topLine) reachesTop[comps.id[i]!] = 1
    for (let i = 0; i < count; i++) {
      if (!hairColoured[i]) continue
      const c = comps.id[i]!
      if (reachesTop[c] || comps.sizes[c]! >= SKIN.hairMassShare * head.count) hairMass[i] = 1
    }
  }

  let normals = canonicalNormals(position, indices, remap, count)
  let fx = 0, fy = 0, fz = 0
  for (let i = 0; i < count; i++) {
    if (!skin[i]) continue
    fx += normals[i * 3]!
    fy += normals[i * 3 + 1]!
    fz += normals[i * 3 + 2]!
  }
  fy *= 0.25 // skin normals lean down (chin, neck)
  let flen = Math.hypot(fx, fy, fz)
  if (flen < 1e-6) {
    fx = 0
    fy = 0
    fz = 1
    flen = 1
  }
  fx /= flen
  fy /= flen
  fz /= flen
  const front = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    if (!head.mask[i]) continue
    if (normals[i * 3]! * fx + normals[i * 3 + 1]! * fy + normals[i * 3 + 2]! * fz >= SKIN.frontMin) front[i] = 1
  }

  // features: front regions that are neither skin nor hair, touching skin
  const candidate = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (front[i] && !skin[i] && !hairMass[i]) candidate[i] = 1
  const comps = components(candidate, adj)
  const touchesSkin = new Uint8Array(comps.sizes.length)
  for (let i = 0; i < count; i++) {
    if (!candidate[i]) continue
    for (let k = adj.start[i]!; k < adj.start[i + 1]!; k++) {
      if (skin[adj.list[k]!]) {
        touchesSkin[comps.id[i]!] = 1
        break
      }
    }
  }
  const isFeature = new Uint8Array(comps.sizes.length)
  for (let c = 1; c < comps.sizes.length; c++) {
    const size = comps.sizes[c]!
    if (!touchesSkin[c] || size < FEATURE.minVertices || size > FEATURE.maxShare * head.count) continue
    isFeature[c] = 1
  }
  if (!isFeature.includes(1)) return 0

  const parent = new Int32Array(comps.sizes.length)
  for (let c = 0; c < parent.length; c++) parent[c] = c
  const find = (c: number): number => {
    while (parent[c] !== c) {
      parent[c] = parent[parent[c]!]!
      c = parent[c]!
    }
    return c
  }
  const dist = new Int32Array(count).fill(-1)
  const queue = new Uint32Array(count)
  const stamp = new Int32Array(count)
  for (let c = 1; c < comps.sizes.length; c++) {
    if (!isFeature[c]) continue
    let headQ = 0, tailQ = 0
    for (let i = 0; i < count; i++) {
      if (candidate[i] && comps.id[i] === c) {
        dist[i] = 0
        stamp[i] = c
        queue[tailQ++] = i
      }
    }
    while (headQ < tailQ) {
      const v = queue[headQ++]!
      const d = dist[v]!
      if (d >= FEATURE.groupGap) continue
      for (let k = adj.start[v]!; k < adj.start[v + 1]!; k++) {
        const w = adj.list[k]!
        if (stamp[w] === c || hairMass[w]) continue
        stamp[w] = c
        dist[w] = d + 1
        const other = candidate[w] ? comps.id[w]! : 0
        if (other !== 0 && other !== c && isFeature[other]) {
          const a = find(c), b = find(other)
          if (a !== b) parent[b] = a
        }
        queue[tailQ++] = w
      }
    }
  }
  const groupOf = new Int32Array(count)
  const groupIds = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    if (!candidate[i] || !isFeature[comps.id[i]!]) continue
    const root = find(comps.id[i]!)
    let g = groupIds.get(root)
    if (g === undefined) {
      g = groupIds.size + 1
      groupIds.set(root, g)
    }
    groupOf[i] = g
  }
  const groupSizes = new Int32Array(groupIds.size + 1)
  for (let i = 0; i < count; i++) if (groupOf[i]! > 0) groupSizes[groupOf[i]!]!++
  // enclosed regions (highlights in an eye) join the one group they touch
  {
    const rest = new Uint8Array(count)
    for (let i = 0; i < count; i++) if (front[i] && groupOf[i] === 0 && !hairMass[i]) rest[i] = 1
    const holes = components(rest, adj)
    const touching = new Int32Array(holes.sizes.length) // -1 = several groups, 0 = none
    for (let i = 0; i < count; i++) {
      if (!rest[i]) continue
      const h = holes.id[i]!
      if (touching[h] === -1) continue
      for (let k = adj.start[i]!; k < adj.start[i + 1]!; k++) {
        const g = groupOf[adj.list[k]!]!
        if (g === 0) continue
        if (touching[h] === 0) touching[h] = g
        else if (touching[h] !== g) {
          touching[h] = -1
          break
        }
      }
    }
    for (let i = 0; i < count; i++) {
      if (!rest[i]) continue
      const h = holes.id[i]!
      const g = touching[h]!
      if (g <= 0 || !(holes.sizes[h]! < SKIN.holeMaxShare * groupSizes[g]!)) continue
      groupOf[i] = g
    }
  }

  // Per group: fit a quadric to the skin rings, skip the group when it stands far off that surface, else move the
  // feature onto it along the fit's normal. The rings up to `rimRings` ramp down harmonically to zero.
  const ring = new Int32Array(count)
  const moved = new Uint8Array(count)
  const minMove = FEATURE.minMove * headHeight
  const maxMove = FEATURE.maxMove * headHeight
  let movedCount = 0
  // the instances of each canonical vertex
  const memberStart = new Uint32Array(count + 1)
  for (let i = 0; i < remap.length; i++) memberStart[remap[i]! + 1] = memberStart[remap[i]! + 1]! + 1
  for (let c = 0; c < count; c++) memberStart[c + 1] = memberStart[c + 1]! + memberStart[c]!
  const members = new Uint32Array(remap.length)
  const fill = memberStart.slice(0, count)
  for (let i = 0; i < remap.length; i++) {
    const c = remap[i]!
    members[fill[c]!] = i
    fill[c] = fill[c]! + 1
  }
  const groupVertices: number[][] = Array.from({ length: groupIds.size + 1 }, () => [])
  for (let i = 0; i < count; i++) if (groupOf[i]! > 0) groupVertices[groupOf[i]!]!.push(i)
  const A = new Float64Array(36)
  const B = new Float64Array(6)
  const row = new Float64Array(6)
  const offset = new Float64Array(count)
  const slot = new Int32Array(count).fill(-1)

  for (let g = 1; g <= groupIds.size; g++) {
    const verts = groupVertices[g]!
    if (verts.length === 0) continue
    ring.fill(-1)
    let headQ = 0, tailQ = 0
    for (const v of verts) {
      ring[v] = 0
      queue[tailQ++] = v
    }
    while (headQ < tailQ) {
      const v = queue[headQ++]!
      const r = ring[v]!
      if (r >= FEATURE.supportRings) continue
      for (let k = adj.start[v]!; k < adj.start[v + 1]!; k++) {
        const w = adj.list[k]!
        if (ring[w] !== -1 || groupOf[w] !== 0) continue
        ring[w] = r + 1
        queue[tailQ++] = w
      }
    }
    const rim: number[] = [] // rings 1..rimRings, hair included
    const edge: number[] = [] // ring rimRings + 1, fixed
    const support: number[] = [] // skin rings used for the fit
    for (let q = verts.length; q < tailQ; q++) {
      const v = queue[q]!
      const r = ring[v]!
      if (r <= FEATURE.rimRings) rim.push(v)
      else if (r === FEATURE.rimRings + 1) edge.push(v)
      if (r >= FEATURE.supportFrom && skin[v]) support.push(v)
    }
    let cx = 0, cy = 0, cz = 0
    for (const v of verts) {
      cx += position[canon[v]! * 3]!
      cy += position[canon[v]! * 3 + 1]!
      cz += position[canon[v]! * 3 + 2]!
    }
    cx /= verts.length
    cy /= verts.length
    cz /= verts.length
    if (support.length < SKIN.supportMin) continue
    // frame: mean normal of the support, origin at the feature's centre
    let nx = 0, ny = 0, nz = 0
    for (const s of support) {
      nx += normals[s * 3]!
      ny += normals[s * 3 + 1]!
      nz += normals[s * 3 + 2]!
    }
    const nlen = Math.hypot(nx, ny, nz)
    if (nlen < 1e-6) continue
    nx /= nlen
    ny /= nlen
    nz /= nlen
    let tx: number, ty: number, tz: number
    if (Math.abs(nx) < 0.9) {
      tx = 0
      ty = -nz
      tz = ny
    } else {
      tx = -nz
      ty = 0
      tz = nx
    }
    const tlen = Math.hypot(tx, ty, tz)
    tx /= tlen
    ty /= tlen
    tz /= tlen
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx
    // least squares: z = a u² + b u v + c v² + d u + e v + g
    A.fill(0)
    B.fill(0)
    // in head heights, independent of the mesh's units
    for (const s of support) {
      const so = canon[s]! * 3
      const dx = position[so]! - cx, dy = position[so + 1]! - cy, dz = position[so + 2]! - cz
      const u = (dx * tx + dy * ty + dz * tz) / headHeight, v = (dx * bx + dy * by + dz * bz) / headHeight, z = (dx * nx + dy * ny + dz * nz) / headHeight
      row[0] = u * u
      row[1] = u * v
      row[2] = v * v
      row[3] = u
      row[4] = v
      row[5] = 1
      for (let r = 0; r < 6; r++) {
        B[r] = B[r]! + row[r]! * z
        for (let c = 0; c < 6; c++) A[r * 6 + c] = A[r * 6 + c]! + row[r]! * row[c]!
      }
    }
    if (!solve6(A, B)) continue
    const heightAt = (u: number, v: number): number => (B[0]! * u * u + B[1]! * u * v + B[2]! * v * v + B[3]! * u + B[4]! * v + B[5]!) * headHeight
    const region = verts.concat(rim)
    let rise = -Infinity, sink = Infinity
    for (let k = 0; k < region.length; k++) {
      const v = region[k]!
      const o = canon[v]! * 3
      const dx = position[o]! - cx, dy = position[o + 1]! - cy, dz = position[o + 2]! - cz
      const u = (dx * tx + dy * ty + dz * tz) / headHeight, vv = (dx * bx + dy * by + dz * bz) / headHeight, z = dx * nx + dy * ny + dz * nz
      const d = heightAt(u, vv) - z // > 0: vertex below the surface
      offset[v] = d
      if (k < verts.length) {
        if (-d > rise) rise = -d
        if (-d < sink) sink = -d
      }
    }
    if (rise > FEATURE.maxRise * headHeight || sink < -FEATURE.maxDepth * headHeight) continue
    // mask: 1 on the feature and its core rings, 0 on the edge ring, harmonic between
    const core = new Uint8Array(count)
    for (const v of verts) core[v] = 1
    for (const v of rim) if (ring[v]! <= SKIN.coreRings) core[v] = 1
    const isEdge = new Uint8Array(count)
    for (const v of edge) isEdge[v] = 1
    const ramp: number[] = []
    for (const v of rim) if (!core[v]) ramp.push(v)
    const mask = solveLaplace(ramp, slot, adj, (w) => core[w] === 1 || isEdge[w] === 1, (w, c) => (c === 0 && core[w] ? 1 : 0), headHeight)
    for (let i = 0; i < ramp.length; i++) offset[ramp[i]!] = offset[ramp[i]!]! * Math.max(0, Math.min(1, mask[i * 3]!))
    // hair over the eye moves with the skin under it
    const hairHere: number[] = []
    for (const v of region) if (hairMass[v]) hairHere.push(v)
    if (hairHere.length > 0) {
      const inRegion = new Uint8Array(count)
      for (const v of region) inRegion[v] = 1
      const carried = solveLaplace(hairHere, slot, adj, (w) => inRegion[w] === 1 || isEdge[w] === 1, (w, c) => (c === 0 && inRegion[w] ? offset[w]! : 0), headHeight)
      for (let i = 0; i < hairHere.length; i++) offset[hairHere[i]!] = carried[i * 3]!
    }
    for (const v of region) {
      let d = offset[v]!
      if (Math.abs(d) < minMove) continue
      if (d > maxMove) d = maxMove
      else if (d < -maxMove) d = -maxMove
      for (let k = memberStart[v]!; k < memberStart[v + 1]!; k++) {
        const i = members[k]!
        position[i * 3] = position[i * 3]! + nx * d
        position[i * 3 + 1] = position[i * 3 + 1]! + ny * d
        position[i * 3 + 2] = position[i * 3 + 2]! + nz * d
      }
      if (!moved[v]) {
        moved[v] = 1
        movedCount++
      }
    }
  }

  if (input.normal !== null && movedCount > 0) {
    normals = canonicalNormals(position, indices, remap, count)
    const touched = new Uint8Array(count)
    for (let i = 0; i < count; i++) {
      if (!moved[i]) continue
      touched[i] = 1
      for (let k = adj.start[i]!; k < adj.start[i + 1]!; k++) touched[adj.list[k]!] = 1
    }
    for (let i = 0; i < remap.length; i++) {
      const c = remap[i]!
      if (!touched[c]) continue
      input.normal[i * 3] = normals[c * 3]!
      input.normal[i * 3 + 1] = normals[c * 3 + 1]!
      input.normal[i * 3 + 2] = normals[c * 3 + 2]!
    }
  }

  return movedCount
}

export function headWeightsFromSkin(joints: Uint16Array | Uint8Array | Float32Array, weights: Float32Array, perVertex: number, jointIsHead: (jointIndex: number) => boolean, vertexCount: number): Float32Array {
  const out = new Float32Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) {
    let w = 0
    for (let k = 0; k < perVertex; k++) {
      const j = joints[v * perVertex + k]!
      if (jointIsHead(j)) w += weights[v * perVertex + k]!
    }
    out[v] = w
  }
  return out
}

/** Nearest-texel sampler over RGBA bytes, (0, 0) = first pixel of the image. */
export function rgbaSampler(data: Uint8Array | Uint8ClampedArray, width: number, height: number, factor: readonly number[]): (u: number, v: number, out: Float32Array) => void {
  return (u, v, out) => {
    const fu = u - Math.floor(u), fv = v - Math.floor(v)
    const x = Math.min(width - 1, Math.max(0, Math.floor(fu * width)))
    const y = Math.min(height - 1, Math.max(0, Math.floor(fv * height)))
    const o = (y * width + x) * 4
    out[0] = data[o]! * factor[0]!
    out[1] = data[o + 1]! * factor[1]!
    out[2] = data[o + 2]! * factor[2]!
  }
}
