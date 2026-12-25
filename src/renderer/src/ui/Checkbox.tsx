import { useId } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Checkbox as RCheckbox } from 'radix-ui'
import { Check, Minus } from 'lucide-react'
import { cn } from '../lib/cn'
import { useFieldControl } from './Field'

export interface CheckboxProps extends Omit<ComponentProps<typeof RCheckbox.Root>, 'children'> {
  label?: ReactNode
  description?: ReactNode
  wrapperClassName?: string
}

export function Checkbox({ label, description, className, wrapperClassName, id, disabled, ...props }: CheckboxProps) {
  const uid = useId()
  const hasLabel = label !== undefined && label !== null
  const field = useFieldControl({ id: id ?? (hasLabel ? uid : undefined) })
  const controlId = field ? field.id : (id ?? (hasLabel ? uid : undefined))
  const isDisabled = disabled ?? field?.disabled ?? false

  const box = (
    <RCheckbox.Root
      id={controlId}
      disabled={isDisabled}
      aria-describedby={hasLabel ? undefined : field?.describedBy}
      className={cn(
        'group/checkbox inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-xs border border-line-strong bg-raised text-accent-fg',
        'transition-[background-color,border-color] duration-150 ease-out hover:border-subtle',
        'aria-checked:border-accent aria-checked:bg-accent aria-[checked=mixed]:border-accent aria-[checked=mixed]:bg-accent',
        // with a label the wrapper dims the box
        'disabled:pointer-events-none',
        !hasLabel && 'disabled:opacity-50',
        className
      )}
      {...props}
    >
      <RCheckbox.Indicator className="flex items-center justify-center">
        <Check aria-hidden className="hidden size-3 group-aria-checked/checkbox:block" strokeWidth={3} />
        <Minus aria-hidden className="hidden size-3 group-aria-[checked=mixed]/checkbox:block" strokeWidth={3} />
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  )
  if (!hasLabel) return box

  return (
    <div className={cn('flex items-start gap-2', isDisabled && 'opacity-50', wrapperClassName)}>
      <span className="flex h-5 items-center">{box}</span>
      <label htmlFor={controlId} className="flex min-w-0 cursor-default flex-col select-none">
        <span className="text-base text-fg">{label}</span>
        {description !== undefined && description !== null && <span className="text-sm text-subtle">{description}</span>}
      </label>
    </div>
  )
}
