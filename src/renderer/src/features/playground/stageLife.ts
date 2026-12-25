import type * as THREE from 'three'

/** Frees the GPU context without waiting for garbage collection. */
export function releaseContext(renderer: THREE.WebGLRenderer): void {
  if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
}
