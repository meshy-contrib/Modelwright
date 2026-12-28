import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Document } from '@gltf-transform/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import { COLLIDER_ROOT_NODE, LOD_NODE_RE, PIPELINE_MANIFEST_SCHEMA, colliderNodeName, lodNodeName, nodeRole } from '@shared/domain/postprocess'
import { runPostProcess } from '@main/workers/mesh/pipeline'
import {
  BROKEN,
  RIG,
  SPHERE_TRIANGLES,
  THREE_LODS,
  addMesh,
  baseOptions,
  box,
  buildBroken,
  buildDenseSphere,
  buildMultiMaterial,
  buildRigged,
  findNode,
  glbJson,
  loadGlb,
  nodeBounds,
  nodeTriangles,
  removeDir,
  request,
  saveGlb,
  tempDir,
  uvSphere,
  validate
} from './helpers'

let dir = ''
beforeAll(async () => {
  dir = await tempDir('pipeline')
})
afterAll(async () => {
  await removeDir(dir)
})

describe('dense textured sphere', () => {
  let result: PostProcessResult
  const progress: PostProcessProgress[] = []
  const name = 'Boulder'
  let out = ''

  beforeAll(async () => {
    const input = path.join(dir, 'sphere.glb')
    await saveGlb(await buildDenseSphere(), input)
    out = path.join(dir, 'sphere-out')
    result = await runPostProcess(
      request(
        input,
        out,
        baseOptions(name, {
          triangleBudget: { target: 20000, max: 30000 },
          normalize: { pivot: 'bottom-center', pivotPoint: null, scale: { axis: 'height', meters: 1.8 }, snapToGrid: null, yawDegrees: 0, flattenBottom: false },
          textures: { maxSize: 512, maskHalf: true, dropNormal: false },
          lods: THREE_LODS,
          collider: { mode: 'convex', capsuleDirection: 1, capsuleFit: 'bounds', maxHullVertices: 64, maxMeshTriangles: 2000 },
          exports: ['obj', 'stl', 'ply']
        })
      ),
      (p) => progress.push(p)
    )
  }, 120000)

  it('reports mode and output paths', () => {
    expect(result.mode).toBe('processed')
    expect(result.modelPath).toBe(path.join(out, `${name}.glb`))
    expect(result.manifestPath).toBe(path.join(out, 'pipeline.modelwright.json'))
    for (const file of [result.modelPath, result.manifestPath, ...result.extraFiles.map((f) => f.path)]) {
      expect(path.dirname(file)).toBe(out)
      expect(existsSync(file)).toBe(true)
    }
  })

  it('emits ordered progress ending at 1', () => {
    expect([...new Set(progress.map((p) => p.step))]).toEqual([
      'read',
      'grade_before',
      'clean',
      'fix_topology',
      'clamp_budget',
      'normalize',
      'textures',
      'lods',
      'colliders',
      'finalize',
      'write',
      'grade_after',
      'exports'
    ])
    for (let i = 1; i < progress.length; i++) expect(progress[i]!.fraction).toBeGreaterThanOrEqual(progress[i - 1]!.fraction)
    expect(progress[progress.length - 1]!.fraction).toBe(1)
  })

  it('counts triangles and textures of the input', () => {
    expect(result.before.stats.triangles).toBe(SPHERE_TRIANGLES)
    expect(result.before.stats.materials).toBe(1)
    expect(result.before.stats.textures.map((t) => `${t.width}x${t.height}`).sort()).toEqual(['1024x1024', '1024x1024', '2048x1024'])
    expect(result.before.issues.map((i) => i.code)).toContain('triangles.over_budget')
    expect(result.before.issues.map((i) => i.code)).toContain('texture.over_size')
  })

  it('clamps LOD0 to the budget and keeps UVs and material', async () => {
    const doc = await loadGlb(result.modelPath)
    const lod0 = nodeTriangles(doc, lodNodeName(name, 0))
    expect(lod0).toBeLessThanOrEqual(20000)
    expect(lod0).toBeGreaterThan(20000 * 0.9)
    expect(result.after.stats.triangles).toBe(lod0)
    expect(result.manifest.triangles).toBe(lod0)
    const prim = findNode(doc, lodNodeName(name, 0))!.getMesh()!.listPrimitives()[0]!
    expect(prim.getAttribute('TEXCOORD_0')).not.toBeNull()
    expect(prim.getAttribute('NORMAL')).not.toBeNull()
    expect(prim.getMaterial()!.getName()).toBe('SphereMat')
    expect(prim.getMaterial()!.getBaseColorTexture()).not.toBeNull()
    const uv = prim.getAttribute('TEXCOORD_0')!
    expect(uv.getMin([])[0]).toBeLessThan(0.05)
    expect(uv.getMax([])[0]).toBeGreaterThan(0.95)
  })

  it('writes named LOD nodes with decreasing triangle counts', async () => {
    const doc = await loadGlb(result.modelPath)
    const lods = result.manifest.lods
    expect(lods.length).toBe(4)
    lods.forEach((lod, level) => {
      expect(lod.level).toBe(level)
      expect(lod.nodes).toEqual([lodNodeName(name, level)])
      const node = findNode(doc, lod.nodes[0]!)!
      expect(node.getParentNode()!.getName()).toBe(name)
      expect(node.getMesh()!.getName()).toBe(lod.nodes[0])
      expect(nodeTriangles(doc, lod.nodes[0]!)).toBe(lod.triangles)
      expect(LOD_NODE_RE.test(lod.nodes[0]!)).toBe(true)
    })
    for (let i = 1; i < lods.length; i++) expect(lods[i]!.triangles).toBeLessThan(lods[i - 1]!.triangles)
    expect(lods[1]!.triangles).toBeLessThanOrEqual(lods[0]!.triangles * 0.55)
    expect(lods.map((l) => l.screenHeight)).toEqual([0.6, 0.3, 0.12, 0.03])
    expect(result.manifest.cullHeight).toBe(0.03)
    expect(result.after.stats.lodTriangles).toEqual(lods.map((l) => l.triangles))
    const materials = new Set(lods.map((l) => findNode(doc, l.nodes[0]!)!.getMesh()!.listPrimitives()[0]!.getMaterial()))
    expect(materials.size).toBe(1)
  })

  it('scales to the target height with a bottom-centre pivot', async () => {
    const doc = await loadGlb(result.modelPath)
    const b = nodeBounds(doc, lodNodeName(name, 0))
    expect(b.min[1]).toBeCloseTo(0, 4)
    expect(b.max[1]).toBeCloseTo(1.8, 4)
    expect((b.min[0]! + b.max[0]!) / 2).toBeCloseTo(0, 4)
    expect((b.min[2]! + b.max[2]!) / 2).toBeCloseTo(0, 4)
    for (const node of doc.getRoot().listNodes()) {
      expect(node.getTranslation()).toEqual([0, 0, 0])
      expect(node.getScale()).toEqual([1, 1, 1])
      expect(node.getRotation()).toEqual([0, 0, 0, 1])
    }
    expect(result.manifest.transform.baked).toBe(true)
    expect(result.manifest.transform.pivot).toBe('bottom-center')
    expect(result.manifest.bounds.min[1]).toBeCloseTo(0, 4)
    expect(result.manifest.bounds.max[1]).toBeCloseTo(1.8, 4)
    // the sphere is 2 · (1 ± 0.06) tall
    expect(result.manifest.transform.scaleApplied).toBeGreaterThan(1.8 / 2.13)
    expect(result.manifest.transform.scaleApplied).toBeLessThan(1.8 / 1.9)
  })

  it('resizes and renames textures', async () => {
    const doc = await loadGlb(result.modelPath)
    const sizes = Object.fromEntries(doc.getRoot().listTextures().map((t) => [t.getName(), t.getSize()]))
    expect(sizes).toEqual({
      [`${name}_BaseColor`]: [512, 256],
      [`${name}_Normal`]: [512, 512],
      [`${name}_ORM`]: [256, 256]
    })
    for (const texture of doc.getRoot().listTextures()) expect(texture.getMimeType()).toBe('image/png')
    expect(result.manifest.materials).toHaveLength(1)
    expect(result.manifest.materials[0]!.textures).toEqual({ baseColor: `${name}_BaseColor`, normal: `${name}_Normal`, orm: `${name}_ORM` })
    expect(result.manifest.materials[0]!.hasOcclusion).toBe(false)
  })

  it('writes a convex hull that contains the mesh', async () => {
    const doc = await loadGlb(result.modelPath)
    const hullName = colliderNodeName(name, 0)
    expect(result.manifest.colliders).toEqual([{ type: 'convex', node: hullName, triangles: nodeTriangles(doc, hullName) }])
    const hullNode = findNode(doc, hullName)!
    expect(hullNode.getParentNode()!.getName()).toBe(COLLIDER_ROOT_NODE)
    expect(hullNode.getParentNode()!.getParentNode()!.getName()).toBe(name)
    expect(nodeRole(hullName, [COLLIDER_ROOT_NODE, name])).toEqual({ kind: 'collider' })
    const hullPrim = hullNode.getMesh()!.listPrimitives()[0]!
    expect(hullPrim.getMaterial()).toBeNull()
    const hullPos = hullPrim.getAttribute('POSITION')!
    expect(hullPos.getCount()).toBeLessThanOrEqual(64)
    expect(nodeTriangles(doc, hullName)).toBeLessThanOrEqual(255)

    const hull = nodeBounds(doc, hullName)
    const mesh = nodeBounds(doc, lodNodeName(name, 0))
    for (let axis = 0; axis < 3; axis++) {
      expect(hull.min[axis]!).toBeLessThanOrEqual(mesh.min[axis]! + 1e-6)
      expect(hull.max[axis]!).toBeGreaterThanOrEqual(mesh.max[axis]! - 1e-6)
    }
    const hp = hullPos.getArray()!
    const hi = hullPrim.getIndices()!.getArray()!
    const mp = findNode(doc, lodNodeName(name, 0))!.getMesh()!.listPrimitives()[0]!.getAttribute('POSITION')!.getArray()!
    let worst = -Infinity
    for (let t = 0; t < hi.length; t += 3) {
      const a = hi[t]! * 3, b = hi[t + 1]! * 3, c = hi[t + 2]! * 3
      const ux = hp[b]! - hp[a]!, uy = hp[b + 1]! - hp[a + 1]!, uz = hp[b + 2]! - hp[a + 2]!
      const vx = hp[c]! - hp[a]!, vy = hp[c + 1]! - hp[a + 1]!, vz = hp[c + 2]! - hp[a + 2]!
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz)
      nx /= l
      ny /= l
      nz /= l
      const d = nx * hp[a]! + ny * hp[a + 1]! + nz * hp[a + 2]!
      for (let i = 0; i < mp.length; i += 3) worst = Math.max(worst, nx * mp[i]! + ny * mp[i + 1]! + nz * mp[i + 2]! - d)
    }
    expect(worst).toBeLessThanOrEqual(1e-5)
    expect(result.after.stats.colliderNodes).toEqual([{ node: hullName, triangles: nodeTriangles(doc, hullName) }])
  })

  it('writes a plain GLB that passes gltf-validator', async () => {
    const report = await validate(result.modelPath)
    expect(report.codes).toEqual([])
    expect(report.errors).toBe(0)
    expect(result.after.validator).toEqual({ errors: 0, errorCodes: [], codesComplete: true })
    const doc = await loadGlb(result.modelPath)
    expect(doc.getRoot().listExtensionsUsed().map((e) => e.extensionName)).toEqual([])
    const json = await glbJson(result.modelPath)
    expect(json.asset.generator).toMatch(/^Modelwright 0\.1\.0-test \(glTF-Transform \d+\.\d+\.\d+\)$/)
    expect(json.extensionsUsed).toBeUndefined()
    expect(json.buffers).toHaveLength(1)
    expect(json.buffers![0]!.uri).toBeUndefined()
  })

  it('grades the result B and lists the fixed findings', () => {
    const open = result.after.issues.filter((i) => !i.fixed && i.severity !== 'info')
    expect(open).toEqual([])
    const fixed = result.after.issues.filter((i) => i.fixed).map((i) => i.code)
    expect(fixed).toContain('triangles.over_budget')
    expect(fixed).toContain('texture.over_size')
    expect(result.after.grade).toBe('B')
    expect(result.manifest.quality.grade).toBe('B')
  })

  it('writes the manifest file', async () => {
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8')) as PostProcessResult['manifest']
    expect(manifest).toEqual(result.manifest)
    expect(manifest.schema).toBe(PIPELINE_MANIFEST_SCHEMA)
    expect(manifest.name).toBe(name)
    expect(manifest.coordinateSpace).toBe('gltf')
    expect(manifest.unitsPerMetre).toBe(1)
    expect(manifest.rig).toBeNull()
    expect(manifest.generator).toEqual({ app: 'Modelwright', version: '0.1.0-test' })
  })

  it('exports LOD0 as OBJ, STL and PLY', async () => {
    const lod0 = result.manifest.triangles
    const byLabel = Object.fromEntries(result.extraFiles.filter((f) => f.role === 'model_export').map((f) => [f.label, f.path]))
    expect(Object.keys(byLabel).sort()).toEqual(['mtl', 'obj', 'ply', 'stl'])

    const obj = await readFile(byLabel.obj!, 'utf8')
    expect(obj.split('\n').filter((l) => l.startsWith('f ')).length).toBe(lod0)
    expect(obj).toContain(`mtllib ${name}.mtl`)
    expect(obj).not.toContain('UCX_')
    const mtl = await readFile(byLabel.mtl!, 'utf8')
    expect(mtl).toContain('newmtl SphereMat')
    expect(mtl).toContain(`map_Kd ${name}_BaseColor.png`)
    expect(result.extraFiles.filter((f) => f.role === 'texture').map((f) => path.basename(f.path))).toContain(`${name}_BaseColor.png`)

    const stl = await readFile(byLabel.stl!)
    expect(stl.readUInt32LE(80)).toBe(lod0)
    expect(stl.length).toBe(84 + lod0 * 50)

    const ply = await readFile(byLabel.ply!)
    const headerEnd = ply.indexOf('end_header\n') + 'end_header\n'.length
    const header = ply.subarray(0, headerEnd).toString('latin1')
    expect(Number(/element face (\d+)/.exec(header)![1])).toBe(lod0)
    const vertices = Number(/element vertex (\d+)/.exec(header)![1])
    expect(vertices).toBe(result.manifest.vertices)
    // position + normal + uv = 32 bytes per vertex, 13 per face
    expect(ply.length).toBe(headerEnd + vertices * 32 + lod0 * 13)
    // STL is in metres, +Y up, like the GLB
    let maxY = -Infinity
    for (let t = 0; t < lod0; t++) for (let k = 0; k < 3; k++) maxY = Math.max(maxY, stl.readFloatLE(84 + t * 50 + 12 + k * 12 + 4))
    expect(maxY).toBeCloseTo(1.8, 4)
  })
})

