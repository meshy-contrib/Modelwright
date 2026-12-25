import type { ReactNode, Ref } from 'react'
import { RadioGroup } from 'radix-ui'
import { cn } from '../lib/cn'
import { useFieldControl } from './Field'
import { useArrowSelect } from './roving'

interface SegmentBase<T extends string> {
  value: T
  disabled?: boolean
}
export interface SegmentedTextOption<T extends string = string> extends SegmentBase<T> {
  label: ReactNode
  icon?: ReactNode
  ariaLabel?: string
}
export interface SegmentedIconOption<T extends string = string> extends SegmentBase<T> {
  label?: undefined
  icon: ReactNode
  ariaLabel: string
}
export type SegmentedOption<T extends string = string> = SegmentedTextOption<T> | SegmentedIconOption<T>

export interface SegmentedControlProps<T extends string = string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onValueChange: (value: T) => void
  size?: 'sm' | 'md'
  fullWidth?: boolean
  disabled?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
  ref?: Ref<HTMLDivElement>
}

/** A radio group: Tab reaches the selected segment, arrow keys move and select. */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  size = 'md',
  fullWidth = false,
  disabled,
  className,
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: SegmentedControlProps<T>) {
  const field = useFieldControl({ labelable: false })
  const arrows = useArrowSelect()
  return (
    <RadioGroup.Root
      ref={ref}
      orientation="horizontal"
      value={value}
      disabled={disabled ?? field?.disabled}
      onValueChange={onValueChange as (value: string) => void}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy ?? (ariaLabel ? undefined : field?.labelId)}
      aria-describedby={field?.describedBy}
      className={cn(
        'items-center gap-0.5 rounded-sm border border-line bg-raised p-0.5',
        fullWidth ? 'flex w-full' : 'inline-flex',
        size === 'sm' ? 'h-7' : 'h-8',
        className
      )}
      onKeyDown={arrows.onGroupKeyDown}
      onPointerDown={arrows.onGroupPointerDown}
    >
      {options.map((o) => (
        <RadioGroup.Item
          key={o.value}
          value={o.value}
          disabled={o.disabled}
          aria-label={o.ariaLabel}
          onFocus={arrows.onItemFocus}
          className={cn(
            'relative inline-flex h-full min-w-0 cursor-default items-center justify-center gap-1.5 rounded-xs whitespace-nowrap text-muted outline-offset-1 select-none focus-visible:z-10',
            'transition-[background-color,color,box-shadow] duration-150 ease-out hover:text-fg',
            'aria-checked:bg-active aria-checked:text-fg aria-checked:shadow-control',
            'disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0',
            size === 'sm' ? 'px-2 text-sm [&_svg]:size-3.5' : 'px-2.5 text-sm [&_svg]:size-4',
            fullWidth && 'flex-1',
            o.label === undefined && (size === 'sm' ? 'w-6 px-0' : 'w-7 px-0')
          )}
        >
          {o.icon}
          {o.label !== undefined && o.label !== null && <span className="truncate">{o.label}</span>}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
