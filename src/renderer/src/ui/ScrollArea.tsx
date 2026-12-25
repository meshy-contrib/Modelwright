import type { ComponentProps, Ref } from 'react'
import { ScrollArea as RScroll } from 'radix-ui'
import { cn } from '../lib/cn'

export interface ScrollAreaProps extends ComponentProps<typeof RScroll.Root> {
  viewportClassName?: string
  viewportRef?: Ref<HTMLDivElement>
}

/** Overlay scrollbars take no layout space. Needs a height (or `flex-1 min-h-0`). */
export function ScrollArea({
  type = 'hover',
  scrollHideDelay = 500,
  className,
  viewportClassName,
  viewportRef,
  children,
  ...props
}: ScrollAreaProps) {
  return (
    <RScroll.Root type={type} scrollHideDelay={scrollHideDelay} className={cn('relative min-h-0 overflow-hidden', className)} {...props}>
      <RScroll.Viewport ref={viewportRef} className={cn('size-full rounded-[inherit] [&>div]:block!', viewportClassName)}>
        {children}
      </RScroll.Viewport>
      <RScroll.Scrollbar
        orientation="vertical"
        className="z-10 flex h-full w-2 touch-none p-0.5 transition-opacity duration-150 ease-out select-none data-[state=hidden]:opacity-0"
      >
        <RScroll.Thumb className="relative flex-1 rounded-full bg-line-strong transition-colors duration-150 hover:bg-subtle" />
      </RScroll.Scrollbar>
    </RScroll.Root>
  )
}