describe('multi-material model', () => {
  it('joins primitives per material with unique names', async () => {
    const input = path.join(dir, 'multi.glb')
    await saveGlb(await buildMultiMaterial(), input)
    const out = path.join(dir, 'multi-out')
    const result = await runPostProcess(request(input, out, baseOptions('Trio', { collider: { mode: 'auto', capsuleDirection: 1, capsuleFit: 'bounds', maxHullVertices: 64, maxMeshTriangles: 2000 } })), () => {})
    expect(result.mode).toBe('processed')
    expect(result.before.stats).toMatchObject({ triangles: 36, vertices: 72, drawCalls: 3, materials: 3, meshes: 1, maxMeshVertices: 72 })
    expect(result.before.stats.bboxMin).toEqual([-2, 0, -0.5])
    expect(result.before.stats.bboxMax).toEqual([2, 1, 0.5])

    const doc = await loadGlb(result.modelPath)
    const mesh = findNode(doc, 'Trio_LOD0')!.getMesh()!
    expect(mesh.listPrimitives()).toHaveLength(3)
    const names = mesh.listPrimitives().map((p) => p.getMaterial()!.getName())
    expect(names).toEqual(['Red_Paint', 'Trio_Mat2', 'Metal'])
    expect(result.manifest.materials.map((m) => m.name)).toEqual(names)
    expect(result.manifest.materials[0]!.textures).toEqual({ baseColor: 'Trio_Red_Paint_BaseColor' })
    expect(result.manifest.materials[1]!.textures).toEqual({})
    expect(result.manifest.materials[1]!.baseColorFactor).toEqual([0.1, 0.8, 0.2, 1])
    expect(result.manifest.materials[2]!.textures).toEqual({ baseColor: 'Trio_Metal_BaseColor', orm: 'Trio_Metal_ORM' })
    expect(result.manifest.materials[2]!.hasOcclusion).toBe(true)
    expect(result.after.stats).toMatchObject({ triangles: 36, drawCalls: 3, materials: 3, meshes: 1 })
    expect(result.manifest.lods).toEqual([{ level: 0, nodes: ['Trio_LOD0'], triangles: 36, screenHeight: 0 }])
    expect(result.manifest.cullHeight).toBe(0)
    // the hull of three boxes in a row is their bounding box
    expect(result.manifest.colliders).toEqual([{ type: 'box', center: [0, 0.5, 0], size: [4, 1, 1], rotation: [0, 0, 0, 1] }])
    expect(doc.getRoot().listNodes().map((n) => n.getName())).toEqual(['Trio', 'Trio_LOD0'])
    expect((await validate(result.modelPath)).errors).toBe(0)
    expect(result.after.grade).toBe('A')
  })

  it('keeps part nodes and pivots when join is off', async () => {
    const doc = await buildMultiMaterial()
    addMesh(doc, 'Lid', [{ mesh: box([-0.5, 0, -0.5], [0.5, 0.2, 0.5]), material: doc.getRoot().listMaterials()[0]! }]).setTranslation([0, 2, 0])
    const input = path.join(dir, 'parts.glb')
    await saveGlb(doc, input)
    const out = path.join(dir, 'parts-out')
    const options = baseOptions('Kit', { normalize: { pivot: 'bottom-center', pivotPoint: null, scale: { axis: 'longest', meters: 2 }, snapToGrid: null, yawDegrees: 0, flattenBottom: false } })
    options.clean.join = false
    const result = await runPostProcess(request(input, out, options), () => {})
    expect(result.manifest.lods).toEqual([{ level: 0, nodes: ['Trio_LOD0', 'Lid_LOD0'], triangles: 48, screenHeight: 0 }])
    const written = await loadGlb(result.modelPath)
    const lid = findNode(written, 'Lid_LOD0')!
    // 4 m long, scale 0.5: the lid's origin (0, 2, 0) becomes (0, 1, 0)
    expect(lid.getTranslation().map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 1, 0])
    expect(findNode(written, 'Trio_LOD0')!.getTranslation()).toEqual([0, 0, 0])
    const b = nodeBounds(written, 'Lid_LOD0')
    expect(b.min[1]).toBeCloseTo(1, 5)
    expect(b.max[1]).toBeCloseTo(1.1, 5)
    expect(result.manifest.bounds.max[0] - result.manifest.bounds.min[0]).toBeCloseTo(2, 5)
    expect((await validate(result.modelPath)).errors).toBe(0)
  })
})

