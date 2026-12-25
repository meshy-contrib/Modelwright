// LOD chains and collider proxies by node name: siblings `<Name>_LOD0`, `<Name>_LOD1`, …, the `Colliders` node, `UCX_…`
// hulls and `UMC_…` mesh proxies.
import * as THREE from 'three'
import { COLLIDER_ROOT_NODE, nodeRole } from '@shared/domain/postprocess'
import { COLLIDER_FLAG, HELPER_LAYER, markHelper } from './constants'
import type { LodLevelInfo } from './types'

const LOD_NAME = /^(.*)_LOD(\d+)$/i

/** GLTFLoader makes `object.name` unique (`Rock_LOD0_1`) and keeps the original in `userData.name`. */
function authoredName(object: THREE.Object3D): string {
  const original: unknown = object.userData.name
  return typeof original === 'string' && original.length > 0 ? original : object.name
}

interface LodChain {
  levels: Map<number, THREE.Object3D>
  order: number[]
}

function countGeometry(node: THREE.Object3D): { triangles: number; vertices: number } {
  let triangles = 0
  let vertices = 0
  node.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || object.userData.m3dHelper === true) return
    const position = mesh.geometry.getAttribute('position')
    if (!position) return
    const instances = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1
    vertices += position.count * instances
    triangles += Math.floor((mesh.geometry.index ? mesh.geometry.index.count : position.count) / 3) * instances
  })
  return { triangles, vertices }
}

export class LodController {
  private readonly chains: LodChain[] = []
  private readonly info: LodLevelInfo[] = []
  private current: number | 'auto' = 'auto'

  constructor(root: THREE.Object3D) {
    const byParent = new Map<THREE.Object3D, Map<string, LodChain>>()
    root.traverse((object) => {
      const match = LOD_NAME.exec(authoredName(object))
      if (!match || !object.parent) return
      const base = (match[1] ?? '').toLowerCase()
      const level = Number(match[2])
      let chains = byParent.get(object.parent)
      if (!chains) {
        chains = new Map()
        byParent.set(object.parent, chains)
      }
      let chain = chains.get(base)
      if (!chain) {
        chain = { levels: new Map(), order: [] }
        chains.set(base, chain)
      }
      if (!chain.levels.has(level)) chain.levels.set(level, object)
    })
    const perLevel = new Map<number, LodLevelInfo>()
    for (const chains of byParent.values()) {
      for (const chain of chains.values()) {
        chain.order = [...chain.levels.keys()].sort((a, b) => a - b)
        this.chains.push(chain)
        for (const level of chain.order) {
          const counts = countGeometry(chain.levels.get(level) as THREE.Object3D)
          let entry = perLevel.get(level)
          if (!entry) {
            entry = { level, triangles: 0, vertices: 0 }
            perLevel.set(level, entry)
          }
          entry.triangles += counts.triangles
          entry.vertices += counts.vertices
        }
      }
    }
    this.info = [...perLevel.values()].sort((a, b) => a.level - b.level)
    this.set('auto')
  }

  get level(): number | 'auto' {
    return this.current
  }

  list(): LodLevelInfo[] {
    return this.info.map((l) => ({ ...l }))
  }

  /** `auto` = LOD0. A chain without the level shows its nearest lower-detail one, else its last. */
  set(level: number | 'auto'): void {
    this.current = level
    for (const chain of this.chains) {
      const first = chain.order[0] ?? 0
      const last = chain.order[chain.order.length - 1] ?? 0
      let shown = first
      if (level !== 'auto') {
        shown = last
        for (const candidate of chain.order) {
          if (candidate >= level) {
            shown = candidate
            break
          }
        }
      }
      for (const [l, node] of chain.levels) node.visible = l === shown
    }
  }

  isLowerLod(object: THREE.Object3D): boolean {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) {
      const match = LOD_NAME.exec(authoredName(o))
      if (!match) continue
      for (const chain of this.chains) {
        const level = Number(match[2])
        if (chain.levels.get(level) === o) return level !== chain.order[0]
      }
    }
    return false
  }
}

/** Translucent green shells on the helper layer, hidden by default. */
export class ColliderPreview {
  readonly nodes: THREE.Object3D[] = []
  readonly authoredMaterials = new Set<THREE.Material>()
  private readonly fill: THREE.MeshBasicMaterial
  private readonly wire: THREE.MeshBasicMaterial
  private readonly twins: THREE.Mesh[] = []
  private shapes = 0

  constructor(root: THREE.Object3D) {
    this.fill = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    this.fill.name = 'm3d-collider-fill'
    this.wire = new THREE.MeshBasicMaterial({ color: 0x4ade80, wireframe: true, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false })
    this.wire.name = 'm3d-collider-wire'
    const found: THREE.Object3D[] = []
    root.traverse((object) => {
      if (nodeRole(authoredName(object), []).kind === 'collider') found.push(object)
    })
    const hasMesh = (node: THREE.Object3D): boolean => {
      let any = false
      node.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) any = true
      })
      return any
    }
    for (const node of found) {
      let nested = false
      for (let p = node.parent; p && p !== root.parent; p = p.parent) if (found.includes(p)) nested = true
      if (nested) continue
      this.nodes.push(node)
      node.visible = false
      this.shapes += authoredName(node) === COLLIDER_ROOT_NODE ? node.children.filter(hasMesh).length : hasMesh(node) ? 1 : 0
      const meshes: THREE.Mesh[] = []
      node.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (mesh.isMesh) meshes.push(mesh)
      })
      for (const mesh of meshes) {
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.authoredMaterials.add(m)
        mesh.material = this.fill
        mesh.userData[COLLIDER_FLAG] = true
        mesh.layers.set(HELPER_LAYER)
        mesh.renderOrder = 3
        mesh.raycast = () => {}
        const twin = markHelper(new THREE.Mesh(mesh.geometry, this.wire))
        twin.renderOrder = 4
        twin.raycast = () => {}
        mesh.add(twin)
        this.twins.push(twin)
      }
    }
  }

  get count(): number {
    return this.shapes
  }

  setVisible(visible: boolean): void {
    for (const node of this.nodes) node.visible = visible
  }

  dispose(): void {
    for (const twin of this.twins) twin.removeFromParent()
    this.twins.length = 0
    this.fill.dispose()
    this.wire.dispose()
  }
}
