// Undo for drafts (组装台, 动作设计台), one history per asset + version + panel. Edits with the same key within
// COALESCE_MS merge into one step.
import { useCallback, useMemo } from 'react'
import { create } from 'zustand'
import { registerReset } from '@/stores/registry'

export interface HistoryStep<T> {
  label: string
  before: T
  after: T
  /** Steps with the same key merge when close together; null = no merging. */
  key: string | null
  at: number
}

export interface HistoryState<T> {
  present: T
  /** What the history started with, also after old steps fell off. */
  origin: T
  /** Oldest first; `past.length` is the current position. */
  past: HistoryStep<T>[]
  /** Nearest first. */
  future: HistoryStep<T>[]
  /** Position of the last save, -1 when it fell off the history. */
  savedIndex: number
}

export const HISTORY_LIMIT = 100
export const COALESCE_MS = 500

export function createHistory<T>(present: T): HistoryState<T> {
  return { present, origin: present, past: [], future: [], savedIndex: 0 }
}

export interface CommitOptions<T> {
  key?: string | null
  at?: number
  equal?: (a: T, b: T) => boolean
}

export function commit<T>(state: HistoryState<T>, next: T, label: string, options: CommitOptions<T> = {}): HistoryState<T> {
  const equal = options.equal ?? Object.is
  if (equal(next, state.present)) return state
  const key = options.key ?? null
  const at = options.at ?? Date.now()
  const last = state.past[state.past.length - 1]
  if (key !== null && last !== undefined && last.key === key && at - last.at <= COALESCE_MS && state.future.length === 0 && state.savedIndex !== state.past.length) {
    const merged: HistoryStep<T> = { ...last, label, after: next, at }
    return { ...state, present: next, past: [...state.past.slice(0, -1), merged] }
  }
  let past = [...state.past, { label, before: state.present, after: next, key, at }]
  // a saved position among the dropped redo steps is gone
  let savedIndex = state.savedIndex > state.past.length ? -1 : state.savedIndex
  if (past.length > HISTORY_LIMIT) {
    const dropped = past.length - HISTORY_LIMIT
    past = past.slice(dropped)
    savedIndex = savedIndex < 0 ? -1 : savedIndex - dropped < 0 ? -1 : savedIndex - dropped
  }
  return { ...state, present: next, past, future: [], savedIndex }
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0
}

export function undo<T>(state: HistoryState<T>): { state: HistoryState<T>; step: HistoryStep<T> } | null {
  const step = state.past[state.past.length - 1]
  if (step === undefined) return null
  return { state: { ...state, present: step.before, past: state.past.slice(0, -1), future: [step, ...state.future] }, step }
}

export function redo<T>(state: HistoryState<T>): { state: HistoryState<T>; step: HistoryStep<T> } | null {
  const step = state.future[0]
  if (step === undefined) return null
  return { state: { ...state, present: step.after, past: [...state.past, step], future: state.future.slice(1) }, step }
}

/** 0 = before every step, `past.length` = the present. */
export function jumpTo<T>(state: HistoryState<T>, position: number): HistoryState<T> {
  let current = state
  while (current.past.length > position) {
    const back = undo(current)
    if (back === null) break
    current = back.state
  }
  while (current.past.length < position) {
    const forward = redo(current)
    if (forward === null) break
    current = forward.state
  }
  return current
}

export function markSaved<T>(state: HistoryState<T>): HistoryState<T> {
  return { ...state, savedIndex: state.past.length }
}

/** For a save that finished after more edits: marks the position of `written`, found by identity. */
export function markWritten<T>(state: HistoryState<T>, written: T): HistoryState<T> {
  if (state.present === written) return markSaved(state)
  // positions: past[p].before = p, present = past.length, future[i].after = past.length + 1 + i
  for (let p = state.past.length - 1; p >= 0; p--) if (state.past[p]!.before === written) return { ...state, savedIndex: p }
  for (let i = 0; i < state.future.length; i++) if (state.future[i]!.after === written) return { ...state, savedIndex: state.past.length + 1 + i }
  return { ...state, savedIndex: -1 }
}

export function isDirty<T>(state: HistoryState<T>): boolean {
  return state.savedIndex !== state.past.length
}

export function undoLabel<T>(state: HistoryState<T>): string | null {
  return state.past[state.past.length - 1]?.label ?? null
}

export function redoLabel<T>(state: HistoryState<T>): string | null {
  return state.future[0]?.label ?? null
}

interface HistoriesState {
  docs: Record<string, HistoryState<unknown>>
  set: (key: string, state: HistoryState<unknown>) => void
}

export const useHistories = create<HistoriesState>()((set) => ({
  docs: {},
  set: (key, state) => set((current) => ({ docs: { ...current.docs, [key]: state } }))
}))

/** Closing or reloading the window then asks nothing. */
export function dropHistories(): void {
  useHistories.setState({ docs: {} })
}
registerReset(dropHistories)

export interface HistoryHandle<T> {
  present: T | null
  origin: T | null
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  dirty: boolean
  steps: ReadonlyArray<HistoryStep<T>>
  undone: ReadonlyArray<HistoryStep<T>>
  position: number
  start: (present: T) => void
  commit: (next: T, label: string, options?: CommitOptions<T>) => void
  undo: () => HistoryStep<T> | null
  redo: () => HistoryStep<T> | null
  jumpTo: (position: number) => void
  markWritten: (written: T) => void
}

/** `key` = asset + version + panel; null = nothing on screen, every action is a no-op. */
export function useHistory<T>(key: string | null): HistoryHandle<T> {
  const state = useHistories((s) => (key === null ? undefined : (s.docs[key] as HistoryState<T> | undefined)))
  const setDoc = useHistories((s) => s.set)
  const update = useCallback(
    (next: (current: HistoryState<T> | undefined) => HistoryState<T> | undefined): void => {
      if (key === null) return
      const current = useHistories.getState().docs[key] as HistoryState<T> | undefined
      const result = next(current)
      if (result !== undefined && result !== current) setDoc(key, result as HistoryState<unknown>)
    },
    [key, setDoc]
  )
  return useMemo<HistoryHandle<T>>(() => {
    const steps = state?.past ?? []
    return {
      present: state === undefined ? null : state.present,
      origin: state === undefined ? null : state.origin,
      canUndo: state !== undefined && canUndo(state),
      canRedo: state !== undefined && canRedo(state),
      undoLabel: state === undefined ? null : undoLabel(state),
      redoLabel: state === undefined ? null : redoLabel(state),
      dirty: state !== undefined && isDirty(state),
      steps,
      undone: state?.future ?? [],
      position: steps.length,
      start: (present) => update(() => createHistory(present)),
      commit: (next, label, options) => update((current) => (current === undefined ? createHistory(next) : commit(current, next, label, options))),
      undo: () => {
        let taken: HistoryStep<T> | null = null
        update((current) => {
          if (current === undefined) return current
          const back = undo(current)
          if (back === null) return current
          taken = back.step
          return back.state
        })
        return taken
      },
      redo: () => {
        let taken: HistoryStep<T> | null = null
        update((current) => {
          if (current === undefined) return current
          const forward = redo(current)
          if (forward === null) return current
          taken = forward.step
          return forward.state
        })
        return taken
      },
      jumpTo: (position) => update((current) => (current === undefined ? current : jumpTo(current, position))),
      markWritten: (written) => update((current) => (current === undefined ? current : markWritten(current, written)))
    }
  }, [state, update])
}
