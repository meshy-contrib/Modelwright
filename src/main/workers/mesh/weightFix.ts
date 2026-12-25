// Pipeline step `weight_fix`: applies shared/mesh/skirtFix.ts to the skin of a glTF document and adds the skirt helper
// joints. 接缝权重统一 (seams.ts) runs last.

import type { Accessor, Document, Node, Primitive, Skin } from '@gltf-transform/core'
import type { Mat4 } from '@shared/motion/math'
import { m4Mul, m4Point } from '@shared/motion/math'
import { anchorMesh, findLegs, moveArmWeightsToHips, reskinRegion, SKIRT_HELPER_NAMES, skirtFrame, skirtRegion } from '@shared/mesh/skirtFix'
import type { FixMesh, FixSkeleton, WeightFixOutcome, WeightFixRequest } from '@shared/mesh/skirtFix'
import { fail } from './errors'
import { runSeams } from './seams'

interface MeshEntry {
  node: Node
  prim: Primitive
  data: FixMesh
}

/** Skin joints in world metres. `toWorld` = world(joint) × inverseBind(joint), equal for all joints at rest. */
function readSkeleton(skin: Skin): { skeleton: FixSkeleton; toWorld: Mat4 } {
  const joints = skin.listJoints()
  const ibm = skin.getInverseBindMatrices()
  if (ibm === null) throw fail('invalid_input', 'The skeleton has no inverse bind matrices, so the weights cannot be fixed', '骨架没有逆绑定矩阵，无法整理权重', 'スケルトンに逆バインド行列がないため、ウェイトを整理できません')
  const names = joints.map((j) => j.getName())
  const parents = joints.map((j) => {
    const parent = j.getParentNode()
    return parent === null ? -1 : joints.indexOf(parent)
  })
  const bind = new Float32Array(joints.length * 3)
  for (let i = 0; i < joints.length; i++) {
    const world = joints[i]!.getWorldMatrix()
    bind[i * 3] = world[12]!
    bind[i * 3 + 1] = world[13]!
    bind[i * 3 + 2] = world[14]!
  }
  const first: number[] = []
  ibm.getElement(0, first)
  const toWorld = m4Mul(Array.from(joints[0]!.getWorldMatrix()) as Mat4, first as Mat4)
  return { skeleton: { names, parents, bind }, toWorld }
}

function readMeshes(doc: Document, skin: Skin, toWorld: Mat4): MeshEntry[] {
  const out: MeshEntry[] = []
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    if (mesh === null || node.getSkin() !== skin) continue
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION')
      const joints = prim.getAttribute('JOINTS_0')
      const weights = prim.getAttribute('WEIGHTS_0')
      if (position === null || joints === null || weights === null) continue
      const count = position.getCount()
      const data: FixMesh = { count, positions: new Float32Array(count * 3), joints: new Uint16Array(count * 4), weights: new Float32Array(count * 4) }
      const p: number[] = []
      const j: number[] = []
      const w: number[] = []
      for (let i = 0; i < count; i++) {
        position.getElement(i, p)
        joints.getElement(i, j)
        weights.getElement(i, w)
        const q = m4Point(toWorld, [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0])
        data.positions[i * 3] = q[0]
        data.positions[i * 3 + 1] = q[1]
        data.positions[i * 3 + 2] = q[2]
        for (let k = 0; k < 4; k++) {
          data.joints[i * 4 + k] = j[k] ?? 0
          data.weights[i * 4 + k] = w[k] ?? 0
        }
      }
      out.push({ node, prim, data })
    }
  }
  return out
}

function writeBack(doc: Document, entry: MeshEntry, buffer: Accessor['getBuffer'] extends () => infer B ? NonNullable<B> : never): void {
  const { prim, data } = entry
  const oldJoints = prim.getAttribute('JOINTS_0')
  const oldWeights = prim.getAttribute('WEIGHTS_0')
  prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(Uint16Array.from(data.joints)).setBuffer(buffer))
  prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(Float32Array.from(data.weights)).setBuffer(buffer))
  for (const old of [oldJoints, oldWeights]) if (old !== null && old.listParents().every((p) => p.propertyType === 'Root')) old.dispose()
}

