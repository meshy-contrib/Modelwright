// The model is the default scene, or the first when none is marked, as in three's GLTFLoader and glTFast.

import { Primitive } from '@gltf-transform/core'
import type { Accessor, Document, Mesh, Node, Scene, Skin } from '@gltf-transform/core'
import type { InstancedMesh, MappingList } from '@gltf-transform/extensions'
import { prune } from '@gltf-transform/functions'
import { nodeRole } from '@shared/domain/postprocess'
import type { NodeRole } from '@shared/domain/postprocess'
import type { VariantMapping, WorkPrim } from './geometry'
import { m4Identity, m4Mul } from '@shared/motion/math'
import type { Mat4 } from '@shared/motion/math'
import { mat4Det3, mat4IsIdentity, normalizeNormals, transformNormals, transformPoints } from './math'
import { listSkinSets } from './skin'

export interface MeshNodeInfo {
  node: Node
  mesh: Mesh
  name: string
  role: NodeRole
  world: Mat4
  /** EXT_mesh_gpu_instancing transforms in the node's own space. null = drawn once. */
  instances: Mat4[] | null
}

type SceneNode = Omit<MeshNodeInfo, 'mesh' | 'instances'>

function shownScene(doc: Document): Scene | null {
  const root = doc.getRoot()
  return root.getDefaultScene() ?? root.listScenes()[0] ?? null
}

function trsMatrix(t: ArrayLike<number>, r: ArrayLike<number>, s: ArrayLike<number>): Mat4 {
  const [x, y, z, w] = [r[0]!, r[1]!, r[2]!, r[3]!]
  const l = Math.hypot(x, y, z, w) || 1
  const qx = x / l, qy = y / l, qz = z / l, qw = w / l
  const [sx, sy, sz] = [s[0]!, s[1]!, s[2]!]
  return [
    (1 - 2 * (qy * qy + qz * qz)) * sx, 2 * (qx * qy + qz * qw) * sx, 2 * (qx * qz - qy * qw) * sx, 0,
    2 * (qx * qy - qz * qw) * sy, (1 - 2 * (qx * qx + qz * qz)) * sy, 2 * (qy * qz + qx * qw) * sy, 0,
    2 * (qx * qz + qy * qw) * sz, 2 * (qy * qz - qx * qw) * sz, (1 - 2 * (qx * qx + qy * qy)) * sz, 0,
    t[0]!, t[1]!, t[2]!, 1
  ]
}

/** null for a plain node or an entry without TRANSLATION / ROTATION / SCALE. Missing attributes default to identity. */
function instanceMatrices(node: Node): Mat4[] | null {
  const batch = node.getExtension<InstancedMesh>('EXT_mesh_gpu_instancing')
  if (batch === null) return null
  const translation = batch.getAttribute('TRANSLATION')
  const rotation = batch.getAttribute('ROTATION')
  const scale = batch.getAttribute('SCALE')
  const count = Math.max(translation?.getCount() ?? 0, rotation?.getCount() ?? 0, scale?.getCount() ?? 0)
  if (count === 0) return null
  const out: Mat4[] = []
  const t: number[] = [], r: number[] = [], s: number[] = []
  for (let i = 0; i < count; i++) {
    if (translation !== null && i < translation.getCount()) translation.getElement(i, t)
    else t.splice(0, 3, 0, 0, 0)
    if (rotation !== null && i < rotation.getCount()) rotation.getElement(i, r)
    else r.splice(0, 4, 0, 0, 0, 1)
    if (scale !== null && i < scale.getCount()) scale.getElement(i, s)
    else s.splice(0, 3, 1, 1, 1)
    out.push(trsMatrix(t, r, s))
  }
  return out
}

export function drawCount(info: Pick<MeshNodeInfo, 'instances'>): number {
  return info.instances?.length ?? 1
}

/** Parents first. A model with nothing at level 0 (a single exported level) counts its levels from the lowest. */
function listSceneNodes(doc: Document): SceneNode[] {
  const out: SceneNode[] = []
  const seen = new Set<Node>()
  const visit = (node: Node, ancestors: string[], parentWorld: Mat4): void => {
    if (seen.has(node)) return
    seen.add(node)
    const world = m4Mul(parentWorld, node.getMatrix())
    const name = node.getName()
    out.push({ node, name, role: nodeRole(name, ancestors), world })
    const next = [name, ...ancestors]
    for (const child of node.listChildren()) visit(child, next, world)
  }
  for (const child of shownScene(doc)?.listChildren() ?? []) visit(child, [], m4Identity())
  let lowest = Infinity
  for (const { node, role } of out) if (node.getMesh() !== null && role.kind !== 'collider') lowest = Math.min(lowest, role.kind === 'lod' ? role.level : 0)
  if (lowest === 0) return out
  return out.map((entry) => (entry.role.kind === 'lod' ? { ...entry, role: { kind: 'lod', level: Math.max(0, entry.role.level - lowest) } } : entry))
}

