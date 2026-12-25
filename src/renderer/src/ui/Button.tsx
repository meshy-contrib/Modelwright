import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'
import { Spinner } from './Spinner'

// `live:` (styles.css) switches hover / pressed feedback off for loading and aria-disabled buttons.
// `aria-expanded` = its menu or popover is open.
export const buttonVariants = cva(
  [
    'relative inline-flex shrink-0 cursor-default items-center justify-center whitespace-nowrap select-none',
    'border border-transparent transition-[background-color,border-color,color,box-shadow,filter,opacity] duration-150 ease-out',
    'disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0'
  ],
  {
    variants: {
      variant: {
        primary:
          'bg-accent-solid text-accent-fg shadow-raised live:hover:bg-accent-solid-hover live:active:bg-accent-solid live:active:brightness-95',
        secondary:
          'border-line-strong bg-elevated text-fg shadow-control live:hover:bg-hover live:active:bg-active [&_svg]:text-muted live:hover:[&_svg]:text-fg ' +
          'aria-expanded:bg-active aria-expanded:live:hover:bg-active aria-expanded:[&_svg]:text-fg',
        outline:
          'border-line-strong bg-transparent text-fg live:hover:bg-hover live:active:bg-active aria-expanded:bg-active aria-expanded:live:hover:bg-active',
        ghost:
          'text-muted live:hover:bg-hover live:hover:text-fg live:active:bg-active ' +
          'aria-expanded:bg-active aria-expanded:text-fg aria-expanded:live:hover:bg-active',
        danger:
          'bg-danger-strong text-accent-fg shadow-raised live:hover:bg-danger-strong-hover live:active:bg-danger-strong live:active:brightness-95',
        gradient:
          'bg-brand-gradient text-accent-fg live:shadow-glow [text-shadow:0_1px_1px_rgb(0_0_0/0.28)] live:hover:brightness-110 live:active:brightness-95'
      },
      size: {
        sm: 'h-7 gap-1.5 rounded-sm px-2.5 text-sm [&_svg]:size-3.5',
        md: 'h-8 gap-1.5 rounded-sm px-3 text-base [&_svg]:size-4',
        lg: 'h-9.5 gap-2 rounded-md px-4 text-md [&_svg]:size-4'
      },
      fullWidth: { true: 'w-full', false: '' }
    },
    defaultVariants: { variant: 'secondary', size: 'md', fullWidth: false }
  }
)

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>['variant']>
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>['size']>

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Ignores clicks but keeps the keyboard focus and the width. */
  loading?: boolean
  leadingIcon?: ReactNode
  trailingIcon?: ReactNode
  fullWidth?: boolean
}

/** Use `aria-disabled="true"` for a button that may hold the focus; `disabled` takes it out of the tab order. */
export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  leadingIcon,
  trailingIcon,
  fullWidth = false,
  className,
  children,
  type = 'button',
  onClick,
  'aria-disabled': ariaDisabled,
  ...props
}: ButtonProps) {
  const soft = ariaDisabled === true || ariaDisabled === 'true'
  const inert = loading || soft
  const hasLeading = leadingIcon !== undefined && leadingIcon !== null && leadingIcon !== false
  const spinner = <Spinner size={size === 'sm' ? 'sm' : 'md'} />
  return (
    <button
      type={type}
      aria-disabled={inert || undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      className={cn(buttonVariants({ variant, size, fullWidth }), loading ? 'cursor-progress' : soft && 'cursor-not-allowed opacity-45', className)}
      onClick={(e) => {
        if (inert) {
          e.preventDefault()
          return
        }
        onClick?.(e)
      }}
      {...props}
    >
      {loading && !hasLeading ? (
        <>
          <span aria-hidden className="absolute inset-0 flex items-center justify-center">
            {spinner}
          </span>
          <span className="inline-flex items-center gap-[inherit] opacity-0">
            {children}
            {trailingIcon}
          </span>
        </>
      ) : (
        <>
          {loading ? spinner : leadingIcon}
          {children}
          {trailingIcon}
        </>
      )}
    </button>
  )
}
