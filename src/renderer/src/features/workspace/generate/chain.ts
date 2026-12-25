// What the user or an earlier recipe (修改后重新生成) changed in the follow-up steps of the mapping. A chain has each op at most once.

import type { ChainOpSpec } from '@shared/domain/provider'

export type ChainOp = ChainOpSpec['op']
export type KeptSteps = Partial<Record<ChainOp, ChainOpSpec>>

/** `removed` = mapping steps the recipe lacks, `kept` = steps with other parameters. Those hold for the recipe's provider only. */
export function recipeChainChoice(recipe: readonly ChainOpSpec[], mapping: readonly ChainOpSpec[], sameProvider: boolean): { removed: ChainOp[]; kept: KeptSteps } {
  const removed: ChainOp[] = []
  const kept: KeptSteps = {}
  for (const spec of mapping) {
    const own = recipe.find((step) => step.op === spec.op)
    if (own === undefined) removed.push(spec.op)
    else if (sameProvider && JSON.stringify(own) !== JSON.stringify(spec)) kept[spec.op] = own
  }
  return { removed, kept }
}

/** The steps of the request. */
export function draftSteps(mapping: readonly ChainOpSpec[], { removedChain, chainKept }: { removedChain: readonly ChainOp[]; chainKept: KeptSteps }): ChainOpSpec[] {
  return mapping.flatMap((spec) => (removedChain.includes(spec.op) ? [] : [chainKept[spec.op] ?? spec]))
}
