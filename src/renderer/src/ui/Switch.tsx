import type { ComponentProps } from 'react'
import { Switch as RSwitch } from 'radix-ui'
import { cn } from '../lib/cn'
import { useFieldControl } from './Field'

export interface SwitchProps extends ComponentProps<typeof RSwitch.Root> {
  size?: 'sm' | 'md'
}

export function Switch({ size = 'md', className, id, disabled, 'aria-labelledby': labelledBy, 'aria-label': ariaLabel, ...props }: SwitchProps) {
  const field = useFieldControl({ id })
  return (
    <RSwitch.Root
      id={field ? field.id : id}
      disabled={disabled ?? field?.disabled}
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      aria-describedby={field?.describedBy}
      className={cn(
        'group/switch relative inline-flex shrink-0 cursor-default items-center rounded-full border border-transparent bg-line-strong',
        'transition-colors duration-150 ease-out hover:bg-subtle/70 aria-checked:bg-accent aria-checked:hover:bg-accent-hover',
        'disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' ? 'h-4 w-7' : 'h-[18px] w-8',
        className
      )}
      {...props}
    >
      <RSwitch.Thumb
        className={cn(
          'pointer-events-none block rounded-full bg-muted shadow-control transition-[translate,background-color] duration-150 ease-out data-[state=checked]:bg-accent-fg',
          size === 'sm'
            ? 'size-3 translate-x-px data-[state=checked]:translate-x-[13px]'
            : 'size-3.5 translate-x-px data-[state=checked]:translate-x-[15px]'
        )}
      />
    </RSwitch.Root>
  )
}
