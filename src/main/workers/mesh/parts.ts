// Per-node geometry report for 拆件建模. Painted lines that became geometry show up as long runs of sharp edges.

import type { Document, Texture } from '@gltf-transform/core'
import { concatGeometry } from './geometry'
import type { WorkPrim } from './geometry'
import { boundsOfPrims } from './normalize'
import { decodeRgba } from './pixels'
import type { RgbaImage } from './pixels'
import { extractNodePrims, listMeshNodes } from './scene'
import { boundaryLoops, buildTopology, flapTriangles, withoutTriangles } from './topology'
import type { PartHoles, PartNodeReport, ReliefIndex } from '@shared/mesh/partsReport'

const SHARP_DEGREES = 25
/** Parts face +X. */
const FRONT = 0
const SIDE = 2

/** Where painted eyes sit, as shares of the height and width. */
const EYE_BAND = { heightFrom: 0.4, heightTo: 0.75, widthShare: 0.7 } as const

export function reportPartNodes(doc: Document): PartNodeReport[] {
  return listMeshNodes(doc).map((info) => reportPrims(info.name || info.mesh.getName(), extractNodePrims(info)))
}

function reportPrims(name: string, prims: readonly WorkPrim[]): PartNodeReport {
  const { position, indices } = concatGeometry(prims)
  const bounds = boundsOfPrims(prims)
  const size: [number, number, number] = bounds
    ? [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]]
    : [0, 0, 0]
  if (indices.length === 0) {
    return { name, triangles: 0, boundaryEdges: 0, shells: 0, size, holes: { flapTriangles: 0, count: 0, loops: [], ambiguousEdges: 0 }, relief: null, paint: null, waviness: null }
  }
  const topology = buildTopology(position, indices)
  let holes: PartHoles = { flapTriangles: 0, count: 0, loops: [], ambiguousEdges: 0 }
  if (topology.report.boundaryEdges > 0) {
    const flaps = flapTriangles(position, indices)
    const open = boundaryLoops(position, flaps.count > 0 ? withoutTriangles(indices, flaps.flags) : indices)
    holes = {
      flapTriangles: flaps.count,
      count: open.loops.length,
      loops: open.loops.slice(0, 64).map((loop) => ({ edges: loop.edges.length, extentShare: open.modelDiagonal > 0 ? loop.extent / open.modelDiagonal : 0 })),
      ambiguousEdges: open.ambiguousEdges
    }
  }
  return {
    name,
    triangles: indices.length / 3,
    boundaryEdges: topology.report.boundaryEdges,
    shells: topology.components.length,
    size,
    holes,
    relief: reliefIndex(position, indices),
    paint: null,
    waviness: surfaceWaviness(position)
  }
}

// surface waviness (G7)

/** Heights are shares of the part's height, `halfAngle` is in degrees. */
const WAVINESS = { heightFrom: 0.2, heightTo: 0.88, bins: 40, sectors: 24, minBins: 10, halfAngle: 60, skullRadiusShare: 0.6 } as const

/**
 * G7, ripples of the skull. The mean radius over height forms a curve per azimuth sector. Its value is the RMS of the
 * second difference minus a 5-bin running mean. The worst sector of the back half counts.
 */
