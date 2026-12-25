import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'

export interface EmptyStateProps extends Omit<ComponentProps<'div'>, 'title'> {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  size?: 'sm' | 'md'
}

export function EmptyState({ icon, title, description, actions, size = 'md', className, children, ...props }: EmptyStateProps) {
  const sm = size === 'sm'
  return (
    <div className={cn('flex min-w-0 flex-col items-center justify-center text-center', sm ? 'gap-2 p-4' : 'gap-3 p-8', className)} {...props}>
      {icon !== undefined && icon !== null && (
        <span
          className={cn(
            'flex items-center justify-center border border-line bg-raised text-subtle shadow-control',
            sm ? 'size-9 rounded-md [&_svg]:size-[18px]' : 'size-12 rounded-lg [&_svg]:size-6'
          )}
        >
          {icon}
        </span>
      )}
      <div className="flex max-w-80 flex-col gap-1 text-balance">
        <p className={cn('font-semibold text-fg', sm ? 'text-base' : 'text-md')}>{title}</p>
        {description !== undefined && description !== null && <p className={cn('text-muted', sm ? 'text-sm' : 'text-base')}>{description}</p>}
      </div>
      {children}
      {actions !== undefined && actions !== null && <div className={cn('flex flex-wrap items-center justify-center gap-2', !sm && 'pt-1')}>{actions}</div>}
    </div>
  )
}
