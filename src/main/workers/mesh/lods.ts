// Every level is simplified from LOD0 in each way of `collapseWithin` (simplify.ts), the one that moves the texture
// least is kept. A tiny or barely smaller level ends the chain.

import { LOD_MIN_TRIANGLES } from '@shared/domain/postprocess'
import type { LodSpec } from '@shared/domain/postprocess'
import { createDeviationReference } from './deviation'
import type { DeviationReference } from './deviation'
import { totalTriangles } from './geometry'
import type { WorkPrim } from './geometry'
import { collapseWithin, pruneSmallParts } from './simplify'

const MIN_REDUCTION = 0.85
const MIN_PART_TRIANGLES = 16
/** Factor over the target up to which a level counts as reached. */
const TARGET_TOLERANCE = 1.2

export interface LodPart {
  prims: WorkPrim[]
}

export interface BuiltLevel {
  level: number
  parts: WorkPrim[][]
  triangles: number
  screenHeight: number
}

export interface LodBuild {
  levels: BuiltLevel[]
  cullHeight: number
}

export function buildLods(parts: readonly LodPart[], spec: LodSpec): LodBuild {
  const base = parts.reduce((n, p) => n + totalTriangles(p.prims), 0)
  const levels: BuiltLevel[] = [{ level: 0, parts: parts.map((p) => p.prims), triangles: base, screenHeight: spec.lod0ScreenHeight }]
  const references = new Map<LodPart, DeviationReference>()
  const referenceOf = (part: LodPart): DeviationReference => {
    let reference = references.get(part)
    if (reference === undefined) {
      reference = createDeviationReference(part.prims)
      references.set(part, reference)
    }
    return reference
  }

  for (let i = 0; i < spec.levels.length; i++) {
    const want = spec.levels[i]!
    const level = i + 1
    const target = Math.round(base * want.ratio)
    if (target < LOD_MIN_TRIANGLES) break
    const previous = levels[levels.length - 1]!
    const build = (maxError: number, prune: boolean): { parts: WorkPrim[][]; triangles: number } => {
      const out: WorkPrim[][] = []
      let triangles = 0
      parts.forEach((part, index) => {
        const own = totalTriangles(part.prims)
        const partTarget = Math.round(own * want.ratio)
        if (own < MIN_PART_TRIANGLES || partTarget < 4) {
          const kept = previous.parts[index] ?? part.prims
          out.push(kept)
          triangles += totalTriangles(kept)
          return
        }
        const reference = referenceOf(part)
        let source: readonly WorkPrim[] = part.prims
        if (prune) {
          // drop details smaller than the bound unless they stick out (a lantern on a pole)
          const pruned = pruneSmallParts(part.prims, maxError)
          if (reference.within(pruned, maxError)) source = pruned
        }
        const built = collapseWithin(reference, source, partTarget, maxError, partTarget * TARGET_TOLERANCE, false)
        out.push(built.prims)
        triangles += built.triangles
      })
      return { parts: out, triangles }
    }
    // first collapses within the bound, then whole small components, last a wider bound
    const relaxed = Math.min(0.5, want.maxError * 4)
    const wider: Array<[maxError: number, prune: boolean]> = [
      [want.maxError, true],
      [relaxed, false],
      [relaxed, true]
    ]
    let built = build(want.maxError, false)
    for (const [maxError, prune] of wider) {
      if (built.triangles <= target * TARGET_TOLERANCE) break
      const tried = build(maxError, prune)
      if (tried.triangles < built.triangles) built = tried
    }
    if (built.triangles > previous.triangles * MIN_REDUCTION || built.triangles < LOD_MIN_TRIANGLES / 2) break
    levels.push({ level, parts: built.parts, triangles: built.triangles, screenHeight: want.screenHeight })
  }

  if (levels.length === 1) {
    levels[0]!.screenHeight = 0
    return { levels, cullHeight: 0 }
  }
  levels[levels.length - 1]!.screenHeight = spec.cullHeight
  return { levels, cullHeight: spec.cullHeight }
}
