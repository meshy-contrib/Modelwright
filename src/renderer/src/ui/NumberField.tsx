import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../lib/cn'
import { controlAdornment, controlFrame, controlInput, focusFrameField } from './control'
import type { ControlSize } from './control'
import { useFieldControl } from './Field'
import { useUiText } from './text'

export interface NumberFieldProps
  extends Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'size' | 'type' | 'min' | 'max' | 'step' | 'prefix'> {
  value: number | null
  onValueChange: (value: number | null) => void
  min?: number
  max?: number
  /** False: a typed number outside [min, max] is not committed. True (default): it moves to the nearest bound. */
  clamp?: boolean
  /** Gets a typed number outside [min, max], once per key press; with `clamp` the nearest bound was committed. */
  onOutOfRange?: (typed: number) => void
  step?: number
  precision?: number
  unit?: ReactNode
  prefix?: ReactNode
  size?: ControlSize
  invalid?: boolean
  hideStepper?: boolean
  allowEmpty?: boolean
  commitWhileTyping?: boolean
  format?: (value: number) => string
  inputClassName?: string
}

const decimalsOf = (n: number): number => {
  const s = String(n)
  const i = s.indexOf('.')
  return i < 0 ? 0 : s.length - i - 1
}

const parse = (text: string): number | null => {
  const cleaned = text.replace(/[,\s，]/g, '').replace(/。/g, '.')
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/**
 * Keys: ↑ / ↓ one step (Shift ×10), PageUp / PageDown ten steps, Enter commits, Esc reverts.
 * Home / End stay caret keys. Focusing the field selects its content.
 */
export function NumberField({
  value,
  onValueChange,
  min,
  max,
  clamp = true,
  onOutOfRange,
  step = 1,
  precision,
  unit,
  prefix,
  size = 'md',
  invalid,
  hideStepper = false,
  allowEmpty = false,
  commitWhileTyping = false,
  format,
  disabled,
  readOnly,
  className,
  inputClassName,
  id,
  onBlur,
  onFocus,
  onKeyDown,
  onMouseDown,
  onMouseUp,
  'aria-describedby': describedBy,
  ...props
}: NumberFieldProps) {
  const field = useFieldControl({ id })
  const text = useUiText()
  const [draft, setDraft] = useState<string | null>(null)
  const digits = precision ?? decimalsOf(step)
  const isInvalid = invalid ?? field?.invalid ?? false
  const isDisabled = disabled ?? field?.disabled ?? false
  const locked = isDisabled || readOnly === true

  const live = useRef({ current: value, draft })
  live.current = { current: value, draft }
  const repeat = useRef<{ delay?: ReturnType<typeof setTimeout>; tick?: ReturnType<typeof setInterval> }>({})
  const selectOnRelease = useRef(false)

  const normalise = (n: number): number => {
    let v = n
    if (min !== undefined && v < min) v = min
    if (max !== undefined && v > max) v = max
    return Number(v.toFixed(digits))
  }

  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(typingTimer.current), [])
  const handOnTyped = (): void => {
    const typed = live.current.draft === null ? null : parse(live.current.draft)
    if (typed === null || (min !== undefined && typed < min) || (max !== undefined && typed > max)) return
    const v = Number(typed.toFixed(digits))
    if (v === live.current.current) return
    live.current = { current: v, draft: live.current.draft }
    onValueChange(v)
  }

  const commit = (next: number | null): void => {
    const v = next === null ? null : normalise(next)
    setDraft(null)
    if (v === live.current.current) return
    live.current = { current: v, draft: null }
    onValueChange(v)
  }

  /** Reports a draft outside [min, max]. True = refused (`clamp` off). `again` = the same press, still held. */
  const refusesDraft = (again = false): boolean => {
    const typed = live.current.draft === null ? null : parse(live.current.draft)
    if (typed === null || !((min !== undefined && typed < min) || (max !== undefined && typed > max))) return false
    if (!again) onOutOfRange?.(typed)
    return !clamp
  }

  /** `leaving` = the field loses focus and drops a refused text; after Enter it stays. */
  const commitDraft = (leaving: boolean): void => {
    const typed = live.current.draft
    if (typed === null) return
    const n = parse(typed)
    if (n === null) {
      if (allowEmpty && typed.trim() === '') commit(null)
      else setDraft(null)
      return
    }
    if (refusesDraft()) {
      if (leaving) setDraft(null)
      return
    }
    commit(n)
  }

  const base = (): number => {
    const fromDraft = live.current.draft === null ? null : parse(live.current.draft)
    return fromDraft ?? live.current.current ?? min ?? 0
  }

  const nudge = (direction: 1 | -1, factor = 1, again = false): boolean => {
    if (refusesDraft(again)) return false
    commit(base() + direction * step * factor)
    return true
  }

  const stopRepeat = (): void => {
    clearTimeout(repeat.current.delay)
    clearInterval(repeat.current.tick)
    repeat.current = {}
  }
  useEffect(() => stopRepeat, [])

  const startRepeat = (e: ReactPointerEvent<HTMLButtonElement>, direction: 1 | -1): void => {
    if (e.button !== 0 || locked) return
    e.preventDefault()
    stopRepeat()
    if (!nudge(direction)) return
    repeat.current.delay = setTimeout(() => {
      repeat.current.tick = setInterval(() => nudge(direction, 1, true), 60)
    }, 380)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    onKeyDown?.(e)
    if (e.defaultPrevented || locked) return
    const factor = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      nudge(1, factor, e.repeat)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      nudge(-1, factor, e.repeat)
    } else if (e.key === 'PageUp') {
      e.preventDefault()
      nudge(1, 10, e.repeat)
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      nudge(-1, 10, e.repeat)
    } else if (e.key === 'Enter') {
      commitDraft(false)
    } else if (e.key === 'Escape' && live.current.draft !== null) {
      e.preventDefault()
      setDraft(null)
    }
  }

  const formatted = value === null ? '' : format ? format(value) : value.toFixed(digits)
  const shown = draft ?? formatted
  const valueText = value !== null && (format !== undefined || typeof unit === 'string') ? `${formatted}${typeof unit === 'string' ? ` ${unit}` : ''}` : undefined
  const hasPrefix = prefix !== undefined && prefix !== null
  const stepHeight = size === 'sm' ? 'h-[13px]' : size === 'lg' ? 'h-[18px]' : 'h-[15px]'

  return (
    <div
      data-invalid={isInvalid || undefined}
      data-disabled={isDisabled || undefined}
      onMouseDown={focusFrameField}
      className={cn(controlFrame({ size }), className)}
    >
      {hasPrefix && <span className={cn(controlAdornment, 'h-full pl-2.5 text-sm')}>{prefix}</span>}
      <input
        id={field ? field.id : id}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        autoComplete="off"
        spellCheck={false}
        value={shown}
        disabled={isDisabled}
        readOnly={readOnly}
        aria-valuenow={value ?? undefined}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={valueText}
        aria-invalid={isInvalid || undefined}
        aria-describedby={describedBy ?? field?.describedBy}
        onChange={(e) => {
          setDraft(e.target.value)
          if (!commitWhileTyping) return
          live.current = { current: live.current.current, draft: e.target.value }
          clearTimeout(typingTimer.current)
          typingTimer.current = setTimeout(handOnTyped, 300)
        }}
        onFocus={(e) => {
          e.currentTarget.select()
          onFocus?.(e)
        }}
        onBlur={(e) => {
          selectOnRelease.current = false
          commitDraft(true)
          onBlur?.(e)
        }}
        onMouseDown={(e) => {
          selectOnRelease.current = e.button === 0 && document.activeElement !== e.currentTarget
          onMouseDown?.(e)
        }}
        onMouseUp={(e) => {
          const el = e.currentTarget
          if (selectOnRelease.current && el.selectionStart === el.selectionEnd) el.select()
          selectOnRelease.current = false
          onMouseUp?.(e)
        }}
        onKeyDown={handleKeyDown}
        className={cn(controlInput, 'tabular-nums', hasPrefix && 'pl-2', (unit || !hideStepper) && 'pr-1.5', inputClassName)}
        {...props}
      />
      {unit !== undefined && unit !== null && <span className={cn(controlAdornment, 'pr-2 text-sm')}>{unit}</span>}
      {!hideStepper && (
        <span className="flex h-full shrink-0 flex-col justify-center border-l border-line pr-px pl-px">
          <button
            type="button"
            tabIndex={-1}
            aria-label={text('increase')}
            disabled={locked || (max !== undefined && value !== null && value >= max)}
            onPointerDown={(e) => startRepeat(e, 1)}
            onPointerUp={stopRepeat}
            onPointerLeave={stopRepeat}
            onPointerCancel={stopRepeat}
            className={cn(
              'flex w-4.5 items-center justify-center rounded-[3px] text-subtle transition-colors hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-35',
              stepHeight
            )}
          >
            <ChevronUp aria-hidden className="size-3" strokeWidth={2.25} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={text('decrease')}
            disabled={locked || (min !== undefined && value !== null && value <= min)}
            onPointerDown={(e) => startRepeat(e, -1)}
            onPointerUp={stopRepeat}
            onPointerLeave={stopRepeat}
            onPointerCancel={stopRepeat}
            className={cn(
              'flex w-4.5 items-center justify-center rounded-[3px] text-subtle transition-colors hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-35',
              stepHeight
            )}
          >
            <ChevronDown aria-hidden className="size-3" strokeWidth={2.25} />
          </button>
        </span>
      )}
    </div>
  )
}
