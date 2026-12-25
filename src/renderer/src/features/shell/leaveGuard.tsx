// Asks before a navigation or a closing window discards an unsaved draft. Drafts register with `useLeaveDirty`; one
// <LeaveGuard/> in the shell holds the blocker, react-router supports a single one.
import { useEffect, useRef, useState } from 'react'
import { useBlocker, useInRouterContext } from 'react-router'
import type { Location } from 'react-router'
import { create } from 'zustand'
import { ConfirmDialog } from '@/features/common/ConfirmDialog'
import { useFormat, useTranslation } from '@/i18n'
import { isDirty, useHistories } from '@/lib/history'
import { registerReset } from '@/stores/registry'

export interface LeaveGuardText {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  /** A save is running, the dialog cannot discard the draft now. */
  busy?: boolean
  /** Navigations the draft survives, e.g. a module switch when it lives in a store. Default: none. */
  keeps?: (current: Pick<Location, 'pathname' | 'search'>, next: Pick<Location, 'pathname' | 'search'>) => boolean
}

export function keepsWithinPage(current: Pick<Location, 'pathname' | 'search'>, next: Pick<Location, 'pathname' | 'search'>): boolean {
  return current.pathname === next.pathname
}

interface DirtyState {
  entries: Map<string, LeaveGuardText>
}

export const useDirtyDrafts = create<DirtyState>()(() => ({ entries: new Map() }))
registerReset(() => useDirtyDrafts.setState({ entries: new Map() }))

function setEntry(id: string, text: LeaveGuardText | null): void {
  useDirtyDrafts.setState((s) => {
    const entries = new Map(s.entries)
    if (text === null) entries.delete(id)
    else entries.set(id, text)
    return { entries }
  })
}

/** Registers a draft while `dirty`. `id` is unique per owner: `motion-mapping`, `secret:tripo`. */
export function useLeaveDirty(id: string, dirty: boolean, text: LeaveGuardText): void {
  const { title, description, confirmLabel, cancelLabel, keeps, busy } = text
  useEffect(() => {
    if (!dirty) return
    setEntry(id, {
      title,
      description,
      ...(confirmLabel !== undefined ? { confirmLabel } : {}),
      ...(cancelLabel !== undefined ? { cancelLabel } : {}),
      ...(busy !== undefined ? { busy } : {}),
      ...(keeps !== undefined ? { keeps } : {})
    })
    return () => setEntry(id, null)
  }, [id, dirty, title, description, confirmLabel, cancelLabel, keeps, busy])
}

/** Path or query changed. Navigating to the same place (retry, same tab) does not count. */
export function leaveBlocks(
  current: Pick<Location, 'pathname' | 'search'>,
  next: Pick<Location, 'pathname' | 'search'>,
  drafts: ReadonlyArray<LeaveGuardText>
): boolean {
  if (current.pathname === next.pathname && current.search === next.search) return false
  return blockingDraft(current, next, drafts) !== null
}

function blockingDraft(
  current: Pick<Location, 'pathname' | 'search'>,
  next: Pick<Location, 'pathname' | 'search'>,
  drafts: ReadonlyArray<LeaveGuardText>
): LeaveGuardText | null {
  for (const draft of drafts) if (draft.keeps === undefined || !draft.keeps(current, next)) return draft
  return null
}

/** Mounted once, inside the router. */
export function LeaveGuard() {
  const routed = useInRouterContext()
  return (
    <>
      {routed && <RoutedLeaveGuard />}
      <CloseGuard />
    </>
  )
}

/** Panels that ask about a closing window themselves. The guard waits until none of them has a question left. */
export const closeAskers = new Set<() => boolean>()

/** Drafts kept in `useHistories` while the app runs, by key prefix, with the `leave.*` text that names them. */
const KEPT_DRAFTS = [
  { prefix: 'parts-manual:', name: 'placement' },
  { prefix: 'motion-mapping:', name: 'mapping' }
] as const

function unsavedKept(docs: ReturnType<typeof useHistories.getState>['docs']): Array<(typeof KEPT_DRAFTS)[number]['name']> {
  const dirty = Object.keys(docs).filter((key) => isDirty(docs[key]!))
  return KEPT_DRAFTS.filter(({ prefix }) => dirty.some((key) => key.startsWith(prefix))).map(({ name }) => name)
}

/** The router's guard misses the title-bar X and Alt+F4. Electron cancels the close and the app asks. */
function CloseGuard() {
  const { t } = useTranslation('shell')
  const f = useFormat()
  const lost = unsavedKept(useHistories((s) => s.docs))
  const [asked, setAsked] = useState(false)
  const allowCloseOnce = useRef(false)
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent): void => {
      if ([...closeAskers].some((asks) => asks())) return
      if (allowCloseOnce.current) {
        allowCloseOnce.current = false
        return
      }
      if (unsavedKept(useHistories.getState().docs).length === 0) return
      event.preventDefault()
      event.returnValue = false
      setAsked(true)
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [])
  useEffect(() => {
    if (lost.length === 0) setAsked(false)
  }, [lost.length])
  return (
    <ConfirmDialog
      open={asked}
      onOpenChange={setAsked}
      tone="danger"
      title={t('leave.title')}
      description={t('leave.closeBody', { what: f.list(lost.map((name) => t(`leave.${name}`))) })}
      confirmLabel={t('leave.closeConfirm')}
      cancelLabel={t('leave.keep')}
      onConfirm={() => {
        allowCloseOnce.current = true
        window.close()
      }}
    />
  )
}

function RoutedLeaveGuard() {
  const entries = useDirtyDrafts((s) => s.entries)
  const drafts = [...entries.values()]
  const hasDirty = drafts.length > 0
  const named = useRef<{ id: string; text: LeaveGuardText } | null>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const draft = leaveBlocks(currentLocation, nextLocation, drafts) ? blockingDraft(currentLocation, nextLocation, drafts) : null
    if (draft !== null) {
      const entry = [...entries].find(([, text]) => text === draft)
      if (entry !== undefined) named.current = { id: entry[0], text: draft }
    }
    return draft !== null
  })
  const first = (named.current === null ? null : entries.get(named.current.id) ?? named.current.text) ?? drafts[0] ?? null
  // closing without a decision (Escape, cancel) resets the blocker
  const decided = useRef(false)
  useEffect(() => {
    if (blocker.state === 'blocked') decided.current = false
  }, [blocker.state])
  useEffect(() => {
    if (blocker.state === 'blocked' && !hasDirty) blocker.proceed()
  }, [blocker, hasDirty])
  if (blocker.state !== 'blocked' || first === null) return null
  return (
    <ConfirmDialog
      open
      tone={first.busy ? 'default' : 'danger'}
      title={first.title}
      description={first.description}
      confirmLabel={first.confirmLabel}
      cancelLabel={first.cancelLabel}
      onConfirm={() => {
        decided.current = true
        if (first.busy) blocker.reset()
        else blocker.proceed()
      }}
      onOpenChange={(open) => {
        if (!open && !decided.current) blocker.reset()
      }}
    />
  )
}
