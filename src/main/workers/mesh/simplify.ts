// All prims of a mesh go into one meshoptimizer call. Material borders then count as attribute seams, which it
// collapses in pairs, and no cracks open.

import { MeshoptSimplifier } from 'meshoptimizer'
import type { SimplifierFlags } from 'meshoptimizer'
import { SIMPLIFY_ERROR_STEPS } from '@shared/domain/postprocess'
import { createDeviationReference, measureTextureDrift } from './deviation'
import type { DeviationReference } from './deviation'
import { clonePrim, totalTriangles, totalVertices, variantsOf, vertexCount } from './geometry'
import type { WorkPrim } from './geometry'
import { smallIslandVertices } from './islands'
import { restoreShading } from './shading'
import { COLLAPSED_FLAT_SHARE, removeCollapsedTriangles } from './topology'

// relative to positions normalised to the mesh extent: a UV error of 1 % of the texture costs as much as moving a
// vertex by 1 % of the model
const NORMAL_WEIGHT = 0.5
const UV_WEIGHT = 1.0
const COLOR_WEIGHT = 0.25

const NO_ERROR_LIMIT = 1e3

/** meshoptimizer's `vertex_lock` value that keeps a vertex's attribute seams under `Permissive`. */
const PROTECT_SEAMS = 2

export interface SimplifyOutcome {
  prims: WorkPrim[]
  triangles: number
}

function gatherPrim(source: WorkPrim, indices: Uint32Array): WorkPrim {
  const n = vertexCount(source)
  const remap = new Int32Array(n).fill(-1)
  const order: number[] = []
  const out = new Uint32Array(indices.length)
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i]!
    let to = remap[v]!
    if (to === -1) {
      to = order.length
      remap[v] = to
      order.push(v)
    }
    out[i] = to
  }
  const pick = (data: Float32Array | null, size: number): Float32Array | null => {
    if (data === null) return null
    const dst = new Float32Array(order.length * size)
    for (let i = 0; i < order.length; i++) {
      const s = order[i]! * size
      for (let k = 0; k < size; k++) dst[i * size + k] = data[s + k]!
    }
    return dst
  }
  return {
    material: source.material,
    position: pick(source.position, 3) ?? new Float32Array(0),
    normal: pick(source.normal, 3),
    uv0: pick(source.uv0, 2),
    uv1: pick(source.uv1, 2),
    color: pick(source.color, 4),
    indices: out,
    ...variantsOf(source)
  }
}

/**
 * Stops near `targetTriangles` or at `maxError`, relative to the mesh extent: position plus weighted attributes.
 *   prune       deletes every whole component smaller than `maxError` once collapses are exhausted
 *   permissive  collapses across UV seams and hard edges, which auto-unwrapped meshes need to reach the target
 *   protect     per prim, 1 = seams of this vertex stay under `permissive`
 */
