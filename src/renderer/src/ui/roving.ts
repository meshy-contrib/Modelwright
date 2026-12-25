import { useRef } from 'react'
import type { FocusEvent, KeyboardEvent } from 'react'

const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const ARROW_FOCUS_WINDOW_MS = 1000

export interface ArrowSelect {
  onGroupKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onGroupPointerDown: () => void
  onItemFocus: (event: FocusEvent<HTMLButtonElement>) => void
}

/** Radix skips the selection when an arrow key is released within one timer tick: select when the focus lands. */
export function useArrowSelect(): ArrowSelect {
  // item and time of the last unmodified arrow key, null = handled
  const pressed = useRef<{ from: Element; at: number } | null>(null)
  return {
    onGroupKeyDown(event) {
      if (!ARROW_KEYS.includes(event.key) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (event.target instanceof Element && event.target.getAttribute('role') === 'radio') pressed.current = { from: event.target, at: performance.now() }
    },
    onGroupPointerDown() {
      pressed.current = null
    },
    onItemFocus(event) {
      const press = pressed.current
      pressed.current = null
      if (press === null || performance.now() - press.at > ARROW_FOCUS_WINDOW_MS || event.relatedTarget !== press.from) return
      const item = event.currentTarget
      // Radix's own handler runs right after this one, in the same dispatch
      let pressedByRadix = false
      const note = (): void => {
        pressedByRadix = true
      }
      item.addEventListener('click', note)
      queueMicrotask(() => {
        item.removeEventListener('click', note)
        if (!pressedByRadix && item.isConnected && !item.disabled && item.getAttribute('aria-checked') !== 'true') item.click()
      })
    }
  }
}
