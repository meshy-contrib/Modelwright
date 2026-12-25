import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'

export type SkeletonProps = ComponentProps<'div'>

const SHIMMER =
  'animate-shimmer bg-[linear-gradient(90deg,var(--color-hover)_20%,var(--color-active)_50%,var(--color-hover)_80%)] bg-[length:200%_100%]'

export function Skeleton({ className, ...props }: SkeletonProps) {
  return <div aria-hidden className={cn(SHIMMER, 'h-4 w-full rounded-sm', className)} {...props} />
}

export interface SkeletonTextProps extends ComponentProps<'div'> {
  lines?: number
}

export function SkeletonText({ lines = 3, className, ...props }: SkeletonTextProps) {
  return (
    <div aria-hidden className={cn('flex flex-col gap-2', className)} {...props}>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className={cn(SHIMMER, 'h-3 rounded-xs', i === lines - 1 && lines > 1 ? 'w-3/5' : 'w-full')} />
      ))}
    </div>
  )
}
