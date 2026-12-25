import type { ComponentProps, KeyboardEvent } from 'react'
import { cn } from '../lib/cn'

export interface CardProps extends ComponentProps<'div'> {
  /** Acts as a button: focusable, Enter / Space fire `onClick`. `role` / `tabIndex` override it. */
  interactive?: boolean
  padding?: 'none' | 'sm' | 'md' | 'lg'
}

const PADDING = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-5' } as const

export function Card({ interactive = false, padding = 'none', className, role, tabIndex, onKeyDown, ...props }: CardProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    onKeyDown?.(e)
    if (e.defaultPrevented || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.currentTarget.click()
    }
  }
  return (
    <div
      role={interactive ? (role ?? 'button') : role}
      tabIndex={interactive ? (tabIndex ?? 0) : tabIndex}
      onKeyDown={interactive ? handleKeyDown : onKeyDown}
      className={cn(
        'relative flex min-w-0 flex-col rounded-lg border border-line bg-panel text-fg',
        PADDING[padding],
        interactive &&
          'cursor-default transition-[background-color,border-color,box-shadow] duration-150 ease-out hover:border-line-strong hover:bg-elevated',
        className
      )}
      {...props}
    />
  )
}
