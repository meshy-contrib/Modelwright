import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import type { Material, Node, Texture } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { getBounds } from '@gltf-transform/functions'
import { validateBytes } from 'gltf-validator'
import sharp from 'sharp'
import type { PostProcessOptions } from '@shared/domain/postprocess'
import type { PostProcessRequest } from '@main/core/mesh/types'

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)

export async function tempDir(label: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), `modelwright-mesh-${label}-`))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

export async function saveGlb(doc: Document, file: string): Promise<void> {
  await writeFile(file, await io.writeBinary(doc))
}

export async function loadGlb(file: string): Promise<Document> {
  return io.readBinary(new Uint8Array(await readFile(file)))
}

export async function validate(file: string): Promise<{ errors: number; warnings: number; codes: string[] }> {
  const report = await validateBytes(new Uint8Array(await readFile(file)), { format: 'glb', maxIssues: 200 })
  return {
    errors: report.issues.numErrors,
    warnings: report.issues.numWarnings,
    codes: report.issues.messages.filter((m) => m.severity === 0).map((m) => m.code)
  }
}

/** JSON chunk of a GLB; the glTF-Transform reader drops some fields, e.g. asset.generator. */
export async function glbJson(file: string): Promise<{
  asset: { generator?: string; version: string }
  extensionsUsed?: string[]
  images?: unknown[]
  textures?: unknown[]
  nodes?: Array<{ name?: string; extensions?: Record<string, unknown> }>
  materials?: Array<Record<string, unknown>>
  meshes?: Array<{ name?: string; primitives: Array<Record<string, unknown>> }>
  bufferViews?: unknown[]
  buffers?: Array<{ byteLength: number; uri?: string }>
}> {
  const bytes = await readFile(file)
  const length = bytes.readUInt32LE(12)
  return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'))
}

export function findNode(doc: Document, name: string): Node | null {
  return doc.getRoot().listNodes().find((n) => n.getName() === name) ?? null
}

export function nodeBounds(doc: Document, name: string): { min: number[]; max: number[] } {
  const node = findNode(doc, name)
  if (node === null) throw new Error(`node ${name} not found`)
  const b = getBounds(node)
  return { min: [...b.min], max: [...b.max] }
}

export function nodeTriangles(doc: Document, name: string): number {
  const mesh = findNode(doc, name)?.getMesh()
  if (!mesh) throw new Error(`mesh node ${name} not found`)
  let n = 0
  for (const prim of mesh.listPrimitives()) n += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')!.getCount()) / 3
  return n
}

export async function makePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number], channels: 3 | 4 = 3): Promise<Uint8Array> {
  const data = new Uint8Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = pixel(x, y)
      for (let c = 0; c < channels; c++) data[(y * width + x) * channels + c] = p[c]!
    }
  }
  const out = await sharp(data, { raw: { width, height, channels } }).png().toBuffer()
  return new Uint8Array(out)
}

function texture(doc: Document, name: string, image: Uint8Array): Texture {
  return doc.createTexture(name).setImage(image).setMimeType('image/png')
}

export interface RawMesh {
  position: number[]
  normal: number[]
  uv: number[]
  indices: number[]
}

/** UV sphere with a seam column. `displace` moves vertices radially. Triangles = 2 · segments · (rings − 1). */
export function uvSphere(rings: number, segments: number, radius: number, center: [number, number, number], displace?: (theta: number, phi: number) => number): RawMesh {
  const mesh: RawMesh = { position: [], normal: [], uv: [], indices: [] }
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * Math.PI
    for (let s = 0; s <= segments; s++) {
      // the seam column repeats column 0 bit for bit
      const theta = ((s % segments) / segments) * Math.PI * 2
      const ring = r === 0 || r === rings ? 0 : Math.sin(phi)
      const dx = ring * Math.cos(theta), dy = r === 0 ? 1 : r === rings ? -1 : Math.cos(phi), dz = ring * Math.sin(theta)
      const k = radius * (1 + (displace ? displace(theta, phi) : 0))
      mesh.position.push(center[0] + dx * k, center[1] + dy * k, center[2] + dz * k)
      mesh.normal.push(dx, dy, dz)
      mesh.uv.push(s / segments, r / rings)
    }
  }
  const row = segments + 1
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * row + s, b = a + 1, c = a + row, d = c + 1
      if (r > 0) mesh.indices.push(a, b, c)
      if (r < rings - 1) mesh.indices.push(b, d, c)
    }
  }
  return mesh
}

