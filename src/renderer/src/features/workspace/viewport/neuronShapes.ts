// 神经元绑定 analysis over the model: a sphere for the body, a line from attachment to tip per part, a ball per joint.
// Drawn on the viewer's helper layer, which captures and the ground shadow skip.

import * as THREE from 'three'
import type { NeuronAnalysis, NeuronRole } from '@shared/mesh/neuronRig'
import { HELPER_LAYER } from '@/viewer'
import type { Viewer } from '@/viewer'
import { cssColor } from './cssColor'

const ROLE_COLOURS: Record<NeuronRole, string> = {
  head: '#f59e0b',
  arm: '#38bdf8',
  leg: '#a78bfa',
  tail: '#fb7185',
  ear: '#facc15',
  other: '#9ca3af',
  floating: '#6b7280'
}

export class NeuronShapes {
  readonly group = new THREE.Group()
  private readonly disposables: Array<{ dispose(): void }> = []
  private viewer: Viewer | null = null

  constructor(analysis: NeuronAnalysis) {
    this.group.name = 'm3d-workspace-neurons'
    const bodyColour = cssColor('--color-success', '#34d399')
    const bodyFill = new THREE.MeshBasicMaterial({ color: bodyColour, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    const bodyGeometry = new THREE.SphereGeometry(Math.max(analysis.core.radius, 1e-3), 24, 12)
    this.disposables.push(bodyFill, bodyGeometry)
    const body = new THREE.Mesh(bodyGeometry, bodyFill)
    body.position.set(...analysis.core.centre)
    this.place(body, 3)
    const jointRadius = Math.max(analysis.voxel * 0.9, analysis.core.radius * 0.04)
    for (const neuron of analysis.neurons) {
      const colour = new THREE.Color(ROLE_COLOURS[neuron.role])
      const line = new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false })
      const fill = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false })
      this.disposables.push(line, fill)
      const points = [...neuron.joints, neuron.tip].map((p) => new THREE.Vector3(...p))
      const geometry = new THREE.BufferGeometry().setFromPoints(points)
      this.disposables.push(geometry)
      this.place(new THREE.Line(geometry, line), 5)
      const ball = new THREE.SphereGeometry(jointRadius, 10, 6)
      this.disposables.push(ball)
      for (const joint of neuron.joints) {
        const mesh = new THREE.Mesh(ball, fill)
        mesh.position.set(...joint)
        this.place(mesh, 6)
      }
    }
  }

  private place(object: THREE.Object3D, order: number): void {
    object.layers.set(HELPER_LAYER)
    object.renderOrder = order
    object.raycast = () => {}
    this.group.add(object)
  }

  attach(viewer: Viewer): void {
    this.viewer = viewer
    viewer.scene.add(this.group)
    viewer.invalidate()
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const item of this.disposables) item.dispose()
    if (this.viewer !== null && !this.viewer.isDisposed) this.viewer.invalidate()
    this.viewer = null
  }
}
