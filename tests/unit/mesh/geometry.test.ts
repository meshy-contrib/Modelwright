import { beforeAll, describe, expect, it } from 'vitest'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import type { TopologyReport } from '@shared/domain/asset'
import { fitBox, fitCapsule, fitColliders, fitSphere } from '@main/workers/mesh/colliders'
import {
  compactPrim,
  computeSmoothNormals,
  concatGeometry,
  flatShadePrim,
  joinByMaterial,
  reorderPrim,
  splitByVertexLimit,
  totalTriangles,
  vertexCount,
  weldPrim
} from '@main/workers/mesh/geometry'
import type { WorkPrim } from '@main/workers/mesh/geometry'
import { convexHull } from '@main/workers/mesh/hull'
import { buildLods } from '@main/workers/mesh/lods'
import { applyPlanToPoint, bakeNormalize, boundsOfPrims, flattenBottom, planNormalize } from '@main/workers/mesh/normalize'
import { simplifyPrims, simplifyToHardCap, simplifyWithinError } from '@main/workers/mesh/simplify'
import { boundaryLoops, buildTopology, capHoles, fixTopology, flapTriangles, trimFlaps } from '@main/workers/mesh/topology'
import { box, uvSphere } from './helpers'
import type { RawMesh } from './helpers'

beforeAll(async () => {
  await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready])
})

function prim(mesh: RawMesh, options: { uv?: boolean; normal?: boolean } = {}): WorkPrim {
  return {
    material: null,
    position: new Float32Array(mesh.position),
    normal: options.normal === false ? null : new Float32Array(mesh.normal),
    uv0: options.uv === false ? null : new Float32Array(mesh.uv),
    uv1: null,
    color: null,
    indices: new Uint32Array(mesh.indices)
  }
}

function analyzeTopology(prims: readonly WorkPrim[]): TopologyReport {
  const { position, indices } = concatGeometry(prims)
  return buildTopology(position, indices).report
}

function flip(p: WorkPrim): WorkPrim {
  for (let t = 0; t < p.indices.length; t += 3) {
    const b = p.indices[t + 1]!
    p.indices[t + 1] = p.indices[t + 2]!
    p.indices[t + 2] = b
  }
  if (p.normal) for (let i = 0; i < p.normal.length; i++) p.normal[i] = -p.normal[i]!
  return p
}

describe('weld, compact and reorder', () => {
  it('welds identical vertices and keeps seams', () => {
    // two triangles sharing an edge, six separate vertices, one shared corner with another UV
    const p: WorkPrim = {
      material: null,
      position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
      normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uv0: new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0.5, 0.5]),
      uv1: null,
      color: null,
      indices: new Uint32Array([0, 1, 2, 3, 4, 5])
    }
    weldPrim(p)
    expect(vertexCount(p)).toBe(5)
    expect([...p.indices]).toEqual([0, 1, 2, 1, 3, 4])
    expect([...p.uv0!.slice(8, 10)]).toEqual([0.5, 0.5])
    weldPrim(p)
    expect(vertexCount(p)).toBe(5)
  })

  it('treats -0 and +0 as the same value', () => {
    const p: WorkPrim = {
      material: null,
      position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -0, 0, -0, 1, 0, 0, 0, 1, 0]),
      normal: null,
      uv0: null,
      uv1: null,
      color: null,
      indices: new Uint32Array([0, 1, 2, 3, 4, 5])
    }
    weldPrim(p)
    expect(vertexCount(p)).toBe(3)
  })

  it('compacts and reorders vertices without changing the surface', () => {
    const p = prim(uvSphere(8, 16, 1, [0, 0, 0]))
    const before = analyzeTopology([p])
    p.indices = p.indices.slice(0, 60)
    compactPrim(p)
    expect(p.indices.length).toBe(60)
    expect(vertexCount(p)).toBeLessThan(153)
    expect(Math.max(...p.indices)).toBe(vertexCount(p) - 1)

    const q = prim(uvSphere(8, 16, 1, [0, 0, 0]))
    reorderPrim(q)
    const after = analyzeTopology([q])
    expect(after.triangles).toBe(before.triangles)
    expect(after.components[0]!.signedVolume).toBeCloseTo(before.components[0]!.signedVolume, 5)
    expect(q.uv0!.length / 2).toBe(vertexCount(q))
  })

  it('joins primitives per material and fills missing attributes', () => {
    const a = prim(box([0, 0, 0], [1, 1, 1]))
    const b = prim(box([2, 0, 0], [3, 1, 1]), { uv: false, normal: false })
    const joined = joinByMaterial([a, b])
    expect(joined).toHaveLength(1)
    expect(vertexCount(joined[0]!)).toBe(48)
    expect(totalTriangles(joined)).toBe(24)
    expect(joined[0]!.uv0!.length).toBe(96)
    const n = joined[0]!.normal!
    for (let i = 72; i < n.length; i += 3) expect(Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!)).toBeCloseTo(1, 5)
  })

  it('computes smooth and flat normals', () => {
    const p = prim(uvSphere(12, 24, 2, [0, 0, 0]), { normal: false })
    computeSmoothNormals(p)
    for (let i = 0; i < p.position.length; i += 3) {
      const dot = (p.position[i]! * p.normal![i]! + p.position[i + 1]! * p.normal![i + 1]! + p.position[i + 2]! * p.normal![i + 2]!) / 2
      expect(dot).toBeGreaterThan(0.95)
    }
    const triangles = p.indices.length / 3
    flatShadePrim(p)
    expect(vertexCount(p)).toBe(triangles * 3)
    for (let t = 0; t < triangles; t++) {
      expect([...p.normal!.slice(t * 9, t * 9 + 3)]).toEqual([...p.normal!.slice(t * 9 + 3, t * 9 + 6)])
    }
  })

  it('splits a mesh by vertex limit', () => {
    const p = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    reorderPrim(p)
    const triangles = totalTriangles([p])
    const groups = splitByVertexLimit([p], 1000)
    expect(groups.length).toBeGreaterThan(3)
    let total = 0
    for (const group of groups) {
      let verts = 0
      for (const piece of group) {
        verts += vertexCount(piece)
        total += piece.indices.length / 3
        expect(Math.max(...piece.indices)).toBeLessThan(vertexCount(piece))
      }
      expect(verts).toBeLessThanOrEqual(1000)
    }
    expect(total).toBe(triangles)
    expect(splitByVertexLimit([prim(box([0, 0, 0], [1, 1, 1]))], 65535)).toHaveLength(1)
  })
})

