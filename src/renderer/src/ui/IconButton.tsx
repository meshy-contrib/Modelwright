import { cva } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'
import { Spinner } from './Spinner'
import { Tooltip } from './Tooltip'
import type { TooltipSide } from './Tooltip'

export const iconButtonVariants = cva(
  [
    'relative inline-flex shrink-0 cursor-default items-center justify-center border border-transparent select-none',
    'transition-[background-color,border-color,color,box-shadow,filter,opacity] duration-150 ease-out',
    'disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0'
  ],
  {
    variants: {
      variant: {
        ghost:
          'text-muted live:hover:bg-hover live:hover:text-fg live:active:bg-active ' +
          'aria-expanded:bg-active aria-expanded:text-fg aria-expanded:live:hover:bg-active',
        secondary:
          'border-line-strong bg-elevated text-muted shadow-control live:hover:bg-hover live:hover:text-fg live:active:bg-active ' +
          'aria-expanded:bg-active aria-expanded:text-fg aria-expanded:live:hover:bg-active',
        outline:
          'border-line-strong bg-transparent text-muted live:hover:bg-hover live:hover:text-fg live:active:bg-active ' +
          'aria-expanded:bg-active aria-expanded:text-fg aria-expanded:live:hover:bg-active',
        primary: 'bg-accent-solid text-accent-fg shadow-raised live:hover:bg-accent-solid-hover live:active:brightness-95',
        danger: 'text-danger/85 live:hover:bg-danger/15 live:hover:text-danger live:active:bg-danger/25 aria-expanded:bg-danger/15 aria-expanded:text-danger'
      },
      size: {
        xs: 'size-6 rounded-xs [&_svg]:size-3.5',
        sm: 'size-7 rounded-sm [&_svg]:size-4',
        md: 'size-8 rounded-sm [&_svg]:size-4',
        lg: 'size-9.5 rounded-md [&_svg]:size-[18px]'
      },
      active: { true: '', false: '' }
    },
    compoundVariants: [
      {
        active: true,
        variant: ['ghost', 'outline', 'secondary', 'danger'],
        className: 'bg-accent/16 text-accent-text live:hover:bg-accent/24 live:hover:text-accent-text'
      },
      { active: true, variant: ['outline', 'secondary'], className: 'border-accent/50' }
    ],
    defaultVariants: { variant: 'ghost', size: 'md', active: false }
  }
)

export type IconButtonVariant = 'ghost' | 'secondary' | 'outline' | 'primary' | 'danger'
export type IconButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label'> {
  label: string
  children: ReactNode
  variant?: IconButtonVariant
  size?: IconButtonSize
  active?: boolean
  loading?: boolean
  tooltip?: ReactNode | false
  tooltipSide?: TooltipSide
  shortcut?: string | readonly string[]
}

export function IconButton({
  label,
  children,
  variant = 'ghost',
  size = 'md',
  active,
  loading = false,
  tooltip,
  tooltipSide = 'top',
  shortcut,
  className,
  type = 'button',
  onClick,
  'aria-disabled': ariaDisabled,
  ...props
}: IconButtonProps) {
  const soft = ariaDisabled === true || ariaDisabled === 'true'
  const inert = loading || soft
  const button = (
    <button
      type={type}
      aria-label={label}
      aria-pressed={active}
      aria-busy={loading || undefined}
      aria-disabled={inert || undefined}
      className={cn(
        iconButtonVariants({ variant, size, active: active === true }),
        loading ? 'cursor-progress' : soft && 'cursor-not-allowed opacity-45',
        className
      )}
      onClick={(e) => {
        if (inert) {
          e.preventDefault()
          return
        }
        onClick?.(e)
      }}
      {...props}
    >
      {loading ? <Spinner size={size === 'xs' ? 'sm' : 'md'} /> : children}
    </button>
  )
  if (tooltip === false) return button
  return (
    <Tooltip content={tooltip ?? label} side={tooltipSide} shortcut={shortcut}>
      {button}
    </Tooltip>
  )
}