describe('broken mesh', () => {
  it('finds and fixes floaters, degenerate and flipped faces', async () => {
    const input = path.join(dir, 'broken.glb')
    await saveGlb(buildBroken(), input)
    const out = path.join(dir, 'broken-out')
    const result = await runPostProcess(request(input, out, baseOptions('Fixed')), () => {})

    const before = result.before
    expect(before.stats.triangles).toBe(BROKEN.mainTriangles + BROKEN.floaterTriangles + BROKEN.degenerate)
    expect(before.topology).toMatchObject({ degenerate: BROKEN.degenerate, floaters: BROKEN.floaters, inverted: true, boundaryEdges: 0, nonManifoldEdges: 0 })
    expect(before.topology!.components).toHaveLength(1 + BROKEN.floaters)
    const codes = before.issues.filter((i) => i.severity !== 'info').map((i) => i.code)
    expect(codes).toEqual(expect.arrayContaining(['topology.floaters', 'topology.degenerate', 'topology.inverted']))
    expect(before.grade).toBe('D')

    const after = result.after
    expect(after.stats.triangles).toBe(BROKEN.mainTriangles)
    expect(after.topology).toMatchObject({ degenerate: 0, floaters: 0, inverted: false })
    expect(after.topology!.components).toHaveLength(1)
    expect(after.topology!.components[0]!.signedVolume).toBeGreaterThan(0)
    expect(after.topology!.components[0]!.closed).toBe(true)
    expect(after.issues.filter((i) => i.fixed).map((i) => i.code).sort()).toEqual(['topology.degenerate', 'topology.floaters', 'topology.inverted'])
    expect(after.grade).toBe('B')
    expect(after.stats.bboxMin.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([-0.5, 0, -0.5])
    expect(after.stats.bboxMax.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0.5, 1, 0.5])
    const doc = await loadGlb(result.modelPath)
    const prim = findNode(doc, 'Fixed_LOD0')!.getMesh()!.listPrimitives()[0]!
    const pos = prim.getAttribute('POSITION')!.getArray()!
    const nrm = prim.getAttribute('NORMAL')!.getArray()!
    let outward = 0
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i]! * nrm[i]! + (pos[i + 1]! - 0.5) * nrm[i + 1]! + pos[i + 2]! * nrm[i + 2]! > 0) outward++
    }
    expect(outward).toBe(pos.length / 3)
    expect((await validate(result.modelPath)).errors).toBe(0)
  })
})

