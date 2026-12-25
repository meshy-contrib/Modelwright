import * as THREE from 'three'
import { markHelper } from './constants'

const BONE_COLOR = 0xffd166
const BONE_PARENT_COLOR = 0xff8a3d

function createJointSprite(): THREE.Texture {
  const size = 32
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d')!
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(11, 12, 15, 0.92)'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2 - 7, 0, Math.PI * 2)
  ctx.fillStyle = '#ffd166'
  ctx.fill()
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.name = 'm3d-joint'
  return texture
}

/** Add `group` after the model, whose bone matrices it reads. */
export class SkeletonOverlay {
  readonly group = new THREE.Group()
  readonly boneCount: number
  private readonly helper: THREE.SkeletonHelper
  private readonly joints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>
  private readonly sprite: THREE.Texture

  constructor(root: THREE.Object3D, pixelRatio: number) {
    this.group.name = 'm3d-skeleton'
    this.helper = new THREE.SkeletonHelper(root)
    this.boneCount = this.helper.bones.length
    const lineMaterial = this.helper.material as THREE.LineBasicMaterial
    lineMaterial.depthTest = false
    lineMaterial.depthWrite = false
    lineMaterial.transparent = true
    lineMaterial.toneMapped = false
    this.helper.setColors(new THREE.Color(BONE_COLOR), new THREE.Color(BONE_PARENT_COLOR))
    markHelper(this.helper)
    this.helper.renderOrder = 10
    this.helper.frustumCulled = false
    this.helper.raycast = () => {}

    const bones = this.helper.bones
    const positions = new Float32Array(Math.max(bones.length, 1) * 3)
    const geometry = new THREE.BufferGeometry()
    const attribute = new THREE.BufferAttribute(positions, 3)
    attribute.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('position', attribute)
    this.sprite = createJointSprite()
    const joints = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ map: this.sprite, size: 9 * pixelRatio, sizeAttenuation: false, transparent: true, alphaTest: 0.05, depthTest: false, depthWrite: false, toneMapped: false })
    )
    markHelper(joints)
    joints.renderOrder = 11
    joints.frustumCulled = false
    joints.raycast = () => {}
    // as in SkeletonHelper: update while the scene's world matrices are refreshed
    const base = joints.updateMatrixWorld.bind(joints)
    joints.updateMatrixWorld = (force?: boolean): void => {
      for (let i = 0; i < bones.length; i++) {
        const e = (bones[i] as THREE.Bone).matrixWorld.elements
        positions[i * 3] = e[12] ?? 0
        positions[i * 3 + 1] = e[13] ?? 0
        positions[i * 3 + 2] = e[14] ?? 0
      }
      attribute.needsUpdate = true
      base(force)
    }
    this.joints = joints
    this.group.add(this.helper, joints)
  }

  dispose(): void {
    this.group.removeFromParent()
    this.helper.dispose()
    this.joints.geometry.dispose()
    this.joints.material.dispose()
    this.sprite.dispose()
  }
}
