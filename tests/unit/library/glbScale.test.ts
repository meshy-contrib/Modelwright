// Tripo normalises an uploaded model to 1 m.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCALE_NODE_NAME, importScaleOf, rigRestoreFactor, scaleGlbRoots, uniformRestoreFactor } from '@main/core/library/glbScale'

const CUBE = new Uint8Array(readFileSync(path.resolve('tests/fixtures/models/cube.glb')))

function parse(bytes: Uint8Array): { json: { scene?: number; scenes: Array<{ nodes: number[] }>; nodes: Array<{ name?: string; scale?: number[]; children?: number[] }> }; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(view.getUint32(8, true)).toBe(bytes.byteLength)
  const jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)))
  const binLength = view.getUint32(20 + jsonLength, true)
  return { json, bin: bytes.subarray(28 + jsonLength, 28 + jsonLength + binLength) }
}

describe('scaleGlbRoots', () => {
  it('puts the scene roots under one scaled node', () => {
    const before = parse(CUBE)
    const scaled = scaleGlbRoots(CUBE, 2.0108)
    const after = parse(scaled)
    const scene = after.json.scenes[after.json.scene ?? 0]!
    expect(scene.nodes).toHaveLength(1)
    const wrapper = after.json.nodes[scene.nodes[0]!]!
    expect(wrapper).toMatchObject({ name: SCALE_NODE_NAME, scale: [2.0108, 2.0108, 2.0108] })
    expect(wrapper.children).toEqual(before.json.scenes[before.json.scene ?? 0]!.nodes)
    expect(after.json.nodes).toHaveLength(before.json.nodes.length + 1)
    expect(Buffer.from(after.bin.subarray(0, before.bin.byteLength)).equals(Buffer.from(before.bin))).toBe(true)
    expect(scaled.byteLength % 4).toBe(0)
  })

  it('rejects a bad factor and a file that is not a GLB', () => {
    expect(() => scaleGlbRoots(CUBE, 0)).toThrow()
    expect(() => scaleGlbRoots(CUBE, Number.NaN)).toThrow()
    expect(() => scaleGlbRoots(new TextEncoder().encode('not a glb file at all'), 2)).toThrow()
  })
})

describe('uniformRestoreFactor', () => {
  it('returns the factor of a uniform rescale', () => {
    const factor = uniformRestoreFactor([1.119698, 2.010847, 0.723512], [0.556829, 1, 0.359805])
    expect(factor).toBeCloseTo(2.0109, 3)
    expect(uniformRestoreFactor([1, 2, 0.7], [1, 2, 0.7])).toBeCloseTo(1, 6)
  })

  it('returns null for non-uniform or tiny sizes', () => {
    expect(uniformRestoreFactor([1, 2, 0.7], [0.5, 1, 0.5])).toBeNull()
    expect(uniformRestoreFactor([0.001, 0.001, 0.001], [0.5, 1, 0.5])).toBeNull()
  })
})

// The task record holds the normalize_scale of the import.
describe('rig scale restore', () => {
  // 1.75 m tall on the ground, longest side 1.770 m; the rig comes back 1 m long, on the ground
  const source = [0.345458, 1.75, 1.770225]
  const delivered = [0.195149, 0.988575, 1]
  const importScale = 0.564900040882923

  it('reads the import scale and drops bad values', () => {
    expect(importScaleOf({ scale: 0.5, translation: [1, 2, 3] })).toBe(0.5)
    expect(importScaleOf({ scale: 0 })).toBeNull()
    expect(importScaleOf({ scale: '0.5' })).toBeNull()
    expect(importScaleOf(null)).toBeNull()
  })

  it('uses the recorded factor when the measurement agrees', () => {
    expect(rigRestoreFactor(source, delivered, importScale)).toBeCloseTo(1.770225, 5)
  })

  it('uses the measured factor when the record disagrees', () => {
    expect(rigRestoreFactor(source, delivered, importScale * 1.1)).toBeCloseTo(1.770225, 4)
  })

  it('uses the measured factor without a record', () => {
    expect(rigRestoreFactor([1.119698, 2.010847, 0.723512], [0.556829, 1, 0.359805], null)).toBeCloseTo(2.0109, 3)
    expect(rigRestoreFactor(source, source, null)).toBeNull()
    expect(rigRestoreFactor(source, source, 1)).toBeNull()
    expect(rigRestoreFactor(source, [0.3, 0.988575, 1], null)).toBeNull()
  })

  it('uses the recorded factor for a rig in another pose', () => {
    // T-posed result of an A-posed source: the arms widen the box
    expect(rigRestoreFactor(source, [0.5, 0.988575, 1], importScale)).toBeCloseTo(1.770225, 5)
  })
})