export function simplifyPrims(
  prims: readonly WorkPrim[],
  targetTriangles: number,
  maxError: number,
  prune = false,
  permissive = false,
  protect: ReadonlyArray<Uint8Array | null> | null = null
): SimplifyOutcome {
  const verts = totalVertices(prims)
  const triangles = totalTriangles(prims)
  if (verts === 0 || triangles === 0) return { prims: [], triangles: 0 }

  const position = new Float32Array(verts * 3)
  const indices = new Uint32Array(triangles * 3)
  const useNormal = prims.some((p) => p.normal !== null)
  const useUv = prims.some((p) => p.uv0 !== null)
  const useColor = prims.some((p) => p.color !== null)
  const stride = (useNormal ? 3 : 0) + (useUv ? 2 : 0) + (useColor ? 4 : 0)
  const attributes = new Float32Array(verts * stride)
  const weights: number[] = []
  if (useNormal) weights.push(NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT)
  if (useUv) weights.push(UV_WEIGHT, UV_WEIGHT)
  if (useColor) weights.push(COLOR_WEIGHT, COLOR_WEIGHT, COLOR_WEIGHT, COLOR_WEIGHT)

  const lock = permissive && protect !== null && protect.some((flags) => flags !== null) ? new Uint8Array(verts) : null
  const offsets: number[] = []
  let v = 0
  let i = 0
  for (let index = 0; index < prims.length; index++) {
    const p = prims[index]!
    offsets.push(v)
    const n = vertexCount(p)
    position.set(p.position, v * 3)
    const flags = lock !== null ? (protect?.[index] ?? null) : null
    if (lock !== null && flags !== null) {
      for (let k = 0; k < n; k++) if (flags[k]) lock[v + k] = PROTECT_SEAMS
    }
    for (let k = 0; k < n; k++) {
      let o = (v + k) * stride
      if (useNormal) {
        if (p.normal) {
          attributes[o] = p.normal[k * 3]!
          attributes[o + 1] = p.normal[k * 3 + 1]!
          attributes[o + 2] = p.normal[k * 3 + 2]!
        }
        o += 3
      }
      if (useUv) {
        if (p.uv0) {
          attributes[o] = p.uv0[k * 2]!
          attributes[o + 1] = p.uv0[k * 2 + 1]!
        }
        o += 2
      }
      if (useColor) {
        for (let c = 0; c < 4; c++) attributes[o + c] = p.color ? p.color[k * 4 + c]! : 1
      }
    }
    for (let k = 0; k < p.indices.length; k++) indices[i + k] = p.indices[k]! + v
    v += n
    i += p.indices.length
  }

  const flags: SimplifierFlags[] = []
  if (prune) flags.push('Prune')
  if (permissive) flags.push('Permissive')
  const targetIndexCount = Math.max(3, Math.floor(targetTriangles) * 3)
  const [result] =
    stride > 0
      ? MeshoptSimplifier.simplifyWithAttributes(indices, position, 3, attributes, stride, weights, lock, targetIndexCount, maxError, flags)
      : MeshoptSimplifier.simplify(indices, position, 3, targetIndexCount, maxError, flags)

  return { prims: distribute(prims, offsets, result), triangles: result.length / 3 }
}

function distribute(prims: readonly WorkPrim[], offsets: readonly number[], result: Uint32Array): WorkPrim[] {
  const counts = new Array<number>(prims.length).fill(0)
  const owner = new Uint32Array(result.length / 3)
  for (let t = 0; t < result.length; t += 3) {
    const first = result[t]!
    let p = offsets.length - 1
    while (p > 0 && first < offsets[p]!) p--
    owner[t / 3] = p
    counts[p] = counts[p]! + 3
  }
  const perPrim = counts.map((c) => new Uint32Array(c))
  const fill = new Array<number>(prims.length).fill(0)
  for (let t = 0; t < result.length; t += 3) {
    const p = owner[t / 3]!
    const dst = perPrim[p]!
    const base = offsets[p]!
    const at = fill[p]!
    dst[at] = result[t]! - base
    dst[at + 1] = result[t + 1]! - base
    dst[at + 2] = result[t + 2]! - base
    fill[p] = at + 3
  }
  const out: WorkPrim[] = []
  for (let p = 0; p < prims.length; p++) {
    const local = perPrim[p]!
    if (local.length === 0) continue
    out.push(gatherPrim(prims[p]!, local))
  }
  return out
}

/** Removes whole components smaller than `maxSize` (a share of the mesh extent). Returns new prims. */
export function pruneSmallParts(prims: readonly WorkPrim[], maxSize: number): WorkPrim[] {
  const verts = totalVertices(prims)
  const triangles = totalTriangles(prims)
  if (verts === 0 || triangles === 0) return []
  const position = new Float32Array(verts * 3)
  const indices = new Uint32Array(triangles * 3)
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
  return distribute(prims, offsets, MeshoptSimplifier.simplifyPrune(indices, position, 3, maxSize))
}

const FIT_SEARCH_STEPS = 6
const FIT_LARGE_SOURCE = 100_000
const FIT_SEARCH_STEPS_LARGE = 4

/** Results by triangle count, with the bounds each is known to be inside and outside of. */
export type FitMemo = Map<number, { tried: SimplifyOutcome; insideFrom: number; outsideUpTo: number }>

