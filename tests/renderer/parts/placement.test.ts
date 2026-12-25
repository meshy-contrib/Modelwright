import { describe, expect, it } from 'vitest'
import { alignParts, normaliseYaw, nudgeParts, scaleParts, snapToNeighbour, turnParts, unionBounds } from '@/features/workspace/parts/placement'
import type { PartBounds } from '@/features/workspace/parts/placement'
import type { PartNodeTransform } from '@/viewer'

const rows: PartNodeTransform[] = [
  { name: 'head', position: [0, 0.6, 0], scale: 1, yawDegrees: 0, pitchDegrees: 0, rollDegrees: 0 },
  { name: 'tail', position: [0.2, -0.6, 0.1], scale: 0.6, yawDegrees: 30, pitchDegrees: 25, rollDegrees: -10 },
  { name: 'shoe', position: [2, -0.9, 2], scale: 1, yawDegrees: 0, pitchDegrees: 0, rollDegrees: 0 }
]
// unit cubes: head at y 0.6, tail (0.6 wide) at y -0.6, shoe far away
const bounds: PartBounds[] = [
  { name: 'head', min: [-0.5, 0.1, -0.5], max: [0.5, 1.1, 0.5] },
  { name: 'tail', min: [-0.1, -0.9, -0.2], max: [0.5, -0.3, 0.4] },
  { name: 'shoe', min: [1.5, -1.4, 1.5], max: [2.5, -0.4, 2.5] }
]
const at = (list: readonly PartNodeTransform[], name: string): PartNodeTransform => list.find((row) => row.name === name)!

describe('alignParts', () => {
  it('moves the chosen side of each part onto the reference', () => {
    const centred = alignParts(rows, bounds, ['head', 'tail'], 'head', 1, 'center')
    expect(at(centred, 'head')).toBe(rows[0])
    expect(at(centred, 'tail').position).toEqual([0.2, 0.6, 0.1])
    const bottoms = alignParts(rows, bounds, ['tail'], 'head', 1, 'min')
    expect(at(bottoms, 'tail').position[1]).toBeCloseTo(-0.6 + (0.1 - -0.9), 6)
    const tops = alignParts(rows, bounds, ['tail'], 'head', 1, 'max')
    expect(at(tops, 'tail').position[1]).toBeCloseTo(-0.6 + (1.1 - -0.3), 6)
  })

  it('changes no row for an unknown reference or an unnamed part', () => {
    expect(alignParts(rows, bounds, ['tail'], 'ghost', 1, 'center')).toEqual(rows)
    expect(at(alignParts(rows, bounds, ['shoe'], 'head', 2, 'center'), 'tail')).toBe(rows[1])
  })
})

describe('snapToNeighbour', () => {
  it('raises a part until it touches the one above', () => {
    const snapped = snapToNeighbour(rows, bounds, ['tail'], 1, 1)!
    expect(at(snapped, 'tail').position[1]).toBeCloseTo(-0.6 + (0.1 - -0.3), 6)
    expect(at(snapped, 'head')).toBe(rows[0])
  })

  it('lowers a part onto the one below', () => {
    const snapped = snapToNeighbour(rows, bounds, ['head'], 1, -1)!
    expect(at(snapped, 'head').position[1]).toBeCloseTo(0.6 - (0.1 - -0.3), 6)
  })

  it('returns null when no part is in the way', () => {
    expect(snapToNeighbour(rows, bounds, ['shoe'], 1, 1)).toBeNull()
    expect(snapToNeighbour(rows, bounds, ['shoe'], 1, -1)).toBeNull()
    expect(snapToNeighbour(rows, bounds, ['head'], 0, 1)).toBeNull()
  })

  it('leaves touching parts in place', () => {
    const touching: PartBounds[] = [bounds[0]!, { name: 'tail', min: [-0.1, -0.5, -0.2], max: [0.5, 0.1, 0.4] }, bounds[2]!]
    expect(snapToNeighbour(rows, touching, ['tail'], 1, 1)).toEqual(rows)
  })

  it('moves a group as one and ignores the neighbours inside it', () => {
    // the shoe 0.3 below the tail, the tail 0.4 below the head
    const below: PartBounds[] = [bounds[0]!, bounds[1]!, { name: 'shoe', min: [-0.5, -1.4, -0.5], max: [0.5, -1.2, 0.5] }]
    const snapped = snapToNeighbour(rows, below, ['head', 'tail'], 1, -1)!
    expect(at(snapped, 'head').position).toEqual([0, 0.3, 0])
    expect(at(snapped, 'tail').position).toEqual([0.2, -0.9, 0.1])
    expect(at(snapped, 'shoe')).toBe(rows[2])
    expect(snapToNeighbour(rows, bounds, ['head', 'tail'], 1, -1)).toBeNull()
  })
})

describe('turnParts and scaleParts', () => {
  it('turns the reference in place and orbits the others', () => {
    const turned = turnParts(rows, ['head', 'tail'], 'head', 90)
    expect(at(turned, 'head').position).toEqual([0, 0.6, 0])
    expect(at(turned, 'head').yawDegrees).toBe(90)
    // a +90° turn about +y takes (dx, dz) to (dz, -dx)
    expect(at(turned, 'tail').position[0]).toBeCloseTo(0.1, 6)
    expect(at(turned, 'tail').position[2]).toBeCloseTo(-0.2, 6)
    expect(at(turned, 'tail').position[1]).toBe(-0.6)
    expect(at(turned, 'tail').yawDegrees).toBe(120)
    // Ry(Δ)·Ry(yaw)·Rz·Rx = Ry(yaw+Δ)·Rz·Rx
    expect(at(turned, 'tail').pitchDegrees).toBe(25)
    expect(at(turned, 'tail').rollDegrees).toBe(-10)
    expect(at(turned, 'shoe')).toBe(rows[2])
  })

  it('scales about the position of the reference', () => {
    const scaled = scaleParts(rows, ['head', 'tail'], 'head', 2)
    expect(at(scaled, 'head')).toEqual({ ...rows[0], scale: 2 })
    expect(at(scaled, 'tail').position).toEqual([0.4, -1.8, 0.2])
    expect(at(scaled, 'tail').scale).toBe(1.2)
    expect(at(scaleParts(rows, ['tail'], 'tail', 0.001), 'tail').scale).toBe(0.01)
  })
})

describe('nudge, bounds and yaw', () => {
  it('nudges every named part along the axis', () => {
    const nudged = nudgeParts(rows, ['head', 'tail'], 2, 0.01)
    expect(at(nudged, 'head').position[2]).toBe(0.01)
    expect(at(nudged, 'tail').position[2]).toBe(0.11)
    expect(at(nudged, 'shoe')).toBe(rows[2])
  })

  it('joins the named bounds and wraps yaw into ±180 degrees', () => {
    expect(unionBounds(bounds, ['head', 'tail'])).toEqual({ min: [-0.5, -0.9, -0.5], max: [0.5, 1.1, 0.5] })
    expect(unionBounds(bounds, ['ghost'])).toBeNull()
    expect(normaliseYaw(270)).toBe(-90)
    expect(normaliseYaw(-180)).toBe(180)
    expect(normaliseYaw(180)).toBe(180)
    expect(normaliseYaw(30 + 90 * 4)).toBe(30)
  })
})
