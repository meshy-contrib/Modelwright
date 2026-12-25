// Shells for the fitted box / sphere / capsule colliders, which exist only as specs in the pipeline manifest
// (metres, glTF space). Hull and proxy nodes are previewed by the viewer.

import * as THREE from 'three'
import type { ColliderSpec } from '@shared/domain/postprocess'
import { HELPER_LAYER } from '@/viewer'
import type { Viewer } from '@/viewer'
import { cssColor } from './cssColor'

type PrimitiveSpec = Extract<ColliderSpec, { type: 'box' | 'sphere' | 'capsule' }>

export function primitiveColliders(specs: readonly ColliderSpec[] | null | undefined): PrimitiveSpec[] {
  return (specs ?? []).filter((spec): spec is PrimitiveSpec => spec.type === 'box' || spec.type === 'sphere' || spec.type === 'capsule')
}

function geometryOf(spec: PrimitiveSpec): THREE.BufferGeometry {
  switch (spec.type) {
    case 'box':
      return new THREE.BoxGeometry(spec.size[0], spec.size[1], spec.size[2])
    case 'sphere':
      return new THREE.SphereGeometry(spec.radius, 24, 12)
    case 'capsule': {
      // runs along +Y; `spec.height` includes both caps
      const geometry = new THREE.CapsuleGeometry(spec.radius, Math.max(0, spec.height - spec.radius * 2), 6, 20)
      if (spec.direction === 0) geometry.rotateZ(-Math.PI / 2)
      else if (spec.direction === 2) geometry.rotateX(Math.PI / 2)
      return geometry
    }
  }
}

export class ColliderShapes {
  readonly group = new THREE.Group()
  private readonly fill: THREE.MeshBasicMaterial
  private readonly line: THREE.LineBasicMaterial
  private readonly geometries: THREE.BufferGeometry[] = []
  private viewer: Viewer | null = null

  constructor(specs: readonly PrimitiveSpec[]) {
    const color = cssColor('--color-success', '#34d399')
    this.fill = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    this.line = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false })
    this.group.name = 'm3d-workspace-colliders'
    this.group.visible = false
    for (const spec of specs) {
      const geometry = geometryOf(spec)
      const edges = new THREE.EdgesGeometry(geometry, spec.type === 'box' ? 1 : 24)
      this.geometries.push(geometry, edges)
      const shell = new THREE.Mesh(geometry, this.fill)
      const outline = new THREE.LineSegments(edges, this.line)
      for (const object of [shell, outline]) {
        object.layers.set(HELPER_LAYER)
        object.renderOrder = object === shell ? 3 : 4
        object.raycast = () => {}
        object.position.set(spec.center[0], spec.center[1], spec.center[2])
        if (spec.type !== 'sphere') object.quaternion.set(spec.rotation[0], spec.rotation[1], spec.rotation[2], spec.rotation[3])
        this.group.add(object)
      }
    }
  }

  attach(viewer: Viewer): void {
    this.viewer = viewer
    viewer.scene.add(this.group)
    viewer.invalidate()
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible
    this.viewer?.invalidate()
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const geometry of this.geometries) geometry.dispose()
    this.fill.dispose()
    this.line.dispose()
    if (this.viewer !== null && !this.viewer.isDisposed) this.viewer.invalidate()
    this.viewer = null
  }
}
