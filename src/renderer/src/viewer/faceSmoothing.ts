import * as THREE from 'three'
import { headWeightsFromSkin, smoothFace } from '@shared/mesh/faceSmooth'

type Sampler = (u: number, v: number, out: Float32Array) => void

function samplerOf(texture: THREE.Texture, cache: Map<THREE.Texture, Sampler | null>): Sampler | null {
  const hit = cache.get(texture)
  if (hit !== undefined) return hit
  let sampler: Sampler | null = null
  const image = texture.image as unknown
  const drawable = image as CanvasImageSource & { width?: number; height?: number }
  const width = typeof drawable?.width === 'number' ? drawable.width : 0
  const height = typeof drawable?.height === 'number' ? drawable.height : 0
  if (width > 0 && height > 0) {
    try {
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (context) {
        context.drawImage(drawable, 0, 0)
        const data = context.getImageData(0, 0, width, height).data
        // with `flipY` the mesh's v counts from the bottom of the image, in glTF (flipY false) from the top
        const flip = texture.flipY
        sampler = (u, v, out) => {
          const fu = u - Math.floor(u)
          const fv = v - Math.floor(v)
          const x = Math.min(width - 1, Math.max(0, Math.floor(fu * width)))
          const row = flip ? 1 - fv : fv
          const y = Math.min(height - 1, Math.max(0, Math.floor(row * height)))
          const o = (y * width + x) * 4
          out[0] = data[o] ?? 0
          out[1] = data[o + 1] ?? 0
          out[2] = data[o + 2] ?? 0
        }
      }
    } catch {
      sampler = null
    }
  }
  cache.set(texture, sampler)
  return sampler
}

function baseColourOf(material: THREE.Material | THREE.Material[]): THREE.Texture | null {
  const first = Array.isArray(material) ? material[0] : material
  const map = (first as { map?: THREE.Texture | null } | undefined)?.map
  return map instanceof THREE.Texture ? map : null
}

/** GLB attributes often share one interleaved array. */
function valuesOf(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const { count, itemSize } = attribute
  const out = new Float32Array(count * itemSize)
  for (let i = 0; i < count; i++) for (let c = 0; c < itemSize; c++) out[i * itemSize + c] = attribute.getComponent(i, c)
  return out
}

function writeBack(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, values: Float32Array): void {
  for (let i = 0; i < attribute.count; i++) attribute.setXYZ(i, values[i * 3]!, values[i * 3 + 1]!, values[i * 3 + 2]!)
  attribute.needsUpdate = true
}

/** Weight of the Head bone and the bones under it per vertex; null without a head. */
function headWeightsOf(mesh: THREE.SkinnedMesh): Float32Array | null {
  const skeleton = mesh.skeleton
  const joints = mesh.geometry.attributes.skinIndex
  const weights = mesh.geometry.attributes.skinWeight
  if (!skeleton || !joints || !weights) return null
  const isHead = skeleton.bones.map((bone) => {
    for (let node: THREE.Object3D | null = bone; node !== null; node = node.parent) if ((node as THREE.Bone).isBone && /head/i.test(node.name)) return true
    return false
  })
  if (!isHead.some(Boolean)) return null
  const count = mesh.geometry.attributes.position?.count ?? 0
  return headWeightsFromSkin(valuesOf(joints), valuesOf(weights), joints.itemSize, (index) => isHead[index] === true, count)
}

/** shared/mesh/faceSmooth.ts on the loaded meshes, like the mesh worker (GLB) and the Unity plugin (FBX). */
export function smoothModelFaces(root: THREE.Object3D): void {
  const cache = new Map<THREE.Texture, Sampler | null>()
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const geometry = mesh.geometry
    const position = geometry.attributes.position
    const uv = geometry.attributes.uv
    if (!position || !uv || !(position.array instanceof Float32Array)) return
    const texture = baseColourOf(mesh.material)
    const sampler = texture ? samplerOf(texture, cache) : null
    const normal = geometry.attributes.normal
    const positions = valuesOf(position)
    const normals = normal ? valuesOf(normal) : null
    const indices = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: position.count }, (_, i) => i)
    const headWeight = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? headWeightsOf(mesh as THREE.SkinnedMesh) : null
    const moved = smoothFace({
      position: positions,
      normal: normals,
      uv: valuesOf(uv),
      indices,
      sampleColour: sampler,
      headWeight
    })
    if (moved === 0) return
    writeBack(position, positions)
    if (normals) writeBack(normal!, normals)
    geometry.computeBoundingSphere()
    geometry.computeBoundingBox()
  })
}