export function listMeshNodes(doc: Document): MeshNodeInfo[] {
  return listSceneNodes(doc).flatMap((entry) => {
    const mesh = entry.node.getMesh()
    return mesh === null ? [] : [{ ...entry, mesh, instances: instanceMatrices(entry.node) }]
  })
}

/** A plain `dispose()` leaves the children in the file. */
function disposeSubtree(node: Node): void {
  for (const child of node.listChildren()) disposeSubtree(child)
  node.dispose()
}

export function stripNodes(doc: Document, keepLods: boolean): void {
  for (const { node, role } of listSceneNodes(doc)) {
    if (node.isDisposed()) continue
    if (role.kind === 'collider' || (!keepLods && role.kind === 'lod' && role.level > 0)) disposeSubtree(node)
  }
}

/** Keeps the shown scene and what it uses. */
export async function dropHiddenScenes(doc: Document): Promise<void> {
  const root = doc.getRoot()
  const shown = shownScene(doc)
  if (shown === null) return
  const hidden = root.listScenes().filter((scene) => scene !== shown)
  root.setDefaultScene(shown)
  if (hidden.length === 0) return
  const kept = new Set<Node>()
  const keep = (node: Node): void => {
    if (kept.has(node)) return
    kept.add(node)
    for (const child of node.listChildren()) keep(child)
  }
  for (const child of shown.listChildren()) keep(child)
  // a skeleton may hang outside the shown scene (invalid glTF, but it occurs): keep joints and their ancestors
  const carriers = new Set<Node>()
  const keepSkeleton = (joint: Node): void => {
    keep(joint)
    for (let parent = joint.getParentNode(); parent !== null && !kept.has(parent); parent = parent.getParentNode()) carriers.add(parent)
  }
  for (const node of [...kept]) {
    const skin = node.getSkin()
    if (skin === null) continue
    for (const joint of skin.listJoints()) keepSkeleton(joint)
    const skeleton = skin.getSkeleton()
    if (skeleton !== null) keepSkeleton(skeleton)
  }
  const drop = (node: Node): void => {
    if (kept.has(node) || node.isDisposed()) return
    for (const child of node.listChildren()) drop(child)
    if (carriers.has(node)) node.setMesh(null).setSkin(null).setCamera(null)
    else node.dispose()
  }
  for (const scene of hidden) {
    for (const child of scene.listChildren()) {
      drop(child)
      if (!child.isDisposed() && !shown.listChildren().includes(child)) shown.addChild(child)
    }
    scene.dispose()
  }
  // keep*: unused UV sets, empty leaf nodes and extras stay
  await doc.transform(prune({ keepAttributes: true, keepIndices: true, keepSolidTextures: true, keepLeaves: true, keepExtras: true }))
}

export function isLod0Renderable(role: NodeRole): boolean {
  return role.kind === 'renderable' || (role.kind === 'lod' && role.level === 0)
}

function primitiveTriangles(prim: Primitive): number {
  const position = prim.getAttribute('POSITION')
  if (position === null) return 0
  const count = prim.getIndices()?.getCount() ?? position.getCount()
  switch (prim.getMode()) {
    case Primitive.Mode.TRIANGLES:
      return Math.floor(count / 3)
    case Primitive.Mode.TRIANGLE_STRIP:
    case Primitive.Mode.TRIANGLE_FAN:
      return Math.max(0, count - 2)
    default:
      return 0
  }
}

export function meshTriangles(mesh: Mesh): number {
  let n = 0
  for (const prim of mesh.listPrimitives()) n += primitiveTriangles(prim)
  return n
}

/** `size` components per element, normalised integers are denormalised. */
export function readFloats(accessor: Accessor, size: number, fill = 0): Float32Array {
  const count = accessor.getCount()
  const elementSize = accessor.getElementSize()
  const out = new Float32Array(count * size)
  const array = accessor.getArray()
  if (array instanceof Float32Array && elementSize === size) {
    out.set(array.subarray(0, count * size))
    return out
  }
  const element: number[] = []
  for (let i = 0; i < count; i++) {
    accessor.getElement(i, element)
    for (let k = 0; k < size; k++) out[i * size + k] = k < elementSize ? (element[k] ?? 0) : fill
  }
  return out
}