describe('LOD chain without a level 0', () => {
  it('takes the lowest level as LOD0', async () => {
    const doc = new Document()
    doc.createBuffer()
    addMesh(doc, 'Rock_LOD1', [{ mesh: box([0, 0, 0], [1, 1, 1]), material: null }])
    addMesh(doc, 'Rock_LOD2', [{ mesh: box([0, 0, 0], [1, 1, 1]), material: null }])
    const input = path.join(dir, 'lod1.glb')
    await saveGlb(doc, input)
    const { before, after } = await runPostProcess(request(input, path.join(dir, 'lod1-out'), baseOptions('Rock')), () => {})
    expect(before.stats.lodTriangles).toEqual([12, 12])
    expect(after.stats.triangles).toBe(12)
  })
})

describe('stray vertices', () => {
  it('measures the height without a vertex no triangle uses', async () => {
    const mesh = box([-0.5, 0, -0.5], [0.5, 1, 0.5])
    mesh.position.push(0, 10, 0)
    mesh.normal.push(0, 1, 0)
    mesh.uv.push(0, 0)
    const doc = new Document()
    addMesh(doc, 'crate', [{ mesh, material: null }])
    const input = path.join(dir, 'stray.glb')
    await saveGlb(doc, input)
    const options = baseOptions('Crate')
    const result = await runPostProcess(
      request(input, path.join(dir, 'stray-out'), { ...options, normalize: { ...options.normalize, pivot: 'bottom-center', scale: { axis: 'height', meters: 2 } } }),
      () => {}
    )
    expect(result.manifest.transform.scaleApplied).toBeCloseTo(2, 6)
    expect(result.manifest.bounds.max[1]).toBeCloseTo(2, 6)
  })
})

