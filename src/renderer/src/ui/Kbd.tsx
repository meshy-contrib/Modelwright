import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'

export interface KbdProps extends ComponentProps<'kbd'> {
  keys?: readonly string[]
}

const KEY =
  'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-xs border border-line-strong bg-raised px-1 font-sans text-2xs leading-none font-semibold text-muted'

export function Kbd({ keys, className, children, ...props }: KbdProps) {
  if (keys && keys.length > 0) {
    return (
      <kbd className={cn('inline-flex items-center gap-0.5 align-middle font-sans', className)} {...props}>
        {keys.map((k, i) => (
          <kbd key={`${k}-${i}`} className={KEY}>
            {k}
          </kbd>
        ))}
      </kbd>
    )
  }
  return (
    <kbd className={cn(KEY, 'align-middle', className)} {...props}>
      {children}
    </kbd>
  )
}
