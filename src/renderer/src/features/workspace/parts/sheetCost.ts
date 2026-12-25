// Price of drawing part sheets (`images:estimate`) and whether to ask first, by the rule of PF-ACC-03.
import type { ConceptEditRequest, ImageCost } from '@shared/domain/image'
import type { CostEstimate } from '@shared/domain/provider'

export interface SheetsQuote {
  estimate: CostEstimate | null
  unpriced: number
  count: number
}

function costEstimateOf(cost: ImageCost, provider: string): CostEstimate {
  return { provider, unit: cost.currency, amount: cost.amount, min: cost.amount, max: cost.amount, money: null, lines: [], basis: 'list_price' }
}

export function quoteSheets(costs: ReadonlyArray<ImageCost | null>, provider: string): SheetsQuote {
  const priced = costs.filter((cost): cost is ImageCost => cost !== null)
  const units = new Set(priced.map((cost) => cost.currency))
  const [unit] = [...units]
  if (units.size !== 1 || unit === undefined) return { estimate: null, unpriced: costs.length, count: costs.length }
  const amount = priced.reduce((sum, cost) => sum + cost.amount, 0)
  return { estimate: costEstimateOf({ amount, currency: unit }, provider), unpriced: costs.length - priced.length, count: costs.length }
}

/** Above the limit, priced in money, or with unpriced sheets. */
export function sheetsAskFirst(quote: SheetsQuote, confirmCostAboveCredits: number): boolean {
  if (quote.count === 0) return false
  if (quote.unpriced > 0) return true
  const estimate = quote.estimate
  if (estimate === null) return true
  return estimate.amount > 0 && (estimate.unit !== 'credits' || estimate.amount > confirmCostAboveCredits)
}

/** Same key, same price: service, model, size and count. */
export function priceKey(request: ConceptEditRequest): string {
  return JSON.stringify([request.provider, request.model, request.aspectRatio, request.resolutionTier, request.count, request.quality, request.task, request.template, request.refs.length])
}
