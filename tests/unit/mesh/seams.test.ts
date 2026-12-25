import { describe, expect, it } from 'vitest'
import { weightFixRequestSchema } from '@shared/ipc/schemas'
import { cornerAngle, groupPositions, influenceL1, influencesOf, quantizeWeights, SEAM_GAP_MM, SEAM_GAP_MM_MAX, SEAM_GAP_MM_MIN, surfaceSheets, unifyInfluences } from '@shared/mesh/seams'
import { weightFixRequestWithSeams } from '@shared/mesh/skirtFix'
import type { WeightFixRequest } from '@shared/mesh/skirtFix'
import { runSeams } from '@main/workers/mesh/seams'
import { arrays, character, MID, ROOT, split, subdividedPanels, touchingPanels, tube } from './seamFixtures'
import type { Geometry } from './seamFixtures'

describe('seam rules', () => {
  it('groups positions a float step apart', () => {
    const positions = [0, 0, 0, 1e-9, 0, 0, 1e-4, 0, 0, 1, 1, 1]
    const { groupOf, groups } = groupPositions(positions, 4, 1e-6 * Math.sqrt(3))
    expect(groups).toBe(3)
    expect(groupOf[0]).toBe(groupOf[1])
    expect(groupOf[2]).not.toBe(groupOf[0])
  })

  it('separates fans that touch at a single point', () => {
    // two triangles sharing the edge 0-1, split at point 0 (corners 0 and 3), and a third touching only point 0
    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, /* split copy of 0 */ 0, 0, 0, 0, -1, 0, /* the toucher */ -1, -1, 0, 0, 0, 0, -1, 0, 0]
    const triangles = [0, 1, 2, 3, 4, 1, 6, 7, 5]
    const { groupOf, groups } = groupPositions(positions, 8, 1e-9)
    const sheets = surfaceSheets(groupOf, groups, triangles)
    const at0 = sheets.sheetCorners.filter((_, id) => sheets.sheetGroup[id] === groupOf[0])
    expect([...at0].sort((a, b) => b.length - a.length)).toEqual([[0, 3], [6]])
  })

  it('normalises and merges joint influences', () => {
    const a = influencesOf([2, 2, 5, 0], [0.25, 0.25, 0.5, 0], 4, 0)
    expect(a).toEqual({ joints: [2, 5], weights: [0.5, 0.5] })
    expect(influenceL1(a, { joints: [2], weights: [1] })).toBeCloseTo(1, 12)
  })

  it('averages weights by corner angle and keeps the top four', () => {
    const lists = [
      { joints: [1], weights: [1] },
      { joints: [2], weights: [1] }
    ]
    const unified = unifyInfluences(lists, [Math.PI * 1.5, Math.PI * 0.5], 4)
    expect(unified.joints).toEqual([1, 2])
    expect(unified.weights[0]).toBeCloseTo(0.75, 12)
    const many = unifyInfluences([{ joints: [1, 2, 3, 4, 5], weights: [0.3, 0.25, 0.2, 0.15, 0.1] }], [1], 4)
    expect(many.joints).toEqual([1, 2, 3, 4])
    expect(many.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)
    expect(cornerAngle([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2], 0)).toBeCloseTo(Math.PI / 2, 12)
  })

  it('quantises weights to an exact sum', () => {
    expect(quantizeWeights([1 / 3, 1 / 3, 1 / 3, 0], 255).reduce((s, x) => s + x, 0)).toBe(255)
    expect(quantizeWeights([0.5, 0.5, 0, 0], 65535)).toEqual([32768, 32767, 0, 0])
  })

  it('adds the seam gap to a weight fix request', () => {
    const parts: WeightFixRequest = { version: 1, anchors: [{ node: 'tail', joint: 'Pelvis', part: 'tail' }], skirt: null }
    expect(weightFixRequestWithSeams(parts, null)).toBe(parts)
    expect('seams' in weightFixRequestWithSeams(parts, null)!).toBe(false)
    expect(weightFixRequestWithSeams(null, null)).toBeNull()
    expect(weightFixRequestWithSeams(null, SEAM_GAP_MM)).toEqual({ version: 1, anchors: [], skirt: null, seams: { gapMm: SEAM_GAP_MM } })
    expect(weightFixRequestWithSeams(parts, 0.5)).toEqual({ ...parts, seams: { gapMm: 0.5 } })
    expect(weightFixRequestWithSeams(null, 0)!.seams!.gapMm).toBe(SEAM_GAP_MM_MIN)
    expect(weightFixRequestWithSeams(null, 1000)!.seams!.gapMm).toBe(SEAM_GAP_MM_MAX)
    expect(weightFixRequestSchema.safeParse(weightFixRequestWithSeams(parts, 0.5)).success).toBe(true)
    expect(weightFixRequestSchema.safeParse({ ...parts, seams: { gapMm: 0 } }).success).toBe(false)
    expect(weightFixRequestSchema.parse(parts)).toEqual(parts)
    expect('seams' in weightFixRequestSchema.parse(parts)).toBe(false)
  })
})

