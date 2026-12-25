import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'

export type SpinnerSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const SIZE: Record<SpinnerSize, string> = {
  xs: 'size-3',
  sm: 'size-3.5',
  md: 'size-4',
  lg: 'size-5',
  xl: 'size-8'
}

export interface SpinnerProps extends Omit<ComponentProps<'svg'>, 'children'> {
  size?: SpinnerSize
  label?: string
}

export function Spinner({ size = 'md', label, className, ...props }: SpinnerProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      data-motion="essential"
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('shrink-0 animate-spin', SIZE[size], className)}
      {...props}
    >
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.75" />
      <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}