describe('topology', () => {
  it('reports a closed cube exactly', () => {
    const report = analyzeTopology([prim(box([0, 0, 0], [1, 2, 3]))])
    expect(report).toMatchObject({ triangles: 12, degenerate: 0, boundaryEdges: 0, nonManifoldEdges: 0, inconsistentEdges: 0, totalEdges: 18, floaters: 0, inverted: false })
    expect(report.components).toHaveLength(1)
    expect(report.components[0]!.closed).toBe(true)
    expect(report.components[0]!.signedVolume).toBeCloseTo(6, 5)
    expect(report.components[0]!.diagonal).toBeCloseTo(Math.sqrt(14), 5)
  })

  it('counts boundary, non-manifold and inconsistent edges', () => {
    const quad: WorkPrim = { material: null, position: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), normal: null, uv0: null, uv1: null, color: null, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }
    expect(analyzeTopology([quad])).toMatchObject({ boundaryEdges: 4, totalEdges: 5, nonManifoldEdges: 0, inconsistentEdges: 0 })
    const twisted: WorkPrim = { ...quad, indices: new Uint32Array([0, 1, 2, 0, 3, 2]) }
    expect(analyzeTopology([twisted]).inconsistentEdges).toBe(1)
    // third triangle on the shared edge: non-manifold
    const fin: WorkPrim = { ...quad, position: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0.5, 0.5, 1]), indices: new Uint32Array([0, 1, 2, 0, 2, 3, 0, 2, 4]) }
    expect(analyzeTopology([fin]).nonManifoldEdges).toBe(1)
  })

  it('treats a shell across two primitives as one component', () => {
    const cube = box([0, 0, 0], [1, 1, 1])
    const a = prim({ ...cube, indices: cube.indices.slice(0, 18) })
    const b = prim({ ...cube, indices: cube.indices.slice(18) })
    const report = analyzeTopology([a, b])
    expect(report.components).toHaveLength(1)
    expect(report.boundaryEdges).toBe(0)
  })

  it('counts and removes small detached parts', () => {
    const main = prim(uvSphere(16, 32, 1, [0, 0, 0]))
    const hovering = prim(box([1.5, 0, 0], [1.53, 0.03, 0.03]))
    // a rivet: touches the sphere at x = 1
    const rivet = prim(box([0.99, -0.015, -0.015], [1.02, 0.015, 0.015]))
    // detached, but 0.4 across (more than 5 % of the model)
    const crate = prim(box([2, -1, 0], [2.4, -0.6, 0.4]))
    const topo = analyzeTopology([main, hovering, rivet, crate])
    expect(topo.components).toHaveLength(4)
    expect(topo.floaters).toBe(1)

    const prims = [main, hovering, rivet, crate]
    const triangles = totalTriangles(prims)
    fixTopology(prims, { dropDegenerate: true, removeIslandsBelowAreaPct: 5, fixInverted: true })
    expect(prims).toHaveLength(3)
    expect(totalTriangles(prims)).toBe(triangles - 12)
    expect(analyzeTopology(prims).floaters).toBe(0)
  })

  it('removes a chain of small parts unless it touches the body', () => {
    const main = prim(box([0, 0, 0], [1, 1, 1]))
    const link1 = prim(box([1, 0.5, 0.5], [1.03, 0.53, 0.53]))
    // 2 mm gap, within contact distance of link1 only
    const link2 = prim(box([1.032, 0.5, 0.5], [1.062, 0.53, 0.53]))
    const attached = [main, link1, link2]
    fixTopology(attached, { dropDegenerate: false, removeIslandsBelowAreaPct: 5, fixInverted: false })
    expect(attached).toHaveLength(3)
    expect(totalTriangles(attached)).toBe(36)

    const free = [prim(box([0, 0, 0], [1, 1, 1])), prim(box([1.2, 0.5, 0.5], [1.23, 0.53, 0.53])), prim(box([1.232, 0.5, 0.5], [1.262, 0.53, 0.53]))]
    fixTopology(free, { dropDegenerate: false, removeIslandsBelowAreaPct: 5, fixInverted: false })
    expect(free).toHaveLength(1)
  })

  it('removes 40,000 tiny parts unless they touch the model', () => {
    // half-millimetre crumbs in a 2 cm box
    const crumbs = 40_000
    const clump = (origin: [number, number, number]): WorkPrim => {
      const position = new Float32Array(crumbs * 9)
      const indices = new Uint32Array(crumbs * 3)
      let seed = 12345
      const random = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 4294967296
      }
      for (let i = 0; i < crumbs; i++) {
        const x = origin[0] + random() * 0.02, y = origin[1] + random() * 0.02, z = origin[2] + random() * 0.02
        position.set([x, y, z, x + 0.0005, y, z, x, y + 0.0005, z], i * 9)
        indices.set([i * 3, i * 3 + 1, i * 3 + 2], i * 3)
      }
      return { material: null, position, normal: null, uv0: null, uv1: null, color: null, indices }
    }
    const body = (): WorkPrim => prim(uvSphere(64, 128, 1, [0, 0, 0]))
    const options = { dropDegenerate: true, removeIslandsBelowAreaPct: 1, fixInverted: true }

    const loose = [body(), clump([1.3, 0.5, 0])]
    expect(analyzeTopology(loose).floaters).toBe(crumbs)
    fixTopology(loose, options)
    expect(totalTriangles(loose)).toBe(2 * 128 * 63)

    // same clump against the sphere: attached to it, directly or through one another
    const leaning = [body(), clump([0.995, 0, 0])]
    expect(analyzeTopology(leaning).floaters).toBe(0)
    fixTopology(leaning, options)
    expect(totalTriangles(leaning)).toBe(2 * 128 * 63 + crumbs)
  })

  it('flips inverted closed shells', () => {
    const big = prim(box([0, 0, 0], [2, 2, 2]))
    const small = flip(prim(box([3, 0, 0], [4, 1, 1])))
    const open = flip(prim({ ...box([5, 0, 0], [6, 1, 1]), indices: box([5, 0, 0], [6, 1, 1]).indices.slice(0, 30) }))
    const prims = [big, small, open]
    const before = buildTopology(new Float32Array([...small.position]), new Uint32Array([...small.indices]))
    expect(before.report.inverted).toBe(true)
    expect(analyzeTopology(prims).inverted).toBe(false)
    const openIndices = [...open.indices]
    fixTopology(prims, { dropDegenerate: false, removeIslandsBelowAreaPct: 0, fixInverted: true })
    expect(analyzeTopology([big]).components[0]!.signedVolume).toBeCloseTo(8, 5)
    const after = analyzeTopology([small])
    expect(after.components[0]!.signedVolume).toBeCloseTo(1, 5)
    expect([...small.normal!.slice(0, 3)]).toEqual([1, 0, 0])
    expect([...open.indices]).toEqual(openIndices)
  })

  it('drops degenerate triangles', () => {
    const cube = box([0, 0, 0], [1, 1, 1])
    const p = prim({ ...cube, indices: [...cube.indices, 0, 0, 1, 2, 2, 2] })
    const prims = [p]
    expect(analyzeTopology(prims).degenerate).toBe(2)
    fixTopology(prims, { dropDegenerate: true, removeIslandsBelowAreaPct: 0, fixInverted: false })
    expect(analyzeTopology(prims).degenerate).toBe(0)
    expect(totalTriangles(prims)).toBe(12)
  })
})