export function box(min: [number, number, number], max: [number, number, number]): RawMesh {
  const mesh: RawMesh = { position: [], normal: [], uv: [], indices: [] }
  const faces: Array<{ n: [number, number, number]; corners: Array<[number, number, number]> }> = [
    { n: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
    { n: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
    { n: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
    { n: [0, -1, 0], corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
    { n: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
    { n: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] }
  ]
  for (const face of faces) {
    const base = mesh.position.length / 3
    face.corners.forEach((c, i) => {
      mesh.position.push(c[0] ? max[0] : min[0], c[1] ? max[1] : min[1], c[2] ? max[2] : min[2])
      mesh.normal.push(...face.n)
      mesh.uv.push(i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0)
    })
    mesh.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return mesh
}

export function addMesh(doc: Document, name: string, parts: Array<{ mesh: RawMesh; material: Material | null; noUv?: boolean }>): Node {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  const mesh = doc.createMesh(name)
  for (const part of parts) {
    const prim = doc.createPrimitive().setMaterial(part.material)
    prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(part.mesh.position)).setBuffer(buffer))
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(part.mesh.normal)).setBuffer(buffer))
    if (!part.noUv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(part.mesh.uv)).setBuffer(buffer))
    const count = part.mesh.position.length / 3
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(count > 65535 ? new Uint32Array(part.mesh.indices) : new Uint16Array(part.mesh.indices)).setBuffer(buffer))
    mesh.addPrimitive(prim)
  }
  const node = doc.createNode(name).setMesh(mesh)
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0] ?? doc.createScene('Scene')
  doc.getRoot().setDefaultScene(scene)
  scene.addChild(node)
  return node
}

export const SPHERE_RINGS = 160
export const SPHERE_SEGMENTS = 320
// 2 · 320 · 159
export const SPHERE_TRIANGLES = 101760

/** Radius 1 ± 6 %, centred at (3, 2, -1), with colour, normal and metallic-roughness maps. */
export async function buildDenseSphere(): Promise<Document> {
  const doc = new Document()
  doc.createBuffer()
  const base = await makePng(2048, 1024, (x, y) => [x & 255, y & 255, (x + y) & 255, 255])
  const normal = await makePng(1024, 1024, () => [128, 128, 255, 255])
  const mr = await makePng(1024, 1024, (x) => [255, 100 + (x & 63), 30, 255])
  const material = doc
    .createMaterial('SphereMat')
    .setBaseColorTexture(texture(doc, 'base', base))
    .setNormalTexture(texture(doc, 'normal', normal))
    .setMetallicRoughnessTexture(texture(doc, 'mr', mr))
  const mesh = uvSphere(SPHERE_RINGS, SPHERE_SEGMENTS, 1, [3, 2, -1], (theta, phi) => 0.06 * Math.sin(5 * theta) * Math.sin(7 * phi))
  addMesh(doc, 'DenseSphere', [{ mesh, material }])
  return doc
}

