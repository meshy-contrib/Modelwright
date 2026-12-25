import type { ComponentProps, ReactNode } from 'react'
import { ContextMenu as RMenu } from 'radix-ui'
import { ChevronRight } from 'lucide-react'
import { cn } from '../lib/cn'
import { menuContent, menuItem, menuItemDanger, menuItemIndicator, menuLabel, menuSeparator, menuShortcut } from './menu'

export type ContextMenuProps = ComponentProps<typeof RMenu.Root>
export function ContextMenu(props: ContextMenuProps) {
  return <RMenu.Root {...props} />
}

export type ContextMenuTriggerProps = ComponentProps<typeof RMenu.Trigger>
export function ContextMenuTrigger(props: ContextMenuTriggerProps) {
  return <RMenu.Trigger {...props} />
}

export type ContextMenuContentProps = ComponentProps<typeof RMenu.Content>
export function ContextMenuContent({ className, collisionPadding = 8, ...props }: ContextMenuContentProps) {
  return (
    <RMenu.Portal>
      <RMenu.Content
        collisionPadding={collisionPadding}
        className={cn(menuContent, 'origin-[var(--radix-context-menu-content-transform-origin)]', className)}
        {...props}
      />
    </RMenu.Portal>
  )
}

export interface ContextMenuItemProps extends ComponentProps<typeof RMenu.Item> {
  icon?: ReactNode
  shortcut?: ReactNode
  danger?: boolean
}
export function ContextMenuItem({ icon, shortcut, danger = false, className, children, ...props }: ContextMenuItemProps) {
  return (
    <RMenu.Item className={cn(menuItem, danger && menuItemDanger, className)} {...props}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut !== undefined && shortcut !== null && <span className={menuShortcut}>{shortcut}</span>}
    </RMenu.Item>
  )
}

export type ContextMenuRadioGroupProps = ComponentProps<typeof RMenu.RadioGroup>
export function ContextMenuRadioGroup(props: ContextMenuRadioGroupProps) {
  return <RMenu.RadioGroup {...props} />
}

export type ContextMenuRadioItemProps = ComponentProps<typeof RMenu.RadioItem>
export function ContextMenuRadioItem({ className, children, ...props }: ContextMenuRadioItemProps) {
  return (
    <RMenu.RadioItem className={cn(menuItem, className)} {...props}>
      <span className={menuItemIndicator}>
        <RMenu.ItemIndicator>
          <span className="block size-1.5 rounded-full bg-accent-text" />
        </RMenu.ItemIndicator>
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </RMenu.RadioItem>
  )
}

export type ContextMenuLabelProps = ComponentProps<typeof RMenu.Label>
export function ContextMenuLabel({ className, ...props }: ContextMenuLabelProps) {
  return <RMenu.Label className={cn(menuLabel, className)} {...props} />
}

export type ContextMenuSeparatorProps = ComponentProps<typeof RMenu.Separator>
export function ContextMenuSeparator({ className, ...props }: ContextMenuSeparatorProps) {
  return <RMenu.Separator className={cn(menuSeparator, className)} {...props} />
}

export type ContextMenuSubProps = ComponentProps<typeof RMenu.Sub>
export function ContextMenuSub(props: ContextMenuSubProps) {
  return <RMenu.Sub {...props} />
}

export interface ContextMenuSubTriggerProps extends ComponentProps<typeof RMenu.SubTrigger> {
  icon?: ReactNode
}
export function ContextMenuSubTrigger({ icon, className, children, ...props }: ContextMenuSubTriggerProps) {
  return (
    <RMenu.SubTrigger className={cn(menuItem, 'data-[state=open]:bg-active', className)} {...props}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight aria-hidden className="-mr-1 size-3.5! text-subtle!" />
    </RMenu.SubTrigger>
  )
}

export type ContextMenuSubContentProps = ComponentProps<typeof RMenu.SubContent>
export function ContextMenuSubContent({ className, sideOffset = 6, alignOffset = -5, collisionPadding = 8, ...props }: ContextMenuSubContentProps) {
  return (
    <RMenu.Portal>
      <RMenu.SubContent
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn(menuContent, 'origin-[var(--radix-context-menu-content-transform-origin)]', className)}
        {...props}
      />
    </RMenu.Portal>
  )
}