function surfaceWaviness(position: Float32Array): number | null {
  const n = position.length / 3
  if (n < 3) return null
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const v = position[i * 3 + k]!
      if (v < min[k]!) min[k] = v
      if (v > max[k]!) max[k] = v
    }
  }
  const cx = (min[FRONT]! + max[FRONT]!) / 2, cz = (min[SIDE]! + max[SIDE]!) / 2
  const y0 = min[1]! + WAVINESS.heightFrom * (max[1]! - min[1]!), y1 = min[1]! + WAVINESS.heightTo * (max[1]! - min[1]!)
  if (!(y1 > y0)) return null
  const { bins, sectors } = WAVINESS
  const sum = new Float64Array(sectors * bins)
  const count = new Uint32Array(sectors * bins)
  for (let i = 0; i < n; i++) {
    const y = position[i * 3 + 1]!
    if (y < y0 || y >= y1) continue
    const dx = position[i * 3 + FRONT]! - cx, dz = position[i * 3 + SIDE]! - cz
    const r = Math.hypot(dx, dz)
    if (!(r > 0)) continue
    const phi = Math.atan2(dz, dx)
    const sector = Math.min(sectors - 1, Math.floor(((phi + Math.PI) / (2 * Math.PI)) * sectors))
    const bin = Math.min(bins - 1, Math.floor(((y - y0) / (y1 - y0)) * bins))
    sum[sector * bins + bin]! += r
    count[sector * bins + bin]!++
  }
  let worst: number | null = null
  for (let s = 0; s < sectors; s++) {
    const centre = ((s + 0.5) / sectors) * 2 * Math.PI - Math.PI
    if (Math.abs(centre) <= Math.PI - (WAVINESS.halfAngle * Math.PI) / 180) continue
    const radius: number[] = []
    let widest = 0
    for (let b = 0; b < bins; b++) {
      const c = count[s * bins + b]!
      const r = c > 0 ? sum[s * bins + b]! / c : NaN
      radius.push(r)
      if (c > 0 && r > widest) widest = r
    }
    let bestStart = -1, bestLen = 0, start = -1
    for (let b = 0; b <= bins; b++) {
      const ok = b < bins && !Number.isNaN(radius[b]!) && radius[b]! >= widest * WAVINESS.skullRadiusShare
      if (ok && start < 0) start = b
      if (!ok && start >= 0) {
        if (b - start > bestLen) {
          bestLen = b - start
          bestStart = start
        }
        start = -1
      }
    }
    if (bestLen < WAVINESS.minBins) continue
    const run = radius.slice(bestStart, bestStart + bestLen)
    const mean = run.reduce((a, b) => a + b, 0) / run.length
    const d2: number[] = []
    for (let i = 1; i < run.length - 1; i++) d2.push(run[i - 1]! - 2 * run[i]! + run[i + 1]!)
    if (d2.length < 5) continue
    let sq = 0
    for (let i = 0; i < d2.length; i++) {
      let local = 0, m = 0
      for (let k = Math.max(0, i - 2); k <= Math.min(d2.length - 1, i + 2); k++) {
        local += d2[k]!
        m++
      }
      const residual = d2[i]! - local / m
      sq += residual * residual
    }
    const value = Math.sqrt(sq / d2.length) / mean
    if (worst === null || value > worst) worst = value
  }
  return worst
}

// the paint under the eye band

/** Share of the RGB diagonal. */
const PAINT_FEATURE_DISTANCE = 0.25