export async function buildMultiMaterial(): Promise<Document> {
  const doc = new Document()
  doc.createBuffer()
  const red = doc.createMaterial('Red Paint').setBaseColorTexture(texture(doc, 'red', await makePng(64, 64, () => [200, 30, 30, 255])))
  const plain = doc.createMaterial('').setBaseColorFactor([0.1, 0.8, 0.2, 1]).setMetallicFactor(0).setRoughnessFactor(0.6)
  const orm = await makePng(32, 32, () => [180, 120, 60, 255])
  const ormTexture = texture(doc, 'orm', orm)
  const metal = doc
    .createMaterial('金属 Metal')
    .setBaseColorTexture(texture(doc, 'metal', await makePng(128, 64, (x) => [x * 2, x * 2, x * 2, 255])))
    .setMetallicRoughnessTexture(ormTexture)
    .setOcclusionTexture(ormTexture)
  addMesh(doc, 'Trio', [
    { mesh: box([-2, 0, -0.5], [-1, 1, 0.5]), material: red },
    { mesh: box([-0.5, 0, -0.5], [0.5, 1, 0.5]), material: plain, noUv: true },
    { mesh: box([1, 0, -0.5], [2, 1, 0.5]), material: metal }
  ])
  return doc
}

export const BROKEN = {
  /** Closed sphere wound inwards, 2 · 32 · 15. */
  mainTriangles: 960,
  floaters: 3,
  floaterTriangles: 36,
  degenerate: 5
}

/** Inside-out sphere, three tiny floating boxes, five degenerate triangles. */
export function buildBroken(): Document {
  const doc = new Document()
  doc.createBuffer()
  const material = doc.createMaterial('Broken').setBaseColorFactor([0.7, 0.7, 0.7, 1])
  const sphere = uvSphere(16, 32, 0.5, [0, 0.5, 0])
  for (let t = 0; t < sphere.indices.length; t += 3) {
    const b = sphere.indices[t + 1]!
    sphere.indices[t + 1] = sphere.indices[t + 2]!
    sphere.indices[t + 2] = b
  }
  for (let i = 0; i < sphere.normal.length; i++) sphere.normal[i] = -sphere.normal[i]!
  const merged: RawMesh = { position: [...sphere.position], normal: [...sphere.normal], uv: [...sphere.uv], indices: [...sphere.indices] }
  const append = (m: RawMesh): void => {
    const base = merged.position.length / 3
    merged.position.push(...m.position)
    merged.normal.push(...m.normal)
    merged.uv.push(...m.uv)
    merged.indices.push(...m.indices.map((i) => i + base))
  }
  append(box([1.2, 0.9, 0.2], [1.23, 0.93, 0.23]))
  append(box([-1.1, 0.2, -0.6], [-1.07, 0.23, -0.57]))
  append(box([0.3, 1.5, 0.9], [0.33, 1.53, 0.93]))
  merged.indices.push(0, 0, 1, 5, 6, 5, 9, 9, 9)
  const base = merged.position.length / 3
  merged.position.push(2, 0, 0, 2, 1, 0, 2, 2, 0, 2.5, 0, 0, 2.5, 0.5, 0, 2.5, 1, 0)
  merged.normal.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1)
  merged.uv.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  merged.indices.push(base, base + 1, base + 2, base + 3, base + 4, base + 5)
  addMesh(doc, 'Broken', [{ mesh: merged, material }])
  return doc
}

export const RIG = { joints: 3, triangles: 2 * 12 * 8, influences: 3 }

