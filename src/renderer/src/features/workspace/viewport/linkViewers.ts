// Two viewers that orbit together. The camera is copied relative to each model's bounds, so both versions stay framed
// alike after a change of size or pivot.

import * as THREE from 'three'
import type { Viewer } from '@/viewer'

interface Frame {
  center: THREE.Vector3
  radius: number
}

function frameOf(viewer: Viewer): Frame | null {
  const stats = viewer.stats
  if (stats === null) return null
  const [sx, sy, sz] = stats.bounds.size
  const radius = Math.hypot(sx, sy, sz) / 2
  if (!(radius > 0)) return null
  return { center: new THREE.Vector3(...stats.bounds.center), radius }
}

export function linkViewers(a: Viewer, b: Viewer): () => void {
  let copying = false
  const offset = new THREE.Vector3()
  const pan = new THREE.Vector3()

  const copy = (from: Viewer, to: Viewer): void => {
    if (copying || from.isDisposed || to.isDisposed) return
    const source = frameOf(from)
    const target = frameOf(to)
    if (source === null || target === null) return
    copying = true
    try {
      const scale = target.radius / source.radius
      offset.copy(from.camera.position).sub(from.controls.target).multiplyScalar(scale)
      pan.copy(from.controls.target).sub(source.center).multiplyScalar(scale)
      to.controls.target.copy(target.center).add(pan)
      to.camera.position.copy(to.controls.target).add(offset)
      to.camera.near = Math.max(from.camera.near * scale, 1e-5)
      to.camera.far = from.camera.far * scale
      to.camera.updateProjectionMatrix()
      to.controls.update()
      to.invalidate()
    } finally {
      copying = false
    }
  }

  const fromA = (): void => copy(a, b)
  const fromB = (): void => copy(b, a)
  a.controls.addEventListener('change', fromA)
  b.controls.addEventListener('change', fromB)
  const offLoadA = a.on('load', () => copy(b, a))
  const offLoadB = b.on('load', () => copy(a, b))
  copy(a, b)
  return () => {
    a.controls.removeEventListener('change', fromA)
    b.controls.removeEventListener('change', fromB)
    offLoadA()
    offLoadB()
  }
}
