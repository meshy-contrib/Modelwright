import type { ComponentProps, ReactNode } from 'react'
import { DropdownMenu as RMenu } from 'radix-ui'
import { ChevronRight } from 'lucide-react'
import { cn } from '../lib/cn'
import { menuContent, menuItem, menuItemDanger, menuItemIndicator, menuLabel, menuSeparator, menuShortcut } from './menu'

export type DropdownMenuProps = ComponentProps<typeof RMenu.Root>
export function DropdownMenu(props: DropdownMenuProps) {
  return <RMenu.Root {...props} />
}

export type DropdownMenuTriggerProps = ComponentProps<typeof RMenu.Trigger>
export function DropdownMenuTrigger(props: DropdownMenuTriggerProps) {
  return <RMenu.Trigger {...props} />
}

export type DropdownMenuContentProps = ComponentProps<typeof RMenu.Content>
export function DropdownMenuContent({ className, sideOffset = 4, align = 'start', collisionPadding = 8, ...props }: DropdownMenuContentProps) {
  return (
    <RMenu.Portal>
      <RMenu.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className={cn(menuContent, 'origin-[var(--radix-dropdown-menu-content-transform-origin)]', className)}
        {...props}
      />
    </RMenu.Portal>
  )
}

export interface DropdownMenuItemProps extends ComponentProps<typeof RMenu.Item> {
  icon?: ReactNode
  shortcut?: ReactNode
  danger?: boolean
}
export function DropdownMenuItem({ icon, shortcut, danger = false, className, children, ...props }: DropdownMenuItemProps) {
  return (
    <RMenu.Item className={cn(menuItem, danger && menuItemDanger, className)} {...props}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut !== undefined && shortcut !== null && <span className={menuShortcut}>{shortcut}</span>}
    </RMenu.Item>
  )
}

export type DropdownMenuRadioGroupProps = ComponentProps<typeof RMenu.RadioGroup>
export function DropdownMenuRadioGroup(props: DropdownMenuRadioGroupProps) {
  return <RMenu.RadioGroup {...props} />
}

export type DropdownMenuRadioItemProps = ComponentProps<typeof RMenu.RadioItem>
export function DropdownMenuRadioItem({ className, children, ...props }: DropdownMenuRadioItemProps) {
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

export type DropdownMenuLabelProps = ComponentProps<typeof RMenu.Label>
export function DropdownMenuLabel({ className, ...props }: DropdownMenuLabelProps) {
  return <RMenu.Label className={cn(menuLabel, className)} {...props} />
}

export type DropdownMenuSeparatorProps = ComponentProps<typeof RMenu.Separator>
export function DropdownMenuSeparator({ className, ...props }: DropdownMenuSeparatorProps) {
  return <RMenu.Separator className={cn(menuSeparator, className)} {...props} />
}

export type DropdownMenuSubProps = ComponentProps<typeof RMenu.Sub>
export function DropdownMenuSub(props: DropdownMenuSubProps) {
  return <RMenu.Sub {...props} />
}

export interface DropdownMenuSubTriggerProps extends ComponentProps<typeof RMenu.SubTrigger> {
  icon?: ReactNode
}
export function DropdownMenuSubTrigger({ icon, className, children, ...props }: DropdownMenuSubTriggerProps) {
  return (
    <RMenu.SubTrigger className={cn(menuItem, 'data-[state=open]:bg-active', className)} {...props}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight aria-hidden className="-mr-1 size-3.5! text-subtle!" />
    </RMenu.SubTrigger>
  )
}

export type DropdownMenuSubContentProps = ComponentProps<typeof RMenu.SubContent>
export function DropdownMenuSubContent({ className, sideOffset = 6, alignOffset = -5, collisionPadding = 8, ...props }: DropdownMenuSubContentProps) {
  return (
    <RMenu.Portal>
      <RMenu.SubContent
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn(menuContent, 'origin-[var(--radix-dropdown-menu-content-transform-origin)]', className)}
        {...props}
      />
    </RMenu.Portal>
  )
}
