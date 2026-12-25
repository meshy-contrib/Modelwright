import * as THREE from 'three'
import { disposeObjectTree } from './dispose'
import type { FbxPolygonData } from './fbxPolygons'
import { collectFramingPoints, computeVisibleBounds } from './framing'
import type { LoadedModel } from './loaders'
import { ColliderPreview, LodController } from './lod'
import { MaterialModes } from './materialModes'
import type { ModeTextures } from './materialModes'
import { fileClipsOnFilePose, poseToBind } from './motionClips'
import { computeStats } from './stats'
import type { ModelStats } from './types'

export class ModelInstance {
  readonly root: THREE.Group
  readonly animations: THREE.AnimationClip[]
  readonly fileBytes: number
  readonly fbxPolygons: FbxPolygonData | null
  readonly colliders: ColliderPreview
  readonly lods: LodController
  readonly modes: MaterialModes
  readonly deforms: boolean
  readonly failedResources: string[]

  constructor(loaded: LoadedModel, textures: ModeTextures) {
    this.root = loaded.root
    this.animations = loaded.animations
    this.fileBytes = loaded.fileBytes
    this.fbxPolygons = loaded.fbxPolygons
    this.failedResources = loaded.failedResources
    // colliders flag their meshes first, LOD and render modes skip them
    this.colliders = new ColliderPreview(this.root)
    this.lods = new LodController(this.root)
    this.modes = new MaterialModes(this.root, textures)
    let skinned = false
    let morphed = false
    for (const mesh of this.modes.meshes) {
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        skinned = true
        // a skinned mesh's bounding sphere does not follow the animation
        mesh.frustumCulled = false
      }
      const morph = mesh.geometry.morphAttributes.position
      if (Array.isArray(morph) && morph.length > 0) morphed = true
    }
    this.deforms = skinned || morphed
    this.root.updateMatrixWorld(true)
    // rest in the bind pose: an animated FBX may be saved in the middle of a clip
    if (skinned) {
      poseToBind(this.root)
      // unkeyed channels still play the file's defaults
      this.animations = fileClipsOnFilePose(this.root, loaded.animations)
    }
  }

  computeBounds(target: THREE.Box3): boolean {
    return computeVisibleBounds(this.root, target)
  }

  collectFramingPoints(): Float32Array {
    return collectFramingPoints(this.root)
  }

  computeStats(bounds: THREE.Box3): ModelStats {
    return computeStats({
      fileBytes: this.fileBytes,
      meshes: this.modes.meshes,
      materials: this.modes.originals,
      isLowerLod: (mesh) => this.lods.isLowerLod(mesh),
      bounds,
      animations: this.animations,
      lods: this.lods.list(),
      colliders: this.colliders.count,
      fbxPolygons: this.fbxPolygons,
      failedResources: this.failedResources
    })
  }

  dispose(keepTextures?: ReadonlySet<THREE.Texture>): void {
    const extra = [...this.colliders.authoredMaterials]
    this.modes.dispose()
    this.colliders.dispose()
    this.root.removeFromParent()
    disposeObjectTree(this.root, extra, keepTextures)
  }
}
