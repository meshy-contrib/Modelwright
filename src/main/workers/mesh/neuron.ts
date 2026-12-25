// 神经元绑定: writes joint nodes, skins and procedural clips. The algorithm is in shared/mesh/neuronRig.ts.

import type { Document, Node, Skin } from '@gltf-transform/core'
import type { NeuronRigRequest, PipelineNeuronOutcome } from '@shared/domain/postprocess'
import { analyzeNeurons, bindNeurons, neuronClips } from '@shared/mesh/neuronRig'
import type { NeuronAnalysis, NeuronModel, NeuronRigSettings } from '@shared/mesh/neuronRig'
import type { PlannedLevel } from './build'
import { concatGeometry } from './geometry'
import type { WorkPrim } from './geometry'
import { analyzeDocument } from './inspect'

const NEURON_SKELETON_SUFFIX = '_Skeleton'

export function analyzeDocumentNeurons(doc: Document, fileBytes: number, resolution: number): NeuronAnalysis {
  const analysis = analyzeDocument(doc, fileBytes)
  const hasSkin = doc.getRoot().listSkins().length > 0
  const { position, indices } = concatGeometry(analysis.prims)
  return analyzeNeurons(position, indices, { resolution, hasSkin }).analysis
}

function settingsOf(request: NeuronRigRequest): NeuronRigSettings {
  return { blendRings: request.blendRings, neurons: request.neurons, clips: request.clips }
}

function levelPrims(level: PlannedLevel): WorkPrim[] {
  const prims: WorkPrim[] = []
  for (const planned of level.nodes) prims.push(...planned.prims)
  return prims
}

export function applyNeuronRig(doc: Document, name: string, levels: readonly PlannedLevel[], request: NeuronRigRequest): PipelineNeuronOutcome {
  const level0 = levels.find((l) => l.level === 0) ?? levels[0]
  if (level0 === undefined) return { neurons: 0, joints: 0 }
  const { position, indices } = concatGeometry(levelPrims(level0))
  const model: NeuronModel = analyzeNeurons(position, indices, { resolution: request.resolution, hasSkin: false })
  const unrigged: PipelineNeuronOutcome = { neurons: model.analysis.neurons.length, joints: 0 }
  if (model.analysis.verdict !== 'ok' && model.analysis.verdict !== 'humanoid') return unrigged

  const root = doc.getRoot()
  const scene = root.getDefaultScene() ?? root.listScenes()[0]
  const rootNode = scene?.listChildren().find((n) => n.getName() === name) ?? null
  if (rootNode === null) return unrigged
  const buffer = root.listBuffers()[0] ?? doc.createBuffer()

  const skeleton = doc.createNode(`${name}${NEURON_SKELETON_SUFFIX}`)
  rootNode.addChild(skeleton)
  const jointNodes: Node[] = []
  for (const joint of model.joints) {
    const parentPosition = joint.parent < 0 ? ([0, 0, 0] as const) : model.joints[joint.parent]!.position
    const node = doc.createNode(joint.name).setTranslation([joint.position[0] - parentPosition[0], joint.position[1] - parentPosition[1], joint.position[2] - parentPosition[2]])
    ;(joint.parent < 0 ? skeleton : jointNodes[joint.parent]!).addChild(node)
    jointNodes.push(node)
  }

  // one skin per pivot: glTF ignores a skinned node's transform, the inverse bind matrix has to carry it
  const skins = new Map<string, Skin>()
  const skinFor = (pivot: readonly [number, number, number]): Skin => {
    const key = pivot.join(',')
    const existing = skins.get(key)
    if (existing !== undefined) return existing
    const matrices = new Float32Array(16 * model.joints.length)
    model.joints.forEach((joint, j) => {
      const o = j * 16
      matrices[o] = 1
      matrices[o + 5] = 1
      matrices[o + 10] = 1
      matrices[o + 15] = 1
      matrices[o + 12] = pivot[0] - joint.position[0]
      matrices[o + 13] = pivot[1] - joint.position[1]
      matrices[o + 14] = pivot[2] - joint.position[2]
    })
    const skin = doc
      .createSkin(skins.size === 0 ? `${name}_Skin` : `${name}_Skin${skins.size + 1}`)
      .setSkeleton(skeleton)
      .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(matrices).setBuffer(buffer))
    for (const node of jointNodes) skin.addJoint(node)
    skins.set(key, skin)
    return skin
  }

  const settings = settingsOf(request)
  const useShort = model.joints.length > 255
  for (const level of levels) {
    for (const planned of level.nodes) {
      const node = rootNode.listChildren().find((n) => n.getName() === planned.name)
      const mesh = node?.getMesh() ?? null
      if (node === undefined || mesh === null) continue
      const prims = mesh.listPrimitives()
      planned.prims.forEach((work, k) => {
        const prim = prims[k]
        if (prim === undefined) return
        const skin = bindNeurons(model, work.position, work.indices, settings)
        const joints = useShort ? Uint16Array.from(skin.joints) : Uint8Array.from(skin.joints)
        prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(joints).setBuffer(buffer))
        prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(Float32Array.from(skin.weights)).setBuffer(buffer))
      })
      node.setSkin(skinFor(planned.pivot))
    }
  }

  for (const clip of neuronClips(model, settings)) {
    const animation = doc.createAnimation(clip.name)
    for (const track of clip.tracks) {
      const sampler = doc
        .createAnimationSampler()
        .setInterpolation('LINEAR')
        .setInput(doc.createAccessor().setType('SCALAR').setArray(Float32Array.from(track.times)).setBuffer(buffer))
        .setOutput(doc.createAccessor().setType(track.path === 'rotation' ? 'VEC4' : 'VEC3').setArray(Float32Array.from(track.values)).setBuffer(buffer))
      const channel = doc.createAnimationChannel().setTargetNode(jointNodes[track.joint]!).setTargetPath(track.path).setSampler(sampler)
      animation.addSampler(sampler).addChannel(channel)
    }
  }

  return { neurons: model.analysis.neurons.length, joints: model.joints.length }
}