describe('convex hull', () => {
  const volumeOf = (hull: { position: Float32Array; indices: Uint32Array }): number => buildTopology(hull.position, hull.indices).report.components[0]!.signedVolume

  it('finds the eight corners of a cube', () => {
    const cube = new Float32Array(box([-1, -1, -1], [1, 1, 1]).position)
    const hull = convexHull(cube, 64)!
    expect(hull.position.length / 3).toBe(8)
    expect(hull.indices.length / 3).toBe(12)
    expect(volumeOf(hull)).toBeGreaterThan(8)
    expect(volumeOf(hull)).toBeLessThan(8.05)
  })

  it('stays within the vertex cap and contains every point', () => {
    const sphere = new Float32Array(uvSphere(48, 96, 1, [2, 3, 4], (theta, phi) => 0.1 * Math.sin(3 * theta) * Math.sin(5 * phi)).position)
    for (const cap of [8, 16, 32, 64]) {
      const hull = convexHull(sphere, cap)!
      const count = hull.position.length / 3
      expect(count).toBeLessThanOrEqual(cap)
      expect(count).toBeGreaterThan(cap / 2)
      expect(hull.indices.length / 3).toBe(2 * count - 4)
      let worst = -Infinity
      for (let t = 0; t < hull.indices.length; t += 3) {
        const a = hull.indices[t]! * 3, b = hull.indices[t + 1]! * 3, c = hull.indices[t + 2]! * 3
        const p = hull.position
        const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!
        const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const l = Math.hypot(nx, ny, nz)
        expect(l).toBeGreaterThan(0)
        nx /= l
        ny /= l
        nz /= l
        const d = nx * p[a]! + ny * p[a + 1]! + nz * p[a + 2]!
        for (let i = 0; i < sphere.length; i += 3) worst = Math.max(worst, nx * sphere[i]! + ny * sphere[i + 1]! + nz * sphere[i + 2]! - d)
      }
      expect(worst).toBeLessThanOrEqual(1e-5)
    }
    expect(volumeOf(convexHull(sphere, 64)!)).toBeLessThan(volumeOf(convexHull(sphere, 8)!))
  })

  it('returns null for flat or tiny input', () => {
    expect(convexHull(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 0.5, 0, 0.5]), 64)).toBeNull()
    expect(convexHull(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 64)).toBeNull()
  })
})

