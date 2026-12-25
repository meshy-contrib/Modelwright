import { useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { AlertDialog as RAlert } from 'radix-ui'
import { CircleQuestionMark, TriangleAlert } from 'lucide-react'
import { cn } from '../lib/cn'
import { Button } from './Button'
import { overlayClass } from './Dialog'
import { useFocusReturn } from './focusReturn'
import { useUiText } from './text'

export interface AlertDialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: ReactNode
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  confirmLabel?: ReactNode
  cancelLabel?: ReactNode
  tone?: 'default' | 'danger'
  icon?: ReactNode
  /** The button Enter presses. Use `confirm` for an answer that is easily taken back. */
  defaultFocus?: 'cancel' | 'confirm'
  /** With a promise: spinner while pending, closes when it resolves, stays open when it rejects. */
  onConfirm?: () => void | Promise<void>
  /** The focus returns to the opener. To put it elsewhere, call `event.preventDefault()` and focus that. */
  onCloseAutoFocus?: (event: Event) => void
  /** 360 / 420 / 520 px */
  size?: 'sm' | 'md' | 'lg'
  className?: string
  ref?: Ref<HTMLDivElement>
}

const WIDTH = { sm: 'max-w-[360px]', md: 'max-w-[420px]', lg: 'max-w-[520px]' } as const

export function AlertDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  icon,
  defaultFocus = 'cancel',
  onConfirm,
  onCloseAutoFocus,
  size = 'md',
  className,
  ref
}: AlertDialogProps) {
  const text = useUiText()
  const [inner, setInner] = useState(false)
  const [busy, setBusy] = useState(false)
  const confirmButton = useRef<HTMLButtonElement>(null)
  const isOpen = open ?? inner
  const focus = useFocusReturn((event) => {
    if (defaultFocus !== 'confirm' || confirmButton.current === null) return
    event.preventDefault()
    confirmButton.current.focus({ preventScroll: true })
  }, onCloseAutoFocus)

  const setOpen = (next: boolean): void => {
    if (busy) return
    if (open === undefined) setInner(next)
    onOpenChange?.(next)
  }

  const close = (): void => {
    if (open === undefined) setInner(false)
    onOpenChange?.(false)
  }

  const confirm = (): void => {
    const result = onConfirm?.()
    if (result instanceof Promise) {
      setBusy(true)
      result.then(
        () => {
          setBusy(false)
          close()
        },
        () => setBusy(false)
      )
    } else {
      close()
    }
  }

  const danger = tone === 'danger'
  const glyph = icon === undefined ? danger ? <TriangleAlert aria-hidden /> : <CircleQuestionMark aria-hidden /> : icon

  return (
    <RAlert.Root open={isOpen} onOpenChange={setOpen}>
      {trigger !== undefined && trigger !== null && <RAlert.Trigger asChild>{trigger}</RAlert.Trigger>}
      <RAlert.Portal>
        <RAlert.Overlay className={overlayClass} />
        <RAlert.Content
          ref={ref}
          aria-busy={busy || undefined}
          {...focus}
          className={cn(
            'fixed top-1/2 left-1/2 z-50 flex w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col',
            'rounded-lg border border-line-strong bg-panel text-fg shadow-overlay outline-none',
            'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
            WIDTH[size],
            className
          )}
        >
          <div className="flex gap-3.5 px-5 pt-5 pb-2">
            {glyph !== null && (
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-md [&_svg]:size-[18px]',
                  danger ? 'bg-danger/14 text-danger' : 'bg-accent/16 text-accent-text'
                )}
              >
                {glyph}
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
              <RAlert.Title className="text-md leading-5 font-semibold text-fg">{title}</RAlert.Title>
              {description !== undefined && description !== null && (
                <RAlert.Description className="text-base text-muted">{description}</RAlert.Description>
              )}
              {children !== undefined && children !== null && <div className="pt-2">{children}</div>}
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 px-5 pt-3 pb-4.5">
            {/* aria-disabled keeps the focus inside the dialog */}
            <RAlert.Cancel asChild>
              <Button variant="secondary" aria-disabled={busy || undefined}>
                {cancelLabel === undefined ? text('cancel') : cancelLabel}
              </Button>
            </RAlert.Cancel>
            <Button ref={confirmButton} variant={danger ? 'danger' : 'primary'} loading={busy} onClick={confirm}>
              {confirmLabel === undefined ? text('confirm') : confirmLabel}
            </Button>
          </div>
        </RAlert.Content>
      </RAlert.Portal>
    </RAlert.Root>
  )
}
