import { describe, expect, it } from 'vitest'
import { snapSpan, worldPerPixel } from '@/viewer/snapping'

describe('snapping', () => {
  const others = [
    { name: 'head', span: { min: 0.1, max: 1.1 } },
    { name: 'shoe', span: { min: -1.4, max: -0.4 } }
  ]

  it('snaps to the nearest side of another part', () => {
    const match = snapSpan({ min: -0.95, max: 0.05 }, [others[0]!], 0.1)!
    expect(match.other).toBe('head')
    expect(match.delta).toBeCloseTo(0.05, 9)
  })

  it('snaps centres and respects the threshold', () => {
    // centres differ by 0.02, bottoms by 0.03
    const centred = snapSpan({ min: 0.13, max: 1.03 }, others, 0.05)!
    expect(centred.other).toBe('head')
    expect(centred.delta).toBeCloseTo(0.02, 9)
    expect(snapSpan({ min: 3, max: 4 }, others, 0.1)).toBeNull()
  })

  it('takes the closest of several parts, the first on a tie', () => {
    const above = { name: 'above', span: { min: 0.25, max: 8 } }
    const below = { name: 'below', span: { min: -8, max: -0.125 } }
    expect(snapSpan({ min: 0, max: 2 }, [above, below], 0.5)).toEqual({ other: 'below', delta: -0.125 })
    const level = { name: 'level', span: { min: -8, max: -0.25 } }
    expect(snapSpan({ min: 0, max: 2 }, [above, level], 0.5)).toEqual({ other: 'above', delta: 0.25 })
    expect(snapSpan({ min: 0, max: 2 }, [level, above], 0.5)).toEqual({ other: 'level', delta: -0.25 })
  })

  it('scales worldPerPixel with the camera distance', () => {
    const near = worldPerPixel(1, 35, 900)
    expect(worldPerPixel(2, 35, 900)).toBeCloseTo(near * 2, 9)
    expect(worldPerPixel(1, 35, 0)).toBe(0)
  })
})