describe('assembly', () => {
  it('drops the known front once the model is turned', async () => {
    const doc = new Document()
    addMesh(doc, 'head', [{ mesh: box([0, 0, 0], [1, 1, 1]), material: null }])
    doc.getRoot().listScenes()[0]!.setExtras({ assemblyFrame: 1, baseVersionId: 'ver_base' })
    const input = path.join(dir, 'assembly.glb')
    await saveGlb(doc, input)
    const extrasAt = async (yawDegrees: 0 | 90): Promise<object> => {
      const options = baseOptions('Hero')
      const { modelPath } = await runPostProcess(request(input, path.join(dir, `assembly-${yawDegrees}`), { ...options, normalize: { ...options.normalize, yawDegrees } }), () => {})
      return (await loadGlb(modelPath)).getRoot().getDefaultScene()!.getExtras()
    }
    expect(await extrasAt(0)).toEqual({ assemblyFrame: 1, baseVersionId: 'ver_base' })
    expect(await extrasAt(90)).toEqual({ baseVersionId: 'ver_base' })
  })
})

describe('small hole', () => {
  it('caps the hole when the option is on', async () => {
    const mesh = uvSphere(16, 32, 0.5, [0, 0.5, 0])
    const at = 32 * 3
    const a = 4 * 33 + 5, c = a + 33, d = c + 1
    const doc = new Document()
    addMesh(doc, 'Holed', [{ mesh: { ...mesh, indices: [...mesh.indices.slice(0, at), ...mesh.indices.slice(at + 6), a, c, d] }, material: null }])
    const input = path.join(dir, 'holed.glb')
    await saveGlb(doc, input)
    const clean = { weld: true, join: true, dropDegenerate: true, removeIslandsBelowAreaPct: 0, fixInverted: true }
    const kept = await runPostProcess(request(input, path.join(dir, 'holed-kept'), baseOptions('Holed', { clean })), () => {})
    expect(kept.before.topology).toMatchObject({ boundaryEdges: 5, nonManifoldEdges: 2 })
    expect(kept.after.topology).toMatchObject({ boundaryEdges: 5, nonManifoldEdges: 2 })

    const capped = await runPostProcess(request(input, path.join(dir, 'holed-capped'), baseOptions('Holed', { clean: { ...clean, capHoles: { maxEdges: 32, maxExtentShare: 0.1 } } })), () => {})
    expect(capped.after.topology).toMatchObject({ boundaryEdges: 0, nonManifoldEdges: 0 })
    expect(capped.after.stats.triangles).toBe(kept.after.stats.triangles - 1 + 4)
    expect((await validate(capped.modelPath)).errors).toBe(0)
  })
})

