// Synthetic skins for the 接缝权重统一 tests: a three-joint chain along +Y and tubes split along one column.
import { Document } from '@gltf-transform/core'
import type { Node } from '@gltf-transform/core'

export const JOINTS = ['Root', 'Mid', 'Top']
const AT: Array<[number, number, number]> = [
  [0, 0, 0],
  [0, 0.5, 0],
  [0, 1, 0]
]
export const ROOT = 0
export const MID = 1

export interface Geometry {
  position: number[]
  joints: number[]
  weights: number[]
  indices: number[]
}

export type Weigh = (y: number, column: number) => Array<[number, number]>

/**
 * Tube along +Y with `rings` + 1 rings of `segments` + 1 corners; the last corner of a ring is a split copy of the
 * first. `capped` closes both mouths with a fan (centre corner weighed at s = -1).
 */
export function tube(weigh: Weigh, radius = 0.1, segments = 12, rings = 8, capped = false): Geometry {
  const out: Geometry = { position: [], joints: [], weights: [], indices: [] }
  for (let r = 0; r <= rings; r++) {
    const y = r / rings
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2
      out.position.push(Math.cos(a) * radius, y, Math.sin(a) * radius)
      const w = weigh(y, s)
      for (let k = 0; k < 4; k++) {
        out.joints.push(w[k]?.[0] ?? 0)
        out.weights.push(w[k]?.[1] ?? 0)
      }
    }
  }
  const row = segments + 1
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < segments; s++) {
      const a = r * row + s
      out.indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1)
    }
  if (capped) {
    // fan to the corners 0 … segments − 1, wound against the side faces; the wrap uses corner 0
    for (const [r, y] of [[0, 0], [rings, 1]] as const) {
      const centre = out.position.length / 3
      out.position.push(0, y, 0)
      const w = weigh(y, -1)
      for (let k = 0; k < 4; k++) {
        out.joints.push(w[k]?.[0] ?? 0)
        out.weights.push(w[k]?.[1] ?? 0)
      }
      for (let s = 0; s < segments; s++) {
        const a = r * row + s
        const b = r * row + ((s + 1) % segments)
        if (r === 0) out.indices.push(centre, a, b)
        else out.indices.push(centre, b, a)
      }
    }
  }
  return out
}

/** Root below the middle ring, Mid above, half and half on it. */
export const split = (y: number): Array<[number, number]> => (y < 0.5 ? [[ROOT, 1]] : y > 0.5 ? [[MID, 1]] : [[ROOT, 0.5], [MID, 0.5]])

export function character(prims: Geometry[]): { doc: Document; joints: Node[] } {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const scene = doc.createScene('Scene')
  doc.getRoot().setDefaultScene(scene)
  const joints = JOINTS.map((name) => doc.createNode(name))
  joints.forEach((node, i) => {
    const parent = i === 0 ? null : joints[i - 1]!
    const p = AT[i]!
    const pp = i === 0 ? [0, 0, 0] : AT[i - 1]!
    node.setTranslation([p[0] - pp[0]!, p[1] - pp[1]!, p[2] - pp[2]!])
    if (parent === null) scene.addChild(node)
    else parent.addChild(node)
  })
  const ibm = new Float32Array(JOINTS.length * 16)
  AT.forEach((p, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16))
  const skin = doc.createSkin('Skin').setSkeleton(joints[0]!).setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer))
  for (const node of joints) skin.addJoint(node)
  const mesh = doc.createMesh('Body')
  for (const g of prims) {
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.position)).setBuffer(buffer))
        .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(g.joints)).setBuffer(buffer))
        .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(g.weights)).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(g.indices)).setBuffer(buffer))
    )
  }
  scene.addChild(doc.createNode('Body').setMesh(mesh).setSkin(skin))
  return { doc, joints }
}

export function arrays(doc: Document): Array<Record<string, number[]>> {
  return doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .map((p) => Object.fromEntries(p.listSemantics().map((s) => [s, Array.from(p.getAttribute(s)!.getArray()!)])))
}

/**
 * Two triangles in one primitive that touch along (0, 0.4, 0)–(0, 0.6, 0) with opposite winding. The left one rides
 * Root, the right one Mid.
 */
export function touchingPanels(): Geometry {
  return {
    position: [0, 0.4, 0, 0, 0.6, 0, -0.1, 0.5, 0, 0, 0.6, 0, 0, 0.4, 0, 0.1, 0.5, 0],
    joints: [ROOT, 0, 0, 0, ROOT, 0, 0, 0, ROOT, 0, 0, 0, MID, 0, 0, 0, MID, 0, 0, 0, MID, 0, 0, 0],
    weights: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    indices: [0, 1, 2, 3, 4, 5]
  }
}

/**
 * Two panels touching along x = 0, y 0.6 → 0.8, above the Mid joint at 0.5. The edge has `cuts` + 1 pieces, its
 * corners are split copies. x < 0 rides Root, x > 0 rides Mid. `shuffle` seeds a permutation of corners and triangles.
 */
export function subdividedPanels(cuts = 1, shuffle = 0): Geometry {
  const ys = Array.from({ length: cuts + 2 }, (_, i) => 0.6 + (0.2 * i) / (cuts + 1))
  const position: number[] = []
  const joints: number[] = []
  const weights: number[] = []
  const indices: number[] = []
  const panel = (side: -1 | 1, joint: number): void => {
    const base = position.length / 3
    for (const x of [0, side * 0.1]) for (const y of ys) {
      position.push(x, y, 0)
      joints.push(joint, 0, 0, 0)
      weights.push(1, 0, 0, 0)
    }
    const n = ys.length
    for (let i = 0; i < n - 1; i++) {
      const a = base + i // inner, lower
      const b = base + i + 1 // inner, upper
      const c = base + n + i // outer, lower
      const d = base + n + i + 1 // outer, upper
      // both panels face +Z, so the shared edge has opposite winding
      if (side === -1) indices.push(a, b, c, c, b, d)
      else indices.push(a, c, b, b, c, d)
    }
  }
  panel(-1, ROOT)
  panel(1, MID)
  if (shuffle === 0) return { position, joints, weights, indices }
  let seed = shuffle
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const count = position.length / 3
  const order = Array.from({ length: count }, (_, i) => i).sort(() => next() - 0.5)
  const newOf = new Array<number>(count)
  order.forEach((old, i) => (newOf[old] = i))
  const out: Geometry = { position: [], joints: [], weights: [], indices: [] }
  for (const old of order) {
    out.position.push(position[old * 3]!, position[old * 3 + 1]!, position[old * 3 + 2]!)
    out.joints.push(...joints.slice(old * 4, old * 4 + 4))
    out.weights.push(...weights.slice(old * 4, old * 4 + 4))
  }
  const tris = Array.from({ length: indices.length / 3 }, (_, t) => [newOf[indices[t * 3]!]!, newOf[indices[t * 3 + 1]!]!, newOf[indices[t * 3 + 2]!]!]).sort(() => next() - 0.5)
  for (const [a, b, c] of tris) {
    const r = Math.floor(next() * 3)
    const t = [a!, b!, c!]
    out.indices.push(t[r]!, t[(r + 1) % 3]!, t[(r + 2) % 3]!)
  }
  return out
}
