import * as THREE from 'three'
import { FIT_PADDING, THREE_QUARTER_AZIMUTH, THREE_QUARTER_ELEVATION, isCollider, isHelper } from './constants'
import type { ViewPreset } from './types'

const _box = new THREE.Box3()
const _corner = new THREE.Vector3()
const _right = new THREE.Vector3()
const _up = new THREE.Vector3()
const _forward = new THREE.Vector3()
const _center = new THREE.Vector3()
const _worldUp = new THREE.Vector3(0, 1, 0)
const _point = new THREE.Vector3()

function hasMorphTargets(mesh: THREE.Mesh): boolean {
  const morph = mesh.geometry.morphAttributes.position
  return Array.isArray(morph) && morph.length > 0
}

/** World space, current pose, without helpers and colliders; `meshesOnly` also leaves out lines and points. False when nothing is visible. */
export function computeVisibleBounds(root: THREE.Object3D, target: THREE.Box3, meshesOnly = false): boolean {
  target.makeEmpty()
  root.updateWorldMatrix(true, true)
  const visit = (object: THREE.Object3D): void => {
    if (!object.visible || isHelper(object) || isCollider(object)) return
    const mesh = object as THREE.Mesh
    if ((mesh.isMesh || (!meshesOnly && ((object as THREE.Line).isLine || (object as THREE.Points).isPoints))) && mesh.geometry) {
      const skinned = object as THREE.SkinnedMesh
      const instanced = object as THREE.InstancedMesh
      if (skinned.isSkinnedMesh) {
        skinned.computeBoundingBox()
        if (skinned.boundingBox) target.union(_box.copy(skinned.boundingBox).applyMatrix4(skinned.matrixWorld))
      } else if (instanced.isInstancedMesh) {
        instanced.computeBoundingBox()
        if (instanced.boundingBox && !instanced.boundingBox.isEmpty()) target.union(_box.copy(instanced.boundingBox).applyMatrix4(instanced.matrixWorld))
      } else if (mesh.isMesh && hasMorphTargets(mesh)) {
        // the loader's box is the rest shape inflated by the largest displacement of every target: measure the vertices
        const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
        _box.makeEmpty()
        if (position && mesh.morphTargetInfluences?.some((influence) => influence !== 0)) {
          for (let i = 0; i < position.count; i++) _box.expandByPoint(mesh.getVertexPosition(i, _point))
        } else if (position) {
          _box.setFromBufferAttribute(position)
        }
        if (!_box.isEmpty()) target.union(_box.applyMatrix4(mesh.matrixWorld))
      } else {
        if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox()
        const local = mesh.geometry.boundingBox
        if (local && !local.isEmpty()) target.union(_box.copy(local).applyMatrix4(mesh.matrixWorld))
      }
    }
    for (const child of object.children) visit(child)
  }
  visit(root)
  return !target.isEmpty()
}

export function viewDirection(preset: ViewPreset, target: THREE.Vector3): THREE.Vector3 {
  switch (preset) {
    case 'front':
      return target.set(0, 0, 1)
    case 'back':
      return target.set(0, 0, -1)
    case 'right':
      return target.set(1, 0, 0)
    case 'left':
      return target.set(-1, 0, 0)
    case 'top':
      return target.set(0, 1, 0)
    case 'threeQuarter': {
      const az = THREE.MathUtils.degToRad(THREE_QUARTER_AZIMUTH)
      const el = THREE.MathUtils.degToRad(THREE_QUARTER_ELEVATION)
      return target.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
    }
  }
}

export function collectFramingPoints(root: THREE.Object3D, maxPerMesh = 300_000): Float32Array {
  root.updateWorldMatrix(true, true)
  const meshes: THREE.Mesh[] = []
  let total = 0
  // posed vertices cost a skinning / morph evaluation each: take fewer
  const strideOf = (count: number, posed: boolean): number => Math.max(1, Math.ceil(count / (posed ? Math.min(maxPerMesh, 40_000) : maxPerMesh)))
  const isPosed = (mesh: THREE.Mesh): boolean => (mesh as THREE.SkinnedMesh).isSkinnedMesh === true || hasMorphTargets(mesh)
  const visit = (object: THREE.Object3D): void => {
    if (!object.visible || isHelper(object) || isCollider(object)) return
    const mesh = object as THREE.Mesh
    if (mesh.isMesh && mesh.geometry?.getAttribute('position')) {
      meshes.push(mesh)
      const count = mesh.geometry.getAttribute('position').count
      total += (mesh as THREE.InstancedMesh).isInstancedMesh ? 8 : Math.ceil(count / strideOf(count, isPosed(mesh)))
    }
    for (const child of object.children) visit(child)
  }
  visit(root)

  const out = new Float32Array(total * 3)
  let n = 0
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute('position')
    const instanced = mesh as THREE.InstancedMesh
    if (instanced.isInstancedMesh) {
      if (instanced.boundingBox === null) instanced.computeBoundingBox()
      const b = instanced.boundingBox
      for (let i = 0; i < 8; i++) {
        if (b) _point.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(mesh.matrixWorld)
        else _point.setFromMatrixPosition(mesh.matrixWorld)
        out[n++] = _point.x
        out[n++] = _point.y
        out[n++] = _point.z
      }
      continue
    }
    const posed = isPosed(mesh)
    const stride = strideOf(position.count, posed)
    for (let i = 0; i < position.count; i += stride) {
      if (posed) mesh.getVertexPosition(i, _point)
      else _point.fromBufferAttribute(position, i)
      _point.applyMatrix4(mesh.matrixWorld)
      out[n++] = _point.x
      out[n++] = _point.y
      out[n++] = _point.z
    }
  }
  return n === out.length ? out : out.subarray(0, n)
}

