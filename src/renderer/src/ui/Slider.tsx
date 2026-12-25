import type { ReactNode, Ref } from 'react'
import { Slider as RSlider } from 'radix-ui'
import { cn } from '../lib/cn'
import { useFieldControl } from './Field'

export interface SliderMark {
  value: number
  label?: ReactNode
}

export interface SliderProps {
  value: number
  onValueChange: (value: number) => void
  onValueCommit?: (value: number) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  showValue?: boolean
  formatValue?: (value: number) => ReactNode
  unit?: ReactNode
  marks?: readonly SliderMark[]
  valueWidth?: number | string
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
  ref?: Ref<HTMLSpanElement>
}

export function Slider({
  value,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  showValue = true,
  formatValue,
  unit,
  marks,
  valueWidth = 44,
  className,
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: SliderProps) {
  const field = useFieldControl({ labelable: false })
  const isDisabled = disabled ?? field?.disabled ?? false
  const hasMarkLabels = marks?.some((m) => m.label !== undefined && m.label !== null) ?? false
  const span = max - min || 1
  const readout = formatValue ? formatValue(value) : value
  // announce the readout ("2048", "60%") instead of the raw number
  const hasText = typeof readout === 'string' || typeof readout === 'number'
  const valueText = hasText && (formatValue !== undefined || typeof unit === 'string') ? `${readout}${typeof unit === 'string' ? unit : ''}` : undefined

  return (
    <div data-disabled={isDisabled || undefined} className={cn('flex w-full min-w-0 items-start gap-3 data-[disabled=true]:opacity-50', className)}>
      <div className="relative min-w-0 flex-1">
        <RSlider.Root
          ref={ref}
          value={[value]}
          min={min}
          max={max}
          step={step}
          disabled={isDisabled}
          onValueChange={(v) => {
            const next = v[0]
            if (next !== undefined) onValueChange(next)
          }}
          onValueCommit={(v) => {
            const next = v[0]
            if (next !== undefined) onValueCommit?.(next)
          }}
          className="group/slider relative flex h-5 w-full touch-none items-center select-none"
        >
          <RSlider.Track className="relative h-1 grow rounded-full bg-active">
            <RSlider.Range className="absolute h-full rounded-full bg-accent" />
          </RSlider.Track>
          {marks && marks.length > 0 && (
            <span aria-hidden className="pointer-events-none absolute inset-x-[7px] top-1/2 h-0">
              {marks.map((m) => (
                <span
                  key={m.value}
                  style={{ left: `${((m.value - min) / span) * 100}%` }}
                  className={cn(
                    'absolute top-[5px] h-1 w-px -translate-x-1/2 rounded-full',
                    m.value <= value ? 'bg-accent/70' : 'bg-line-strong'
                  )}
                />
              ))}
            </span>
          )}
          <RSlider.Thumb
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy ?? (ariaLabel ? undefined : field?.labelId)}
            aria-describedby={field?.describedBy}
            aria-valuetext={valueText}
            className={cn(
              'block size-3.5 rounded-full border-2 border-accent bg-fg shadow-control outline-none',
              'transition-[box-shadow,scale] duration-150 ease-out hover:ring-4 hover:ring-accent/20',
              'focus-visible:ring-4 focus-visible:ring-accent/35 data-[disabled]:border-subtle'
            )}
          />
        </RSlider.Root>
        {hasMarkLabels && marks && (
          <div aria-hidden className="relative mx-[7px] mt-1 h-4">
            {marks.map((m) => (
              <span
                key={m.value}
                // end labels align with the ends of the track, which runs 7px past the first / last tick
                style={m.value <= min ? { left: -7 } : m.value >= max ? { right: -7 } : { left: `${((m.value - min) / span) * 100}%` }}
                className={cn(
                  'absolute top-0 text-xs whitespace-nowrap tabular-nums',
                  m.value > min && m.value < max && '-translate-x-1/2',
                  m.value === value ? 'text-fg' : 'text-subtle'
                )}
              >
                {m.label}
              </span>
            ))}
          </div>
        )}
      </div>
      {showValue && (
        <output
          style={{ width: valueWidth }}
          className="flex h-5 shrink-0 items-center justify-end text-sm text-fg tabular-nums"
        >
          {readout}
          {unit !== undefined && unit !== null && <span className="pl-px text-muted">{unit}</span>}
        </output>
      )}
    </div>
  )
}
