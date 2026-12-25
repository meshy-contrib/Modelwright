import type * as THREE from 'three'

type MaterialLike = THREE.Material & { uniforms?: Record<string, { value: unknown }> }

function isTexture(value: unknown): value is THREE.Texture {
  return typeof value === 'object' && value !== null && (value as { isTexture?: boolean }).isTexture === true
}

export function collectMaterialTextures(material: THREE.Material, into: Set<THREE.Texture>): void {
  for (const value of Object.values(material as unknown as Record<string, unknown>)) {
    if (isTexture(value)) into.add(value)
  }
  const uniforms = (material as MaterialLike).uniforms
  if (uniforms) {
    for (const uniform of Object.values(uniforms)) if (isTexture(uniform?.value)) into.add(uniform.value)
  }
}

export function disposeTexture(texture: THREE.Texture): void {
  texture.dispose()
  // GLTFLoader decodes into ImageBitmaps; closing them frees the pixels
  const image = texture.image as { close?: () => void } | null | undefined
  if (image && typeof image.close === 'function') image.close()
}

/** Instance buffers and data textures are freed on `object.dispose()`; `renderer.info.memory` skips them. */
export function ownsGpuResources(object: THREE.Object3D): boolean {
  return (object as THREE.InstancedMesh).isInstancedMesh === true || (object as THREE.BatchedMesh).isBatchedMesh === true
}

/** `extraMaterials` = swapped out by a render mode, `keepTextures` = shared with the viewer (matcap, UV checker). */
export function disposeObjectTree(root: THREE.Object3D, extraMaterials: Iterable<THREE.Material> = [], keepTextures?: ReadonlySet<THREE.Texture>): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>(extraMaterials)
  const textures = new Set<THREE.Texture>()
  const skeletons = new Set<THREE.Skeleton>()
  const owners: THREE.Object3D[] = []

  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) geometries.add(mesh.geometry)
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) for (const m of material) materials.add(m)
    else if (material) materials.add(material)
    const skinned = object as THREE.SkinnedMesh
    if (skinned.isSkinnedMesh && skinned.skeleton) skeletons.add(skinned.skeleton)
    if (ownsGpuResources(object)) owners.push(object)
  })

  for (const m of materials) collectMaterialTextures(m, textures)
  for (const o of owners) (o as THREE.InstancedMesh).dispose()
  for (const g of geometries) g.dispose()
  for (const m of materials) m.dispose()
  for (const t of textures) if (!keepTextures?.has(t)) disposeTexture(t)
  for (const s of skeletons) s.dispose()
}
