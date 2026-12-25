import { Toaster as Sonner, toast as sonnerToast } from 'sonner'
import type { ExternalToast, ToasterProps as SonnerProps } from 'sonner'
import { useEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { DismissableLayer } from 'radix-ui/internal'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { Spinner } from './Spinner'
import { useUiText } from './text'

export type ToasterProps = Omit<SonnerProps, 'theme' | 'richColors' | 'invert'>

// sonner reads these variables even for unstyled toasts (the close button)
const themeVars = {
  '--normal-bg': 'var(--color-elevated)',
  '--normal-bg-hover': 'var(--color-hover)',
  '--normal-border': 'var(--color-line-strong)',
  '--normal-border-hover': 'var(--color-line-strong)',
  '--normal-text': 'var(--color-muted)'
} as CSSProperties

/**
 * Marked as a branch of every dismissable layer, so pressing a toast does not close an open dialog or menu.
 * sonner holds a toast while the pointer is on it; one that slides in under a resting pointer still times out.
 */
export function Toaster({ position = 'top-center', offset = 16, swipeDirections, closeButton = true, containerAriaLabel, toastOptions, icons, style, className, ...props }: ToasterProps) {
  const text = useUiText()
  const host = useRef<HTMLDivElement>(null)
  const swipes: NonNullable<SonnerProps['swipeDirections']> = [position.startsWith('bottom') ? 'bottom' : 'top', 'left', 'right']

  useEffect(() => {
    const node = host.current
    if (node === null) return
    // last real move: browsers also report `mouseover` when something appears under a resting pointer
    let x = Number.NaN
    let y = Number.NaN
    let moving = false
    const track = (event: MouseEvent): void => {
      moving = event.clientX !== x || event.clientY !== y
      x = event.clientX
      y = event.clientY
    }
    const over = (event: MouseEvent): void => {
      if (event.clientX === x && event.clientY === y) event.stopPropagation()
    }
    const move = (event: MouseEvent): void => {
      if (!moving) event.stopPropagation()
    }
    // sonner returns the focus when it leaves a toast, so Tab could not go on. Here it returns when the last toast is gone.
    let before: HTMLElement | null = null
    const outside = (target: EventTarget | null): target is HTMLElement => target instanceof HTMLElement && !node.contains(target)
    const focusIn = (event: FocusEvent): void => {
      event.stopPropagation()
      if (outside(event.relatedTarget)) before = event.relatedTarget
    }
    const focusOut = (event: FocusEvent): void => {
      if (outside(event.relatedTarget)) before = null
    }
    const gone = new MutationObserver(() => {
      if (node.querySelector('[data-sonner-toast]') !== null) return
      if (document.activeElement === document.body) before?.focus({ preventScroll: true })
      before = null
    })
    window.addEventListener('mousemove', track, true)
    node.addEventListener('mouseover', over)
    node.addEventListener('mousemove', move)
    node.addEventListener('focusin', focusIn)
    node.addEventListener('focusout', focusOut)
    gone.observe(node, { childList: true, subtree: true })
    return () => {
      window.removeEventListener('mousemove', track, true)
      node.removeEventListener('mouseover', over)
      node.removeEventListener('mousemove', move)
      node.removeEventListener('focusin', focusIn)
      node.removeEventListener('focusout', focusOut)
      gone.disconnect()
    }
  }, [])

  return (
    <DismissableLayer.Branch ref={host} style={{ display: 'contents' }} data-toast-host="">
      <Sonner
        theme="dark"
        position={position}
        gap={8}
        offset={offset}
        visibleToasts={4}
        swipeDirections={swipeDirections ?? swipes}
        closeButton={closeButton}
        containerAriaLabel={containerAriaLabel ?? text('notifications')}
        className={cn('pointer-events-auto', className)}
        style={{ ...themeVars, ...style }}
        icons={{
          success: <CircleCheck aria-hidden className="size-4 text-success" />,
          info: <Info aria-hidden className="size-4 text-info" />,
          warning: <TriangleAlert aria-hidden className="size-4 text-warning" />,
          error: <CircleAlert aria-hidden className="size-4 text-danger" />,
          loading: <Spinner className="text-accent-text" />,
          close: <X aria-hidden className="size-3" />,
          ...icons
        }}
        toastOptions={{
          unstyled: true,
          closeButtonAriaLabel: text('closeNotification'),
          ...toastOptions,
          classNames: {
            toast:
              // sonner hides the content of the toasts behind the front one only for styled toasts
              'group/toast flex w-[var(--width)] items-start gap-2.5 rounded-md border border-line-strong bg-elevated px-3 py-2.5 font-sans text-base text-fg shadow-popover select-none [&[data-expanded=false][data-front=false]>*]:opacity-0',
            content: 'flex min-w-0 flex-1 flex-col gap-0.5',
            title: 'font-semibold text-fg',
            // `!` outranks sonner's `[data-sonner-theme=dark] [data-description]` colour rule
            description: 'text-sm text-muted!',
            icon: 'relative flex h-5 w-4 shrink-0 items-center justify-center',
            actionButton:
              'h-6 shrink-0 cursor-default self-center rounded-sm bg-accent-solid px-2 text-sm text-accent-fg transition-colors duration-150 hover:bg-accent-solid-hover',
            cancelButton:
              'h-6 shrink-0 cursor-default self-center rounded-sm border border-line-strong px-2 text-sm text-muted transition-colors duration-150 hover:bg-hover hover:text-fg',
            closeButton:
              'absolute -top-1.5 -left-1.5 flex size-4.5 cursor-default items-center justify-center rounded-full border opacity-0 transition-opacity duration-150 group-hover/toast:opacity-100 focus-visible:opacity-100 hover:text-fg',
            ...toastOptions?.classNames
          }
        }}
        {...props}
      />
    </DismissableLayer.Branch>
  )
}

// sonner merges a toast into the shown one with the same id and keeps what the new one leaves out
const replacing = (options?: ExternalToast): ExternalToast => ({ description: undefined, action: undefined, duration: undefined, ...options })

export const toast = Object.assign((title: ReactNode, options?: ExternalToast) => sonnerToast(title, replacing(options)), {
  success: (title: ReactNode, options?: ExternalToast) => sonnerToast.success(title, replacing(options)),
  info: (title: ReactNode, options?: ExternalToast) => sonnerToast.info(title, replacing(options)),
  warning: (title: ReactNode, options?: ExternalToast) => sonnerToast.warning(title, replacing(options)),
  error: (title: ReactNode, options?: ExternalToast) => sonnerToast.error(title, replacing(options)),
  dismiss: sonnerToast.dismiss
})
