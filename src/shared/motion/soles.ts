// Sole points of each foot, read from the skinned mesh in the rest pose.
import type { Vec3 } from './math'
import { vDot } from './math'
import { jointsOf, mapSkeleton } from './rigGraph'
import type { RigGraph, SkeletonInput } from './rigGraph'

export interface SolePoint {
  at: Vec3
  /** Share of the skin on the toes joint, 0–1 (the rest follows the foot). */
  toes: number
}

export interface SoleSpec {
  side: 'L' | 'R'
  foot: string
  toes: string | null
  points: SolePoint[]
}

export interface SoleCandidate {
  side: 'L' | 'R'
  at: Vec3
  weight: number
  toes: number
}

/** Slices from heel to toe tip, the lowest vertex of each is kept. */
const SOLE_BINS = 24
/** Least skin weight on foot + toes for a vertex to count. */
export const SOLE_MIN_WEIGHT = 0.5

export function soleJoints(input: SkeletonInput): Array<{ side: 'L' | 'R'; foot: number; toes: number | null }> {
  if (input.nodes.length === 0) return []
  const graph = mapSkeleton(input)
  const out: Array<{ side: 'L' | 'R'; foot: number; toes: number | null }> = []
  for (const side of ['L', 'R'] as const) {
    const foot = jointsOf(graph, 'foot', side)[0]
    if (foot === undefined) continue
    const toes = jointsOf(graph, 'toes', side).find((j) => j.parent === foot.index) ?? jointsOf(graph, 'toes', side)[0] ?? null
    out.push({ side, foot: foot.index, toes: toes === null ? null : toes.index })
  }
  return out.length === 2 ? out : []
}

/** Side profile of each foot: the lower convex hull plus the lowest vertex of every slice. Ties go by x, y, z. */
export function pickSoles(input: SkeletonInput, joints: ReturnType<typeof soleJoints>, candidates: readonly SoleCandidate[]): SoleSpec[] {
  if (joints.length === 0 || candidates.length === 0) return []
  const graph: RigGraph = mapSkeleton(input)
  const up = graph.axes.up
  const forward = graph.axes.forward
  const raw = (a: SoleCandidate, b: SoleCandidate): number => {
    for (let k = 0; k < 3; k++) if (a.at[k] !== b.at[k]) return a.at[k]! - b.at[k]!
    return 0
  }
  const out: SoleSpec[] = []
  for (const leg of joints) {
    const mine = candidates.filter((c) => c.side === leg.side && c.weight >= SOLE_MIN_WEIGHT)
    if (mine.length === 0) return []
    const pts = mine.map((c) => ({ c, x: vDot(c.at, forward), y: vDot(c.at, up) }))
    pts.sort((a, b) => a.x - b.x || a.y - b.y || raw(a.c, b.c))
    // lower convex hull (monotone chain) over the lowest point at each x
    const lowest = pts.filter((p, k) => k === 0 || p.x !== pts[k - 1]!.x)
    const hull: typeof pts = []
    for (const p of lowest) {
      while (hull.length >= 2) {
        const a = hull[hull.length - 2]!
        const b = hull[hull.length - 1]!
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) <= 0) hull.pop()
        else break
      }
      hull.push(p)
    }
    const back = pts[0]!.x
    const span = Math.max(pts[pts.length - 1]!.x - back, 1e-9)
    const bins: Array<(typeof pts)[number] | null> = new Array(SOLE_BINS).fill(null)
    for (const p of pts) {
      const k = Math.min(SOLE_BINS - 1, Math.floor(((p.x - back) / span) * SOLE_BINS))
      const held = bins[k]
      if (held === null || held === undefined || p.y < held.y - 1e-9 || (Math.abs(p.y - held.y) <= 1e-9 && raw(p.c, held.c) < 0)) bins[k] = p
    }
    const kept = new Set<(typeof pts)[number]>([...hull, ...bins.filter((p): p is (typeof pts)[number] => p !== null)])
    const points: SolePoint[] = [...kept].sort((a, b) => a.x - b.x || a.y - b.y || raw(a.c, b.c)).map((p) => ({ at: p.c.at, toes: p.c.toes }))
    out.push({ side: leg.side, foot: input.nodes[leg.foot]!.name, toes: leg.toes === null ? null : input.nodes[leg.toes]!.name, points })
  }
  return out
}
