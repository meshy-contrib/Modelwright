import { Coins } from 'lucide-react'
import { MODEL3D_PROVIDER_IDS, costMoneyOf, unitMoneyOf } from '@shared/domain/provider'
import type { CostEstimate, Model3dProviderId, UnitMoney } from '@shared/domain/provider'
import { useFormat, useText, useTranslation } from '@/i18n'
import { useModel3dCatalog, useModel3dStatus, useSetting } from '@/stores'
import { Tooltip, cn } from '@/ui'

// Credits are shown in money when the provider publishes a price for the key's region (`unitMoneyOf`): Tripo China
// ¥0.07, Tripo global $0.01, Hunyuan China ¥0.12.

function isModel3dProvider(id: string | null | undefined): id is Model3dProviderId {
  return MODEL3D_PROVIDER_IDS.some((known) => known === id)
}

/** null = no published price, or region unknown. */
export function useUnitMoney(provider: string | null | undefined): UnitMoney | null {
  const id = isModel3dProvider(provider) ? provider : null
  const catalog = useModel3dCatalog(id)
  const status = useModel3dStatus(id)
  const customBaseUrl = useSetting((settings) => (id === null ? false : (settings.model3d.providers[id]?.baseUrl ?? '').trim() !== ''))
  if (catalog === undefined) return null
  return unitMoneyOf(catalog, { region: status?.region ?? null, customBaseUrl })
}

/** Basis of a money estimate, for tooltips. */
export function useMoneyBasis(): (unit: UnitMoney) => string {
  const { t } = useTranslation('common')
  const f = useFormat()
  return (unit) => t('cost.moneyBasis', { rate: f.credits(unit.perUnit, unit.currency) })
}

export interface CostMoneyProps {
  cost: CostEstimate | null
  className?: string
}

/** "约合 $0.40", price basis in the tooltip. */
export function CostMoney({ cost, className }: CostMoneyProps) {
  const { t } = useTranslation('common')
  const f = useFormat()
  const basis = useMoneyBasis()
  const unit = useUnitMoney(cost?.provider)
  const money = cost !== null && cost.max > 0 ? costMoneyOf(cost, unit) : null
  if (money === null || unit === null) return null
  return (
    <Tooltip content={basis(unit)}>
      <span className={cn('shrink-0 text-xs text-subtle tabular-nums', className)}>
        {t('cost.money', { amount: f.credits(money.amount, money.currency) })}
      </span>
    </Tooltip>
  )
}

export interface CostLabelProps {
  estimate: CostEstimate | null
  /** null = nothing reported yet */
  actualCredits?: number | null
  /** Job over: show the consumed amount, else the estimate. */
  settled?: boolean
  /** `actualCredits` is a partial sum (`Job.cost.unreported`). */
  unreported?: boolean
  showIcon?: boolean
  className?: string
}

export function CostLabel({ estimate: given, actualCredits = null, settled = false, unreported = false, showIcon = true, className }: CostLabelProps) {
  const { t } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const basis = useMoneyBasis()
  const unitMoney = useUnitMoney(given?.provider)
  const costUnit = given?.unit ?? 'credits'
  const estimate = given?.basis === 'unknown' ? null : given
  if (estimate === null && actualCredits === null && !unreported) return null

  if (!unreported && estimate !== null && estimate.max <= 0 && (actualCredits ?? 0) <= 0) {
    return (
      <span className={cn('inline-flex shrink-0 items-center gap-1 text-xs text-muted tabular-nums', className)}>
        {showIcon && <Coins aria-hidden className="size-3.5 text-subtle" />}
        {t('cost.free')}
      </span>
    )
  }

  const used =
    actualCredits !== null
      ? t(unreported ? 'cost.usedPartial' : 'cost.used', { amount: f.credits(actualCredits, costUnit) })
      : unreported
        ? t('cost.unreported')
        : null
  const planned = estimate !== null ? f.costEstimate(estimate) : null
  const showsEstimate = planned !== null && (used === null || !settled || (unreported && actualCredits !== null))
  const label = used !== null ? (showsEstimate ? `${used} / ${planned}` : used) : planned
  const money = showsEstimate && estimate !== null ? costMoneyOf(estimate, unitMoney) : null

  const lines = estimate !== null && estimate.lines.length > 1 ? estimate.lines : []
  const breakdown =
    estimate !== null && (lines.length > 0 || (money !== null && unitMoney !== null)) ? (
      <span className="flex flex-col gap-0.5">
        {lines.map((line, i) => (
          <span key={i} className="flex justify-between gap-4 tabular-nums">
            <span className="text-muted">{text(line.label)}</span>
            <span>{f.credits(line.amount, estimate.unit)}</span>
          </span>
        ))}
        {money !== null && unitMoney !== null && (
          <span className={cn('flex flex-col', lines.length > 0 && 'mt-0.5 border-t border-line pt-1')}>
            <span className="tabular-nums">{t('cost.money', { amount: f.credits(money.amount, money.currency) })}</span>
            <span className="text-muted">{basis(unitMoney)}</span>
          </span>
        )}
      </span>
    ) : null

  const body = (
    <span className={cn('inline-flex shrink-0 items-center gap-1 text-xs text-muted tabular-nums', className)}>
      {showIcon && <Coins aria-hidden className="size-3.5 text-subtle" />}
      {label}
    </span>
  )
  return breakdown !== null ? <Tooltip content={breakdown}>{body}</Tooltip> : body
}
