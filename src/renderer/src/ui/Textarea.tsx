import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { cn } from '../lib/cn'
import { focusFrameField } from './control'
import { useFieldControl } from './Field'
import { useUiText } from './text'

const LINE_HEIGHT = 20

export interface TextareaProps extends Omit<ComponentProps<'textarea'>, 'rows' | 'value' | 'defaultValue'> {
  value: string
  minRows?: number
  maxRows?: number
  /** Soft character limit: beyond it the counter turns red and the field is invalid. */
  limit?: number
  showCount?: boolean
  footer?: ReactNode
  overLimitText?: string
}

export function Textarea({
  minRows = 3,
  maxRows = 10,
  limit,
  showCount,
  footer,
  overLimitText,
  disabled,
  className,
  id,
  value,
  maxLength,
  style,
  'aria-describedby': describedBy,
  ...props
}: TextareaProps) {
  const field = useFieldControl({ id })
  const text = useUiText()
  const length = value.length
  const cap = limit ?? maxLength
  const over = limit !== undefined && length > limit
  const isInvalid = field?.invalid === true || over
  const isDisabled = disabled ?? field?.disabled ?? false
  const counter = showCount ?? cap !== undefined
  const hasFooter = counter || (footer !== undefined && footer !== null)

  // vertical padding on the wrapper keeps the scrolling box a whole number of lines tall
  const sizing: CSSProperties = {
    minHeight: minRows * LINE_HEIGHT,
    maxHeight: maxRows * LINE_HEIGHT,
    ...style
  }

  return (
    <div
      data-invalid={isInvalid || undefined}
      data-disabled={isDisabled || undefined}
      onMouseDown={focusFrameField}
      className={cn(
        'group/control relative flex w-full min-w-0 cursor-text flex-col rounded-sm border border-line-strong/80 bg-raised text-fg',
        'transition-[border-color,box-shadow] duration-150 ease-out hover:border-line-strong',
        'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/35 hover:focus-within:border-accent',
        'data-[invalid=true]:border-danger/70 data-[invalid=true]:hover:border-danger',
        'data-[invalid=true]:focus-within:border-danger data-[invalid=true]:focus-within:ring-danger/30',
        'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
        className
      )}
    >
      <div className="py-2">
        <textarea
          id={field ? field.id : id}
          value={value}
          maxLength={maxLength}
          disabled={isDisabled}
          aria-invalid={isInvalid || undefined}
          aria-describedby={describedBy ?? field?.describedBy}
          spellCheck={false}
          style={sizing}
          className="field-sizing-content block w-full resize-none bg-transparent px-2.5 text-base leading-5 outline-none placeholder:text-subtle"
          {...props}
        />
      </div>
      {hasFooter && (
        <div className="flex min-h-7 items-center gap-2 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1">{footer}</div>
          {counter && (
            <span className={cn('shrink-0 pr-1 text-xs tabular-nums', over ? 'font-semibold text-danger' : 'text-subtle')}>
              {length}
              {cap !== undefined && <span> / {cap}</span>}
            </span>
          )}
        </div>
      )}
      {/* screen readers hear the crossing of the limit, not every keystroke */}
      {limit !== undefined && (
        <span role="status" className="sr-only">
          {over ? (overLimitText ?? text('overLimit')) : ''}
        </span>
      )}
    </div>
  )
}
