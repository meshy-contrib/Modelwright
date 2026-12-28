import { describe, expect, it } from 'vitest'
import { analyzeNeurons, neuronClips } from '@shared/mesh/neuronRig'
import { watershedBlobs } from '@shared/mesh/voxel'
import type { VoxelGrid } from '@shared/mesh/voxel'
import type { Vec3 } from '@shared/common'

/** Closed capsules between two points, a sphere where both are the same. */
function capsules(shapes: ReadonlyArray<readonly [Vec3, Vec3, number]>): { position: Float32Array; indices: Uint32Array } {
  const SEGMENTS = 16, RINGS = 6
  const position: number[] = [], indices: number[] = []
  for (const [a, b, radius] of shapes) {
    const base = position.length / 3
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1
    const w: Vec3 = a.every((x, i) => x === b[i]) ? [0, 1, 0] : [(b[0] - a[0]) / length, (b[1] - a[1]) / length, (b[2] - a[2]) / length]
    // u and v span the cross-section
    const flat = Math.hypot(w[0], w[1])
    const u: Vec3 = flat > 1e-6 ? [w[1] / flat, -w[0] / flat, 0] : [1, 0, 0]
    const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]]
    const rows = 2 * (RINGS + 1)
    for (let row = 0; row < rows; row++) {
      const upper = row > RINGS
      const centre = upper ? b : a
      const pitch = (upper ? row - RINGS - 1 : row - RINGS) * (Math.PI / 2 / RINGS)
      for (let s = 0; s < SEGMENTS; s++) {
        const turn = (s / SEGMENTS) * 2 * Math.PI
        for (let k = 0; k < 3; k++) position.push(centre[k]! + radius * (Math.cos(pitch) * (Math.cos(turn) * u[k]! + Math.sin(turn) * v[k]!) + Math.sin(pitch) * w[k]!))
      }
    }
    for (let row = 0; row < rows - 1; row++) {
      for (let s = 0; s < SEGMENTS; s++) {
        const i = base + row * SEGMENTS + s, j = base + row * SEGMENTS + ((s + 1) % SEGMENTS)
        indices.push(i, j, j + SEGMENTS, i, j + SEGMENTS, i + SEGMENTS)
      }
    }
  }
  return { position: new Float32Array(position), indices: new Uint32Array(indices) }
}

const TORSO: [Vec3, Vec3, number] = [[0, 0.8, 0], [0, 1.1, 0], 0.3]
const HEAD: Array<[Vec3, Vec3, number]> = [[[0, 1.1, 0], [0, 1.65, 0], 0.09], [[0, 1.65, 0], [0, 1.65, 0], 0.2]]
const LIMBS = [1, -1].flatMap((side): Array<[Vec3, Vec3, number]> => [
  [[side * 0.24, 1.1, 0], [side * 0.62, 0.65, 0], 0.07],
  [[side * 0.14, 0.8, 0], [side * 0.14, 0.12, 0], 0.12],
  [[side * 0.14, 0.12, 0], [side * 0.14, 0.12, 0.1], 0.12]
])

describe('watershedBlobs', () => {
  it('merges two peaks across a high saddle beside a separate piece', () => {
    const depth = new Float32Array([10, 9.5, 9, 9.5, 10, 0, 3, 3, 3])
    const grid = { nx: depth.length, ny: 1, nz: 1 } as VoxelGrid
    const blobs = watershedBlobs(grid, Uint8Array.from(depth, (d) => (d > 0 ? 1 : 0)), depth, 0.8)
    expect(blobs.sizes.slice(1)).toEqual([5, 3])
  })
})

describe('neuronClips', () => {
  it('ends the action clip with every segment back at rest', () => {
    const { position, indices } = capsules([TORSO, ...HEAD, ...LIMBS])
    const model = analyzeNeurons(position, indices)
    const action = neuronClips(model).find((clip) => clip.name === 'action')!
    const turns = action.tracks.filter((track) => track.path === 'rotation')
    expect(turns.some((track) => model.joints[track.joint]!.segment > 0)).toBe(true)
    for (const track of turns) {
      const last = track.values.subarray(track.values.length - 4)
      expect(Math.hypot(last[0]!, last[1]!, last[2]!), model.joints[track.joint]!.name).toBeLessThan(1e-6)
      // and it does move in between
      const middle = track.values.subarray(Math.floor(track.times.length / 2) * 4, Math.floor(track.times.length / 2) * 4 + 3)
      expect(Math.hypot(middle[0]!, middle[1]!, middle[2]!)).toBeGreaterThan(1e-3)
    }
  })
})

describe('analyzeNeurons', () => {
  it('finds head, arms and legs of a symmetric biped', () => {
    const { position, indices } = capsules([TORSO, ...HEAD, ...LIMBS])
    const { analysis } = analyzeNeurons(position, indices)
    expect(analysis.verdict).toBe('humanoid')
    expect(analysis.neurons.map((neuron) => neuron.id)).toEqual(['head_C1', 'arm_L1', 'arm_R1', 'leg_L1', 'leg_R1'])
  })

  it('finds a round head without arms and legs', () => {
    const verdictOf = (shapes: Array<[Vec3, Vec3, number]>): [string, string[]] => {
      const { position, indices } = capsules(shapes)
      const { analysis } = analyzeNeurons(position, indices)
      return [analysis.verdict, analysis.neurons.map((neuron) => neuron.id)]
    }
    expect(verdictOf([TORSO, ...HEAD])).toEqual(['ok', ['head_C1']])
    expect(verdictOf([[[0, 0.3, 0], [0, 0.3, 0], 0.3], [[0, 0.6, 0], [0, 1.6, 0], 0.12]])).toEqual(['rigid', []])
  })
})
