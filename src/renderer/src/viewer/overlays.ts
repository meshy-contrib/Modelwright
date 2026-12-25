import * as THREE from 'three'
import { isHelper, markHelper } from './constants'
import { ownsGpuResources } from './dispose'
import type { FbxPolygonData, FbxPolygonMesh } from './fbxPolygons'

const noRaycast = (): void => {}

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()

function isShown(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible) return false
    if (o === root) break
  }
  return true
}

/** World length (m) of the wireframe lines of the shown meshes, estimated from `maxSamples` triangles. */
export function totalWireLength(meshes: readonly THREE.Mesh[], root: THREE.Object3D, maxSamples = 3000): number {
  let total = 0
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute('position')
    if (!position || !isShown(mesh, root)) continue
    total += Math.floor((mesh.geometry.index ? mesh.geometry.index.count : position.count) / 3)
  }
  if (total === 0) return 0
  const stride = Math.max(1, Math.ceil(total / maxSamples))
  let length = 0
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute('position')
    if (!position || !isShown(mesh, root)) continue
    const index = mesh.geometry.index
    const triangles = Math.floor((index ? index.count : position.count) / 3)
    const instances = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1
    let sum = 0
    let sampled = 0
    for (let t = 0; t < triangles; t += stride) {
      _a.fromBufferAttribute(position, index ? index.getX(t * 3) : t * 3)
      _b.fromBufferAttribute(position, index ? index.getX(t * 3 + 1) : t * 3 + 1)
      _c.fromBufferAttribute(position, index ? index.getX(t * 3 + 2) : t * 3 + 2)
      sum += _a.distanceTo(_b) + _b.distanceTo(_c) + _c.distanceTo(_a)
      sampled++
    }
    if (sampled > 0) length += (sum / sampled) * triangles * instances * mesh.matrixWorld.getMaxScaleOnAxis()
  }
  return length
}

function createWireTwin(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
  const skinned = mesh as THREE.SkinnedMesh
  const instanced = mesh as THREE.InstancedMesh
  let twin: THREE.Mesh
  if (skinned.isSkinnedMesh) {
    const s = new THREE.SkinnedMesh(mesh.geometry, material)
    s.bindMode = skinned.bindMode
    s.bind(skinned.skeleton, skinned.bindMatrix)
    twin = s
  } else if (instanced.isInstancedMesh) {
    // count 0: it borrows the instance matrices of `mesh`
    const i = new THREE.InstancedMesh(mesh.geometry, material, 0)
    i.instanceMatrix = instanced.instanceMatrix
    i.count = instanced.count
    twin = i
  } else {
    twin = new THREE.Mesh(mesh.geometry, material)
  }
  if (mesh.morphTargetInfluences) twin.morphTargetInfluences = mesh.morphTargetInfluences
  if (mesh.morphTargetDictionary) twin.morphTargetDictionary = mesh.morphTargetDictionary
  twin.frustumCulled = mesh.frustumCulled
  twin.raycast = noRaycast
  twin.renderOrder = 2
  return markHelper(twin)
}

/** three builds the line index on first render, 6 indices per triangle. */
export class TriangleWireOverlay {
  readonly material: THREE.MeshBasicMaterial
  private readonly twins: THREE.Mesh[] = []
  private built = false

  constructor(
    private readonly meshes: readonly THREE.Mesh[],
    color: THREE.ColorRepresentation,
    opacity: number
  ) {
    this.material = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity, depthWrite: false, toneMapped: false })
    this.material.name = 'm3d-wire'
  }

  setVisible(visible: boolean): void {
    if (visible && !this.built) {
      for (const mesh of this.meshes) {
        const twin = createWireTwin(mesh, this.material)
        mesh.add(twin)
        this.twins.push(twin)
      }
      this.built = true
    }
    for (const twin of this.twins) twin.visible = visible
  }

  dispose(): void {
    for (const twin of this.twins) {
      twin.removeFromParent()
      if (ownsGpuResources(twin)) (twin as THREE.InstancedMesh).dispose()
    }
    this.twins.length = 0
    this.material.dispose()
  }
}