describe('collider fitting', () => {
  const request = { capsuleDirection: 1 as const, capsuleFit: 'bounds' as const, maxHullVertices: 64, maxMeshTriangles: 100 }

  it('fits box, sphere and capsule primitives', () => {
    const cube = new Float32Array(box([1, 0, -1], [3, 4, 1]).position)
    expect(fitBox(cube)).toEqual({ type: 'box', center: [2, 2, 0], size: [2, 4, 2], rotation: [0, 0, 0, 1] })
    const sphere = fitSphere(new Float32Array(uvSphere(16, 32, 2, [1, 1, 1]).position))!
    expect(sphere.type).toBe('sphere')
    if (sphere.type === 'sphere') {
      expect(sphere.radius).toBeCloseTo(2, 3)
      expect(sphere.center.map((v) => Math.round(v * 100) / 100)).toEqual([1, 1, 1])
    }
    const pillar = new Float32Array(uvSphere(16, 32, 0.25, [0, 0, 0]).position)
    for (let i = 1; i < pillar.length; i += 3) pillar[i] = pillar[i]! * 4 + 1
    const capsule = fitCapsule(pillar, 1, 'bounds')!
    expect(capsule).toMatchObject({ type: 'capsule', direction: 1, height: 2 })
    if (capsule.type === 'capsule') {
      expect(capsule.radius).toBeGreaterThan(0.2)
      expect(capsule.radius).toBeLessThanOrEqual(0.25)
      expect(capsule.center[1]).toBeCloseTo(1, 5)
    }
  })

  it('fits a trunk capsule to the lowest quarter', () => {
    const trunk = uvSphere(8, 16, 0.1, [0, 0, 0])
    for (let i = 1; i < trunk.position.length; i += 3) trunk.position[i] = trunk.position[i]! * 10 + 1
    const canopy = uvSphere(8, 16, 1.5, [0, 3, 0])
    const position = new Float32Array([...trunk.position, ...canopy.position])
    const whole = fitCapsule(position, 1, 'bounds')!
    const trunkOnly = fitCapsule(position, 1, 'trunk')!
    if (whole.type === 'capsule' && trunkOnly.type === 'capsule') {
      expect(whole.radius).toBeGreaterThan(1)
      expect(trunkOnly.radius).toBeLessThanOrEqual(0.1001)
      expect(trunkOnly.height).toBeCloseTo(4.5, 3)
    } else {
      throw new Error('expected capsules')
    }
  })

  it('picks box, capsule, sphere or hull in auto mode', () => {
    const auto = (p: WorkPrim) => fitColliders({ name: 'X', request: { ...request, mode: 'auto' }, lod0: [p], levels: [{ nodes: ['X_LOD0'], triangles: p.indices.length / 3 }] })
    expect(auto(prim(box([0, 0, 0], [1, 2, 3]))).specs[0]!.type).toBe('box')
    expect(auto(prim(uvSphere(16, 32, 1, [0, 0, 0]))).specs[0]!.type).toBe('sphere')
    const pill = uvSphere(24, 32, 0.3, [0, 0, 0])
    for (let i = 1; i < pill.position.length; i += 3) pill.position[i] = pill.position[i]! + (pill.position[i]! > 0 ? 1 : -1)
    const capsule = auto(prim(pill)).specs[0]!
    expect(capsule.type).toBe('capsule')
    if (capsule.type === 'capsule') expect(capsule.direction).toBe(1)
    const ell = joinByMaterial([prim(box([0, 0, 0], [3, 1, 1])), prim(box([0, 1, 0], [1, 3, 1]))])
    const fit = fitColliders({ name: 'Ell', request: { ...request, mode: 'auto' }, lod0: ell, levels: [{ nodes: ['Ell_LOD0'], triangles: 24 }] })
    expect(fit.specs).toEqual([{ type: 'convex', node: 'UCX_Ell_00', triangles: fit.meshes[0]!.indices.length / 3 }])
    expect(fit.meshes[0]!.position.length / 3).toBeLessThanOrEqual(64)
  })

  it('uses the last LOD or a proxy as mesh collider', () => {
    const sphere = prim(uvSphere(24, 48, 1, [0, 0, 0]))
    const small = fitColliders({ name: 'Rock', request: { ...request, mode: 'mesh' }, lod0: [sphere], levels: [{ nodes: ['Rock_LOD0'], triangles: 2208 }, { nodes: ['Rock_LOD1'], triangles: 90 }] })
    expect(small).toMatchObject({ specs: [{ type: 'mesh', node: 'Rock_LOD1' }], meshes: [] })
    const proxy = fitColliders({ name: 'Rock', request: { ...request, mode: 'mesh' }, lod0: [sphere], levels: [{ nodes: ['Rock_LOD0'], triangles: 2208 }] })
    expect(proxy.specs).toEqual([{ type: 'mesh', node: 'UMC_Rock' }])
    expect(proxy.meshes[0]!.node).toBe('UMC_Rock')
    expect(proxy.meshes[0]!.indices.length / 3).toBeLessThanOrEqual(100)
    expect(proxy.meshes[0]!.indices.length / 3).toBeGreaterThan(50)
    expect(fitColliders({ name: 'Rock', request: { ...request, mode: 'none' }, lod0: [sphere], levels: [] })).toEqual({ specs: [], meshes: [] })
  })
})

