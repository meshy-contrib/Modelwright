import type { AssetVersion } from '@shared/domain/asset'
import { SIMPLIFY_ERROR_DEFAULT, SIMPLIFY_ERROR_STEPS } from '@shared/domain/postprocess'
import type { PipelineBudgetOutcome, PostProcessOptions, PostProcessOverrides } from '@shared/domain/postprocess'

/** Up to 5 % above the target counts as reached, as in the pipeline. */
const AT_TARGET = 1.05

export interface BudgetShortfall {
  /** `over` = above the maximum, `above-target` = between target and maximum */
  kind: 'over' | 'above-target'
  budget: PipelineBudgetOutcome
  /** Next 形变容差 step to try, null = widest already or no help. */
  widenTo: number | null
}

/** What a run from the form repeats: the settings and the 神经元绑定, without the weight and motion steps. */
export function formOverrides(made: PostProcessOverrides): PostProcessOverrides {
  const { motions: _motions, motionsOnly: _motionsOnly, motionsSha256: _motionsSha256, weightFix: _weightFix, ...repeated } = made
  return repeated
}

/** null = no budget, or made by an older app version */
export function budgetOf(version: AssetVersion): PipelineBudgetOutcome | null {
  return version.pipeline?.budget ?? null
}

function nextTolerance(errorBound: number): number | null {
  return SIMPLIFY_ERROR_STEPS.find((step) => step > errorBound + 1e-9) ?? null
}

/** null = target reached, nothing to remove, or no budget */
export function shortfallOf(version: AssetVersion): BudgetShortfall | null {
  const budget = budgetOf(version)
  if (budget === null) return null
  // rigged models are wrapped instead of decimated, tolerance does not matter
  const decimates = version.pipeline?.transform.baked !== false
  const widenTo = decimates ? nextTolerance(budget.errorBound) : null
  if (!budget.reached) return { kind: 'over', budget, widenTo }
  if (budget.before > budget.max && budget.after > budget.target * AT_TARGET) return { kind: 'above-target', budget, widenTo }
  return null
}

export interface PlannedClamp {
  decimates: boolean
  /** null = removes nothing */
  target: number | null
  wontReach: boolean
}

export function plannedClamp(options: PostProcessOptions | null, overrides: PostProcessOverrides, sourceTriangles: number | null, last: BudgetShortfall | null): PlannedClamp {
  const budget = options?.triangleBudget ?? null
  const decimates = budget !== null && sourceTriangles !== null && sourceTriangles > budget.max
  const target = overrides.triangleTarget ?? (decimates ? budget.target : null)
  const tolerance = overrides.simplifyError ?? options?.simplifyError ?? SIMPLIFY_ERROR_DEFAULT
  const wontReach = last !== null && target !== null && target < last.budget.after && tolerance <= last.budget.errorBound + 1e-9
  return { decimates, target, wontReach }
}

/** `0.02` → "2%", `0.005` → "0.5%" */
export function tolerancePercent(value: number): string {
  return `${Number((value * 100).toFixed(2))}%`
}
