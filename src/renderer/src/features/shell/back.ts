// Page-level back navigation for the top bar button, Escape and Alt+←.
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isEditableTarget } from '@/hooks'

/** react-router keeps the position of an entry in `history.state.idx`, 0 = first page. */
export function canGoBack(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) return false
  const idx = (state as { idx?: unknown }).idx
  return typeof idx === 'number' && Number.isFinite(idx) && idx > 0
}

// Entries made outside react-router (hash assignments) have no index, and its blocker needs one: they become the
// start (`idx: 0`). null = index present.
export function startIndexState(state: unknown): Record<string, unknown> | null {
  const base = typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {}
  const idx = base['idx']
  if (typeof idx === 'number' && Number.isFinite(idx) && idx >= 0) return null
  return { usr: null, key: 'start', ...base, idx: 0 }
}

export interface EscapeKey {
  key: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat: boolean
  isComposing: boolean
}

export interface EscapeEnvironment {
  /** Handled by a dialog, menu, tooltip, the queue drawer or an inline editor. */
  defaultPrevented: boolean
  modalOpen: boolean
  /** Escape in an input belongs to the input. */
  editableTarget: boolean
  canGoBack: boolean
}

/** Plain, unhandled Escape outside editors, IME composition and modal layers. */
export function escapeShouldGoBack(key: EscapeKey, env: EscapeEnvironment): boolean {
  if (key.key !== 'Escape' || key.ctrlKey || key.altKey || key.metaKey || key.shiftKey || key.repeat || key.isComposing) return false
  if (env.defaultPrevented || env.modalOpen || env.editableTarget) return false
  return env.canGoBack
}

/** Fields save their text on blur. The field gets the focus back, for a page that stays. */
export function commitField(): void {
  const field = document.activeElement
  if (!isEditableTarget(field)) return
  field.blur()
  field.focus({ preventScroll: true })
}

/** Goes back through the router, so leave guards are asked. */
export function useBackNavigation(): { canGoBack: boolean; goBack: () => void } {
  const location = useLocation()
  const navigate = useNavigate()
  const [able, setAble] = useState(() => canGoBack(window.history.state))
  useEffect(() => {
    const stamped = startIndexState(window.history.state)
    if (stamped !== null) window.history.replaceState(stamped, '')
    setAble(canGoBack(window.history.state))
  }, [location])
  const goBack = useCallback(() => {
    if (!canGoBack(window.history.state)) return
    commitField()
    void navigate(-1)
  }, [navigate])
  return { canGoBack: able, goBack }
}
