// Pipeline step `face` (面部平滑). `processed` mode works on the WorkPrims, `wrapper` mode edits the accessors of a
// rigged GLB in place. Primitives without a decodable base colour (KTX2) are skipped.

import { Primitive } from '@gltf-transform/core'
import type { Document, Material, Node, Texture } from '@gltf-transform/core'
import type { PipelineFaceOutcome } from '@shared/domain/postprocess'
import { headWeightsFromSkin, rgbaSampler, smoothFace } from '@shared/mesh/faceSmooth'
import type { WorkPrim } from './geometry'
import { decodeRgba } from './pixels'
import type { RgbaImage } from './pixels'
import { listMeshNodes, readFloats } from './scene'

type Sampler = (u: number, v: number, out: Float32Array) => void
/** Decoded base colour images. Materials can share one with different colour factors. */
type Pixels = Map<Texture, RgbaImage | null>

async function samplerFor(material: Material | null, cache: Pixels): Promise<Sampler | null> {
  if (material === null) return null
  const texture = material.getBaseColorTexture()
  if (texture === null) return null
  let decoded = cache.get(texture)
  if (decoded === undefined) {
    decoded = null
    const image = texture.getImage()
    if (image !== null && texture.getMimeType() !== 'image/ktx2') {
      try {
        decoded = await decodeRgba(image)
      } catch {
        decoded = null
      }
    }
    cache.set(texture, decoded)
  }
  return decoded === null ? null : rgbaSampler(decoded.data, decoded.width, decoded.height, material.getBaseColorFactor())
}

export async function smoothPrimFaces(prims: readonly WorkPrim[]): Promise<PipelineFaceOutcome> {
  let vertices = 0
  const cache: Pixels = new Map()
  for (const prim of prims) {
    const sampler = await samplerFor(prim.material, cache)
    vertices += smoothFace({ position: prim.position, normal: prim.normal, uv: prim.uv0, indices: prim.indices, sampleColour: sampler, headWeight: null })
  }
  return { vertices }
}

export async function smoothDocumentFaces(doc: Document): Promise<PipelineFaceOutcome> {
  let vertices = 0
  const cache: Pixels = new Map()
  const bones = new Set(doc.getRoot().listSkins().flatMap((skin) => skin.listJoints()))
  // the Head joint and everything under it (eyes, jaw, hair bones)
  const underHead = (joint: Node): boolean => {
    for (let node: Node | null = joint; node !== null; node = node.getParentNode()) if (bones.has(node) && /head/i.test(node.getName())) return true
    return false
  }
  for (const info of listMeshNodes(doc)) {
    const head = info.node.getSkin()?.listJoints().map(underHead) ?? []
    const isHeadJoint = head.includes(true) ? (index: number): boolean => head[index] === true : null
    for (const prim of info.mesh.listPrimitives()) vertices += await smoothPrimitive(prim, isHeadJoint, cache)
  }
  return { vertices }
}

async function smoothPrimitive(prim: Primitive, isHeadJoint: ((index: number) => boolean) | null, cache: Pixels): Promise<number> {
  const positionAccessor = prim.getAttribute('POSITION')
  const indicesAccessor = prim.getIndices()
  if (positionAccessor === null || indicesAccessor === null || prim.getMode() !== Primitive.Mode.TRIANGLES) return 0
  const uvAccessor = prim.getAttribute('TEXCOORD_0')
  const normalAccessor = prim.getAttribute('NORMAL')
  const position = readFloats(positionAccessor, 3)
  const normal = normalAccessor !== null ? readFloats(normalAccessor, 3) : null
  const uv = uvAccessor !== null ? readFloats(uvAccessor, 2) : null
  const indices = Uint32Array.from(indicesAccessor.getArray() ?? [])
  let headWeight: Float32Array | null = null
  const joints = prim.getAttribute('JOINTS_0')
  const weights = prim.getAttribute('WEIGHTS_0')
  if (isHeadJoint !== null && joints !== null && weights !== null) {
    const jointArray = joints.getArray()
    if (jointArray !== null) headWeight = headWeightsFromSkin(jointArray as Uint16Array | Uint8Array | Float32Array, readFloats(weights, 4), 4, isHeadJoint, position.length / 3)
  }
  const sampler = await samplerFor(prim.getMaterial(), cache)
  const moved = smoothFace({ position, normal, uv, indices, sampleColour: sampler, headWeight })
  if (moved > 0) {
    positionAccessor.setArray(new Float32Array(position))
    if (normalAccessor !== null && normal !== null) normalAccessor.setArray(new Float32Array(normal))
  }
  return moved
}
