import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'

export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'

export interface StatusDotProps extends ComponentProps<'span'> {
  tone?: StatusTone
  pulse?: boolean
  size?: 'sm' | 'md'
}

const TONE: Record<StatusTone, string> = {
  neutral: 'bg-subtle text-subtle',
  accent: 'bg-accent text-accent',
  success: 'bg-success text-success',
  warning: 'bg-warning text-warning',
  danger: 'bg-danger text-danger',
  info: 'bg-info text-info'
}

export function StatusDot({ tone = 'neutral', pulse = false, size = 'md', className, children, ...props }: StatusDotProps) {
  const dot = (
    <span aria-hidden className={cn('relative inline-flex shrink-0 rounded-full', size === 'sm' ? 'size-1.5' : 'size-2', TONE[tone])}>
      {pulse && <span className="absolute inset-0 animate-pulse-ring rounded-full bg-current" />}
    </span>
  )
  if (children === undefined || children === null) {
    return (
      <span className={cn('inline-flex items-center', className)} {...props}>
        {dot}
      </span>
    )
  }
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm text-muted', className)} {...props}>
      {dot}
      {children}
    </span>
  )
}
