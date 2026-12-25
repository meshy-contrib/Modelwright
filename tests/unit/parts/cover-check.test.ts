import { describe, expect, it } from 'vitest'
import { COVER, DEFAULT_FACE_REGION, MIN_SAMPLES, coverMetrics, coverVerdict, faceRegionProblem, headZone, limitedVerdict } from '@shared/parts/coverCheck'

describe('headZone', () => {
  const r = DEFAULT_FACE_REGION
  it('classifies the front between chin and brow as face', () => {
    expect(headZone(0.4, 0.5, 0.9, r)).toBe('face')
    expect(headZone(0.4, 0.5 + r.halfWidth - 0.01, 0.5, r)).toBe('face')
  })
  it('classifies everything above the brow as scalp', () => {
    expect(headZone(r.top + 0.05, 0.5, 0.9, r)).toBe('scalp')
    expect(headZone(0.95, 0.1, -0.9, r)).toBe('scalp')
  })
  it('splits the back of the head into scalp and nape', () => {
    expect(headZone(0.45, 0.5, -0.8, r)).toBe('scalp')
    expect(headZone(0.2, 0.5, -0.8, r)).toBe('other')
  })
  it('classifies sides, ears and neck as other', () => {
    expect(headZone(0.4, 0.95, 0.0, r)).toBe('other')
    expect(headZone(0.4, 0.5 + r.halfWidth + 0.05, 0.9, r)).toBe('other')
    expect(headZone(0.05, 0.5, 0.9, r)).toBe('other')
  })
})

describe('cover metrics', () => {
  it('measures face from the front and scalp from every view', () => {
    const m = coverMetrics([
      { id: 'front', front: true, face: 1000, faceVisible: 950, scalp: 200, scalpShown: 0 },
      { id: 'back', front: false, face: 0, faceVisible: 0, scalp: 800, scalpShown: 40 },
      { id: 'left', front: false, face: 300, faceVisible: 0, scalp: 0, scalpShown: 0 }
    ])
    expect(m.faceVisible).toBeCloseTo(0.95, 9)
    expect(m.scalpShown).toBeCloseTo(0.04, 9)
    expect(m.faceSamples).toBe(1000)
    expect(m.scalpSamples).toBe(1000)
    expect(coverVerdict(m)).toBe('pass')
  })
  it('grades the cover as pass, warn or fail', () => {
    const at = (face: number, scalp: number) => ({ faceVisible: face, scalpShown: scalp, faceSamples: 5000, scalpSamples: 5000 })
    expect(coverVerdict(at(COVER.pass.face, COVER.pass.scalp))).toBe('pass')
    expect(coverVerdict(at(0.8, 0.1))).toBe('warn')
    expect(coverVerdict(at(0.99, 0.37))).toBe('fail')
    expect(coverVerdict(at(0.5, 0))).toBe('fail')
  })
  it('returns unknown without face or scalp samples', () => {
    const empty = coverMetrics([])
    expect(empty.faceVisible).toBeNull()
    expect(empty.scalpShown).toBeNull()
    expect(coverVerdict(empty)).toBe('unknown')
    const noFace = coverMetrics([{ id: 'front', front: true, face: 0, faceVisible: 0, scalp: 1000, scalpShown: 5 }])
    expect(noFace.faceVisible).toBeNull()
    expect(coverVerdict(noFace)).toBe('unknown')
  })
  it('returns unknown below the minimum sample count', () => {
    const thin = coverMetrics([{ id: 'front', front: true, face: MIN_SAMPLES - 1, faceVisible: MIN_SAMPLES - 1, scalp: 5000, scalpShown: 0 }])
    expect(coverVerdict(thin)).toBe('unknown')
  })
  it('lowers a pass to warn for a transparent part', () => {
    expect(limitedVerdict('pass', { transparent: true })).toBe('warn')
    expect(limitedVerdict('fail', { transparent: true })).toBe('fail')
    expect(limitedVerdict('unknown', { transparent: true })).toBe('unknown')
    expect(limitedVerdict('pass', { transparent: false })).toBe('pass')
  })
})

describe('faceRegionProblem', () => {
  it('checks the order and half width of the region', () => {
    expect(faceRegionProblem(DEFAULT_FACE_REGION)).toBeNull()
    expect(faceRegionProblem({ bottom: 0.9, top: 0.68, halfWidth: 0.36 })).toBe('order')
    expect(faceRegionProblem({ bottom: 0.68, top: 0.68, halfWidth: 0.36 })).toBe('order')
    expect(faceRegionProblem({ bottom: 0.15, top: 0.68, halfWidth: 0 })).toBe('width')
    expect(faceRegionProblem({ bottom: 0.15, top: 0.68, halfWidth: 0.6 })).toBe('width')
  })
})
