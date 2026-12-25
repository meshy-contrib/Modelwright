import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'

export interface ChipProps extends Omit<ComponentProps<'button'>, 'onChange'> {
  selected: boolean
  onSelectedChange?: (selected: boolean) => void
  icon?: ReactNode
  count?: number | string
  size?: 'sm' | 'md'
}

export function Chip({
  selected,
  onSelectedChange,
  icon,
  count,
  size = 'md',
  className,
  children,
  onClick,
  type = 'button',
  ...props
}: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) onSelectedChange?.(!selected)
      }}
      className={cn(
        'group/chip inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-full border whitespace-nowrap select-none',
        'transition-[background-color,border-color,color] duration-150 ease-out',
        'border-line bg-raised text-muted hover:border-line-strong hover:bg-elevated hover:text-fg',
        'aria-pressed:border-accent/60 aria-pressed:bg-accent/16 aria-pressed:text-fg aria-pressed:hover:border-accent/60 aria-pressed:hover:bg-accent/22',
        'disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0 aria-pressed:[&_svg]:text-accent-text',
        size === 'sm' ? 'h-6 px-2.5 text-xs [&_svg]:size-3' : 'h-7 px-3 text-sm [&_svg]:size-3.5',
        className
      )}
      {...props}
    >
      {icon}
      {children}
      {count !== undefined && (
        <span className="text-xs text-subtle tabular-nums group-aria-pressed/chip:text-accent-text">{count}</span>
      )}
    </button>
  )
}
