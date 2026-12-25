import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useState } from 'react'
import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { cn } from '../lib/cn'
import { useUiText } from './text'
import { Tooltip } from './Tooltip'

export interface FieldControl {
  /** The first labelable control gets the generated id, the others `undefined` or their own. */
  id: string | undefined
  labelId: string
  describedBy: string | undefined
  invalid: boolean
  disabled: boolean
}

export interface FieldControlOptions {
  id?: string
  /** Can a `<label for>` name it? False for radio groups and sliders. */
  labelable?: boolean
}

interface Registration {
  token: string
  id: string | undefined
  labelable: boolean
}

interface FieldContextValue {
  id: string
  labelId: string
  describedBy: string | undefined
  invalid: boolean
  disabled: boolean
  primary: string | null
  register: (entry: Registration) => () => void
}

const FieldContext = createContext<FieldContextValue | null>(null)

/** Registers the control with the enclosing `Field`; null outside one. */
export function useFieldControl(options: FieldControlOptions = {}): FieldControl | null {
  const ctx = useContext(FieldContext)
  const token = useId()
  const register = ctx?.register
  const ownId = options.id
  const labelable = options.labelable ?? true
  useLayoutEffect(() => register?.({ token, id: ownId, labelable }), [register, token, ownId, labelable])
  if (!ctx) return null
  return {
    id: ownId ?? (labelable && ctx.primary === token ? ctx.id : undefined),
    labelId: ctx.labelId,
    describedBy: ctx.describedBy,
    invalid: ctx.invalid,
    disabled: ctx.disabled
  }
}

export type FieldLayout = 'vertical' | 'horizontal' | 'inline'

export interface FieldProps extends Omit<ComponentProps<'div'>, 'title'> {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  disabled?: boolean
  auto?: boolean
  autoLabel?: ReactNode
  autoHint?: ReactNode
  extra?: ReactNode
  /** `vertical` = label above, `horizontal` = label column on the left, `inline` = compact control on the right. */
  layout?: FieldLayout
  labelWidth?: number | string
}

function AutoMarker({ label, hint }: { label: ReactNode; hint: ReactNode }) {
  return (
    <Tooltip content={hint}>
      <span className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-xs bg-cyan/12 px-1 text-2xs leading-none text-cyan">
        <Sparkles className="size-2.5" aria-hidden />
        {label}
      </span>
    </Tooltip>
  )
}

/** With several controls (X / Y / Z, min / max) each one needs its own `aria-label`. */
export function Field({
  label,
  hint,
  error,
  disabled = false,
  auto = false,
  autoLabel: givenAutoLabel,
  autoHint: givenAutoHint,
  extra,
  layout = 'vertical',
  labelWidth = 96,
  className,
  children,
  ...props
}: FieldProps) {
  const text = useUiText()
  const autoLabel = givenAutoLabel === undefined ? text('auto') : givenAutoLabel
  const autoHint = givenAutoHint === undefined ? text('autoHint') : givenAutoHint
  const uid = useId()
  const id = `${uid}-control`
  const labelId = `${uid}-label`
  const messageId = `${uid}-message`
  const autoId = `${uid}-auto`
  const invalid = Boolean(error)
  const message = invalid ? error : hint
  const hasMessage = message !== undefined && message !== null && message !== false && message !== ''
  const hasLabel = label !== undefined && label !== null
  const hasAutoHint = auto && autoHint !== undefined && autoHint !== null && autoHint !== false && autoHint !== ''

  const [controls, setControls] = useState<readonly Registration[]>([])
  const register = useCallback((entry: Registration) => {
    setControls((list) => [...list.filter((c) => c.token !== entry.token), entry])
    return () => setControls((list) => list.filter((c) => c.token !== entry.token))
  }, [])

  const primary = controls.find((c) => c.labelable) ?? null
  const primaryToken = primary?.token ?? null
  const grouped = controls.length > 1
  const labelFor = primary ? (primary.id ?? id) : undefined
  const describedBy = [hasMessage ? messageId : null, hasAutoHint ? autoId : null].filter((x) => x !== null).join(' ') || undefined

  const context = useMemo<FieldContextValue>(
    () => ({ id, labelId, describedBy, invalid, disabled, primary: primaryToken, register }),
    [id, labelId, describedBy, invalid, disabled, primaryToken, register]
  )

  const labelNode = hasLabel ? (
    <label
      id={labelId}
      htmlFor={labelFor}
      className={cn('min-w-0 truncate text-sm text-muted', layout === 'inline' && 'text-base text-fg', disabled && 'opacity-50')}
    >
      {label}
    </label>
  ) : null

  const messageNode = hasMessage ? (
    <p id={messageId} role={invalid ? 'alert' : undefined} className={cn('text-sm', invalid ? 'text-danger' : 'text-subtle')}>
      {message}
    </p>
  ) : null

  // the tooltip is pointer-only, so its text is in the description as well
  const marker = auto ? (
    <>
      <AutoMarker label={autoLabel} hint={autoHint} />
      {hasAutoHint && (
        <span id={autoId} className="sr-only">
          {autoHint}
        </span>
      )}
    </>
  ) : null

  let body: ReactNode
  if (layout === 'horizontal') {
    const width: CSSProperties = { width: labelWidth }
    body = (
      <div className="flex items-start gap-3">
        <div className="flex min-h-8 shrink-0 items-center gap-1.5" style={width}>
          {labelNode}
          {marker}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-h-8 items-center gap-2">
            <div className="min-w-0 flex-1">{children}</div>
            {extra}
          </div>
          {messageNode}
        </div>
      </div>
    )
  } else if (layout === 'inline') {
    body = (
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            {labelNode}
            {marker}
          </div>
          {messageNode}
        </div>
        {extra}
        <div className="flex shrink-0 items-center">{children}</div>
      </div>
    )
  } else {
    body = (
      <div className="flex flex-col gap-1.5">
        {(labelNode || marker || extra) && (
          <div className="flex min-h-[18px] items-center gap-1.5">
            {labelNode}
            {marker}
            {extra && <div className="ml-auto flex items-center gap-1.5 text-sm text-subtle">{extra}</div>}
          </div>
        )}
        {children}
        {messageNode}
      </div>
    )
  }

  return (
    <div
      role={grouped ? 'group' : undefined}
      aria-labelledby={grouped && hasLabel ? labelId : undefined}
      className={cn('min-w-0', className)}
      {...props}
    >
      <FieldContext value={context}>{body}</FieldContext>
    </div>
  )
}
