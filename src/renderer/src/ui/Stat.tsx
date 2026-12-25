import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'

export interface StatProps extends Omit<ComponentProps<'div'>, 'children'> {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger'
}

const TONE = {
  default: 'text-fg',
  accent: 'text-accent-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger'
} as const

export function Stat({ label, value, hint, tone = 'default', className, ...props }: StatProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)} {...props}>
      <span className="truncate text-sm text-muted">{label}</span>
      <span className={cn('text-md leading-5 font-semibold tracking-tight tabular-nums', TONE[tone])}>{value}</span>
      {hint !== undefined && hint !== null && <span className="text-xs text-subtle">{hint}</span>}
    </div>
  )
}
