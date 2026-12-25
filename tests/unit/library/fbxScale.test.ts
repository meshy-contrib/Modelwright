// Tripo returns a 2 m humanoid as a 1 m FBX with UnitScaleFactor 100.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { measureFbx, scaleFbxUnits, sortedSizes } from '@main/core/library/fbxScale'
import { uniformRestoreFactor } from '@main/core/library/glbScale'

const FIXTURES = path.resolve(import.meta.dirname, '..', '..', 'fixtures', 'viewer')
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(FIXTURES, name)))

describe('FBX units', () => {
  it('measures a binary FBX in metres', () => {
    const narrow = measureFbx(read('quads-7400.fbx'))
    expect(narrow).toMatchObject({ unitScaleFactor: 1, scaled: false })
    expect(sortedSizes(narrow.size!).map((v) => Math.round(v * 1000) / 1000)).toEqual([0.4, 0.6, 1])
    const wide = measureFbx(read('quads-7500.fbx'))
    expect(wide.unitScaleFactor).toBe(100)
    expect(wide.size?.map((v) => Math.round(v * 1000) / 1000)).toEqual([1.7, 0.5, 1.7])
  })

  it('scales an FBX by rewriting its unit factor', () => {
    const before = read('quads-7500.fbx')
    const after = scaleFbxUnits(before, 2.0108)
    const measured = measureFbx(after)
    expect(measured.unitScaleFactor).toBeCloseTo(201.08, 6)
    expect(measured.size?.[0]).toBeCloseTo(1.7 * 2.0108, 6)
    const offset = measureFbx(before).unitOffset!
    let differing = 0
    for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) differing++
    expect(differing).toBeGreaterThan(0)
    expect(differing).toBeLessThanOrEqual(8)
    expect(Array.from(before.subarray(0, offset))).toEqual(Array.from(after.subarray(0, offset)))
    expect(Array.from(before.subarray(offset + 8))).toEqual(Array.from(after.subarray(offset + 8)))
    expect(measureFbx(before).unitScaleFactor).toBe(100)
  })

  it('compares sizes regardless of axis order', () => {
    // Y-up source in metres, Tripo's vertices Z-up and 1 m tall
    expect(uniformRestoreFactor(sortedSizes([1.119698, 2.010847, 0.723512]), sortedSizes([0.556829, 0.359805, 1]))).toBeCloseTo(2.0108, 3)
    // 混元 returns another shape (leaning), not a uniform scale
    expect(uniformRestoreFactor(sortedSizes([1.119698, 2.010847, 0.723512]), sortedSizes([1.072649, 0.817564, 1.907677]))).toBeNull()
  })

  it('rejects an ASCII FBX and a zero factor', () => {
    expect(() => measureFbx(read('quads-ascii.fbx'))).toThrow(/binary FBX/)
    expect(() => scaleFbxUnits(read('quads-7500.fbx'), 0)).toThrow(/bad scale factor/)
  })
})
