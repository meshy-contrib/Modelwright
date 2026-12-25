import * as THREE from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { smoothModelFaces } from '@/viewer/faceSmoothing'
import { carvedEye, paintHead, sphere } from '../../unit/mesh/syntheticHead'

const WIDTH = 480
const HEIGHT = 240
const head = sphere(carvedEye, paintHead)

class PaintedCanvas {
  getContext() {
    return {
      drawImage: () => undefined,
      getImageData: () => {
        const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
        const colour = new Float32Array(3)
        for (let y = 0, o = 0; y < HEIGHT; y++) {
          for (let x = 0; x < WIDTH; x++, o += 4) {
            head.sample((x + 0.5) / WIDTH, (y + 0.5) / HEIGHT, colour)
            data.set(colour, o)
          }
        }
        return { data }
      }
    }
  }
}

function skinned(attributes: THREE.BufferGeometry['attributes']): THREE.SkinnedMesh {
  const geometry = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute)
  geometry.setIndex(new THREE.BufferAttribute(head.indices, 1))
  const texture = new THREE.Texture({ width: WIDTH, height: HEIGHT })
  texture.flipY = false
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ map: texture }))
  const bone = new THREE.Bone()
  bone.name = 'Head'
  mesh.bind(new THREE.Skeleton([bone]))
  return mesh
}

afterEach(() => vi.unstubAllGlobals())

it('smooths a face whose vertex data is interleaved like one with separate arrays', () => {
  vi.stubGlobal('OffscreenCanvas', PaintedCanvas)
  const count = head.position.length / 3
  const joints = new Float32Array(count * 4)
  const weights = Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0))
  const parts = { position: [head.position, 3], normal: [head.normal, 3], uv: [head.uv, 2], skinIndex: [joints, 4], skinWeight: [weights, 4] } as const
  const separate: THREE.BufferGeometry['attributes'] = {}
  const interleaved: THREE.BufferGeometry['attributes'] = {}
  const shared = new THREE.InterleavedBuffer(new Float32Array(count * 16), 16)
  let offset = 0
  for (const [name, [values, size]] of Object.entries(parts)) {
    separate[name] = new THREE.BufferAttribute(values.slice(), size)
    const attribute = new THREE.InterleavedBufferAttribute(shared, size, offset)
    for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) attribute.setComponent(i, c, values[i * size + c]!)
    interleaved[name] = attribute
    offset += size
  }
  smoothModelFaces(skinned(separate))
  smoothModelFaces(skinned(interleaved))
  const expected = separate.position!
  let moved = 0
  let difference = 0
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      moved = Math.max(moved, Math.abs(expected.getComponent(i, c) - head.position[i * 3 + c]!))
      difference = Math.max(difference, Math.abs(expected.getComponent(i, c) - interleaved.position!.getComponent(i, c)))
    }
  }
  expect(moved).toBeGreaterThan(0.01)
  expect(difference).toBe(0)
})