describe('simplification', () => {
  it('simplifies primitives separately and keeps attributes', () => {
    const a = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    const b = prim(uvSphere(40, 80, 1, [5, 0, 0]))
    const out = simplifyPrims([a, b], 3000, 0.05)
    expect(out.prims).toHaveLength(2)
    expect(out.triangles).toBeLessThanOrEqual(3000)
    expect(out.triangles).toBeGreaterThan(2700)
    for (const p of out.prims) {
      expect(p.uv0!.length / 2).toBe(vertexCount(p))
      expect(p.normal!.length / 3).toBe(vertexCount(p))
      expect(Math.max(...p.indices)).toBe(vertexCount(p) - 1)
    }
    expect(a.indices.length / 3).toBe(2 * 80 * 39)
    expect(boundsOfPrims([out.prims[1]!])!.min[0]).toBeGreaterThan(3.9)
  })

  it('keeps a material border closed', () => {
    const sphere = uvSphere(40, 80, 1, [0, 0, 0])
    const half = sphere.indices.length / 2
    const top = prim({ ...sphere, indices: sphere.indices.slice(0, half) })
    const bottom = prim({ ...sphere, indices: sphere.indices.slice(half) })
    compactPrim(top)
    compactPrim(bottom)
    const out = simplifyPrims([top, bottom], 1500, 0.05)
    const report = analyzeTopology(out.prims)
    expect(report.components).toHaveLength(1)
    expect(report.boundaryEdges).toBe(0)
  })

  /** 25 separate quads of 0.6 m on a 4.6 m field. A lone quad can only collapse as a whole. */
  function leaves(): WorkPrim[] {
    const out: WorkPrim[] = []
    for (let i = 0; i < 25; i++) {
      const x = i % 5, z = Math.floor(i / 5)
      const size = 0.6
      out.push({
        material: null,
        position: new Float32Array([x, 0, z, x + size, 0, z, x + size, 0, z + size, x, 0, z + size]),
        normal: null,
        uv0: null,
        uv1: null,
        color: null,
        indices: new Uint32Array([0, 2, 1, 0, 3, 2])
      })
    }
    return out
  }

  it('reaches the LOD0 triangle target within the error bound', () => {
    const body = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    const clamp = simplifyWithinError([[body]], 3000, 0.02)
    expect(clamp.triangles).toBeLessThanOrEqual(3000)
    expect(clamp.triangles).toBeGreaterThan(2700)
    expect(clamp.error).toBeLessThanOrEqual(0.02)
    const report = analyzeTopology(clamp.prims[0]!)
    expect(report.components).toHaveLength(1)
    expect(report.boundaryEdges).toBe(0)
    const b = boundsOfPrims(clamp.prims[0]!)!
    for (let axis = 0; axis < 3; axis++) {
      expect(b.min[axis]).toBeLessThan(-0.97)
      expect(b.max[axis]).toBeGreaterThan(0.97)
    }
  })

  it('stops LOD0 simplification at the error bound', () => {
    const body = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    const tight = simplifyWithinError([[body]], 100, 0.005)
    expect(tight.error).toBeLessThanOrEqual(0.005)
    expect(tight.triangles).toBeGreaterThan(100)
    expect(tight.triangles).toBeLessThan(6240)
    const wider = simplifyWithinError([[body]], 100, 0.05)
    expect(wider.error).toBeLessThanOrEqual(0.05)
    expect(wider.triangles).toBeLessThan(tight.triangles)

    const kept = simplifyWithinError([leaves()], 20, 0.02)
    expect(kept.triangles).toBe(50)
    expect(kept.error).toBeLessThanOrEqual(0.02)
    expect(analyzeTopology(kept.prims[0]!).components).toHaveLength(25)
    const loose = simplifyWithinError([leaves()], 20, 0.5)
    expect(loose.error).toBeLessThanOrEqual(0.5)
    expect(loose.error).toBeGreaterThan(0.02)
    expect(loose.triangles).toBeGreaterThanOrEqual(20)
    expect(loose.triangles).toBeLessThanOrEqual(30)

    const a = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    const b = prim(uvSphere(20, 40, 0.5, [3, 0, 0]))
    const both = simplifyWithinError([[a], [b]], 3900, 0.02)
    expect(both.prims).toHaveLength(2)
    expect(both.error).toBeLessThanOrEqual(0.02)
    expect(both.triangles).toBeLessThanOrEqual(3900 * 1.05)
    expect(totalTriangles(both.prims[0]!) / 6240).toBeCloseTo(totalTriangles(both.prims[1]!) / 1520, 1)
    const capped = simplifyWithinError([[a], [b]], 3900, 0.05, 3900)
    expect(capped.error).toBeLessThanOrEqual(0.05)
    expect(capped.triangles).toBeLessThanOrEqual(3900)
  })

  it('simplifyToHardCap stays under the triangle cap', () => {
    const body = prim(uvSphere(40, 80, 1, [0, 0, 0]))
    const collapse = simplifyToHardCap([body], 1200)
    expect(collapse.triangles).toBeLessThanOrEqual(1200)
    expect(analyzeTopology(collapse.prims)).toMatchObject({ boundaryEdges: 0 })

    const capped = simplifyToHardCap(leaves(), 20)
    expect(capped.triangles).toBeLessThanOrEqual(20)
    expect(capped.triangles).toBeGreaterThan(10)
  })

  it('keeps geometry when the target cannot be met', () => {
    const cube = (): WorkPrim[][] => [[prim(box([0, 0, 0], [1, 1, 1]))]]
    expect(simplifyToHardCap(cube()[0]!, 4).triangles).toBeGreaterThan(0)
    const clamp = simplifyWithinError(cube(), 4, 0.02)
    expect(clamp.triangles).toBe(12)
    expect(clamp.error).toBe(0)
  })

  it('gives the last LOD level the cull height', () => {
    const spec = {
      lod0ScreenHeight: 0.6,
      levels: [
        { ratio: 0.5, maxError: 0.01, screenHeight: 0.3 },
        { ratio: 0.25, maxError: 0.03, screenHeight: 0.12 },
        { ratio: 0.125, maxError: 0.08, screenHeight: 0.03 }
      ],
      cullHeight: 0.03
    }
    const full = buildLods([{ prims: [prim(uvSphere(40, 80, 1, [0, 0, 0]))] }], spec)
    expect(full.levels.map((l) => l.level)).toEqual([0, 1, 2, 3])
    expect(full.levels.map((l) => l.screenHeight)).toEqual([0.6, 0.3, 0.12, 0.03])
    expect(full.cullHeight).toBe(0.03)

    // 320 triangles: LOD1 = 160, LOD2 = 80, LOD3 = 40 (below 64, dropped)
    const small = buildLods([{ prims: [prim(uvSphere(11, 16, 1, [0, 0, 0]))] }], spec)
    expect(small.levels.map((l) => l.level)).toEqual([0, 1, 2])
    expect(small.levels.map((l) => l.screenHeight)).toEqual([0.6, 0.3, 0.03])
    expect(small.cullHeight).toBe(0.03)

    // a cube cannot be simplified
    const none = buildLods([{ prims: [prim(box([0, 0, 0], [1, 1, 1]))] }], spec)
    expect(none.levels).toHaveLength(1)
    expect(none.levels[0]!.screenHeight).toBe(0)
    expect(none.cullHeight).toBe(0)
  })
})