export function boundsOfPoints(points: Float32Array, target: THREE.Box3): boolean {
  target.makeEmpty()
  for (let i = 0; i + 2 < points.length; i += 3) target.expandByPoint(_point.set(points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0))
  return !target.isEmpty()
}

export interface FrameOptions {
  points?: Float32Array
  /** Centre the silhouette, for thumbnails. An orbit camera keeps looking at the box centre. */
  recenter?: boolean
  padding?: number
}

/** Fits the model into the padded frustum and sets near / far. */
export function frameView(camera: THREE.PerspectiveCamera, box: THREE.Box3, direction: THREE.Vector3, options: FrameOptions = {}): void {
  const padding = options.padding ?? FIT_PADDING
  box.getCenter(_center)
  _forward.copy(direction).normalize()
  // straight up / down is degenerate for a Y-up camera: lean towards +Z, which puts the front at the bottom
  if (Math.abs(_forward.y) > 0.9999) _forward.set(0, Math.sign(_forward.y), 1e-4).normalize()
  _right.crossVectors(_worldUp, _forward).normalize()
  _up.crossVectors(_forward, _right).normalize()

  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
  const tanH = tanV * camera.aspect
  const radius = Math.max(box.min.distanceTo(box.max) / 2, 1e-6)

  // camera basis: x = right, y = up, z = towards the camera
  let samples = options.points
  if (!samples || samples.length < 3) {
    samples = new Float32Array(24)
    for (let i = 0; i < 8; i++) {
      samples[i * 3] = i & 1 ? box.max.x : box.min.x
      samples[i * 3 + 1] = i & 2 ? box.max.y : box.min.y
      samples[i * 3 + 2] = i & 4 ? box.max.z : box.min.z
    }
  }
  const count = Math.floor(samples.length / 3)
  const projected = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    _corner.set(samples[i * 3] ?? 0, samples[i * 3 + 1] ?? 0, samples[i * 3 + 2] ?? 0)
    projected[i * 3] = _corner.dot(_right)
    projected[i * 3 + 1] = _corner.dot(_up)
    projected[i * 3 + 2] = _corner.dot(_forward)
  }
  let cx = _center.dot(_right)
  let cy = _center.dot(_up)
  const cz = _center.dot(_forward)

  const fit = (): number => {
    let d = 0
    for (let i = 0; i < count; i++) {
      const x = Math.abs((projected[i * 3] ?? 0) - cx)
      const y = Math.abs((projected[i * 3 + 1] ?? 0) - cy)
      const z = (projected[i * 3 + 2] ?? 0) - cz
      const need = z + Math.max((x * padding) / tanH, (y * padding) / tanV)
      if (need > d) d = need
    }
    return Math.max(d, radius * 0.05)
  }
  let distance = fit()
  if (options.recenter) {
    // perspective enlarges near parts: shift the look-at point until the projected extents are symmetric
    for (let pass = 0; pass < 4; pass++) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (let i = 0; i < count; i++) {
        const depth = Math.max(cz + distance - (projected[i * 3 + 2] ?? 0), 1e-9)
        const nx = ((projected[i * 3] ?? 0) - cx) / (depth * tanH)
        const ny = ((projected[i * 3 + 1] ?? 0) - cy) / (depth * tanV)
        if (nx < minX) minX = nx
        if (nx > maxX) maxX = nx
        if (ny < minY) minY = ny
        if (ny > maxY) maxY = ny
      }
      cx += ((minX + maxX) / 2) * tanH * distance
      cy += ((minY + maxY) / 2) * tanV * distance
      distance = fit()
    }
  }

  _center.set(0, 0, 0).addScaledVector(_right, cx).addScaledVector(_up, cy).addScaledVector(_forward, cz)
  camera.position.copy(_center).addScaledVector(_forward, distance)
  camera.up.copy(_worldUp)
  camera.lookAt(_center)
  camera.near = Math.max(radius / 100, 1e-5)
  camera.far = Math.max(distance + radius * 4, radius * 200)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}
