// Caps bone influences per vertex. glTF-Transform's sortPrimitiveWeights only handles multiples of four.

import type { Accessor, Document, Primitive } from '@gltf-transform/core'

const EPSILON = 1e-4
/** Sums of 8-bit weights are off by up to 2 / 255. */
const SUM_TOLERANCE = 0.01

export interface SkinSet {
  joints: Accessor
  weights: Accessor
}

export function listSkinSets(prim: Primitive): SkinSet[] {
  const sets: SkinSet[] = []
  for (let s = 0; ; s++) {
    const joints = prim.getAttribute(`JOINTS_${s}`)
    const weights = prim.getAttribute(`WEIGHTS_${s}`)
    if (joints === null || weights === null) break
    sets.push({ joints, weights })
  }
  return sets
}

export function capInfluences(doc: Document, limit: number): void {
  const cap = Math.max(1, Math.min(4, Math.floor(limit)))
  const done = new Set<Primitive>()
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    if (mesh === null || node.getSkin() === null) continue
    for (const prim of mesh.listPrimitives()) {
      if (done.has(prim)) continue
      done.add(prim)
      const sets = listSkinSets(prim)
      const first = sets[0]
      if (first === undefined) continue
      const count = first.joints.getCount()
      const joints = new Uint16Array(count * 4)
      const weights = new Float32Array(count * 4)
      const j: number[] = []
      const w: number[] = []
      let max = 0
      let maxJoint = 0
      let repaired = false
      for (let i = 0; i < count; i++) {
        const pairs: Array<[number, number]> = []
        for (const set of sets) {
          set.joints.getElement(i, j)
          set.weights.getElement(i, w)
          for (let k = 0; k < 4; k++) {
            const weight = w[k] ?? 0
            if (weight > EPSILON) pairs.push([j[k] ?? 0, weight])
          }
        }
        if (pairs.length > max) max = pairs.length
        pairs.sort((a, b) => b[1] - a[1])
        const kept = pairs.slice(0, cap)
        let sum = 0
        for (const pair of kept) sum += pair[1]
        kept.forEach((pair, k) => {
          joints[i * 4 + k] = pair[0]
          weights[i * 4 + k] = sum > 0 ? pair[1] / sum : 0
          if (pair[0] > maxJoint) maxJoint = pair[0]
        })
        // a vertex without weights collapses to the origin: bind it to joint 0
        if (kept.length === 0) {
          weights[i * 4] = 1
          repaired = true
        } else if (Math.abs(sum - 1) > SUM_TOLERANCE) repaired = true
      }
      if (max <= cap && sets.length === 1 && !repaired) continue
      const buffer = first.joints.getBuffer()
      prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(maxJoint <= 255 ? Uint8Array.from(joints) : joints).setBuffer(buffer))
      prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(weights).setBuffer(buffer))
      for (let s = 1; s < sets.length; s++) {
        prim.setAttribute(`JOINTS_${s}`, null)
        prim.setAttribute(`WEIGHTS_${s}`, null)
      }
      for (const set of sets) {
        for (const accessor of [set.joints, set.weights]) {
          if (accessor.listParents().every((parent) => parent === doc.getRoot())) accessor.dispose()
        }
      }
    }
  }
}
