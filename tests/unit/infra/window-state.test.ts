import { describe, expect, it } from 'vitest'
import { fitWindowBounds, formatWindowState, parseWindowState } from '@main/windows/windowState'

const MIN = { width: 1100, height: 700 }
const FULL_HD = { x: 0, y: 0, width: 1920, height: 1040 }
const SECOND = { x: 1920, y: 0, width: 2560, height: 1400 }

describe('parseWindowState', () => {
  it('reads what formatWindowState wrote', () => {
    const state = { x: 120, y: 80, width: 1500, height: 920, maximized: true }
    expect(parseWindowState(formatWindowState(state))).toEqual(state)
  })

  it('returns null for missing or invalid values', () => {
    expect(parseWindowState(null)).toBeNull()
    expect(parseWindowState('')).toBeNull()
    expect(parseWindowState('{ not json')).toBeNull()
    expect(parseWindowState('[1,2,3,4]')).toBeNull()
    expect(parseWindowState(JSON.stringify({ x: 0, y: 0, width: 0, height: 900 }))).toBeNull()
    expect(parseWindowState(JSON.stringify({ x: 0, y: 0, width: -1440, height: 900 }))).toBeNull()
    expect(parseWindowState(JSON.stringify({ x: '0', y: 0, width: 1440, height: 900 }))).toBeNull()
    expect(parseWindowState(JSON.stringify({ x: 1e9, y: 0, width: 1440, height: 900 }))).toBeNull()
    expect(parseWindowState(JSON.stringify({ x: null, y: 0, width: 1440, height: 900 }))).toBeNull()
  })

  it('rounds pixels and defaults to not maximised', () => {
    expect(parseWindowState(JSON.stringify({ x: 10.4, y: 20.6, width: 1440.2, height: 899.7 }))).toEqual({ x: 10, y: 21, width: 1440, height: 900, maximized: false })
  })
})

describe('fitWindowBounds', () => {
  it('keeps a window that fits its display', () => {
    const saved = { x: 200, y: 60, width: 1500, height: 900 }
    expect(fitWindowBounds(saved, [FULL_HD], MIN)).toEqual(saved)
  })

  it('keeps a window on the second display', () => {
    const saved = { x: 2200, y: 100, width: 1800, height: 1100 }
    expect(fitWindowBounds(saved, [FULL_HD, SECOND], MIN)).toEqual(saved)
  })

  it('returns null when the display is gone', () => {
    expect(fitWindowBounds({ x: 2200, y: 100, width: 1800, height: 1100 }, [FULL_HD], MIN)).toBeNull()
    expect(fitWindowBounds({ x: 200, y: 60, width: 1500, height: 900 }, [], MIN)).toBeNull()
  })

  it('moves an overhanging window back inside', () => {
    expect(fitWindowBounds({ x: 900, y: 500, width: 1400, height: 800 }, [FULL_HD], MIN)).toEqual({ x: 520, y: 240, width: 1400, height: 800 })
    expect(fitWindowBounds({ x: -300, y: -40, width: 1400, height: 800 }, [FULL_HD], MIN)).toEqual({ x: 0, y: 0, width: 1400, height: 800 })
  })

  it('returns null for a window that is mostly off screen', () => {
    expect(fitWindowBounds({ x: 1700, y: 900, width: 1400, height: 800 }, [FULL_HD], MIN)).toBeNull()
  })

  it('fits the size between the minimum and the display', () => {
    const laptop = { x: 0, y: 0, width: 1366, height: 728 }
    expect(fitWindowBounds({ x: 100, y: 50, width: 1800, height: 1000 }, [laptop], MIN)).toEqual({ x: 0, y: 0, width: 1366, height: 728 })
    expect(fitWindowBounds({ x: 100, y: 50, width: 800, height: 500 }, [FULL_HD], MIN)).toEqual({ x: 100, y: 50, width: 1100, height: 700 })
    const tiny = { x: 0, y: 0, width: 1024, height: 600 }
    expect(fitWindowBounds({ x: 0, y: 0, width: 1100, height: 700 }, [tiny], MIN)).toEqual({ x: 0, y: 0, width: 1024, height: 600 })
  })

  it('picks the display that shows most of the window', () => {
    const fit = fitWindowBounds({ x: 1500, y: 100, width: 1400, height: 800 }, [FULL_HD, SECOND], MIN)
    expect(fit).toEqual({ x: 1920, y: 100, width: 1400, height: 800 })
  })
})