/** `PartNodeReport.paint` per node, in the order of `reportPartNodes`. */
export async function reportPartPaint(doc: Document): Promise<Array<number | null>> {
  const decoded = new Map<Texture, RgbaImage | null>()
  const imageOf = async (texture: Texture): Promise<RgbaImage | null> => {
    const known = decoded.get(texture)
    if (known !== undefined) return known
    const bytes = texture.getImage()
    let image: RgbaImage | null = null
    if (bytes !== null) {
      try {
        image = await decodeRgba(bytes)
      } catch {
        image = null
      }
    }
    decoded.set(texture, image)
    return image
  }
  const out: Array<number | null> = []
  for (const info of listMeshNodes(doc)) {
    const prims = extractNodePrims(info)
    const bounds = boundsOfPrims(prims)
    if (!bounds) {
      out.push(null)
      continue
    }
    const bandLow = bounds.min[1] + EYE_BAND.heightFrom * (bounds.max[1] - bounds.min[1])
    const bandHigh = bounds.min[1] + EYE_BAND.heightTo * (bounds.max[1] - bounds.min[1])
    const sideMid = (bounds.min[SIDE] + bounds.max[SIDE]) / 2
    const sideHalf = (EYE_BAND.widthShare / 2) * (bounds.max[SIDE] - bounds.min[SIDE])
    const frontMid = (bounds.min[FRONT] + bounds.max[FRONT]) / 2
    const samples: Array<{ front: boolean; r: number; g: number; b: number }> = []
    let textured = false
    for (const prim of prims) {
      const texture = prim.material?.getBaseColorTexture() ?? null
      if (texture === null || prim.uv0 === null) continue
      const image = await imageOf(texture)
      if (image === null) continue
      textured = true
      const { position: pos, uv0, indices } = prim
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const ia = indices[t]!, ib = indices[t + 1]!, ic = indices[t + 2]!
        const cy = (pos[ia * 3 + 1]! + pos[ib * 3 + 1]! + pos[ic * 3 + 1]!) / 3
        if (cy <= bandLow || cy >= bandHigh) continue
        const cz = (pos[ia * 3 + SIDE]! + pos[ib * 3 + SIDE]! + pos[ic * 3 + SIDE]!) / 3
        if (Math.abs(cz - sideMid) >= sideHalf) continue
        const cx = (pos[ia * 3 + FRONT]! + pos[ib * 3 + FRONT]! + pos[ic * 3 + FRONT]!) / 3
        const u = (uv0[ia * 2]! + uv0[ib * 2]! + uv0[ic * 2]!) / 3
        const v = (uv0[ia * 2 + 1]! + uv0[ib * 2 + 1]! + uv0[ic * 2 + 1]!) / 3
        // glTF UVs: origin top left, repeat wrap
        const px = Math.min(image.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * image.width)))
        const py = Math.min(image.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * image.height)))
        const o = (py * image.width + px) * 4
        samples.push({ front: cx > frontMid, r: image.data[o]!, g: image.data[o + 1]!, b: image.data[o + 2]! })
      }
    }
    if (!textured) {
      out.push(null)
      continue
    }
    const median = (pick: (s: { r: number; g: number; b: number }) => number): number => {
      const values = samples.map(pick).sort((a, b) => a - b)
      return values.length === 0 ? 0 : values[values.length >> 1]!
    }
    const mr = median((s) => s.r), mg = median((s) => s.g), mb = median((s) => s.b)
    const limit = PAINT_FEATURE_DISTANCE * Math.sqrt(3 * 255 * 255)
    const back = samples.filter((s) => !s.front)
    out.push(back.length > 0 ? back.filter((s) => Math.hypot(s.r - mr, s.g - mg, s.b - mb) > limit).length / back.length : 0)
  }
  return out
}

