import type { ReactNode, Ref } from 'react'
import { Select as RSelect } from 'radix-ui'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../lib/cn'
import { controlFrame } from './control'
import type { ControlSize, DataAttributes } from './control'
import { useFieldControl } from './Field'
import { useUiText } from './text'

export interface SelectOption<T extends string = string> {
  /** Non-empty string. */
  value: T
  label: ReactNode
  icon?: ReactNode
  description?: ReactNode
  meta?: ReactNode
  disabled?: boolean
  textValue?: string
}

export interface SelectGroup<T extends string = string> {
  group: ReactNode
  options: readonly SelectOption<T>[]
}

export type SelectItems<T extends string = string> = readonly (SelectOption<T> | SelectGroup<T>)[]

export interface SelectProps<T extends string = string> extends DataAttributes {
  options: SelectItems<T>
  value: T | undefined
  onValueChange: (value: T) => void
  /** The selected option was chosen again; `onValueChange` does not fire for that. */
  onReselect?: (value: T) => void
  placeholder?: ReactNode
  size?: ControlSize
  disabled?: boolean
  prefix?: ReactNode
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
  contentClassName?: string
  align?: 'start' | 'center' | 'end'
  ref?: Ref<HTMLButtonElement>
}

const isGroup = <T extends string>(item: SelectOption<T> | SelectGroup<T>): item is SelectGroup<T> => 'group' in item

function Item<T extends string>({ option, chosenAgain }: { option: SelectOption<T>; chosenAgain?: (() => void) | undefined }) {
  return (
    <RSelect.Item
      onPointerUp={(event) => {
        // a right or middle click chooses nothing (touch and pen report button 0)
        if (event.button !== 0) {
          event.preventDefault()
          return
        }
        chosenAgain?.()
      }}
      onKeyDown={
        chosenAgain === undefined
          ? undefined
          : (event) => {
              if (event.key === 'Enter' || event.key === ' ') chosenAgain()
            }
      }
      value={option.value}
      disabled={option.disabled}
      textValue={option.textValue ?? (typeof option.label === 'string' ? option.label : undefined)}
      className={cn(
        'group/option relative flex min-h-7 cursor-default items-center gap-2 rounded-xs py-1 pr-7 pl-2 text-base text-fg outline-none select-none',
        'data-[highlighted]:bg-active data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        'data-[state=checked]:text-accent-text'
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <RSelect.ItemText asChild>
          <span className="flex min-w-0 items-center gap-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted">
            {option.icon}
            <span className="truncate">{option.label}</span>
          </span>
        </RSelect.ItemText>
        {option.description !== undefined && option.description !== null && (
          <span className="text-sm text-subtle group-data-[highlighted]/option:text-muted">{option.description}</span>
        )}
      </span>
      {option.meta !== undefined && option.meta !== null && (
        <span className="shrink-0 text-sm text-subtle tabular-nums group-data-[highlighted]/option:text-muted">{option.meta}</span>
      )}
      <RSelect.ItemIndicator className="absolute right-2 inline-flex items-center text-accent-text">
        <Check aria-hidden className="size-3.5" strokeWidth={2.5} />
      </RSelect.ItemIndicator>
    </RSelect.Item>
  )
}

export function Select<T extends string = string>({
  options,
  value,
  onValueChange,
  onReselect,
  placeholder,
  size = 'md',
  disabled,
  prefix,
  className,
  contentClassName,
  align = 'start',
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...data
}: SelectProps<T>) {
  const field = useFieldControl()
  const text = useUiText()
  const isInvalid = field?.invalid ?? false
  const isDisabled = disabled ?? field?.disabled ?? false
  const againFor = (option: SelectOption<T>): (() => void) | undefined =>
    onReselect !== undefined && option.value === value && option.disabled !== true ? () => onReselect(option.value) : undefined
  return (
    // undefined would make the select uncontrolled
    <RSelect.Root value={value ?? ''} onValueChange={onValueChange as (value: string) => void} disabled={isDisabled}>
      <RSelect.Trigger
        ref={ref}
        id={field?.id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-invalid={isInvalid || undefined}
        aria-describedby={field?.describedBy}
        {...data}
        data-invalid={isInvalid || undefined}
        className={cn(
          controlFrame({ size, focus: 'visible' }),
          'cursor-default gap-2 pr-2 pl-2.5 text-left outline-none select-none',
          // aria-expanded, because a wrapping <Tooltip> overwrites data-state
          'aria-expanded:border-accent aria-expanded:ring-2 aria-expanded:ring-accent/35 aria-expanded:hover:border-accent',
          'disabled:pointer-events-none disabled:opacity-50 data-[placeholder]:text-subtle',
          className
        )}
      >
        {prefix !== undefined && prefix !== null && (
          <span className="flex shrink-0 items-center text-sm text-subtle [&_svg]:size-4">{prefix}</span>
        )}
        <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted [&>span]:flex [&>span]:min-w-0 [&>span]:items-center [&>span]:gap-2">
          <RSelect.Value placeholder={placeholder === undefined ? text('selectPlaceholder') : placeholder} />
        </span>
        <RSelect.Icon className="shrink-0 text-subtle transition-transform duration-150 group-aria-expanded/control:rotate-180">
          <ChevronDown aria-hidden className="size-3.5" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          align={align}
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            'z-50 max-h-[min(var(--radix-select-content-available-height),360px)] min-w-[var(--radix-select-trigger-width)] overflow-hidden',
            'rounded-md border border-line-strong bg-elevated shadow-popover outline-none',
            'origin-[var(--radix-select-content-transform-origin)] data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out',
            contentClassName
          )}
        >
          <RSelect.ScrollUpButton className="flex h-5 items-center justify-center text-subtle">
            <ChevronUp aria-hidden className="size-3.5" />
          </RSelect.ScrollUpButton>
          <RSelect.Viewport className="p-1">
            {options.map((item, i) =>
              isGroup(item) ? (
                <RSelect.Group key={`g${i}`} className={cn(i > 0 && 'mt-1 border-t border-line pt-1')}>
                  <RSelect.Label className="px-2 pt-1 pb-0.5 text-xs text-subtle">{item.group}</RSelect.Label>
                  {item.options.map((o) => (
                    <Item key={o.value} option={o} chosenAgain={againFor(o)} />
                  ))}
                </RSelect.Group>
              ) : (
                <Item key={item.value} option={item} chosenAgain={againFor(item)} />
              )
            )}
          </RSelect.Viewport>
          <RSelect.ScrollDownButton className="flex h-5 items-center justify-center text-subtle">
            <ChevronDown aria-hidden className="size-3.5" />
          </RSelect.ScrollDownButton>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  )
}
