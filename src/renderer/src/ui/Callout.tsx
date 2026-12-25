import type { ComponentProps, ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { useUiText } from './text'

export type CalloutTone = 'info' | 'success' | 'warning' | 'danger'

export interface CalloutProps extends Omit<ComponentProps<'div'>, 'title'> {
  tone?: CalloutTone
  title?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  dismissLabel?: string
  compact?: boolean
}

const TONE: Record<CalloutTone, { frame: string; icon: string }> = {
  info: { frame: 'border-info/30 bg-info/8', icon: 'text-info' },
  success: { frame: 'border-success/30 bg-success/8', icon: 'text-success' },
  warning: { frame: 'border-warning/30 bg-warning/8', icon: 'text-warning' },
  danger: { frame: 'border-danger/35 bg-danger/8', icon: 'text-danger' }
}

const ICON: Record<CalloutTone, ReactNode> = {
  info: <Info aria-hidden />,
  success: <CircleCheck aria-hidden />,
  warning: <TriangleAlert aria-hidden />,
  danger: <CircleAlert aria-hidden />
}

export function Callout({
  tone = 'info',
  title,
  icon,
  action,
  onDismiss,
  dismissLabel,
  compact = false,
  className,
  children,
  role,
  ...props
}: CalloutProps) {
  const text = useUiText()
  const glyph = icon === undefined ? ICON[tone] : icon
  const hasTitle = title !== undefined && title !== null
  const hasBody = children !== undefined && children !== null && children !== false
  return (
    <div
      role={role ?? (tone === 'danger' ? 'alert' : 'note')}
      className={cn('flex min-w-0 items-start rounded-md border text-base', compact ? 'gap-2 px-2.5 py-2' : 'gap-2.5 px-3 py-2.5', TONE[tone].frame, className)}
      {...props}
    >
      {glyph !== null && <span className={cn('flex h-5 shrink-0 items-center [&_svg]:size-4', TONE[tone].icon)}>{glyph}</span>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {hasTitle && <p className="font-semibold text-fg">{title}</p>}
        {hasBody && <div className={cn(hasTitle ? 'text-sm text-muted' : 'text-fg')}>{children}</div>}
      </div>
      {action !== undefined && action !== null && <div className="flex shrink-0 items-center gap-1 self-center">{action}</div>}
      {onDismiss && (
        <button
          type="button"
          aria-label={dismissLabel ?? text('dismiss')}
          onClick={onDismiss}
          className="-mr-1 flex size-5 shrink-0 cursor-default items-center justify-center rounded-xs text-subtle transition-colors duration-150 hover:bg-hover hover:text-fg"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  )
}
