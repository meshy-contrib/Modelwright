import { createContext, useContext } from 'react'
import type { ComponentProps, ReactNode, Ref } from 'react'
import { Toggle, Toolbar as RToolbar } from 'radix-ui'
import { cn } from '../lib/cn'
import type { DataAttributes } from './control'
import { Tooltip } from './Tooltip'
import type { TooltipSide } from './Tooltip'

type Orientation = 'horizontal' | 'vertical'

const ToolbarContext = createContext<{ orientation: Orientation; inToggleGroup: boolean }>({
  orientation: 'horizontal',
  inToggleGroup: false
})

export interface ToolbarProps extends ComponentProps<typeof RToolbar.Root> {
  floating?: boolean
}

export function Toolbar({ floating = true, orientation = 'horizontal', className, children, ...props }: ToolbarProps) {
  return (
    <ToolbarContext value={{ orientation, inToggleGroup: false }}>
      <RToolbar.Root
        orientation={orientation}
        className={cn(
          'inline-flex items-center gap-1',
          orientation === 'vertical' && 'flex-col',
          floating && 'rounded-md border border-line-strong/70 bg-panel/75 p-1 shadow-toolbar backdrop-blur-md backdrop-saturate-150',
          className
        )}
        {...props}
      >
        {children}
      </RToolbar.Root>
    </ToolbarContext>
  )
}

// aria-pressed / aria-checked, because the Tooltip trigger around each item overwrites data-state
const item =
  'relative inline-flex size-7 shrink-0 cursor-default items-center justify-center rounded-sm text-muted outline-offset-1 select-none focus-visible:z-10 ' +
  'transition-[background-color,color] duration-150 ease-out hover:bg-hover/80 hover:text-fg active:bg-active ' +
  'disabled:pointer-events-none disabled:opacity-45 data-[disabled]:pointer-events-none data-[disabled]:opacity-45 ' +
  'aria-pressed:bg-accent/22 aria-pressed:text-accent-text aria-pressed:hover:bg-accent/30 ' +
  'aria-checked:bg-accent/22 aria-checked:text-accent-text aria-checked:hover:bg-accent/30 ' +
  '[&_svg]:size-4 [&_svg]:shrink-0'

export interface ToolbarGroupProps {
  value: string
  onValueChange: (value: string) => void
  children: ReactNode
  'aria-label': string
}

/** Exactly one of its `ToolbarToggle value` children is on. */
export function ToolbarGroup({ value, onValueChange, children, 'aria-label': ariaLabel }: ToolbarGroupProps) {
  const { orientation } = useContext(ToolbarContext)
  return (
    <ToolbarContext value={{ orientation, inToggleGroup: true }}>
      <RToolbar.ToggleGroup
        type="single"
        value={value}
        onValueChange={(next) => {
          // '' = the selected item was clicked again
          if (next !== '') onValueChange(next)
        }}
        aria-label={ariaLabel}
        className={cn('flex items-center gap-0.5', orientation === 'vertical' && 'flex-col')}
      >
        {children}
      </RToolbar.ToggleGroup>
    </ToolbarContext>
  )
}

interface ToolbarItemBase extends DataAttributes {
  label: string
  children: ReactNode
  shortcut?: string | readonly string[]
  disabled?: boolean
  className?: string
  ref?: Ref<HTMLButtonElement>
}

export interface ToolbarToggleProps extends ToolbarItemBase {
  value?: string
  pressed?: boolean
  onPressedChange?: (pressed: boolean) => void
}

export function ToolbarToggle({
  label,
  children,
  shortcut,
  disabled,
  className,
  value,
  pressed,
  onPressedChange,
  ref,
  ...data
}: ToolbarToggleProps) {
  const { orientation, inToggleGroup } = useContext(ToolbarContext)
  const side = orientation === 'vertical' ? 'right' : 'bottom'
  if (inToggleGroup && value !== undefined) {
    return (
      <Tooltip content={label} shortcut={shortcut} side={side}>
        <RToolbar.ToggleItem ref={ref} value={value} aria-label={label} disabled={disabled} className={cn(item, className)} {...data}>
          {children}
        </RToolbar.ToggleItem>
      </Tooltip>
    )
  }
  return (
    <Tooltip content={label} shortcut={shortcut} side={side}>
      <RToolbar.Button asChild>
        <Toggle.Root
          ref={ref}
          aria-label={label}
          pressed={pressed}
          onPressedChange={onPressedChange}
          disabled={disabled}
          className={cn(item, className)}
          {...data}
        >
          {children}
        </Toggle.Root>
      </RToolbar.Button>
    </Tooltip>
  )
}

export interface ToolbarButtonProps extends ToolbarItemBase {
  tooltipSide?: TooltipSide
  onClick?: ComponentProps<'button'>['onClick']
}

export function ToolbarButton({ label, children, shortcut, tooltipSide, disabled, className, onClick, ref, ...data }: ToolbarButtonProps) {
  const { orientation } = useContext(ToolbarContext)
  return (
    <Tooltip content={label} shortcut={shortcut} side={tooltipSide ?? (orientation === 'vertical' ? 'right' : 'bottom')}>
      <RToolbar.Button ref={ref} aria-label={label} disabled={disabled} onClick={onClick} className={cn(item, className)} {...data}>
        {children}
      </RToolbar.Button>
    </Tooltip>
  )
}

export function ToolbarSeparator({ className }: { className?: string }) {
  const { orientation } = useContext(ToolbarContext)
  return <RToolbar.Separator className={cn('shrink-0 bg-line-strong/70', orientation === 'vertical' ? 'h-px w-4' : 'h-4 w-px', className)} />
}