/** Skinned tube, 1 m tall: vertices in cm under a skeleton scaled 0.01, three joints, one rotation clip. */
export async function buildRigged(): Promise<Document> {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const scene = doc.createScene('Scene')
  doc.getRoot().setDefaultScene(scene)
  const material = doc.createMaterial('Skin').setBaseColorTexture(texture(doc, 'skin', await makePng(256, 256, (x, y) => [x, y, 128, 255])))

  const rings = 8, segments = 12
  const position: number[] = [], normal: number[] = [], uv: number[] = [], joints: number[] = [], weights: number[] = [], indices: number[] = []
  for (let r = 0; r <= rings; r++) {
    const y = (r / rings) * 100
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2
      position.push(Math.cos(a) * 10, y, Math.sin(a) * 10)
      normal.push(Math.cos(a), 0, Math.sin(a))
      uv.push(s / segments, r / rings)
      const t = r / rings
      const w0 = Math.max(0.1, 1 - t * 1.4), w2 = Math.max(0.1, t * 1.4 - 0.4)
      const w1 = Math.max(0.1, 1 - w0 - w2)
      const sum = w0 + w1 + w2
      joints.push(0, 1, 2, 0)
      weights.push(w0 / sum, w1 / sum, w2 / sum, 0)
    }
  }
  const row = segments + 1
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * row + s, b = a + 1, c = a + row, d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const prim = doc
    .createPrimitive()
    .setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(position)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normal)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buffer))
    .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(joints)).setBuffer(buffer))
    .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(weights)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))

  const armature = doc.createNode('Armature').setScale([0.01, 0.01, 0.01])
  const j0 = doc.createNode('Bone.0')
  const j1 = doc.createNode('Bone.1').setTranslation([0, 50, 0])
  const j2 = doc.createNode('Bone.2').setTranslation([0, 50, 0])
  armature.addChild(j0)
  j0.addChild(j1)
  j1.addChild(j2)
  const ibm = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -50, 0, 1,
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -100, 0, 1
  ])
  const skin = doc
    .createSkin('Rig')
    .addJoint(j0)
    .addJoint(j1)
    .addJoint(j2)
    .setSkeleton(j0)
    .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer))
  const meshNode = doc.createNode('Body').setMesh(doc.createMesh('Body').addPrimitive(prim)).setSkin(skin)
  armature.addChild(meshNode)
  scene.addChild(armature)

  const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 0.5, 1])).setBuffer(buffer)
  const half = Math.sin(Math.PI / 8), cosHalf = Math.cos(Math.PI / 8)
  const output = doc.createAccessor().setType('VEC4').setArray(new Float32Array([0, 0, 0, 1, 0, 0, half, cosHalf, 0, 0, 0, 1])).setBuffer(buffer)
  const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR')
  const channel = doc.createAnimationChannel().setTargetNode(j1).setTargetPath('rotation').setSampler(sampler)
  doc.createAnimation('Bend').addSampler(sampler).addChannel(channel)
  return doc
}

/** Clean-up only: no resize, LODs or collider. */
export function baseOptions(name: string, overrides: Partial<PostProcessOptions> = {}): PostProcessOptions {
  return {
    name,
    platform: null,
    triangleBudget: null,
    simplifyError: 0.02,
    clean: { weld: true, join: true, dropDegenerate: true, removeIslandsBelowAreaPct: 1, fixInverted: true },
    normalize: { pivot: 'keep-origin', pivotPoint: null, scale: null, snapToGrid: null, yawDegrees: 0, flattenBottom: false },
    textures: { maxSize: null, maskHalf: false, dropNormal: false },
    shading: 'smooth',
    face: 'off',
    neuronRig: null,
    motions: null,
    lods: { lod0ScreenHeight: 0.6, levels: [], cullHeight: 0.6 },
    collider: { mode: 'none', capsuleDirection: 1, capsuleFit: 'bounds', maxHullVertices: 64, maxMeshTriangles: 2000 },
    maxVertsPerMesh: null,
    maxInfluences: 4,
    limits: { materialsMax: 8, bonesMax: 256, minTexelDensityPxPerM: null },
    exports: [],
    ...overrides
  }
}

export function request(inputPath: string, outputDir: string, options: PostProcessOptions): PostProcessRequest {
  return { inputPath, outputDir, options, identity: { assetId: null, versionId: null, preset: null }, generatorVersion: '0.1.0-test' }
}

export const THREE_LODS: PostProcessOptions['lods'] = {
  lod0ScreenHeight: 0.6,
  levels: [
    { ratio: 0.5, maxError: 0.01, screenHeight: 0.3 },
    { ratio: 0.25, maxError: 0.03, screenHeight: 0.12 },
    { ratio: 0.125, maxError: 0.08, screenHeight: 0.03 }
  ],
  cullHeight: 0.03
}

