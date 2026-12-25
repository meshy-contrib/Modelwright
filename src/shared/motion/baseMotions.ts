// Base motions of a generated character: once it is rigged, the `motions` step saves a few recipes on the
// final version. Recipe ids contain the job id, a retry recognises its own recipes by them.

import { describeGraph, mapSkeleton } from './rigGraph'
import type { SkeletonInput } from './rigGraph'
import { emptyMotions, mappingOverrides, suggestedClipName } from './recipe'
import type { MotionRecipe, MotionsFile } from './recipe'
import { MotionInfeasibleError, describeLegCapability, isKnownRevision, normaliseParams, sampleClip } from './templates'
import type { MotionStance, MotionTemplateId, WalkInfeasibility } from './templates'

export interface BaseMotionsSpec {
  templates: readonly MotionTemplateId[]
  stance: MotionStance
  /** Absent = 1 (older jobs). */
  revision?: number
}

const RECIPE_ID_MAX = 64

export function baseRecipeId(jobId: string, template: MotionTemplateId): string {
  const tail = `_${template}`
  return `auto_${jobId}`.slice(0, RECIPE_ID_MAX - tail.length) + tail
}

export function baseRecipes(jobId: string, spec: BaseMotionsSpec, at: string): MotionRecipe[] {
  const seen = new Set<MotionTemplateId>()
  const recipes: MotionRecipe[] = []
  for (const template of spec.templates) {
    if (template === 'part' || seen.has(template)) continue
    seen.add(template)
    recipes.push({ id: baseRecipeId(jobId, template), name: suggestedClipName(template), template, params: normaliseParams(template, undefined), stance: spec.stance, ...(spec.revision !== undefined && spec.revision > 1 ? { revision: spec.revision } : {}), createdAt: at })
  }
  return recipes
}

export interface BaseMerge {
  file: MotionsFile
  added: string[]
  present: string[]
  keptUser: string[]
}

/** Adds the base recipes to a motions file (null = none yet). Existing ids and names are kept. */
export function mergeBaseMotions(file: MotionsFile | null, recipes: readonly MotionRecipe[]): BaseMerge {
  const base = file ?? emptyMotions()
  const ids = new Set(base.recipes.map((recipe) => recipe.id))
  const names = new Set([...base.recipes, ...(base.imported ?? [])].map((motion) => motion.name.toLowerCase()))
  const added: MotionRecipe[] = []
  const present: string[] = []
  const keptUser: string[] = []
  for (const recipe of recipes) {
    if (ids.has(recipe.id)) {
      present.push(base.recipes.find((r) => r.id === recipe.id)?.name ?? recipe.name)
      continue
    }
    if (names.has(recipe.name.toLowerCase())) {
      keptUser.push(recipe.name)
      continue
    }
    names.add(recipe.name.toLowerCase())
    added.push(recipe)
  }
  return {
    file: added.length === 0 ? base : { ...base, recipes: [...base.recipes, ...added] },
    added: added.map((recipe) => recipe.name),
    present,
    keptUser
  }
}

export type BaseCheckFailure = 'not_humanoid' | 'nothing_moves'

export interface BaseCheck {
  failure: BaseCheckFailure | null
  detail: string
  moving: MotionTemplateId[]
  /** Templates this rig cannot do (walkFeasibility, revision 5 and up). */
  infeasible: Array<{ template: MotionTemplateId; reason: WalkInfeasibility; limit: number | null }>
}

/** The rig has to map as a standard humanoid (mapSkeleton) and at least one template has to move it. */
export function checkBaseMotions(input: SkeletonInput, spec: BaseMotionsSpec, file: MotionsFile | null = null): BaseCheck {
  const graph = mapSkeleton(input, file === null ? {} : mappingOverrides(file))
  const detail = describeGraph(graph)
  if (!graph.humanoid) return { failure: 'not_humanoid', detail, moving: [], infeasible: [] }
  const revision = spec.revision ?? 1
  if (!isKnownRevision(revision)) return { failure: 'nothing_moves', detail: `${detail}; motion template revision ${revision} is not known to this build`, moving: [], infeasible: [] }
  const infeasible: BaseCheck['infeasible'] = []
  const moving = spec.templates.filter((template) => {
    if (template === 'part') return false
    try {
      return sampleClip(graph, template, normaliseParams(template, undefined), template, spec.stance, revision).tracks.length > 0
    } catch (error) {
      if (!(error instanceof MotionInfeasibleError)) throw error
      infeasible.push({ template, reason: error.reason, limit: error.limit })
      return false
    }
  })
  return { failure: moving.length === 0 ? 'nothing_moves' : null, detail: `${detail}; ${describeLegCapability(graph, moving, revision)}`, moving, infeasible }
}