describe('seam repair', () => {
  it('repairs a seam that opens in motion', () => {
    // on the middle ring one side of the split is Root, the other Mid; the tube is capped
    const seam = tube((y, s) => (y === 0.5 && s === 0 ? [[ROOT, 1]] : y === 0.5 && s === 12 ? [[MID, 1]] : split(y)), 0.1, 12, 8, true)
    const { doc } = character([seam])
    const before = arrays(doc)
    const o = runSeams(doc, { gapMm: 1 })
    expect(o.detected).toBe(1)
    expect(o.confirmed).toBe(1)
    expect(o.repaired).toBe(1)
    // 0.1 m from the Mid joint, turned 30°: 2 · sin 15° · 0.1 = 51.8 mm
    expect(o.before.maxGapMm).toBeGreaterThan(40)
    expect(o.after.repairedMaxGapMm).toBeLessThan(1e-6)
    expect(o.bones.sort()).toEqual(['Mid', 'Root'])
    const row = 13
    const corners = [4 * row, 4 * row + 12]
    const after = arrays(doc)
    expect(after[0]!.POSITION).toEqual(before[0]!.POSITION)
    expect(after[0]!.JOINTS_0!.length).toBe(before[0]!.JOINTS_0!.length)
    const differs = (key: string): number[] => {
      const out = new Set<number>()
      after[0]![key]!.forEach((x, i) => {
        if (x !== before[0]![key]![i]) out.add(Math.floor(i / 4))
      })
      return [...out].sort((a, b) => a - b)
    }
    expect(differs('JOINTS_0').every((v) => corners.includes(v))).toBe(true)
    expect(differs('WEIGHTS_0')).toEqual(corners)
    for (const corner of corners) {
      const { joints, weights } = influencesOf(after[0]!.JOINTS_0!, after[0]!.WEIGHTS_0!, 4, corner)
      expect(joints).toEqual([ROOT, MID])
      expect(weights[0]).toBeCloseTo(0.5, 6)
    }
    expect(runSeams(doc, { gapMm: 1 }).detected).toBe(0)
    expect(arrays(doc)).toEqual(after)
  })

  it('skips a seam with float-level weight differences', () => {
    const seam = tube((y, s) => (y === 0.5 && s === 12 ? [[ROOT, 0.500005], [MID, 0.499995]] : split(y)))
    const { doc } = character([seam])
    const before = arrays(doc)
    expect(runSeams(doc, { gapMm: 1 })).toMatchObject({ detected: 1, confirmed: 0, repaired: 0 })
    expect(arrays(doc)).toEqual(before)
  })

  it('keeps surfaces that touch or overlap separate', () => {
    const g: Geometry = { position: [], joints: [], weights: [], indices: [] }
    const add = (p: number[], joint: number): number => {
      g.position.push(...p)
      g.joints.push(joint, 0, 0, 0)
      g.weights.push(1, 0, 0, 0)
      return g.position.length / 3 - 1
    }
    for (const [joint, dy] of [
      [ROOT, -0.1],
      [MID, 0.1]
    ] as const) {
      const tip = add([0.1, 0.5, 0], joint)
      const ring: number[] = []
      for (let s = 0; s < 6; s++) {
        const a = (s / 6) * Math.PI * 2
        ring.push(add([0.1 + Math.cos(a) * 0.05, 0.5 + dy, Math.sin(a) * 0.05], joint))
      }
      for (let s = 0; s < 6; s++) g.indices.push(tip, ring[s]!, ring[(s + 1) % 6]!)
    }
    for (const joint of [ROOT, MID]) {
      const grid: number[] = []
      for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) grid.push(add([-0.1 + 0.1 * i, 0.4 + 0.1 * j, 0.2], joint))
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          const a = grid[i * 3 + j]!
          g.indices.push(a, grid[(i + 1) * 3 + j]!, grid[i * 3 + j + 1]!, grid[i * 3 + j + 1]!, grid[(i + 1) * 3 + j]!, grid[(i + 1) * 3 + j + 1]!)
        }
    }
    const { doc } = character([g])
    const before = arrays(doc)
    expect(runSeams(doc, { gapMm: 1 }).detected).toBe(0)
    expect(arrays(doc)).toEqual(before)
  })

  it('treats a garment primitive separately from the body', () => {
    const body = tube((y) => split(y))
    const garment = tube(() => [[MID, 1]])
    const { doc } = character([body, garment])
    const before = arrays(doc)
    expect(runSeams(doc, { gapMm: 1 }).detected).toBe(0)
    expect(arrays(doc)).toEqual(before)
  })
})

