// 头发与头的配合, the rendering half (verdict: @shared/parts/coverCheck.ts). Each view is rendered twice: the head with
// its zones coloured (face green, scalp red, rest blue), then with the other parts drawn black in front of it.
// Pixels that keep their colour are visible. Unlit, no tone mapping, no multisampling.
import * as THREE from 'three'
import type { FaceRegion } from '@shared/domain/parts'
import { coverMetrics, coverVerdict, headZone, limitedVerdict } from '@shared/parts/coverCheck'
import type { CoverMetrics, CoverVerdict, CoverViewCount, HeadZone } from '@shared/parts/coverCheck'

export interface CoverViewResult extends CoverViewCount {
  /** PNG data URL: scalp showing red, blocked face orange, visible face green, parts in front dark. */
  image: string
}

export interface CoverCheckResult {
  views: CoverViewResult[]
  metrics: CoverMetrics
  verdict: CoverVerdict
  overall: CoverMetrics
  /** Parts with see-through or cut-out material. Drawn solid: the cover is an upper bound. */
  transparent: string[]
}

/** Directions in the head's own frame (+x front, +y up, +z across); `front` = the face is meant to show. */
const VIEWS: ReadonlyArray<{ id: string; dir: [number, number, number]; front: boolean; up?: [number, number, number] }> = [
  { id: 'front', dir: [1, 0.15, 0], front: true },
  { id: 'frontLeft', dir: [0.7, 0.15, 0.7], front: true },
  { id: 'frontRight', dir: [0.7, 0.15, -0.7], front: true },
  { id: 'left', dir: [0, 0.2, 1], front: false },
  { id: 'right', dir: [0, 0.2, -1], front: false },
  { id: 'backLeft', dir: [-0.7, 0.3, 0.7], front: false },
  { id: 'backRight', dir: [-0.7, 0.3, -0.7], front: false },
  { id: 'back', dir: [-1, 0.3, 0], front: false },
  { id: 'top', dir: [0.15, 1, 0], front: false, up: [1, 0, 0] }
]

/** Px of a square view picture. */
const SIZE = 320

const ZONE_RGB: Record<HeadZone, [number, number, number]> = { face: [0, 1, 0], scalp: [1, 0, 0], other: [0, 0, 1] }

function meshesUnder(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = []
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && (object as THREE.Mesh).geometry?.getAttribute('position') !== undefined) out.push(object as THREE.Mesh)
  })
  return out
}

function forTriangles(geometry: THREE.BufferGeometry, visit: (a: number, b: number, c: number) => void): void {
  const index = geometry.getIndex()
  const count = index !== null ? index.count : geometry.getAttribute('position').count
  for (let i = 0; i + 2 < count; i += 3) {
    if (index !== null) visit(index.getX(i), index.getX(i + 1), index.getX(i + 2))
    else visit(i, i + 1, i + 2)
  }
}

/** World space, one colour per zone. `region` is in shares of the head's bounds in its holder's frame. */
function zonedHead(head: THREE.Object3D, region: FaceRegion): { mesh: THREE.Mesh; box: THREE.Box3 } {
  const inverse = new THREE.Matrix4().copy(head.matrixWorld).invert()
  const meshes = meshesUnder(head)
  const toHolder = meshes.map((mesh) => new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld))
  const local = new THREE.Box3()
  const p = new THREE.Vector3()
  meshes.forEach((mesh, k) => {
    const position = mesh.geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) local.expandByPoint(p.fromBufferAttribute(position, i).applyMatrix4(toHolder[k]!))
  })
  const size = local.getSize(new THREE.Vector3())
  const positions: number[] = []
  const colors: number[] = []
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3()
  const wa = new THREE.Vector3(), wb = new THREE.Vector3(), wc = new THREE.Vector3()
  meshes.forEach((mesh, k) => {
    const position = mesh.geometry.getAttribute('position')
    forTriangles(mesh.geometry, (ia, ib, ic) => {
      a.fromBufferAttribute(position, ia).applyMatrix4(toHolder[k]!)
      b.fromBufferAttribute(position, ib).applyMatrix4(toHolder[k]!)
      c.fromBufferAttribute(position, ic).applyMatrix4(toHolder[k]!)
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a))
      const length = n.length()
      const forward = length > 0 ? n.x / length : 0
      const v = size.y > 0 ? ((a.y + b.y + c.y) / 3 - local.min.y) / size.y : 0.5
      const w = size.z > 0 ? ((a.z + b.z + c.z) / 3 - local.min.z) / size.z : 0.5
      const rgb = ZONE_RGB[headZone(v, w, forward, region)]
      for (const vertex of [ia, ib, ic]) {
        const world = vertex === ia ? wa : vertex === ib ? wb : wc
        world.fromBufferAttribute(position, vertex).applyMatrix4(mesh.matrixWorld)
        positions.push(world.x, world.y, world.z)
        colors.push(rgb[0], rgb[1], rgb[2])
      }
    })
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.FrontSide, toneMapped: false })
  const box = local.clone().applyMatrix4(head.matrixWorld)
  return { mesh: new THREE.Mesh(geometry, material), box }
}

function classify(r: number, g: number, b: number): HeadZone | 'occluder' | 'background' {
  if (r > 200 && g < 60 && b < 60) return 'scalp'
  if (g > 200 && r < 60 && b < 60) return 'face'
  if (b > 200 && r < 60 && g < 60) return 'other'
  if (r < 30 && g < 30 && b < 30) return 'occluder'
  return 'background'
}

function seeThrough(mesh: THREE.Mesh): boolean {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  return materials.some((m) => m !== undefined && (m.transparent || m.alphaTest > 0 || ((m as THREE.MeshPhysicalMaterial).transmission ?? 0) > 0))
}

