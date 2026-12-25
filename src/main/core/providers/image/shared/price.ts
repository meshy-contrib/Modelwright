import type { ConceptImageRequest, ImageAspectRatio, ImageCost, ImageQualityTier, ImageResolutionTier } from '@shared/domain/image'
import type { Currency } from '@shared/domain/provider'
import { tierPixels } from './size'

/** First match counts: quality and ratio, quality and tier, quality, tier, `perImage`. */
export interface ImagePriceRule {
  currency: Currency | 'credits'
  /** `standard` quality at the model's smallest tier */
  perImage: number
  byQualityRatio?: Partial<Record<ImageQualityTier, Partial<Record<ImageAspectRatio, number>>>>
  byQualityTier?: Partial<Record<ImageQualityTier, Partial<Record<ImageResolutionTier, number>>>>
  byQuality?: Partial<Record<ImageQualityTier, number>>
  byTier?: Partial<Record<ImageResolutionTier, number>>
  tierMultiplier?: Partial<Record<ImageResolutionTier, number>>
  hiRes?: { abovePixels: number; perImage: number }
  perRef?: { amount: number; free: number }
}

/** Some request costs more per image than `perImage`: shown as "¥0.30/张起" / "from …" / "…〜". */
function priceStartsAt(rule: ImagePriceRule): boolean {
  const above = (values: Partial<Record<string, number>> | undefined, base: number): boolean => Object.values(values ?? {}).some((value) => value !== undefined && value > base)
  return (
    rule.hiRes !== undefined ||
    rule.perRef !== undefined ||
    Object.values(rule.byQualityRatio ?? {}).some((ratios) => above(ratios, rule.perImage)) ||
    Object.values(rule.byQualityTier ?? {}).some((tiers) => above(tiers, rule.perImage)) ||
    above(rule.byQuality, rule.perImage) ||
    above(rule.byTier, rule.perImage) ||
    above(rule.tierMultiplier, 1)
  )
}

/** Lowest price of one image under the rule, `from` when some request costs more. */
export function listPrice(rule: ImagePriceRule): { amount: number; currency: ImagePriceRule['currency']; from?: true } {
  const values: number[] = [rule.perImage]
  const add = (table: Partial<Record<string, number>> | undefined): void => {
    for (const value of Object.values(table ?? {})) if (value !== undefined) values.push(value)
  }
  add(rule.byQuality)
  add(rule.byTier)
  for (const tiers of Object.values(rule.byQualityTier ?? {})) add(tiers)
  for (const ratios of Object.values(rule.byQualityRatio ?? {})) add(ratios)
  const lowest = Math.min(...values) * Math.min(1, ...Object.values(rule.tierMultiplier ?? {}).filter((v): v is number => v !== undefined))
  const amount = Math.round(lowest * 10_000) / 10_000
  const above = priceStartsAt(rule) || values.some((value) => value > lowest)
  return { amount, currency: rule.currency, ...(above ? { from: true as const } : {}) }
}

export function priceOf(rule: ImagePriceRule, request: ConceptImageRequest): ImageCost {
  let unit =
    rule.byQualityRatio?.[request.quality]?.[request.aspectRatio] ??
    rule.byQualityTier?.[request.quality]?.[request.resolutionTier] ??
    rule.byQuality?.[request.quality] ??
    rule.byTier?.[request.resolutionTier] ??
    rule.perImage
  if (rule.hiRes && tierPixels(request.resolutionTier) > rule.hiRes.abovePixels) unit = rule.hiRes.perImage
  unit *= rule.tierMultiplier?.[request.resolutionTier] ?? 1
  const refs = request.task === 'edit' ? request.refs.length : 0
  const surcharge = rule.perRef ? Math.max(0, refs - rule.perRef.free) * rule.perRef.amount : 0
  const amount = unit * Math.max(1, request.count) + surcharge
  return { amount: Math.round(amount * 10_000) / 10_000, currency: rule.currency }
}
