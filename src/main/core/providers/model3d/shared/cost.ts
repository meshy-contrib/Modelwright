import type { LocalizedText } from '@shared/common'
import type { CloudOp, CostEstimate, CostLine, Model3dProviderId } from '@shared/domain/provider'

export function line(op: CloudOp, amount: number, label: LocalizedText, min = amount, max = amount): CostLine {
  return { label, op, amount, min, max }
}

/** `unpriced` = `lines` lacks a request whose price is unknown. */
export function listPriceEstimate(provider: Model3dProviderId, lines: CostLine[], unpriced = false): CostEstimate {
  const sum = (key: 'amount' | 'min' | 'max'): number => lines.reduce((total, l) => total + l[key], 0)
  return {
    provider,
    unit: 'credits',
    amount: sum('amount'),
    min: sum('min'),
    max: sum('max'),
    money: null,
    lines,
    basis: unpriced ? (lines.length > 0 ? 'partial' : 'unknown') : 'list_price'
  }
}
