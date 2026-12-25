import { describe, expect, it } from 'vitest'
import { PARTS_THRESHOLDS, judgeGeometry, partsTemplate, reliefThresholds } from '@shared/data/parts'
import type { PartNodeReport } from '@shared/mesh/partsReport'

const head = partsTemplate('character_humanoid').find((spec) => spec.id === 'head')
const hair = partsTemplate('character_humanoid').find((spec) => spec.id === 'hair')
if (head === undefined || hair === undefined) throw new Error('the humanoid template has no head / hair')

function report(over: Partial<PartNodeReport> = {}, band: number | null = 0.059): PartNodeReport {
  return {
    name: 'part',
    triangles: 240_000,
    boundaryEdges: 0,
    shells: 1,
    size: [0.79, 0.98, 0.84],
    holes: { flapTriangles: 0, count: 0, loops: [], ambiguousEdges: 0 },
    relief: { band, backBand: 0, triangles: 100_000 },
    paint: null,
    waviness: 0.001,
    ...over
  }
}

const levels = (checks: ReturnType<typeof judgeGeometry>): Record<string, string> => Object.fromEntries(checks.map((check) => [check.id, check.level]))

describe('judgeGeometry', () => {
  it('G1 warns on small holes and fails on larger openings', () => {
    const small = report({ boundaryEdges: 5, holes: { flapTriangles: 0, count: 1, loops: [{ edges: 5, extentShare: 0.007 }], ambiguousEdges: 0 } })
    const g1 = judgeGeometry({ report: small, spec: head, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G1_closed')
    expect(g1?.level).toBe('warn')
    expect(g1?.text.zh).toContain('1 个小洞')
    expect(g1?.value).toBe(5)
    const twoSmall = report({ boundaryEdges: 9, holes: { flapTriangles: 0, count: 2, loops: [{ edges: 5, extentShare: 0.007 }, { edges: 4, extentShare: 0.004 }], ambiguousEdges: 0 } })
    expect(levels(judgeGeometry({ report: twoSmall, spec: head, budget: 250_000, sheetAspect: null }))['G1_closed']).toBe('warn')
    const flash = report({ boundaryEdges: 5, holes: { flapTriangles: 5, count: 0, loops: [], ambiguousEdges: 0 } })
    const g1Flash = judgeGeometry({ report: flash, spec: head, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G1_closed')
    expect(g1Flash?.level).toBe('warn')
    expect(g1Flash?.text.zh).toContain('5 个飞边三角形')
    expect(g1Flash?.text.en).toContain('5 flap triangle(s)')
    for (const holes of [
      { flapTriangles: 0, count: 1, loops: [{ edges: 5, extentShare: 0.05 }], ambiguousEdges: 0 },
      { flapTriangles: 0, count: 1, loops: [{ edges: 40, extentShare: 0.005 }], ambiguousEdges: 0 },
      { flapTriangles: 2, count: 1, loops: [{ edges: 4, extentShare: 0.001 }], ambiguousEdges: 8 },
      { flapTriangles: 0, count: 0, loops: [], ambiguousEdges: 2 }
    ]) {
      const check = judgeGeometry({ report: report({ boundaryEdges: 12, holes }), spec: head, budget: 250_000, sheetAspect: null }).find((c) => c.id === 'G1_closed')
      expect(check?.level).toBe('fail')
      expect(check?.text.zh).toContain('请补全或重新生成')
    }
  })

  it('passes a clean head on every check', () => {
    const checks = judgeGeometry({ report: report(), spec: head, budget: 250_000, sheetAspect: 0.98 / 0.79 })
    expect(checks.map((check) => check.id)).toEqual(['G1_closed', 'G2_shells', 'G3_faces', 'G4_proportion', 'G5_relief', 'G6_backface', 'G7_waves'])
    expect(checks.every((check) => check.level === 'pass')).toBe(true)
    expect(checks.find((check) => check.id === 'G5_relief')?.value).toBe(0.059)
  })

  it('fails open edges and too many shells', () => {
    expect(levels(judgeGeometry({ report: report({ boundaryEdges: 2960, holes: { flapTriangles: 0, count: 2, loops: [{ edges: 2900, extentShare: 0.6 }, { edges: 60, extentShare: 0.03 }], ambiguousEdges: 0 } }), spec: head, budget: 250_000, sheetAspect: null }))['G1_closed']).toBe('fail')
    expect(levels(judgeGeometry({ report: report({ shells: 2 }), spec: head, budget: 250_000, sheetAspect: null }))['G2_shells']).toBe('fail')
    expect(levels(judgeGeometry({ report: report({ shells: 3 }), spec: hair, budget: 250_000, sheetAspect: null }))['G2_shells']).toBe('pass')
    expect(levels(judgeGeometry({ report: report({ shells: 4 }), spec: hair, budget: 250_000, sheetAspect: null }))['G2_shells']).toBe('fail')
  })

  it('warns when faces exceed the budget tolerance', () => {
    const limit = Math.round(250_000 * (1 + PARTS_THRESHOLDS.facesTolerance))
    const checks = judgeGeometry({ report: report({ triangles: limit + 1 }), spec: head, budget: 250_000, sheetAspect: null })
    expect(levels(checks)['G3_faces']).toBe('warn')
    expect(checks.some((check) => check.id === 'G4_proportion')).toBe(false)
    expect(levels(judgeGeometry({ report: report({ triangles: limit }), spec: head, budget: 250_000, sheetAspect: null }))['G3_faces']).toBe('pass')
  })

  it('warns when the proportion is over 15 % off the sheet', () => {
    // mesh aspect 0.98 / 0.79 = 1.24, 23 % off a sheet aspect of 1.6
    expect(levels(judgeGeometry({ report: report(), spec: head, budget: 250_000, sheetAspect: 1.6 }))['G4_proportion']).toBe('warn')
    expect(levels(judgeGeometry({ report: report(), spec: head, budget: 250_000, sheetAspect: 1.3 }))['G4_proportion']).toBe('pass')
  })

  it('grades the relief of the eye band', () => {
    const judge = (band: number | null, triangles = 1_000_000) =>
      judgeGeometry({ report: report({ relief: { band, backBand: 0, triangles } }, band), spec: head, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G5_relief')
    expect(judge(0.059)?.level).toBe('pass')
    expect(judge(4.669)?.level).toBe('fail')
    expect(judge(1.2)?.level).toBe('warn')
    expect(judge(null)?.level).toBe('warn')
    expect(judge(PARTS_THRESHOLDS.reliefWarn)?.level).toBe('pass')
    expect(judge(PARTS_THRESHOLDS.reliefFail)?.level).toBe('warn')
  })

  it('scales relief thresholds with mesh density', () => {
    const at95k = reliefThresholds(94_982)
    expect(at95k.warn).toBeGreaterThan(0.39)
    expect(at95k.warn).toBeCloseTo(0.5 * Math.pow(1_000_000 / 94_982, 0.8), 6)
    expect(at95k.fail).toBeCloseTo(4 * at95k.warn, 6)
    const judge = (band: number, triangles: number) =>
      judgeGeometry({ report: report({ triangles, relief: { band, backBand: 0, triangles } }, band), spec: head, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G5_relief')
    expect(judge(0.39, 94_982)?.level).toBe('pass')
    expect(judge(20, 94_982)?.level).toBe('fail')
    expect(reliefThresholds(1_000_000)).toEqual({ warn: 0.5, fail: 2 })
  })
})

describe('G3 face count', () => {
  it('accepts half to one and a half times the requested faces', () => {
    const g3 = (triangles: number): string => levels(judgeGeometry({ report: report({ triangles }), spec: head, budget: 500_000, sheetAspect: null }))['G3_faces'] ?? ''
    expect(g3(480_000)).toBe('pass')
    expect(g3(250_000)).toBe('pass')
    expect(g3(750_000)).toBe('pass')
    expect(g3(249_000)).toBe('warn')
    expect(g3(751_000)).toBe('warn')
    const low = judgeGeometry({ report: report({ triangles: 94_759 }), spec: head, budget: 500_000, sheetAspect: null }).find((check) => check.id === 'G3_faces')
    expect(low?.text.zh).toContain('不到要求的')
  })
})

describe('G6 back of the head', () => {
  const g6 = (over: Partial<PartNodeReport>, spec = head) => judgeGeometry({ report: report(over), spec, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G6_backface')

  it('grades paint on the back of a head', () => {
    const bad = g6({ paint: 0.12 })
    expect(bad?.level).toBe('fail')
    expect(bad?.text.zh).toContain('后脑有第二张脸')
    expect(bad?.value).toBe(0.12)
    expect(g6({ paint: 0.03 })?.level).toBe('warn')
    expect(g6({ paint: 0.005 })?.level).toBe('pass')
    expect(g6({ paint: 0.12 }, hair)).toBeUndefined()
  })

  it('grades carving on the back of a head', () => {
    const relief = (band: number, backBand: number, triangles: number) => ({ band, backBand, triangles })
    // two 963k heads, one smooth and one with eyes carved in front
    expect(g6({ triangles: 963_602, relief: relief(0.069, 0.019, 963_602) })?.level).toBe('pass')
    expect(g6({ triangles: 941_614, relief: relief(8.159, 0.315, 941_614) })?.level).toBe('pass')
    // two 95k heads with a second face carved on the back
    expect(g6({ triangles: 94_982, relief: relief(3.186, 3.826, 94_982) })?.level).toBe('fail')
    expect(g6({ triangles: 94_759, relief: relief(3.717, 2.25, 94_759) })?.level).toBe('fail')
    const floor = reliefThresholds(94_982).warn * PARTS_THRESHOLDS.backReliefFloor
    expect(g6({ triangles: 94_982, relief: relief(4, floor * 1.5, 94_982) })?.level).toBe('warn')
    expect(g6({ triangles: 94_982, relief: relief(0, floor * 1.5, 94_982) })?.level).toBe('fail')
    expect(g6({ triangles: 94_982, relief: relief(3.186, 3.826, 94_982), paint: 0.001 })?.level).toBe('fail')
    expect(g6({ relief: null, paint: null })?.level).toBe('warn')
  })
})

describe('G7 skull ripples', () => {
  const g7 = (back: number | null, spec = head) => judgeGeometry({ report: report({ waviness: back }), spec, budget: 250_000, sheetAspect: null }).find((check) => check.id === 'G7_waves')
  it('grades ripples on the back of a head', () => {
    expect(g7(0.00325)?.level).toBe('pass')
    expect(g7(0.00565)?.level).toBe('pass')
    expect(g7(0.0139)?.level).toBe('fail')
    expect(g7(0.0139)?.text.zh).toContain('横向波纹')
    expect(g7(0.0273)?.level).toBe('fail')
    expect(g7(0.009)?.level).toBe('warn')
    expect(g7(null)?.level).toBe('warn')
    expect(g7(0.0139, hair)).toBeUndefined()
  })
})

describe('rule scope', () => {
  it('limits G5 to G7 to heads', () => {
    // hair strands read as an eye-band relief of 19.06
    const ids = (spec: typeof head): string[] => judgeGeometry({ report: report({}, 19.06), spec, budget: 250_000, sheetAspect: null }).map((check) => check.id)
    expect(ids(head)).toEqual(['G1_closed', 'G2_shells', 'G3_faces', 'G5_relief', 'G6_backface', 'G7_waves'])
    const others = partsTemplate('character_humanoid').filter((spec) => spec !== head)
    expect(others.map((spec) => spec.id)).toEqual(['hair', 'body', 'outer', 'shoes'])
    for (const spec of others) expect(ids(spec), spec.id).toEqual(['G1_closed', 'G2_shells', 'G3_faces'])
  })

  it('G4 uses the wider horizontal extent as width', () => {
    const body = partsTemplate('character_humanoid').find((spec) => spec.id === 'body')
    if (body === undefined) throw new Error('no body spec')
    // arms along Z: 0.29 x 0.97 x 0.98 m, the front view is about as tall as wide
    const g4 = judgeGeometry({ report: report({ size: [0.29, 0.9746, 0.9838] }), spec: body, budget: 500_000, sheetAspect: 1.0 }).find((check) => check.id === 'G4_proportion')
    expect(g4?.level).toBe('pass')
    expect(g4?.value ?? 1).toBeLessThan(0.05)
  })
})
