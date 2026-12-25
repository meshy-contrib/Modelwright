import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/cn'
import { controlAdornment, controlFrame, controlInput, focusFrameField } from './control'
import type { ControlSize } from './control'
import { useFieldControl } from './Field'

export interface InputProps extends Omit<ComponentProps<'input'>, 'size' | 'prefix'> {
  size?: ControlSize
  prefix?: ReactNode
  suffix?: ReactNode
  invalid?: boolean
  inputClassName?: string
}

/** `ref` and native props go to the `<input>`, `className` to the frame. */
export function Input({
  size = 'md',
  prefix,
  suffix,
  invalid,
  disabled,
  className,
  inputClassName,
  id,
  type = 'text',
  'aria-describedby': describedBy,
  ...props
}: InputProps) {
  const field = useFieldControl({ id })
  const isInvalid = invalid ?? field?.invalid ?? false
  const isDisabled = disabled ?? field?.disabled ?? false
  return (
    <div
      data-invalid={isInvalid || undefined}
      data-disabled={isDisabled || undefined}
      onMouseDown={focusFrameField}
      className={cn(controlFrame({ size }), className)}
    >
      {prefix !== undefined && prefix !== null && <span className={cn(controlAdornment, 'pl-2.5')}>{prefix}</span>}
      <input
        id={field ? field.id : id}
        type={type}
        disabled={isDisabled}
        aria-invalid={isInvalid || undefined}
        aria-describedby={describedBy ?? field?.describedBy}
        spellCheck={false}
        autoComplete="off"
        className={cn(controlInput, prefix !== undefined && prefix !== null && 'pl-2', suffix !== undefined && suffix !== null && 'pr-2', inputClassName)}
        {...props}
      />
      {suffix !== undefined && suffix !== null && <span className={cn(controlAdornment, 'pr-2.5 text-sm')}>{suffix}</span>}
    </div>
  )
}