describe('normalisation', () => {
  const bounds = { min: [1, 2, 3] as [number, number, number], max: [3, 6, 4] as [number, number, number] }
  const base = { pivot: 'keep-origin' as const, pivotPoint: null, scale: null, snapToGrid: null, yawDegrees: 0 as const, flattenBottom: false }

  it('places the pivot for each rule', () => {
    expect(planNormalize(bounds, { ...base, pivot: 'bottom-center' }, true).pivot).toEqual([2, 2, 3.5])
    expect(planNormalize(bounds, { ...base, pivot: 'center' }, true).pivot).toEqual([2, 4, 3.5])
    expect(planNormalize(bounds, { ...base, pivot: 'grid-corner' }, true).pivot).toEqual([3, 2, 3])
    expect(planNormalize(bounds, { ...base, pivot: 'keep-origin' }, true).pivot).toEqual([0, 0, 0])
    expect(planNormalize(bounds, { ...base, pivot: 'grip' }, true).pivot).toEqual([2, 4, 3.5])
    const explicit = planNormalize(bounds, { ...base, pivot: 'grip', pivotPoint: [1, 2, 3], scale: { axis: 'height', meters: 2 }, yawDegrees: 90 }, true)
    expect(explicit.scale).toBe(0.5)
    expect(explicit.pivot).toEqual([1.5, 1, -0.5])
  })

  it('scales by height or longest side', () => {
    expect(planNormalize(bounds, { ...base, scale: { axis: 'height', meters: 1 } }, true).scale).toBe(0.25)
    expect(planNormalize(bounds, { ...base, scale: { axis: 'longest', meters: 8 } }, true).scale).toBe(2)
    const flat = planNormalize({ min: [0, 0, 0], max: [2, 0, 1] }, { ...base, scale: { axis: 'height', meters: 1 } }, true)
    expect(flat.scale).toBe(0.5) // no height: the longest side counts
  })

  it('bakes yaw, scale and pivot into the mesh', () => {
    const p = prim(box([1, 2, 3], [3, 6, 4]))
    const plan = planNormalize(bounds, { ...base, pivot: 'bottom-center', scale: { axis: 'height', meters: 2 }, yawDegrees: 90 }, true)
    bakeNormalize([p], plan)
    const b = boundsOfPrims([p])!
    // 90° about +Y maps (x, z) to (z, -x): the 2 x 1 footprint becomes 1 x 2, scaled by 0.5
    expect(b.min.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([-0.25, 0, -0.5])
    expect(b.max.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.25, 2, 0.5])
    expect([...p.normal!.slice(0, 3)].map((v) => Math.round(v))).toEqual([0, 0, -1])
    expect(applyPlanToPoint(plan, [2, 2, 3.5]).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0])
    expect(analyzeTopology([p]).components[0]!.signedVolume).toBeGreaterThan(0)
  })

  it('snaps each dimension to the grid', () => {
    const p = prim(uvSphere(12, 24, 1, [0, 0, 0]))
    const plan = planNormalize(boundsOfPrims([p])!, { ...base, pivot: 'grid-corner', scale: { axis: 'longest', meters: 3.9 }, snapToGrid: 0.5 }, true)
    // scaled to 3.9, then every dimension is rounded to 4.0
    expect(plan.scale).toBeCloseTo(1.95, 6)
    bakeNormalize([p], plan)
    const b = boundsOfPrims([p])!
    for (let axis = 0; axis < 3; axis++) expect(b.max[axis]! - b.min[axis]!).toBeCloseTo(4, 5)
    // grid-corner: origin at (maxX, minY, minZ)
    expect(b.max[0]).toBeCloseTo(0, 5)
    expect(b.min[1]).toBeCloseTo(0, 5)
    expect(b.min[2]).toBeCloseTo(0, 5)
    for (let i = 0; i < p.normal!.length; i += 3) expect(Math.hypot(p.normal![i]!, p.normal![i + 1]!, p.normal![i + 2]!)).toBeCloseTo(1, 5)
    expect(planNormalize(boundsOfPrims([p])!, { ...base, snapToGrid: 0.3 }, true).snap).not.toEqual([1, 1, 1])
    expect(planNormalize(boundsOfPrims([p])!, { ...base, snapToGrid: 0.3 }, false).snap).toEqual([1, 1, 1])
  })

  it('flattens the bottom band onto one plane', () => {
    const p = prim(uvSphere(32, 32, 1, [0, 1, 0]))
    expect(flattenBottom([p])).toBe(true)
    let onFloor = 0
    for (let i = 1; i < p.position.length; i += 3) {
      expect(p.position[i]!).toBeGreaterThanOrEqual(0)
      if (p.position[i] === 0) onFloor++
    }
    expect(onFloor).toBeGreaterThan(33)
  })
})

