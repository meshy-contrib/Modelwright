import type { ComponentProps } from 'react'
import { Dialog as RDialog } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '../lib/cn'
import { useFocusReturn } from './focusReturn'
import { useUiText } from './text'

export const overlayClass =
  'fixed inset-0 z-50 bg-scrim backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out'

export const overlayCloseClass =
  'absolute top-3 right-3 inline-flex size-7 cursor-default items-center justify-center rounded-sm text-subtle transition-colors duration-150 hover:bg-hover hover:text-fg'

export type DialogProps = ComponentProps<typeof RDialog.Root>
export function Dialog(props: DialogProps) {
  return <RDialog.Root {...props} />
}

export type DialogCloseProps = ComponentProps<typeof RDialog.Close>
export function DialogClose(props: DialogCloseProps) {
  return <RDialog.Close {...props} />
}

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl'

const WIDTH: Record<DialogSize, string> = {
  sm: 'max-w-[400px]',
  md: 'max-w-[520px]',
  lg: 'max-w-[720px]',
  xl: 'max-w-[960px]'
}

export interface DialogContentProps extends ComponentProps<typeof RDialog.Content> {
  size?: DialogSize
  hideClose?: boolean
  closeLabel?: string
}

export function DialogContent({ size = 'md', hideClose = false, closeLabel, className, children, onOpenAutoFocus, onCloseAutoFocus, ...props }: DialogContentProps) {
  const text = useUiText()
  const focus = useFocusReturn(onOpenAutoFocus, onCloseAutoFocus)
  return (
    <RDialog.Portal>
      <RDialog.Overlay className={overlayClass} />
      <RDialog.Content
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-64px)] w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col',
          'rounded-lg border border-line-strong bg-panel text-fg shadow-overlay outline-none',
          'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
          WIDTH[size],
          className
        )}
        {...focus}
        {...props}
      >
        {children}
        {!hideClose && (
          <RDialog.Close aria-label={closeLabel ?? text('close')} className={overlayCloseClass}>
            <X aria-hidden className="size-4" />
          </RDialog.Close>
        )}
      </RDialog.Content>
    </RDialog.Portal>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex shrink-0 flex-col gap-1 px-5 pt-4.5 pr-12 pb-3', className)} {...props} />
}

export type DialogTitleProps = ComponentProps<typeof RDialog.Title>
export function DialogTitle({ className, ...props }: DialogTitleProps) {
  return <RDialog.Title className={cn('text-lg leading-6 font-semibold text-fg', className)} {...props} />
}

export type DialogDescriptionProps = ComponentProps<typeof RDialog.Description>
export function DialogDescription({ className, ...props }: DialogDescriptionProps) {
  return <RDialog.Description className={cn('text-base text-muted', className)} {...props} />
}

export function DialogBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-2', className)} {...props} />
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex shrink-0 items-center justify-end gap-2 px-5 pt-3 pb-4.5', className)} {...props} />
}
