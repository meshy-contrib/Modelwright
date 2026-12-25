import { useRef } from 'react'

/** For a menu item, which is gone when the dialog closes, the button that opened its menu. */
function openerOf(element: Element | null): HTMLElement | null {
  const menu = element?.closest('[role="menu"]')
  if (menu) return openerOf(document.getElementById(menu.getAttribute('aria-labelledby') ?? ''))
  return element instanceof HTMLElement ? element : null
}

/** Focus handlers for dialog content: Radix returns the focus only to its own trigger, dialogs opened from code have none. */
export function useFocusReturn(onOpen?: (event: Event) => void, onClose?: (event: Event) => void) {
  const opener = useRef<HTMLElement | null>(null)
  return {
    onOpenAutoFocus: (event: Event): void => {
      opener.current = openerOf(document.activeElement)
      onOpen?.(event)
    },
    onCloseAutoFocus: (event: Event): void => {
      onClose?.(event)
      // the queue drawer or another dialog may have taken the focus
      if (event.defaultPrevented || opener.current === null || document.activeElement !== document.body) return
      event.preventDefault()
      opener.current.focus({ preventScroll: true })
    }
  }
}
