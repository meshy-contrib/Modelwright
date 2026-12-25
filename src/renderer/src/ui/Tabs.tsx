import { createContext, useContext } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Tabs as RTabs } from 'radix-ui'
import { cn } from '../lib/cn'

export type TabsSize = 'sm' | 'md'

const ListSizeContext = createContext<TabsSize>('md')

export type TabsProps = ComponentProps<typeof RTabs.Root>

export function Tabs({ className, ...props }: TabsProps) {
  return <RTabs.Root className={cn('flex min-h-0 flex-col', className)} {...props} />
}

export interface TabsListProps extends ComponentProps<typeof RTabs.List> {
  size?: TabsSize
}

export function TabsList({ size = 'md', className, ...props }: TabsListProps) {
  return (
    <ListSizeContext value={size}>
      <RTabs.List className={cn('inline-flex shrink-0 items-center gap-4 border-b border-line', className)} {...props} />
    </ListSizeContext>
  )
}

export interface TabsTriggerProps extends ComponentProps<typeof RTabs.Trigger> {
  icon?: ReactNode
  count?: ReactNode
}

export function TabsTrigger({ icon, count, className, children, ...props }: TabsTriggerProps) {
  const size = useContext(ListSizeContext)
  return (
    <RTabs.Trigger
      className={cn(
        'group/tab relative inline-flex cursor-default items-center justify-center gap-1.5 whitespace-nowrap text-muted select-none',
        'transition-[background-color,color,box-shadow] duration-150 ease-out hover:text-fg aria-selected:text-fg',
        'disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
        'rounded-xs after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-transparent after:transition-colors after:duration-150',
        'aria-selected:after:bg-accent',
        size === 'sm' ? 'h-8 text-sm' : 'h-9.5 text-base',
        className
      )}
      {...props}
    >
      {icon}
      {children}
      {count !== undefined && count !== null && (
        <span className="rounded-full bg-hover px-1.5 text-xs leading-4 text-muted tabular-nums group-aria-selected/tab:bg-accent/20 group-aria-selected/tab:text-accent-text">
          {count}
        </span>
      )}
    </RTabs.Trigger>
  )
}

export type TabsContentProps = ComponentProps<typeof RTabs.Content>

export function TabsContent({ className, ...props }: TabsContentProps) {
  // the panel is focusable: keep its ring clear of the text
  return <RTabs.Content className={cn('min-h-0 flex-1 rounded-xs outline-offset-2', className)} {...props} />
}
