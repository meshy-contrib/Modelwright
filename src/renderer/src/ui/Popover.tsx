import type { ComponentProps } from 'react'
import { Popover as RPopover } from 'radix-ui'
import { cn } from '../lib/cn'

export type PopoverProps = ComponentProps<typeof RPopover.Root>
export function Popover(props: PopoverProps) {
  return <RPopover.Root {...props} />
}

export type PopoverTriggerProps = ComponentProps<typeof RPopover.Trigger>
export function PopoverTrigger(props: PopoverTriggerProps) {
  return <RPopover.Trigger {...props} />
}

export type PopoverContentProps = ComponentProps<typeof RPopover.Content>
export function PopoverContent({ className, sideOffset = 6, align = 'center', collisionPadding = 8, ...props }: PopoverContentProps) {
  return (
    <RPopover.Portal>
      <RPopover.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 w-72 max-w-[calc(100vw-16px)] rounded-md border border-line-strong bg-elevated p-3 text-base text-fg shadow-popover outline-none',
          'origin-[var(--radix-popover-content-transform-origin)] data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out',
          className
        )}
        {...props}
      />
    </RPopover.Portal>
  )
}