describe('hole capping', () => {
  // 16 x 32 sphere: ring 0 has one triangle per segment (32), later rings two per cell
  const cell = (r: number, s: number): [number, number] => [32 + 64 * (r - 1) + 2 * s, 33 + 64 * (r - 1) + 2 * s]
  const without = (mesh: RawMesh, triangles: number[]): RawMesh => {
    const drop = new Set(triangles)
    const indices: number[] = []
    for (let t = 0; t * 3 < mesh.indices.length; t++) {
      if (drop.has(t)) continue
      indices.push(mesh.indices[t * 3]!, mesh.indices[t * 3 + 1]!, mesh.indices[t * 3 + 2]!)
    }
    return { ...mesh, indices }
  }
  const sphere = (): RawMesh => uvSphere(16, 32, 1, [0, 0, 0])

  it('caps a missing quad with a fan', () => {
    const p = prim(without(sphere(), cell(1, 0)))
    expect(analyzeTopology([p]).boundaryEdges).toBe(4)
    const found = boundaryLoops(p.position, p.indices)
    expect(found.loops.map((loop) => loop.edges.length)).toEqual([4])
    expect(found.ambiguousEdges).toBe(0)
    expect(found.modelDiagonal).toBeCloseTo(2 * Math.sqrt(3), 5)
    // ring 1 at x = 0.195, ring 2 at 0.383
    expect(found.loops[0]!.extent).toBeGreaterThan(0.15)
    expect(found.loops[0]!.extent).toBeLessThan(0.25)

    const triangles = p.indices.length / 3
    const vertices = p.position.length / 3
    expect(capHoles([p], { maxEdges: 32, maxExtentShare: 0.5 })).toBe(true)
    expect(p.indices.length / 3).toBe(triangles + 4)
    expect(p.position.length / 3).toBe(vertices + 1)
    expect(p.normal!.length / 3).toBe(vertices + 1)
    expect(p.uv0!.length / 2).toBe(vertices + 1)
    const after = analyzeTopology([p])
    expect(after.boundaryEdges).toBe(0)
    expect(after.nonManifoldEdges).toBe(0)
    expect(after.components).toHaveLength(1)
    expect(after.components[0]!.closed).toBe(true)
    expect(after.components[0]!.signedVolume).toBeGreaterThan(0)
    const c = vertices
    const x = p.position[c * 3]!, y = p.position[c * 3 + 1]!, z = p.position[c * 3 + 2]!
    expect(Math.hypot(x, y, z)).toBeGreaterThan(0.95)
    expect(x * p.normal![c * 3]! + y * p.normal![c * 3 + 1]! + z * p.normal![c * 3 + 2]!).toBeGreaterThan(0.9)
    expect(Math.hypot(p.normal![c * 3]!, p.normal![c * 3 + 1]!, p.normal![c * 3 + 2]!)).toBeCloseTo(1, 5)
  })

  it('fills a single missing triangle without a new vertex', () => {
    const [first] = cell(1, 3)
    const p = prim(without(sphere(), [first]))
    const triangles = p.indices.length / 3
    const vertices = p.position.length / 3
    expect(boundaryLoops(p.position, p.indices).loops.map((loop) => loop.edges.length)).toEqual([3])
    expect(capHoles([p], { maxEdges: 32, maxExtentShare: 0.5 })).toBe(true)
    expect(p.indices.length / 3).toBe(triangles + 1)
    expect(p.position.length / 3).toBe(vertices)
    const after = analyzeTopology([p])
    expect(after.boundaryEdges).toBe(0)
    expect(after.components[0]!.signedVolume).toBeGreaterThan(0)
  })

  it('leaves openings beyond the size or edge limit open', () => {
    const lid = box([0, 0, 0], [1, 1, 1])
    lid.indices = lid.indices.slice(0, lid.indices.length - 6)
    const openBox = prim(lid)
    const found = boundaryLoops(openBox.position, openBox.indices)
    expect(found.loops.map((loop) => loop.edges.length)).toEqual([4])
    expect(found.loops[0]!.extent / found.modelDiagonal).toBeCloseTo(Math.sqrt(2) / Math.sqrt(3), 5)
    expect(capHoles([openBox], { maxEdges: 32, maxExtentShare: 0.01 })).toBe(false)
    expect(analyzeTopology([openBox]).boundaryEdges).toBe(4)

    const p = prim(without(sphere(), cell(1, 0)))
    expect(capHoles([p], { maxEdges: 3, maxExtentShare: 0.5 })).toBe(false)
    expect(analyzeTopology([p]).boundaryEdges).toBe(4)
  })

  it('caps a hole across two primitives and skips touching holes', () => {
    const mesh = without(sphere(), cell(1, 0))
    // the triangle above the hole is in prim a, the other three neighbours in prim b
    const at = 32 * 3
    const a = prim({ ...mesh, indices: mesh.indices.slice(0, at) })
    const b = prim({ ...mesh, indices: mesh.indices.slice(at) })
    const prims = [a, b]
    const vertices = a.position.length / 3
    expect(analyzeTopology(prims).boundaryEdges).toBe(4)
    const triangles = totalTriangles(prims)
    expect(capHoles(prims, { maxEdges: 32, maxExtentShare: 0.5 })).toBe(true)
    expect(totalTriangles(prims)).toBe(triangles + 4)
    expect(a.position.length / 3).toBe(vertices + 1)
    expect(b.position.length / 3).toBe(vertices + 1)
    expect(Array.from(a.position.slice(vertices * 3))).toEqual(Array.from(b.position.slice(vertices * 3)))
    const after = analyzeTopology(prims)
    expect(after.boundaryEdges).toBe(0)
    expect(after.components).toHaveLength(1)
    expect(after.components[0]!.closed).toBe(true)

    // cells (1, 0) and (2, 1) share one vertex, two open edges leave it
    const touching = prim(without(sphere(), [...cell(1, 0), ...cell(2, 1)]))
    expect(analyzeTopology([touching]).boundaryEdges).toBe(8)
    const found = boundaryLoops(touching.position, touching.indices)
    expect(found.loops).toHaveLength(0)
    expect(found.ambiguousEdges).toBe(8)
    expect(capHoles([touching], { maxEdges: 32, maxExtentShare: 0.5 })).toBe(false)
    expect(analyzeTopology([touching]).boundaryEdges).toBe(8)
  })

  it('trims fins, dangling triangles and flaps', () => {
    // fin: triangle (a, c, d) on the existing edges a-c and c-d, edge d-a open
    const mesh = sphere()
    const row = 33
    const r = 4, s = 5
    const a = r * row + s, c = a + row, d = c + 1
    const fin = prim({ ...mesh, indices: [...mesh.indices, a, c, d] })
    const before = analyzeTopology([fin])
    expect(before).toMatchObject({ boundaryEdges: 1, nonManifoldEdges: 2 })
    const flagged = flapTriangles(fin.position, fin.indices)
    expect(flagged.count).toBe(1)
    expect(flagged.flags[fin.indices.length / 3 - 1]).toBe(1)
    const prims = [fin]
    expect(trimFlaps(prims)).toBe(true)
    expect(analyzeTopology(prims)).toMatchObject({ boundaryEdges: 0, nonManifoldEdges: 0 })
    expect(prims[0]!.indices.length).toBe(mesh.indices.length)

    const apex = mesh.position.length / 3
    const dangling = prim({
      ...mesh,
      position: [...mesh.position, 1.2, 0.1, 0.1, 1.2, -0.1, 0.1],
      normal: [...mesh.normal, 1, 0, 0, 1, 0, 0],
      uv: [...mesh.uv, 0, 0, 0, 0],
      indices: [...mesh.indices, a, c, apex, a, c, apex + 1]
    })
    expect(analyzeTopology([dangling])).toMatchObject({ boundaryEdges: 4, nonManifoldEdges: 1 })
    expect(flapTriangles(dangling.position, dangling.indices).count).toBe(2)
    const two = [dangling]
    expect(trimFlaps(two)).toBe(true)
    expect(analyzeTopology(two)).toMatchObject({ boundaryEdges: 0, nonManifoldEdges: 0 })
    expect(two[0]!.indices.length).toBe(mesh.indices.length)

    const holed = prim(without(sphere(), cell(1, 0)))
    expect(flapTriangles(holed.position, holed.indices).count).toBe(0)
    expect(trimFlaps([holed])).toBe(false)
  })

  it('fixTopology caps holes when the option is set', () => {
    const p = prim(without(sphere(), cell(1, 0)))
    fixTopology([p], { dropDegenerate: true, removeIslandsBelowAreaPct: 0, fixInverted: true })
    expect(analyzeTopology([p]).boundaryEdges).toBe(4)
    const prims = [p]
    const triangles = totalTriangles(prims)
    fixTopology(prims, { dropDegenerate: false, removeIslandsBelowAreaPct: 0, fixInverted: false, capHoles: { maxEdges: 32, maxExtentShare: 0.5 } })
    expect(analyzeTopology(prims).boundaryEdges).toBe(0)
    expect(totalTriangles(prims)).toBe(triangles + 4)

    const mesh = without(sphere(), cell(1, 0))
    const row = 33
    const a = 4 * row + 5, c = a + row, d = c + 1
    const both = [prim({ ...mesh, indices: [...mesh.indices, a, c, d] })]
    expect(analyzeTopology(both)).toMatchObject({ boundaryEdges: 5, nonManifoldEdges: 2 })
    fixTopology(both, { dropDegenerate: false, removeIslandsBelowAreaPct: 0, fixInverted: false, capHoles: { maxEdges: 32, maxExtentShare: 0.5 } })
    expect(analyzeTopology(both)).toMatchObject({ boundaryEdges: 0, nonManifoldEdges: 0 })
    expect(totalTriangles(both)).toBe(triangles + 4)
  })

  it('turns an inverted shell outwards after its hole is capped', () => {
    const prims = [flip(prim(without(sphere(), cell(1, 0))))]
    const triangles = totalTriangles(prims)
    fixTopology(prims, { dropDegenerate: false, removeIslandsBelowAreaPct: 0, fixInverted: true, capHoles: { maxEdges: 32, maxExtentShare: 0.5 } })
    const report = analyzeTopology(prims)
    expect(report).toMatchObject({ boundaryEdges: 0, inverted: false })
    expect(report.components[0]!.signedVolume).toBeGreaterThan(0)
    expect(totalTriangles(prims)).toBe(triangles + 4)
  })
})