function occluderGroup(holders: readonly THREE.Object3D[], material: THREE.Material): THREE.Group {
  const group = new THREE.Group()
  for (const holder of holders) {
    for (const mesh of meshesUnder(holder)) {
      const copy = new THREE.Mesh(mesh.geometry, material)
      copy.matrixAutoUpdate = false
      copy.matrix.copy(mesh.matrixWorld)
      group.add(copy)
    }
  }
  return group
}

/** null without a part named `headName`. The verdict counts the `cover` parts, `overall` counts all of them. */
export function runCoverCheck(renderer: THREE.WebGLRenderer, holders: readonly THREE.Object3D[], headName: string, cover: readonly string[], region: FaceRegion): CoverCheckResult | null {
  const head = holders.find((holder) => holder.name === headName)
  if (head === undefined) return null
  for (const holder of holders) holder.updateWorldMatrix(true, true)
  const zoned = zonedHead(head, region)
  const black = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide, toneMapped: false })
  const covering = holders.filter((holder) => holder !== head && cover.includes(holder.name))
  const others = holders.filter((holder) => holder !== head && !cover.includes(holder.name))
  const coverGroup = occluderGroup(covering, black)
  const otherGroup = occluderGroup(others, black)
  const transparent = [head, ...covering].filter((holder) => meshesUnder(holder).some(seeThrough)).map((holder) => holder.name)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(1, 1, 1)
  scene.add(zoned.mesh)
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 0, depthBuffer: true })
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.001, 1000)
  const centre = zoned.box.getCenter(new THREE.Vector3())
  const radius = zoned.box.getSize(new THREE.Vector3()).length() / 2
  const turn = new THREE.Quaternion()
  head.getWorldQuaternion(turn)
  const alone = new Uint8Array(SIZE * SIZE * 4)
  const withCover = new Uint8Array(SIZE * SIZE * 4)
  const withAll = new Uint8Array(SIZE * SIZE * 4)
  const previousTarget = renderer.getRenderTarget()
  const previousClear = renderer.getClearColor(new THREE.Color())
  const previousAlpha = renderer.getClearAlpha()
  const previousTone = renderer.toneMapping
  const views: CoverViewResult[] = []
  const overallViews: CoverViewCount[] = []
  const pass = (pixels: Uint8Array): void => {
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels)
  }
  try {
    renderer.toneMapping = THREE.NoToneMapping
    for (const view of VIEWS) {
      const dir = new THREE.Vector3(...view.dir).normalize().applyQuaternion(turn)
      const up = new THREE.Vector3(...(view.up ?? [0, 1, 0])).applyQuaternion(turn)
      camera.position.copy(centre).addScaledVector(dir, radius * 6)
      camera.up.copy(up)
      camera.lookAt(centre)
      const half = radius * 1.1
      camera.left = -half
      camera.right = half
      camera.top = half
      camera.bottom = -half
      camera.near = radius * 0.5
      camera.far = radius * 20
      camera.updateProjectionMatrix()
      renderer.setRenderTarget(target)
      pass(alone)
      scene.add(coverGroup)
      pass(withCover)
      scene.add(otherGroup)
      pass(withAll)
      scene.remove(coverGroup)
      scene.remove(otherGroup)
      const count: CoverViewCount = { id: view.id, front: view.front, face: 0, faceVisible: 0, scalp: 0, scalpShown: 0 }
      const overall: CoverViewCount = { id: view.id, front: view.front, face: 0, faceVisible: 0, scalp: 0, scalpShown: 0 }
      const picture = new ImageData(SIZE, SIZE)
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const i = (y * SIZE + x) * 4
          const was = classify(alone[i]!, alone[i + 1]!, alone[i + 2]!)
          const now = classify(withCover[i]!, withCover[i + 1]!, withCover[i + 2]!)
          const whole = classify(withAll[i]!, withAll[i + 1]!, withAll[i + 2]!)
          if (was === 'face') {
            count.face++
            overall.face++
            if (now === 'face') count.faceVisible++
            if (whole === 'face') overall.faceVisible++
          } else if (was === 'scalp') {
            count.scalp++
            overall.scalp++
            if (now === 'scalp') count.scalpShown++
            if (whole === 'scalp') overall.scalpShown++
          }
          // top row first, the read-back is bottom-up
          const o = ((SIZE - 1 - y) * SIZE + x) * 4
          const rgb: [number, number, number] =
            now === 'scalp' ? [235, 64, 52] : now === 'face' ? [80, 200, 120] : was === 'face' && view.front ? [255, 160, 40] : now === 'other' ? [190, 196, 210] : now === 'occluder' ? [70, 76, 96] : [24, 26, 34]
          picture.data[o] = rgb[0]
          picture.data[o + 1] = rgb[1]
          picture.data[o + 2] = rgb[2]
          picture.data[o + 3] = 255
        }
      }
      const canvas = document.createElement('canvas')
      canvas.width = SIZE
      canvas.height = SIZE
      canvas.getContext('2d')?.putImageData(picture, 0, 0)
      views.push({ ...count, image: canvas.toDataURL('image/png') })
      overallViews.push(overall)
    }
  } finally {
    renderer.setRenderTarget(previousTarget)
    renderer.setClearColor(previousClear, previousAlpha)
    renderer.toneMapping = previousTone
    target.dispose()
    zoned.mesh.geometry.dispose()
    ;(zoned.mesh.material as THREE.Material).dispose()
    black.dispose()
  }
  const metrics = coverMetrics(views)
  return {
    views,
    metrics,
    verdict: limitedVerdict(coverVerdict(metrics), { transparent: transparent.length > 0 }),
    overall: coverMetrics(overallViews),
    transparent
  }
}
