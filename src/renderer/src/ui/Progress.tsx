import { useId } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Progress as RProgress } from 'radix-ui'
import { cn } from '../lib/cn'
import { useUiText } from './text'

export type ProgressVariant = 'determinate' | 'indeterminate' | 'estimated'
export type ProgressTone = 'accent' | 'brand' | 'success' | 'warning' | 'danger'

export interface ProgressProps extends Omit<ComponentProps<typeof RProgress.Root>, 'value' | 'max' | 'children' | 'getValueLabel'> {
  value?: number | null
  max?: number
  /** `indeterminate` = no percentage known, `estimated` = time based: striped, shown as “约 42%” / “≈ 42%”. */
  variant?: ProgressVariant
  tone?: ProgressTone
  size?: 'xs' | 'sm' | 'md'
  label?: ReactNode
  showValue?: boolean
  valueText?: ReactNode
}

const FILL: Record<ProgressTone, string> = {
  accent: 'bg-accent',
  brand: 'bg-brand-gradient',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger'
}

const HEIGHT = { xs: 'h-0.5', sm: 'h-1', md: 'h-1.5' } as const

export function Progress({
  value,
  max = 100,
  variant = 'determinate',
  tone = 'accent',
  size = 'sm',
  label,
  showValue,
  valueText,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: ProgressProps) {
  const labelId = useId()
  const uiText = useUiText()
  const indeterminate = variant === 'indeterminate' || value === null || value === undefined
  const ratio = indeterminate ? 0 : Math.min(1, Math.max(0, (value ?? 0) / (max || 1)))
  const percent = Math.round(ratio * 100)
  const hasLabel = label !== undefined && label !== null
  const withValue = showValue ?? hasLabel
  const auto = indeterminate ? null : variant === 'estimated' ? uiText('estimated', { value: `${percent}%` }) : `${percent}%`
  const text = valueText ?? auto
  const spoken = typeof valueText === 'string' ? valueText : auto

  return (
    <RProgress.Root
      value={indeterminate ? null : ratio * (max || 1)}
      max={max}
      getValueLabel={() => spoken ?? ''}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy ?? (hasLabel && ariaLabel === undefined ? labelId : undefined)}
      className={cn('flex w-full min-w-0 flex-col gap-1.5', className)}
      {...props}
    >
      {(hasLabel || (withValue && text !== null)) && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span id={labelId} className="min-w-0 truncate text-muted">
            {label}
          </span>
          {withValue && text !== null && <span className="shrink-0 text-fg tabular-nums">{text}</span>}
        </div>
      )}
      <div className={cn('relative w-full overflow-hidden rounded-full bg-active', HEIGHT[size])}>
        {indeterminate ? (
          <RProgress.Indicator data-motion="essential" className={cn('absolute inset-y-0 w-2/5 animate-indeterminate rounded-full', FILL[tone])} />
        ) : (
          <RProgress.Indicator
            style={{ width: `${ratio * 100}%` }}
            className={cn('relative block h-full overflow-hidden rounded-full transition-[width] duration-300 ease-out', FILL[tone])}
          >
            {variant === 'estimated' && <span data-motion="essential" className="absolute inset-0 animate-stripes bg-stripes" />}
          </RProgress.Indicator>
        )}
      </div>
    </RProgress.Root>
  )
}