/** Strips and fans are expanded, null for points and lines. */
export function readTriangleIndices(prim: Primitive): Uint32Array | null {
  const position = prim.getAttribute('POSITION')
  if (position === null) return null
  const source = prim.getIndices()
  const count = source?.getCount() ?? position.getCount()
  const at = (i: number): number => (source ? source.getScalar(i) : i)
  const mode = prim.getMode()
  if (mode === Primitive.Mode.TRIANGLES) {
    const n = Math.floor(count / 3) * 3
    const out = new Uint32Array(n)
    const array = source?.getArray()
    if (array) for (let i = 0; i < n; i++) out[i] = array[i]!
    else for (let i = 0; i < n; i++) out[i] = i
    return out
  }
  if (mode === Primitive.Mode.TRIANGLE_STRIP) {
    const out = new Uint32Array(Math.max(0, count - 2) * 3)
    for (let i = 0; i + 2 < count; i++) {
      // every second triangle of a strip is wound the other way
      out[i * 3] = at(i % 2 === 0 ? i : i + 1)
      out[i * 3 + 1] = at(i % 2 === 0 ? i + 1 : i)
      out[i * 3 + 2] = at(i + 2)
    }
    return out
  }
  if (mode === Primitive.Mode.TRIANGLE_FAN) {
    const out = new Uint32Array(Math.max(0, count - 2) * 3)
    for (let i = 0; i + 2 < count; i++) {
      out[i * 3] = at(0)
      out[i * 3 + 1] = at(i + 1)
      out[i * 3 + 2] = at(i + 2)
    }
    return out
  }
  return null
}

function jointMatrices(skin: Skin): Mat4[] {
  const joints = skin.listJoints()
  const ibm = skin.getInverseBindMatrices()
  const out: Mat4[] = []
  const element: number[] = []
  for (let j = 0; j < joints.length; j++) {
    const world = joints[j]!.getWorldMatrix()
    if (ibm !== null && j < ibm.getCount()) {
      ibm.getElement(j, element)
      out.push(m4Mul(world, element))
    } else {
      out.push([...world])
    }
  }
  return out
}

function applyRestPose(prim: Primitive, skin: Skin, position: Float32Array, normal: Float32Array | null): void {
  const mats = jointMatrices(skin)
  const sets = listSkinSets(prim)
  if (sets.length === 0 || mats.length === 0) return
  const count = position.length / 3
  const j: number[] = []
  const w: number[] = []
  const m = new Float64Array(16)
  for (let i = 0; i < count; i++) {
    m.fill(0)
    let total = 0
    for (const set of sets) {
      set.joints.getElement(i, j)
      set.weights.getElement(i, w)
      for (let k = 0; k < 4; k++) {
        const weight = w[k] ?? 0
        if (!(weight > 0)) continue
        const mat = mats[j[k] ?? 0]
        if (mat === undefined) continue
        for (let e = 0; e < 16; e++) m[e] = m[e]! + mat[e]! * weight
        total += weight
      }
    }
    if (total <= 0) continue
    const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!
    position[i * 3] = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / total
    position[i * 3 + 1] = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / total
    position[i * 3 + 2] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / total
    if (normal) {
      const nx = normal[i * 3]!, ny = normal[i * 3 + 1]!, nz = normal[i * 3 + 2]!
      normal[i * 3] = m[0]! * nx + m[4]! * ny + m[8]! * nz
      normal[i * 3 + 1] = m[1]! * nx + m[5]! * ny + m[9]! * nz
      normal[i * 3 + 2] = m[2]! * nx + m[6]! * ny + m[10]! * nz
    }
  }
  if (normal) normalizeNormals(normal)
}

/** The node's `weights`, else the mesh's (glTF's rule), null when all are zero. */
function defaultMorphWeights(info: Pick<MeshNodeInfo, 'node' | 'mesh'>): number[] | null {
  const own = info.node.getWeights()
  const weights = own.length > 0 ? own : info.mesh.getWeights()
  return weights.some((w) => Number.isFinite(w) && w !== 0) ? weights : null
}

function applyMorphWeights(
  prim: Primitive,
  weights: readonly number[],
  arrays: { position: Float32Array; normal: Float32Array | null; uv0: Float32Array | null; uv1: Float32Array | null; color: Float32Array | null }
): void {
  const targets = prim.listTargets()
  const add = (into: Float32Array | null, delta: Accessor | null, size: number, weight: number): void => {
    if (into === null || delta === null) return
    const values = readFloats(delta, size)
    const n = Math.min(into.length, values.length)
    for (let i = 0; i < n; i++) into[i] = into[i]! + weight * values[i]!
  }
  for (let t = 0; t < targets.length; t++) {
    const weight = weights[t] ?? 0
    if (!Number.isFinite(weight) || weight === 0) continue
    const target = targets[t]!
    add(arrays.position, target.getAttribute('POSITION'), 3, weight)
    add(arrays.normal, target.getAttribute('NORMAL'), 3, weight)
    add(arrays.uv0, target.getAttribute('TEXCOORD_0'), 2, weight)
    add(arrays.uv1, target.getAttribute('TEXCOORD_1'), 2, weight)
    add(arrays.color, target.getAttribute('COLOR_0'), 4, weight)
  }
  if (arrays.normal !== null) normalizeNormals(arrays.normal)
}

