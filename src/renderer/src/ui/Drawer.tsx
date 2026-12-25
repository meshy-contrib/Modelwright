import type { ComponentProps, CSSProperties } from 'react'
import { Dialog as RDialog } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '../lib/cn'
import { overlayClass, overlayCloseClass } from './Dialog'
import { useUiText } from './text'

export type DrawerProps = ComponentProps<typeof RDialog.Root>
/** Side panel that stays open: `<Drawer modal={false}>` + `<DrawerContent overlay={false} persistent>`. */
export function Drawer(props: DrawerProps) {
  return <RDialog.Root {...props} />
}

export type DrawerSize = 'sm' | 'md' | 'lg'

const WIDTH: Record<DrawerSize, string> = { sm: 'w-[340px]', md: 'w-[440px]', lg: 'w-[600px]' }

export interface DrawerContentProps extends ComponentProps<typeof RDialog.Content> {
  size?: DrawerSize
  overlay?: boolean
  persistent?: boolean
  closeLabel?: string
}

export function DrawerContent({
  size = 'md',
  overlay = true,
  persistent = false,
  closeLabel,
  className,
  style,
  children,
  onInteractOutside,
  ...props
}: DrawerContentProps) {
  const text = useUiText()
  const from = { '--drawer-from': '100%', ...style } as CSSProperties
  return (
    <RDialog.Portal>
      {overlay && <RDialog.Overlay className={overlayClass} />}
      <RDialog.Content
        style={from}
        onInteractOutside={(e) => {
          onInteractOutside?.(e)
          if (persistent) e.preventDefault()
        }}
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex max-w-[calc(100vw-48px)] flex-col border-l border-line-strong bg-panel text-fg shadow-overlay outline-none',
          'data-[state=open]:animate-drawer-in data-[state=closed]:animate-drawer-out',
          WIDTH[size],
          className
        )}
        {...props}
      >
        {children}
        <RDialog.Close aria-label={closeLabel ?? text('close')} className={overlayCloseClass}>
          <X aria-hidden className="size-4" />
        </RDialog.Close>
      </RDialog.Content>
    </RDialog.Portal>
  )
}

export function DrawerHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex shrink-0 flex-col gap-0.5 border-b border-line px-4 pt-3.5 pr-12 pb-3', className)} {...props} />
}

export type DrawerTitleProps = ComponentProps<typeof RDialog.Title>
export function DrawerTitle({ className, ...props }: DrawerTitleProps) {
  return <RDialog.Title className={cn('text-md leading-5 font-semibold text-fg', className)} {...props} />
}

export type DrawerDescriptionProps = ComponentProps<typeof RDialog.Description>
export function DrawerDescription({ className, ...props }: DrawerDescriptionProps) {
  return <RDialog.Description className={cn('text-sm text-muted', className)} {...props} />
}

export function DrawerBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto p-4', className)} {...props} />
}