// Two open panels that touch along an edge look like a split seam. Only closed fans are repaired.
describe('open and closed fans', () => {
  it('tells open fans from closed ones', () => {
    const g = touchingPanels()
    const { groupOf, groups } = groupPositions(g.position, 6, 1e-9)
    expect(groups).toBe(4)
    const sheets = surfaceSheets(groupOf, groups, g.indices)
    const ends = new Set(sheets.sheetGroup.filter((_, id) => sheets.sheetCorners[id]!.length === 2))
    expect(ends.size).toBe(2)
    sheets.sheetGroup.forEach((group, id) => {
      if (ends.has(group)) expect(sheets.openFan[id]).toBe(1)
    })
    const seamColumn = (t: ReturnType<typeof tube>) => {
      const tg = groupPositions(t.position, t.position.length / 3, 1e-9)
      const ts = surfaceSheets(tg.groupOf, tg.groups, t.indices)
      return (y: number): number[] =>
        ts.sheetCorners.flatMap(([v], id) => (Math.abs(t.position[v! * 3 + 1]! - y) < 1e-9 && Math.abs(t.position[v! * 3]! - 0.1) < 1e-9 ? [ts.openFan[id]!] : []))
    }
    const closed = seamColumn(tube(split, 0.1, 12, 8, true))
    expect(closed(0.5)).toEqual([0])
    expect(closed(0)).toEqual([0])
    // open tube: the seam column runs out to the open mouths, so all of it counts as open
    const open = seamColumn(tube(split))
    expect(open(0)).toEqual([1])
    expect(open(1)).toEqual([1])
    expect(open(0.5)).toEqual([1])
  })

  it('reports touching panels and leaves them unrepaired', () => {
    const { doc } = character([touchingPanels()])
    const before = arrays(doc)
    const o = runSeams(doc, { gapMm: 1 })
    expect(o).toMatchObject({ detected: 2, confirmed: 2, repaired: 0 })
    expect(o.before.maxGapMm).toBeGreaterThan(1)
    expect(arrays(doc)).toEqual(before)
  })

  it('repairs a seam on a closed tube and skips it on an open one', () => {
    const weigh = (y: number, s: number): Array<[number, number]> => ((y === 0.5 || y === 0) && s === 0 ? [[ROOT, 1]] : (y === 0.5 || y === 0) && s === 12 ? [[MID, 1]] : split(y))
    expect(runSeams(character([tube(weigh, 0.1, 12, 8, true)]).doc, { gapMm: 1 })).toMatchObject({ detected: 2, repaired: 2 })
    const { doc } = character([tube(weigh)])
    const before = arrays(doc)
    expect(runSeams(doc, { gapMm: 1 })).toMatchObject({ detected: 2, confirmed: 2, repaired: 0 })
    expect(arrays(doc)).toEqual(before)
  })
})

// On a subdivided edge the middle positions look closed. Openness spreads along the split seam from the ends.
describe('open seam chains', () => {
  for (const cuts of [1, 2, 3])
    for (const shuffle of [0, 7, 1234567]) {
      it(`skips ${cuts}-cut panels ${shuffle === 0 ? 'as built' : `shuffled ${shuffle}`}`, () => {
        const g = subdividedPanels(cuts, shuffle)
        expect(g.position.length / 3).toBe(4 * (cuts + 2))
        const { doc } = character([g])
        const before = arrays(doc)
        expect(runSeams(doc, { gapMm: 1 })).toMatchObject({ detected: cuts + 2, confirmed: cuts + 2, repaired: 0 })
        expect(arrays(doc)).toEqual(before)
      })
    }
})
