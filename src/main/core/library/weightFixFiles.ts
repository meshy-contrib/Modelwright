// Node names of part files and the skin of the rigged file, for 权重整理.

import { open, readFile } from 'node:fs/promises'
import { NodeIO } from '@gltf-transform/core'
import type { Node } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { GLB_PREFIX_BYTES, glbJsonLength } from '@shared/mesh/assemblyHolders'
import type { ProposalSkeleton } from '@shared/mesh/weightFixProposal'

export async function readMeshNodeNames(file: string): Promise<string[]> {
  const handle = await open(file, 'r')
  try {
    const prefix = new Uint8Array(GLB_PREFIX_BYTES)
    await handle.read(prefix, 0, GLB_PREFIX_BYTES, 0)
    const length = glbJsonLength(prefix)
    const { size } = await handle.stat()
    if (length > size - GLB_PREFIX_BYTES) throw new Error('the GLB states a JSON chunk longer than the file')
    const chunk = new Uint8Array(length)
    await handle.read(chunk, 0, length, GLB_PREFIX_BYTES)
    const json = JSON.parse(new TextDecoder().decode(chunk)) as { nodes?: Array<{ name?: string; mesh?: number }> }
    return (json.nodes ?? []).filter((n) => typeof n.mesh === 'number').map((n) => n.name ?? '')
  } finally {
    await handle.close()
  }
}

export interface RiggedFileFacts {
  meshNodes: string[]
  skeleton: ProposalSkeleton | null
}

let io: NodeIO | null = null

/** A file can list two nodes as each other's children. */
function assertNoParentRing(joints: readonly Node[]): void {
  const rooted = new Set<Node>()
  for (const joint of joints) {
    const way = new Set<Node>()
    for (let node: Node | null = joint; node !== null && !rooted.has(node); node = node.getParentNode()) {
      if (way.has(node)) throw new Error(`the joint ${JSON.stringify(joint.getName())} of the rigged model is its own ancestor`)
      way.add(node)
    }
    for (const node of way) rooted.add(node)
  }
}

/** Joints at rest in world space, metres. */
export async function readRiggedFileFacts(file: string): Promise<RiggedFileFacts> {
  io ??= new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const doc = await io.readBinary(new Uint8Array(await readFile(file)))
  const root = doc.getRoot()
  const meshNodes = root.listNodes().filter((n) => n.getMesh() !== null && n.getSkin() !== null).map((n) => n.getName())
  const skin = root.listSkins()[0] ?? null
  let skeleton: ProposalSkeleton | null = null
  if (skin !== null) {
    const joints = skin.listJoints()
    const ibm = skin.getInverseBindMatrices()
    if (ibm !== null) {
      assertNoParentRing(joints)
      const names = joints.map((j) => j.getName())
      const bind = new Float32Array(joints.length * 3)
      for (let i = 0; i < joints.length; i++) {
        const world = joints[i]!.getWorldMatrix()
        bind[i * 3] = world[12]!
        bind[i * 3 + 1] = world[13]!
        bind[i * 3 + 2] = world[14]!
      }
      skeleton = { names, bind }
    }
  }
  return { meshNodes, skeleton }
}