/** Smallest result towards `target` whose measured distance from `reference` is within `maxDeviation`. */
function fitWithinDeviation(
  reference: DeviationReference,
  source: readonly WorkPrim[],
  target: number,
  maxDeviation: number,
  permissive = false,
  protect: ReadonlyArray<Uint8Array | null> | null = null,
  memo: FitMemo | null = null
): SimplifyOutcome {
  const sourceTriangles = totalTriangles(source)
  let best: SimplifyOutcome = { prims: [...source], triangles: sourceTriangles }
  if (sourceTriangles <= target) return best
  // `high` is known to be fine, `low` to move the surface too far
  let high = sourceTriangles
  let low = Math.max(0, Math.floor(target) - 1)
  let aim = Math.floor(target)
  const steps = sourceTriangles > FIT_LARGE_SOURCE ? FIT_SEARCH_STEPS_LARGE : FIT_SEARCH_STEPS
  for (let step = 0; step <= steps; step++) {
    let known = memo?.get(aim)
    if (known === undefined) {
      known = { tried: simplifyPrims(source, aim, NO_ERROR_LIMIT, false, permissive, protect), insideFrom: Infinity, outsideUpTo: -Infinity }
      memo?.set(aim, known)
    }
    const tried = known.tried
    if (tried.triangles >= best.triangles) break
    let inside = maxDeviation >= known.insideFrom
    if (!inside && maxDeviation > known.outsideUpTo) {
      inside = reference.within(tried.prims, maxDeviation)
      if (inside) known.insideFrom = maxDeviation
      else known.outsideUpTo = maxDeviation
    }
    if (inside) {
      best = { prims: tried.prims, triangles: tried.triangles }
      if (tried.triangles > aim) break
      high = aim
    } else {
      low = Math.max(aim, tried.triangles)
    }
    if (high - low <= Math.max(1, Math.floor(high * 0.01))) break
    // geometric middle: the cost of a collapse grows with the ratio it removes
    aim = Math.max(low + 1, Math.floor(Math.sqrt(Math.max(1, low) * high)))
  }
  return best
}

const SMALL_ISLAND_SHARE = 0.03
const DRIFT_STEP = 0.002
/** Factor over the smallest result within which the texture decides. */
const NEAR_SMALLEST = 1.1
const DRIFT_COARSE_ABOVE = 20_000
const SHADING_SLACK = 1e-3

export interface CollapseOutcome extends SimplifyOutcome {
  acrossSeams: boolean
}

/**
 * Builds several ways to about `target` triangles and keeps the one with the least texture and shading drift:
 *   - plain, no collapse crosses a seam
 *   - plain first, then across seams, with and without the borders of small islands kept
 *   - across seams from the start (organic surfaces, leaf cards)
 */
export function collapseWithin(
  reference: DeviationReference,
  source: readonly WorkPrim[],
  target: number,
  bound: number,
  enough: number,
  plainFirst: boolean,
  memo: FitMemo | null = null
): CollapseOutcome {
  const reached = (fit: SimplifyOutcome): boolean => fit.triangles <= enough
  const plain: CollapseOutcome = { ...fitWithinDeviation(reference, source, target, bound, false, null, memo), acrossSeams: false }
  const sourceTriangles = totalTriangles(source)
  const finish = (fit: CollapseOutcome): CollapseOutcome => {
    if (fit.triangles >= sourceTriangles) return fit
    const prims = fit.prims.map(clonePrim)
    // a collapsed thin fin can leave three corners in a row
    const flattened = removeCollapsedTriangles(prims, reference.extent * COLLAPSED_FLAT_SHARE)
    restoreShading(reference.surface(), prims, reference.extent * SHADING_SLACK)
    return { ...fit, prims, triangles: flattened ? totalTriangles(prims) : fit.triangles }
  }
  if ((plainFirst || sourceTriangles > FIT_LARGE_SOURCE) && reached(plain)) return finish(plain)
  const candidates: CollapseOutcome[] = [plain]
  const across = (from: readonly WorkPrim[], guarded: boolean): void => {
    const protect = guarded ? smallIslandVertices(from, SMALL_ISLAND_SHARE) : null
    if (protect !== null && protect.every((flags) => flags === null)) return
    const fit = fitWithinDeviation(reference, from, target, bound, true, protect)
    candidates.push({ ...fit, acrossSeams: fit.triangles < totalTriangles(from) })
  }
  const stuck = plain.triangles === sourceTriangles
  if (!reached(plain) && !stuck) {
    across(plain.prims, true)
    across(plain.prims, false)
  }
  if (stuck || !plainFirst || !candidates.some(reached)) {
    across(source, true)
    across(source, false)
  }

  let fitting = candidates.filter(reached)
  if (fitting.length === 0) {
    const smallest = candidates.reduce((least, fit) => Math.min(least, fit.triangles), Infinity)
    fitting = candidates.filter((fit) => fit.triangles <= smallest * NEAR_SMALLEST)
  }
  return leastDrift(reference, fitting.map(finish))
}

