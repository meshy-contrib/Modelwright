import { cva } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'

export type BadgeTone = 'neutral' | 'accent' | 'cyan' | 'success' | 'warning' | 'danger' | 'info'
export type BadgeAppearance = 'soft' | 'outline' | 'solid'

export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1 border border-transparent whitespace-nowrap select-none [&_svg]:shrink-0',
  {
    variants: {
      tone: { neutral: '', accent: '', cyan: '', success: '', warning: '', danger: '', info: '' },
      appearance: { soft: '', outline: 'bg-transparent', solid: '' },
      size: {
        sm: 'h-4 rounded-xs px-1 text-2xs leading-none [&_svg]:size-2.5',
        md: 'h-5 rounded-xs px-1.5 text-xs leading-none [&_svg]:size-3'
      },
      pill: { true: 'rounded-full', false: '' }
    },
    compoundVariants: [
      { appearance: 'soft', tone: 'neutral', className: 'bg-hover text-muted' },
      { appearance: 'soft', tone: 'accent', className: 'bg-accent/18 text-accent-text' },
      { appearance: 'soft', tone: 'cyan', className: 'bg-cyan/12 text-cyan' },
      { appearance: 'soft', tone: 'success', className: 'bg-success/12 text-success' },
      { appearance: 'soft', tone: 'warning', className: 'bg-warning/12 text-warning' },
      { appearance: 'soft', tone: 'danger', className: 'bg-danger/14 text-danger' },
      { appearance: 'soft', tone: 'info', className: 'bg-info/14 text-info' },
      { appearance: 'outline', tone: 'neutral', className: 'border-line-strong text-muted' },
      { appearance: 'outline', tone: 'accent', className: 'border-accent/50 text-accent-text' },
      { appearance: 'outline', tone: 'cyan', className: 'border-cyan/40 text-cyan' },
      { appearance: 'outline', tone: 'success', className: 'border-success/40 text-success' },
      { appearance: 'outline', tone: 'warning', className: 'border-warning/40 text-warning' },
      { appearance: 'outline', tone: 'danger', className: 'border-danger/45 text-danger' },
      { appearance: 'outline', tone: 'info', className: 'border-info/45 text-info' },
      { appearance: 'solid', tone: 'neutral', className: 'bg-muted text-surface' },
      { appearance: 'solid', tone: 'accent', className: 'bg-accent-solid text-accent-fg' },
      { appearance: 'solid', tone: 'cyan', className: 'bg-cyan text-surface' },
      { appearance: 'solid', tone: 'success', className: 'bg-success text-surface' },
      { appearance: 'solid', tone: 'warning', className: 'bg-warning text-surface' },
      { appearance: 'solid', tone: 'danger', className: 'bg-danger text-surface' },
      { appearance: 'solid', tone: 'info', className: 'bg-info text-surface' }
    ],
    defaultVariants: { tone: 'neutral', appearance: 'soft', size: 'md', pill: false }
  }
)

export interface BadgeProps extends ComponentProps<'span'> {
  tone?: BadgeTone
  appearance?: BadgeAppearance
  size?: 'sm' | 'md'
  pill?: boolean
  icon?: ReactNode
}

export function Badge({ tone = 'neutral', appearance = 'soft', size = 'md', pill = false, icon, className, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone, appearance, size, pill }), className)} {...props}>
      {icon}
      {children}
    </span>
  )
}
