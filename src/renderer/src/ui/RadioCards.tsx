import type { CSSProperties, ReactNode, Ref } from 'react'
import { RadioGroup } from 'radix-ui'
import { Check } from 'lucide-react'
import { cn } from '../lib/cn'
import { useFieldControl } from './Field'
import { useArrowSelect } from './roving'

export interface RadioCardOption<T extends string = string> {
  value: T
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  disabled?: boolean
}

export interface RadioCardsProps<T extends string = string> {
  options: readonly RadioCardOption<T>[]
  value: T | undefined
  onValueChange: (value: T) => void
  columns?: 1 | 2 | 3 | 4 | 5 | 6
  /** `row` = icon on the left (preset pickers), `tile` = icon above a centred title (compact grids). */
  layout?: 'row' | 'tile'
  size?: 'sm' | 'md'
  clampDescription?: boolean
  disabled?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
  ref?: Ref<HTMLDivElement>
}

export function RadioCards<T extends string = string>({
  options,
  value,
  onValueChange,
  columns = 2,
  layout = 'row',
  size = 'md',
  clampDescription = true,
  disabled,
  className,
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: RadioCardsProps<T>) {
  const field = useFieldControl({ labelable: false })
  const arrows = useArrowSelect()
  const grid: CSSProperties = { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
  const tile = layout === 'tile'
  return (
    <RadioGroup.Root
      ref={ref}
      // undefined would make the group uncontrolled
      value={value ?? ''}
      onValueChange={onValueChange as (value: string) => void}
      disabled={disabled ?? field?.disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy ?? (ariaLabel ? undefined : field?.labelId)}
      aria-describedby={field?.describedBy}
      style={grid}
      className={cn('grid gap-2', className)}
      onKeyDown={arrows.onGroupKeyDown}
      onPointerDown={arrows.onGroupPointerDown}
    >
      {options.map((o) => (
        <RadioGroup.Item
          key={o.value}
          value={o.value}
          disabled={o.disabled}
          onFocus={arrows.onItemFocus}
          className={cn(
            'group/card relative flex min-w-0 cursor-default rounded-md border border-line bg-raised text-left',
            'transition-[background-color,border-color,box-shadow] duration-150 ease-out',
            'hover:border-line-strong hover:bg-elevated',
            'aria-checked:border-accent aria-checked:bg-accent/10 aria-checked:shadow-[0_0_0_1px_var(--color-accent)] aria-checked:hover:border-accent aria-checked:hover:bg-accent/14',
            'disabled:pointer-events-none disabled:opacity-45',
            tile ? 'flex-col items-center gap-1.5 px-2 text-center' : 'items-start gap-2.5',
            tile ? (size === 'sm' ? 'py-2' : 'py-3') : size === 'sm' ? 'px-2.5 py-2' : 'p-3'
          )}
        >
          {o.icon !== undefined && o.icon !== null && (
            <span
              className={cn(
                'flex shrink-0 items-center justify-center rounded-sm bg-hover text-muted transition-colors duration-150',
                'group-hover/card:text-fg group-aria-checked/card:bg-accent/20 group-aria-checked/card:text-accent-text',
                size === 'sm' ? 'size-7 [&_svg]:size-4' : 'size-8 [&_svg]:size-[18px]'
              )}
            >
              {o.icon}
            </span>
          )}
          <span className={cn('flex min-w-0 flex-col', tile ? 'items-center' : 'flex-1 gap-0.5')}>
            <span className={cn('flex min-w-0 items-center gap-1.5', tile && 'justify-center')}>
              <span className={cn('truncate text-fg', size === 'sm' || tile ? 'text-sm' : 'text-base')}>{o.title}</span>
              {o.badge}
            </span>
            {o.description !== undefined && o.description !== null && (
              <span className={cn('text-sm text-muted', tile ? 'text-xs' : clampDescription && 'line-clamp-2')}>{o.description}</span>
            )}
          </span>
          {!tile && (
            <span
              aria-hidden
              className={cn(
                'flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong text-accent-fg transition-colors duration-150',
                'group-aria-checked/card:border-accent group-aria-checked/card:bg-accent'
              )}
            >
              <Check className="size-2.5 opacity-0 group-aria-checked/card:opacity-100" strokeWidth={3.5} />
            </span>
          )}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