function leastDrift<T extends SimplifyOutcome>(reference: DeviationReference, fits: readonly T[]): T {
  let best = fits[0]!
  if (fits.length < 2) return best
  const samples = totalTriangles(reference.prims) > DRIFT_COARSE_ABOVE ? 1 : 4
  const driftOf = (fit: SimplifyOutcome): number => {
    const drift = measureTextureDrift(reference.prims, fit.prims, samples)
    return Math.round((drift.shifted + drift.tilted) / DRIFT_STEP)
  }
  let bestDrift = driftOf(best)
  for (const fit of fits.slice(1)) {
    const drift = driftOf(fit)
    if (drift < bestDrift || (drift === bestDrift && fit.triangles < best.triangles)) {
      best = fit
      bestDrift = drift
    }
  }
  return best
}

export interface ClampOutcome {
  prims: WorkPrim[][]
  triangles: number
  /** Largest measured distance of a group, as a share of its extent. */
  error: number
  seamsCollapsed: boolean
}

const CLOSE_TO_TARGET = 1.05

function groupTargets(groups: ReadonlyArray<readonly WorkPrim[]>, target: number): number[] {
  const before = groups.reduce((n, g) => n + totalTriangles(g), 0)
  const ratio = before > 0 ? target / before : 1
  return groups.map((group) => (groups.length === 1 ? target : Math.max(4, Math.floor(totalTriangles(group) * ratio))))
}

/**
 * LOD0 budget clamp. The result stays above `target` when `maxError` does not allow more. Smaller error steps come
 * first, and a plain collapse that reaches the target ends the search.
 */
export function simplifyWithinError(groups: ReadonlyArray<readonly WorkPrim[]>, target: number, maxError: number, max = Infinity): ClampOutcome {
  const targets = groupTargets(groups, target)
  const ceilings = Number.isFinite(max) ? groupTargets(groups, max) : null
  const stages = [...SIMPLIFY_ERROR_STEPS.filter((step) => step < maxError), maxError]
  const prims: WorkPrim[][] = []
  let triangles = 0
  let error = 0
  let seamsCollapsed = false
  groups.forEach((group, index) => {
    const goal = targets[index]!
    const enough = Math.max(goal, Math.min(goal * CLOSE_TO_TARGET, ceilings?.[index] ?? Infinity))
    const reference = createDeviationReference(group, true)
    const large = totalTriangles(group) > FIT_LARGE_SOURCE
    const memo: FitMemo = new Map()
    const reaching: Array<CollapseOutcome & { stage: number }> = []
    let smallest: (CollapseOutcome & { stage: number }) | null = null
    for (const stage of stages) {
      const fit = { ...collapseWithin(reference, group, goal, stage, enough, true, memo), stage }
      if (smallest === null || fit.triangles < smallest.triangles) smallest = fit
      if (fit.triangles > enough) continue
      reaching.push(fit)
      if (!fit.acrossSeams || large) break
    }
    const chosen = reaching.length > 0 ? leastDrift(reference, reaching) : smallest!
    prims.push(chosen.prims)
    triangles += chosen.triangles
    if (chosen.triangles < totalTriangles(group)) error = Math.max(error, reference.deviation(chosen.prims, chosen.stage))
    if (chosen.acrossSeams) seamsCollapsed = true
  })
  return { prims, triangles, error, seamsCollapsed }
}

/** Decimates to `max` at any cost in shape, for the `UMC_` proxy: wider bounds first, then component pruning. */
export function simplifyToHardCap(prims: readonly WorkPrim[], max: number): SimplifyOutcome {
  const collapsed: SimplifyOutcome[] = []
  for (const error of [0.05, 0.2, 1]) {
    const outcome = simplifyPrims(prims, max, error)
    if (outcome.triangles <= max) return outcome
    collapsed.push(outcome)
  }
  // geometric bisection. Pruning at the widest bound deletes the whole model
  let low = 0.0125
  let high = 1
  let chosen: SimplifyOutcome | null = null
  for (let i = 0; i < 8; i++) {
    const middle = Math.sqrt(low * high)
    const outcome = simplifyPrims(prims, max, middle, true)
    if (outcome.triangles <= max) {
      if (outcome.triangles > 0) chosen = outcome
      high = middle
    } else {
      low = middle
    }
  }
  return chosen ?? collapsed.reduce((best, outcome) => (outcome.triangles < best.triangles ? outcome : best))
}