describe('rigged and animated model', () => {
  let result: PostProcessResult
  const steps = new Set<string>()
  let out = ''
  beforeAll(async () => {
    const input = path.join(dir, 'rigged.glb')
    await saveGlb(await buildRigged(), input)
    out = path.join(dir, 'rigged-out')
    result = await runPostProcess(
      request(
        input,
        out,
        baseOptions('Hero', {
          triangleBudget: { target: 50, max: 100 },
          normalize: { pivot: 'bottom-center', pivotPoint: null, scale: { axis: 'height', meters: 1.75 }, snapToGrid: null, yawDegrees: 180, flattenBottom: true },
          textures: { maxSize: 128, maskHalf: false, dropNormal: false },
          lods: THREE_LODS,
          collider: { mode: 'auto', capsuleDirection: 1, capsuleFit: 'bounds', maxHullVertices: 64, maxMeshTriangles: 2000 },
          maxInfluences: 2,
          exports: ['stl']
        })
      ),
      (p) => steps.add(p.step)
    )
  }, 60000)

  it('returns wrapper mode and keeps every triangle', async () => {
    expect(result.mode).toBe('wrapper')
    expect([...steps]).toEqual(['read', 'grade_before', 'normalize', 'textures', 'skin', 'colliders', 'finalize', 'write', 'grade_after'])
    expect(result.extraFiles).toEqual([])
    expect(result.manifest.transform).toEqual({ scaleApplied: 1.75, yawDegrees: 180, pivot: 'bottom-center', baked: false })
    expect(result.before.stats.triangles).toBe(RIG.triangles)
    expect(result.after.stats.triangles).toBe(RIG.triangles)
    expect(result.after.issues.find((i) => i.code === 'triangles.over_budget')?.fixed).toBe(false)
    expect(result.manifest.lods).toEqual([{ level: 0, nodes: ['Body'], triangles: RIG.triangles, screenHeight: 0 }])
    expect(result.manifest.cullHeight).toBe(0)
  })

  it('keeps skin and animation under a new root node', async () => {
    const doc = await loadGlb(result.modelPath)
    const root = doc.getRoot()
    expect(root.listSkins()).toHaveLength(1)
    expect(root.listSkins()[0]!.listJoints().map((j) => j.getName())).toEqual(['Bone.0', 'Bone.1', 'Bone.2'])
    expect(root.listAnimations()).toHaveLength(1)
    expect(root.listAnimations()[0]!.listChannels()[0]!.getTargetNode()!.getName()).toBe('Bone.1')
    const scene = root.getDefaultScene()!
    expect(scene.listChildren().map((n) => n.getName())).toEqual(['Hero'])
    const hero = findNode(doc, 'Hero')!
    expect(hero.listChildren().map((n) => n.getName())).toEqual(['Armature'])
    expect(hero.getScale().map((v) => Math.round(v * 1e6) / 1e6)).toEqual([1.75, 1.75, 1.75])
    expect(hero.getRotation()[1]).toBeCloseTo(1, 6)
    expect(findNode(doc, 'Body')!.getSkin()).not.toBeNull()
    expect(doc.getRoot().listNodes().some((n) => n.getName() === 'Colliders' || n.getName().startsWith('UCX_'))).toBe(false)
    expect(result.manifest.rig).toEqual({ bones: RIG.joints, maxInfluences: 2, rootNode: 'Bone.0' })
  })

  it('measures the rest pose in metres', () => {
    // centimetres under an armature scaled 0.01
    expect(result.before.stats.size.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0.2, 1, 0.2])
    const { min, max } = result.manifest.bounds
    expect(min[1]).toBeCloseTo(0, 4)
    expect(max[1]).toBeCloseTo(1.75, 4)
    expect((min[0] + max[0]) / 2).toBeCloseTo(0, 4)
    expect((min[2] + max[2]) / 2).toBeCloseTo(0, 4)
  })

  it('caps skin influences, resizes textures and fits a capsule', async () => {
    expect(result.before.stats.maxInfluences).toBe(RIG.influences)
    expect(result.after.stats.maxInfluences).toBe(2)
    expect(result.after.issues.find((i) => i.code === 'skin.too_many_influences')?.fixed).toBe(true)
    const doc = await loadGlb(result.modelPath)
    const prim = findNode(doc, 'Body')!.getMesh()!.listPrimitives()[0]!
    const weights = prim.getAttribute('WEIGHTS_0')!
    const w: number[] = []
    for (let i = 0; i < weights.getCount(); i++) {
      weights.getElement(i, w)
      expect(w[0]! + w[1]! + w[2]! + w[3]!).toBeCloseTo(1, 5)
      expect(w.filter((x) => x > 0).length).toBeLessThanOrEqual(2)
    }
    expect(doc.getRoot().listTextures()[0]!.getSize()).toEqual([128, 128])
    expect(doc.getRoot().listTextures()[0]!.getName()).toBe('Hero_BaseColor')
    expect(result.manifest.colliders).toHaveLength(1)
    const capsule = result.manifest.colliders[0]!
    expect(capsule.type).toBe('capsule')
    if (capsule.type === 'capsule') {
      expect(capsule.direction).toBe(1)
      expect(capsule.height).toBeCloseTo(1.75, 3)
      expect(capsule.radius).toBeCloseTo(0.175, 3)
      expect(capsule.center[1]).toBeCloseTo(0.875, 3)
    }
  })

  it('passes gltf-validator with zero errors', async () => {
    const report = await validate(result.modelPath)
    expect(report.codes).toEqual([])
    expect(report.errors).toBe(0)
  })
})