// Polygon edges from the FBX file, matched by model id (`object.ID`), model name, geometry name, then file order.
// They do not follow skinning.
export class PolygonWireOverlay {
  readonly material: THREE.LineBasicMaterial
  readonly totalEdgeLength: number
  private readonly lines: THREE.LineSegments[] = []
  private readonly skinnedLines: THREE.LineSegments[] = []
  private readonly geometries: THREE.BufferGeometry[] = []
  private visible = false
  private skinnedVisible = true

  constructor(meshes: readonly THREE.Mesh[], data: FbxPolygonData, color: THREE.ColorRepresentation, opacity: number) {
    this.material = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false })
    this.material.name = 'm3d-polygon-wire'
    const claimed = new Set<THREE.Mesh>()
    let totalLength = 0
    data.meshes.forEach((polyMesh, order) => {
      const targets = findTargets(meshes, polyMesh, order, data.meshes.length, claimed)
      if (targets.length === 0) return
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(polyMesh.positions, 3))
      geometry.setIndex(new THREE.BufferAttribute(polyMesh.edges, 1))
      this.geometries.push(geometry)
      // edges are in file units, the world matrix brings them to metres
      const edgeCount = polyMesh.edges.length / 2
      const stride = Math.max(1, Math.ceil(edgeCount / 2000))
      let localSum = 0
      let localCount = 0
      for (let e = 0; e < edgeCount; e += stride) {
        const i = (polyMesh.edges[e * 2] ?? 0) * 3
        const j = (polyMesh.edges[e * 2 + 1] ?? 0) * 3
        const p = polyMesh.positions
        localSum += Math.hypot((p[i] ?? 0) - (p[j] ?? 0), (p[i + 1] ?? 0) - (p[j + 1] ?? 0), (p[i + 2] ?? 0) - (p[j + 2] ?? 0))
        localCount++
      }
      const meshLength = localCount > 0 ? (localSum / localCount) * edgeCount : 0
      for (const target of targets) {
        totalLength += meshLength * target.matrixWorld.getMaxScaleOnAxis()
        claimed.add(target)
        const lines = markHelper(new THREE.LineSegments(geometry, this.material))
        lines.name = `${target.name || 'mesh'} (polygons)`
        lines.raycast = noRaycast
        lines.renderOrder = 2
        lines.visible = false
        target.add(lines)
        this.lines.push(lines)
        if ((target as THREE.SkinnedMesh).isSkinnedMesh) this.skinnedLines.push(lines)
      }
    })
    this.totalEdgeLength = totalLength
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    this.refresh()
  }

  setSkinnedVisible(visible: boolean): void {
    this.skinnedVisible = visible
    this.refresh()
  }

  private refresh(): void {
    for (const l of this.lines) l.visible = this.visible
    if (!this.skinnedVisible) for (const l of this.skinnedLines) l.visible = false
  }

  dispose(): void {
    for (const l of this.lines) l.removeFromParent()
    for (const g of this.geometries) g.dispose()
    this.lines.length = 0
    this.skinnedLines.length = 0
    this.geometries.length = 0
    this.material.dispose()
  }
}

function findTargets(meshes: readonly THREE.Mesh[], polyMesh: FbxPolygonMesh, order: number, total: number, claimed: ReadonlySet<THREE.Mesh>): THREE.Mesh[] {
  const free = meshes.filter((m) => !claimed.has(m) && !isHelper(m))
  const byId = free.filter((m) => {
    const id = (m as unknown as { ID?: unknown }).ID
    return typeof id === 'number' && polyMesh.modelIds.includes(id)
  })
  if (byId.length > 0) return byId
  const byModelName = free.filter((m) => polyMesh.modelNames.includes(String(m.userData.originalName ?? '')) && polyMesh.modelNames.length > 0)
  if (byModelName.length > 0) return byModelName
  if (polyMesh.name) {
    const byGeometryName = free.filter((m) => m.geometry.name === polyMesh.name)
    if (byGeometryName.length > 0) return byGeometryName
  }
  if (meshes.length === total) {
    const candidate = meshes[order]
    if (candidate && !claimed.has(candidate)) return [candidate]
  }
  return []
}