/** Length of sharp edges over sqrt(area), ≈ 0 for smooth skin. Coarser meshes score higher. */
function reliefIndex(position: Float32Array, source: Uint32Array): ReliefIndex | null {
  const sourceVertices = position.length / 3
  if (sourceVertices === 0 || source.length < 3) return null
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < sourceVertices; i++) {
    for (let k = 0; k < 3; k++) {
      const v = position[i * 3 + k]!
      if (v < min[k]!) min[k] = v
      if (v > max[k]!) max[k] = v
    }
  }
  const diagonal = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!)
  if (!(diagonal > 0)) return null

  // weld: one vertex per position (rounded to a millionth of the diagonal)
  const quantum = diagonal * 1e-6
  const weld = new Map<string, number>()
  const remap = new Uint32Array(sourceVertices)
  const weldedPosition: number[] = []
  for (let i = 0; i < sourceVertices; i++) {
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    const key = `${Math.round(x / quantum)},${Math.round(y / quantum)},${Math.round(z / quantum)}`
    let id = weld.get(key)
    if (id === undefined) {
      id = weldedPosition.length / 3
      weld.set(key, id)
      weldedPosition.push(x, y, z)
    }
    remap[i] = id
  }
  const pos = Float32Array.from(weldedPosition)
  const indices = new Uint32Array(source.length)
  for (let i = 0; i < source.length; i++) indices[i] = remap[source[i]!]!

  const triangleCount = indices.length / 3
  const normals = new Float32Array(triangleCount * 3)
  const bandLow = min[1]! + EYE_BAND.heightFrom * (max[1]! - min[1]!)
  const bandHigh = min[1]! + EYE_BAND.heightTo * (max[1]! - min[1]!)
  const sideMid = (min[SIDE]! + max[SIDE]!) / 2
  const sideHalf = (EYE_BAND.widthShare / 2) * (max[SIDE]! - min[SIDE]!)
  const frontMid = (min[FRONT]! + max[FRONT]!) / 2
  const inBand = new Uint8Array(triangleCount)
  const inBack = new Uint8Array(triangleCount)
  let bandArea = 0
  let backArea = 0
  const edges = new Map<number, { a: number; b: number; faces: number[] }>()
  for (let t = 0; t < triangleCount; t++) {
    const ia = indices[t * 3]!, ib = indices[t * 3 + 1]!, ic = indices[t * 3 + 2]!
    if (ia === ib || ib === ic || ic === ia) continue
    const ax = pos[ia * 3]!, ay = pos[ia * 3 + 1]!, az = pos[ia * 3 + 2]!
    const ux = pos[ib * 3]! - ax, uy = pos[ib * 3 + 1]! - ay, uz = pos[ib * 3 + 2]! - az
    const vx = pos[ic * 3]! - ax, vy = pos[ic * 3 + 1]! - ay, vz = pos[ic * 3 + 2]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    const cy = (pos[ia * 3 + 1]! + pos[ib * 3 + 1]! + pos[ic * 3 + 1]!) / 3
    const cz = (pos[ia * 3 + SIDE]! + pos[ib * 3 + SIDE]! + pos[ic * 3 + SIDE]!) / 3
    const cx = (pos[ia * 3 + FRONT]! + pos[ib * 3 + FRONT]! + pos[ic * 3 + FRONT]!) / 3
    if (cy > bandLow && cy < bandHigh && Math.abs(cz - sideMid) < sideHalf) {
      if (cx > frontMid) {
        inBand[t] = 1
        bandArea += len / 2
      } else {
        inBack[t] = 1
        backArea += len / 2
      }
    }
    if (len > 0) {
      normals[t * 3] = nx / len
      normals[t * 3 + 1] = ny / len
      normals[t * 3 + 2] = nz / len
    }
    for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]] as const) {
      const key = u < v ? u * 4294967296 + v : v * 4294967296 + u
      let edge = edges.get(key)
      if (edge === undefined) {
        edge = { a: u, b: v, faces: [] }
        edges.set(key, edge)
      }
      edge.faces.push(t)
    }
  }
  const cosLimit = Math.cos((SHARP_DEGREES * Math.PI) / 180)
  let band = 0, back = 0
  for (const edge of edges.values()) {
    if (edge.faces.length !== 2) continue
    const f = edge.faces[0]!, g = edge.faces[1]!
    const dot = normals[f * 3]! * normals[g * 3]! + normals[f * 3 + 1]! * normals[g * 3 + 1]! + normals[f * 3 + 2]! * normals[g * 3 + 2]!
    if (dot >= cosLimit) continue
    const length = Math.hypot(pos[edge.a * 3]! - pos[edge.b * 3]!, pos[edge.a * 3 + 1]! - pos[edge.b * 3 + 1]!, pos[edge.a * 3 + 2]! - pos[edge.b * 3 + 2]!)
    if (inBand[f] === 1) band += length
    if (inBack[f] === 1) back += length
  }
  return { band: bandArea > 0 ? band / Math.sqrt(bandArea) : null, backBand: backArea > 0 ? back / Math.sqrt(backArea) : null, triangles: triangleCount }
}
