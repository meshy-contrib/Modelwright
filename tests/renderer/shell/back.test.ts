import { describe, expect, it } from 'vitest'
import { canGoBack, escapeShouldGoBack, startIndexState } from '../../../src/renderer/src/features/shell/back'
import type { EscapeEnvironment, EscapeKey } from '../../../src/renderer/src/features/shell/back'
import { leaveBlocks } from '../../../src/renderer/src/features/shell/leaveGuard'

const plainEscape: EscapeKey = { key: 'Escape', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false }
const free: EscapeEnvironment = { defaultPrevented: false, modalOpen: false, editableTarget: false, canGoBack: true }

describe('canGoBack', () => {
  it('is true past the first history entry', () => {
    expect(canGoBack({ idx: 1, key: 'abc', usr: null })).toBe(true)
    expect(canGoBack({ idx: 7 })).toBe(true)
    expect(canGoBack({ idx: 0 })).toBe(false)
    expect(canGoBack({ idx: -1 })).toBe(false)
    expect(canGoBack({ idx: Number.NaN })).toBe(false)
    expect(canGoBack({ idx: '1' })).toBe(false)
    expect(canGoBack({})).toBe(false)
    expect(canGoBack(null)).toBe(false)
    expect(canGoBack(undefined)).toBe(false)
    expect(canGoBack('1')).toBe(false)
  })
})

describe('escapeShouldGoBack', () => {
  it('goes back on a plain Escape', () => {
    expect(escapeShouldGoBack(plainEscape, free)).toBe(true)
  })

  it('ignores Escape without an earlier entry', () => {
    expect(escapeShouldGoBack(plainEscape, { ...free, canGoBack: false })).toBe(false)
  })

  it('ignores Escape when the event was already handled', () => {
    expect(escapeShouldGoBack(plainEscape, { ...free, defaultPrevented: true })).toBe(false)
  })

  it('ignores Escape with an open modal or in an input', () => {
    expect(escapeShouldGoBack(plainEscape, { ...free, modalOpen: true })).toBe(false)
    expect(escapeShouldGoBack(plainEscape, { ...free, editableTarget: true })).toBe(false)
  })

  it('ignores other keys, modifiers, repeats and IME input', () => {
    expect(escapeShouldGoBack({ ...plainEscape, key: 'Backspace' }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, key: 'escape' }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, ctrlKey: true }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, altKey: true }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, metaKey: true }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, shiftKey: true }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, repeat: true }, free)).toBe(false)
    expect(escapeShouldGoBack({ ...plainEscape, isComposing: true }, free)).toBe(false)
  })
})

describe('leaveBlocks', () => {
  const here = { pathname: '/workspace', search: '?asset=ast_1&module=motion' }
  const drafts = [{ title: 'Unsaved', description: '' }]

  it('blocks another page or query while a draft is dirty', () => {
    expect(leaveBlocks(here, { pathname: '/home', search: '' }, drafts)).toBe(true)
    expect(leaveBlocks(here, { pathname: '/workspace', search: '?asset=ast_1&module=rig' }, drafts)).toBe(true)
    expect(leaveBlocks(here, { pathname: '/home', search: '' }, [])).toBe(false)
  })

  it('allows navigation to the current location', () => {
    expect(leaveBlocks(here, { ...here }, drafts)).toBe(false)
  })
})

describe('startIndexState', () => {
  it('adds a start index to entries without one', () => {
    expect(startIndexState(null)).toEqual({ usr: null, key: 'start', idx: 0 })
    expect(startIndexState(undefined)).toEqual({ usr: null, key: 'start', idx: 0 })
    expect(startIndexState({ foreign: true })).toEqual({ usr: null, key: 'start', foreign: true, idx: 0 })
    expect(startIndexState({ usr: null, key: 'abc', idx: 0 })).toBeNull()
    expect(startIndexState({ usr: null, key: 'abc', idx: 3 })).toBeNull()
    expect(startIndexState({ idx: -2 })).toEqual({ usr: null, key: 'start', idx: 0 })
  })
})
