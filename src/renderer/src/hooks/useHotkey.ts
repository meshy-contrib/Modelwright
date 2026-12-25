import { useEffect, useRef } from 'react'

export interface HotkeyOptions {
  enabled?: boolean
  /** Also fire in text fields. Default: only combinations with Ctrl / Alt / Meta. */
  inInputs?: boolean
  whileModal?: boolean
  /** Listen in the capture phase, ahead of the page's shortcuts (组装台 reuses the viewport's 1–4 / W). */
  first?: boolean
}

interface Combo {
  key: string
  ctrl: boolean
  shift: boolean
  alt: boolean
  meta: boolean
}

function parse(combo: string): Combo {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
  return {
    key: parts.filter((part) => !['ctrl', 'shift', 'alt', 'meta'].includes(part)).join('+'),
    ctrl: parts.includes('ctrl'),
    shift: parts.includes('shift'),
    alt: parts.includes('alt'),
    meta: parts.includes('meta')
  }
}

export function isEditableTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** Radix switches pointer events off on <body> while a modal layer is open. */
export function modalLayerOpen(): boolean {
  return document.body.style.pointerEvents === 'none'
}

/**
 * `useHotkey('ctrl+1', handler)`: modifiers `ctrl` `shift` `alt` `meta` plus one lower-case `KeyboardEvent.key`.
 * Auto-repeats and keys pressed during IME composition are ignored.
 */
export function useHotkey(combo: string | readonly string[], handler: (event: KeyboardEvent) => void, options: HotkeyOptions = {}): void {
  const { enabled = true, inInputs, whileModal = false, first = false } = options
  const latest = useRef(handler)
  latest.current = handler
  const combos = typeof combo === 'string' ? combo : combo.join('|')

  useEffect(() => {
    if (!enabled) return
    const parsed = combos.split('|').map(parse)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.repeat || event.defaultPrevented) return
      const key = event.key.toLowerCase()
      const hit = parsed.find(
        (c) => c.key === key && c.ctrl === event.ctrlKey && c.shift === event.shiftKey && c.alt === event.altKey && c.meta === event.metaKey
      )
      if (hit === undefined) return
      if (!(inInputs ?? (hit.ctrl || hit.alt || hit.meta)) && isEditableTarget(event.target)) return
      if (!whileModal && modalLayerOpen()) return
      event.preventDefault()
      latest.current(event)
    }
    window.addEventListener('keydown', onKeyDown, { capture: first })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: first })
  }, [combos, enabled, inInputs, whileModal, first])
}
