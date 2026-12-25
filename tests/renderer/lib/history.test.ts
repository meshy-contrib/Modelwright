import { describe, expect, it } from 'vitest'
import { COALESCE_MS, HISTORY_LIMIT, canRedo, canUndo, commit, createHistory, isDirty, jumpTo, markSaved, markWritten, redo, redoLabel, undo, undoLabel } from '@/lib/history'

interface Draft {
  x: number
  y: number
}

describe('history steps', () => {
  it('undoes, redoes and drops the redo branch on a new edit', () => {
    let h = createHistory<Draft>({ x: 0, y: 0 })
    expect(canUndo(h)).toBe(false)
    expect(isDirty(h)).toBe(false)
    h = commit(h, { x: 1, y: 0 }, '移动 x', { at: 1000 })
    h = commit(h, { x: 1, y: 2 }, '移动 y', { at: 3000 })
    expect(h.past.map((s) => s.label)).toEqual(['移动 x', '移动 y'])
    expect(undoLabel(h)).toBe('移动 y')
    expect(isDirty(h)).toBe(true)

    const back = undo(h)!
    expect(back.step.label).toBe('移动 y')
    h = back.state
    expect(h.present).toEqual({ x: 1, y: 0 })
    expect(redoLabel(h)).toBe('移动 y')
    expect(canRedo(h)).toBe(true)

    const again = redo(h)!
    expect(again.state.present).toEqual({ x: 1, y: 2 })
    expect(canRedo(again.state)).toBe(false)

    h = undo(again.state)!.state
    h = commit(h, { x: 1, y: 9 }, '移动 y', { at: 9000 })
    expect(h.future).toEqual([])
    expect(h.past.map((s) => s.label)).toEqual(['移动 x', '移动 y'])
    expect(h.present).toEqual({ x: 1, y: 9 })
    expect(undo(createHistory({ x: 0, y: 0 }))).toBeNull()
    expect(redo(createHistory({ x: 0, y: 0 }))).toBeNull()
  })

  it('records no step for an unchanged value', () => {
    const h = createHistory<Draft>({ x: 0, y: 0 })
    const same = { x: 0, y: 0 }
    expect(commit(h, h.present, 'nothing')).toBe(h)
    expect(commit(h, same, 'nothing', { equal: (a, b) => a.x === b.x && a.y === b.y })).toBe(h)
    expect(commit(h, same, 'copy').past).toHaveLength(1)
  })

  it('merges steps with the same key within the time window', () => {
    let h = createHistory<Draft>({ x: 0, y: 0 })
    h = commit(h, { x: 1, y: 0 }, '移动 x', { key: 'x', at: 1000 })
    h = commit(h, { x: 2, y: 0 }, '移动 x', { key: 'x', at: 1000 + COALESCE_MS })
    h = commit(h, { x: 3, y: 0 }, '移动 x', { key: 'x', at: 1200 })
    expect(h.past).toHaveLength(1)
    expect(h.past[0]).toMatchObject({ before: { x: 0, y: 0 }, after: { x: 3, y: 0 }, at: 1200 })
    expect(undo(h)!.state.present).toEqual({ x: 0, y: 0 })

    h = commit(h, { x: 3, y: 1 }, '移动 y', { key: 'y', at: 1300 })
    expect(h.past).toHaveLength(2)
    h = commit(h, { x: 3, y: 2 }, '移动 y', { key: 'y', at: 1300 + COALESCE_MS + 1 })
    expect(h.past).toHaveLength(3)

    h = markSaved(h)
    h = commit(h, { x: 3, y: 3 }, '移动 y', { key: 'y', at: 1300 + COALESCE_MS + 2 })
    expect(h.past).toHaveLength(4)
    expect(h.savedIndex).toBe(3)
    expect(isDirty(h)).toBe(true)

    const undone = undo(h)!.state
    const after = commit(undone, { x: 3, y: 7 }, '移动 y', { key: 'y', at: 1300 + COALESCE_MS + 3 })
    expect(after.future).toEqual([])
    expect(after.past).toHaveLength(4)
  })

  it('is clean only at the saved position', () => {
    let h = createHistory<Draft>({ x: 0, y: 0 })
    h = commit(h, { x: 1, y: 0 }, 'a', { at: 1 })
    h = commit(h, { x: 2, y: 0 }, 'b', { at: 2000 })
    h = markSaved(h)
    expect(isDirty(h)).toBe(false)
    h = commit(h, { x: 3, y: 0 }, 'c', { at: 4000 })
    expect(isDirty(h)).toBe(true)
    h = undo(h)!.state
    expect(isDirty(h)).toBe(false)
    h = undo(h)!.state
    expect(isDirty(h)).toBe(true)
    h = redo(h)!.state
    expect(isDirty(h)).toBe(false)
  })

  it('keeps at most HISTORY_LIMIT steps', () => {
    let h = createHistory<Draft>({ x: 0, y: 0 })
    h = commit(h, { x: 1, y: 0 }, 'first', { at: 1 })
    h = markSaved(h)
    for (let i = 2; i <= HISTORY_LIMIT + 5; i++) h = commit(h, { x: i, y: 0 }, `step ${i}`, { at: i * 1000 })
    expect(h.past).toHaveLength(HISTORY_LIMIT)
    expect(h.past[0]!.label).toBe('step 6')
    expect(h.savedIndex).toBe(-1)
    expect(isDirty(h)).toBe(true)
    const start = jumpTo(h, 0)
    expect(start.present).toEqual({ x: 5, y: 0 })
    expect(start.origin).toEqual({ x: 0, y: 0 })
    expect(isDirty(start)).toBe(true)
  })

  it('jumps to any position', () => {
    let h = createHistory<Draft>({ x: 0, y: 0 })
    for (let i = 1; i <= 5; i++) h = commit(h, { x: i, y: 0 }, `step ${i}`, { at: i * 1000 })
    const two = jumpTo(h, 2)
    expect(two.present).toEqual({ x: 2, y: 0 })
    expect(two.past).toHaveLength(2)
    expect(two.future).toHaveLength(3)
    const four = jumpTo(two, 4)
    expect(four.present).toEqual({ x: 4, y: 0 })
    expect(jumpTo(four, 99).present).toEqual({ x: 5, y: 0 })
    expect(jumpTo(four, -3).present).toEqual({ x: 0, y: 0 })
  })
})