function ensureHelpers(doc: Document, skin: Skin, hipsIndex: number, skeleton: FixSkeleton): number[] {
  const joints = skin.listJoints()
  const hips = joints[hipsIndex]
  if (hips === undefined) throw fail('invalid_input', 'The hips bone was not found', '找不到髋部骨骼', '腰のボーンが見つかりません')
  const existing = SKIRT_HELPER_NAMES.map((name) => joints.findIndex((j) => j.getName() === name))
  if (existing.every((i) => i >= 0)) return existing
  if (existing.some((i) => i >= 0)) throw fail('invalid_input', 'The skeleton has only some of the four skirt helper bones, so the weights cannot be fixed', '骨架中的裙摆辅助骨不完整，无法整理权重', 'スケルトンにあるスカートの補助ボーンが一部だけのため、ウェイトを整理できません')
  const ibm = skin.getInverseBindMatrices()!
  const hipsMatrix: number[] = []
  ibm.getElement(hipsIndex, hipsMatrix)
  const matrices = new Float32Array((joints.length + 4) * 16)
  const m: number[] = []
  for (let i = 0; i < joints.length; i++) {
    ibm.getElement(i, m)
    matrices.set(m, i * 16)
  }
  const out: number[] = []
  for (let s = 0; s < 4; s++) {
    const helper = doc.createNode(SKIRT_HELPER_NAMES[s]!)
    hips.addChild(helper)
    skin.addJoint(helper)
    matrices.set(hipsMatrix, (joints.length + s) * 16)
    out.push(joints.length + s)
    skeleton.names.push(SKIRT_HELPER_NAMES[s]!)
    skeleton.parents.push(hipsIndex)
  }
  const bind = new Float32Array(skeleton.names.length * 3)
  bind.set(skeleton.bind)
  for (let s = 0; s < 4; s++) {
    bind[(joints.length + s) * 3] = skeleton.bind[hipsIndex * 3]!
    bind[(joints.length + s) * 3 + 1] = skeleton.bind[hipsIndex * 3 + 1]!
    bind[(joints.length + s) * 3 + 2] = skeleton.bind[hipsIndex * 3 + 2]!
  }
  skeleton.bind = bind
  const buffer = ibm.getBuffer() ?? doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(matrices).setBuffer(buffer))
  if (ibm.listParents().every((p) => p.propertyType === 'Root')) ibm.dispose()
  return out
}

export function applyWeightFix(doc: Document, request: WeightFixRequest): WeightFixOutcome {
  const skins = doc.getRoot().listSkins()
  if (skins.length !== 1) throw fail('invalid_input', `The weight fix only supports models with one skeleton (this one has ${skins.length})`, `权重整理仅支持单个骨架的模型（此模型有 ${skins.length} 个）`, `ウェイト整理はスケルトンが 1 つのモデルのみ対応しています（このモデルは ${skins.length} 個）`)
  const skin = skins[0]!
  const { skeleton, toWorld } = readSkeleton(skin)
  const meshes = readMeshes(doc, skin, toWorld)
  const byNode = (name: string): MeshEntry[] => meshes.filter((m) => m.node.getName() === name)
  const jointOf = (name: string): number => skeleton.names.indexOf(name)
  const touched = new Set<MeshEntry>()
  const outcome: WeightFixOutcome = { anchors: [], skirt: null }

  for (const anchor of request.anchors) {
    const entries = byNode(anchor.node)
    if (entries.length === 0) throw fail('invalid_input', `There is no skinned mesh "${anchor.node}" to anchor`, `没有可锚定的蒙皮网格「${anchor.node}」`, `固定するスキンメッシュ「${anchor.node}」がありません`)
    const joint = jointOf(anchor.joint)
    if (joint < 0) throw fail('invalid_input', `The skeleton has no "${anchor.joint}", so "${anchor.node}" cannot be anchored`, `骨架中没有「${anchor.joint}」，无法锚定「${anchor.node}」`, `スケルトンに「${anchor.joint}」がないため、「${anchor.node}」を固定できません`)
    for (const entry of entries) if (anchorMesh(entry.data, joint)) touched.add(entry)
    outcome.anchors.push({ node: anchor.node, joint: anchor.joint })
  }

  if (request.skirt !== null) {
    const { node, topY, sleeveRadius } = request.skirt
    const entries = byNode(node)
    if (entries.length === 0) throw fail('invalid_input', `There is no skinned mesh "${node}" for the skirt`, `没有可处理裙摆的蒙皮网格「${node}」`, `スカートの処理に使うスキンメッシュ「${node}」がありません`)
    const legs = findLegs(skeleton.names)
    if (legs === null) throw fail('invalid_input', 'The hips, thighs and calves were not found in the skeleton, so the skirt cannot be processed', '骨架中找不到髋部、大腿和小腿，无法处理裙摆', 'スケルトンに腰、太もも、すねのボーンが見つからないため、スカートを処理できません')
    const helpers = ensureHelpers(doc, skin, legs.hips, skeleton)
    const frame = skirtFrame(skeleton, legs)
    let toHelpers = 0
    for (const entry of entries) {
      const region = skirtRegion(entry.data, skeleton, topY, sleeveRadius)
      if (region.region === 0) continue
      moveArmWeightsToHips(entry.data, region, skeleton, legs.hips)
      reskinRegion(entry.data, region, helpers, frame, topY)
      toHelpers += region.region
      touched.add(entry)
    }
    if (toHelpers === 0) throw fail('invalid_input', `"${node}" has no skirt vertices below ${topY} m (sleeves excluded)`, `「${node}」在 ${topY} m 以下没有裙摆顶点（不含袖子）`, `「${node}」の ${topY} m より下に、スカートの頂点がありません（袖を除く）`)
    outcome.skirt = { toHelpers }
  }

  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  for (const entry of touched) writeBack(doc, entry, buffer)

  if (request.seams != null) outcome.seams = runSeams(doc, request.seams)
  return outcome
}