export function variantMappings(prim: Primitive): VariantMapping[] {
  const list = prim.getExtension<MappingList>('KHR_materials_variants')
  if (list === null) return []
  const out: VariantMapping[] = []
  for (const mapping of list.listMappings()) {
    const material = mapping.getMaterial()
    const variants = mapping.listVariants()
    if (material !== null && variants.length > 0) out.push({ material, variants })
  }
  return out
}

function flipWinding(indices: Uint32Array): void {
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const b = indices[t + 1]!
    indices[t + 1] = indices[t + 2]!
    indices[t + 2] = b
  }
}

/** World space, default morph weights, skins in the rest pose, one WorkPrim per EXT_mesh_gpu_instancing copy. */
export function extractNodePrims(info: MeshNodeInfo): WorkPrim[] {
  return extractNodePrimSources(info).map((entry) => entry.prim)
}

export function extractNodePrimSources(info: MeshNodeInfo): Array<{ prim: WorkPrim; source: Primitive }> {
  const out: Array<{ prim: WorkPrim; source: Primitive }> = []
  const skin = info.node.getSkin()
  const weights = defaultMorphWeights(info)
  const placements: Mat4[] = skin !== null ? [] : info.instances === null ? [info.world] : info.instances.map((local) => m4Mul(info.world, local))
  for (const prim of info.mesh.listPrimitives()) {
    const positionAccessor = prim.getAttribute('POSITION')
    const indices = readTriangleIndices(prim)
    if (positionAccessor === null || indices === null || indices.length === 0) continue
    const position = readFloats(positionAccessor, 3)
    const normalAccessor = prim.getAttribute('NORMAL')
    const normal = normalAccessor ? readFloats(normalAccessor, 3) : null
    const uv0Accessor = prim.getAttribute('TEXCOORD_0')
    const uv1Accessor = prim.getAttribute('TEXCOORD_1')
    const colorAccessor = prim.getAttribute('COLOR_0')
    const uv0 = uv0Accessor ? readFloats(uv0Accessor, 2) : null
    const uv1 = uv1Accessor ? readFloats(uv1Accessor, 2) : null
    const color = colorAccessor ? readFloats(colorAccessor, 4, 1) : null
    if (weights !== null) applyMorphWeights(prim, weights, { position, normal, uv0, uv1, color })
    const vertexCount = position.length / 3
    let valid = indices
    for (let i = 0; i < indices.length; i++) {
      if (indices[i]! >= vertexCount) {
        const kept: number[] = []
        for (let t = 0; t < indices.length; t += 3) {
          if (indices[t]! < vertexCount && indices[t + 1]! < vertexCount && indices[t + 2]! < vertexCount) {
            kept.push(indices[t]!, indices[t + 1]!, indices[t + 2]!)
          }
        }
        valid = Uint32Array.from(kept)
        break
      }
    }
    const material = prim.getMaterial()
    const variants = variantMappings(prim)
    const extra = variants.length > 0 ? { variants } : {}
    if (skin !== null) {
      applyRestPose(prim, skin, position, normal)
      out.push({ prim: { material, position, normal, uv0, uv1, color, indices: valid, ...extra }, source: prim })
      continue
    }
    const copies: WorkPrim[] = placements.map((_, copy) =>
      copy === 0
        ? { material, position, normal, uv0, uv1, color, indices: valid, ...extra }
        : {
            material,
            position: position.slice(),
            normal: normal === null ? null : normal.slice(),
            uv0: uv0 === null ? null : uv0.slice(),
            uv1: uv1 === null ? null : uv1.slice(),
            color: color === null ? null : color.slice(),
            indices: valid.slice(),
            ...extra
          }
    )
    copies.forEach((copy, k) => {
      const world = placements[k]!
      if (!mat4IsIdentity(world)) {
        transformPoints(copy.position, world)
        if (copy.normal) transformNormals(copy.normal, world)
        if (mat4Det3(world) < 0) flipWinding(copy.indices)
      }
      out.push({ prim: copy, source: prim })
    })
  }
  return out
}

export function extractRenderables(doc: Document): WorkPrim[] {
  return listMeshNodes(doc)
    .filter((n) => isLod0Renderable(n.role))
    .flatMap((info) => extractNodePrims(info))
}

export function isRigged(doc: Document): boolean {
  const root = doc.getRoot()
  return root.listSkins().length > 0 || root.listAnimations().length > 0
}