describe('saved position', () => {
  const A = { x: 0, y: 0 }
  it('drops the saved position with the discarded branch', () => {
    let h = createHistory<Draft>(A)
    h = commit(h, { x: 1, y: 0 }, 'B', { at: 1000 })
    h = markSaved(h)
    h = undo(h)!.state
    expect(isDirty(h)).toBe(true)
    h = commit(h, { x: 0, y: 7 }, 'C', { at: 5000 })
    expect(h.past).toHaveLength(1)
    expect(h.savedIndex).toBe(-1)
    expect(isDirty(h)).toBe(true)
    expect(isDirty(undo(h)!.state)).toBe(true)
  })

  it('keeps a saved position that lies before the new branch', () => {
    let h = createHistory<Draft>(A)
    h = commit(h, { x: 1, y: 0 }, 'B', { at: 1000 })
    h = markSaved(h)
    h = commit(h, { x: 2, y: 0 }, 'C', { at: 5000 })
    h = commit(h, { x: 3, y: 0 }, 'D', { at: 9000 })
    h = undo(h)!.state
    h = commit(h, { x: 9, y: 0 }, 'E', { at: 13000 })
    expect(h.savedIndex).toBe(1)
    expect(isDirty(jumpTo(h, 1))).toBe(false)
  })

  it('marks a late save on a step that was undone', () => {
    let h = createHistory<Draft>(A)
    const B = { x: 1, y: 0 }
    h = commit(h, B, 'B', { at: 1000 })
    h = undo(h)!.state
    h = markWritten(h, B)
    expect(h.savedIndex).toBe(1)
    expect(isDirty(h)).toBe(true)
    expect(isDirty(redo(h)!.state)).toBe(false)
  })

  it('ignores a late save of a discarded step', () => {
    let h = createHistory<Draft>(A)
    const B = { x: 1, y: 0 }
    h = commit(h, B, 'B', { at: 1000 })
    h = undo(h)!.state
    h = commit(h, { x: 0, y: 7 }, 'C', { at: 5000 })
    h = markWritten(h, B)
    expect(h.savedIndex).toBe(-1)
    expect(isDirty(h)).toBe(true)
    expect(isDirty(undo(h)!.state)).toBe(true)
  })

  it('marks a written value in the present or the past', () => {
    let h = createHistory<Draft>(A)
    const B = { x: 1, y: 0 }
    h = commit(h, B, 'B', { at: 1000 })
    expect(markWritten(h, B).savedIndex).toBe(1)
    h = commit(h, { x: 2, y: 0 }, 'C', { at: 5000 })
    const late = markWritten(h, B)
    expect(late.savedIndex).toBe(1)
    expect(isDirty(late)).toBe(true)
    expect(isDirty(undo(late)!.state)).toBe(false)
    expect(markWritten(h, A).savedIndex).toBe(0)
  })
})
