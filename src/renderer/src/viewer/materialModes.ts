// Render modes swap the meshes' materials for cached variants that keep the authored blending and alpha cut-outs.
import * as THREE from 'three'
import { isCollider, isHelper } from './constants'
import type { RenderMode } from './types'

type SwappedMode = Exclude<RenderMode, 'pbr'>

interface Authored {
  flatShading: boolean
  polygonOffset: boolean
  polygonOffsetFactor: number
  polygonOffsetUnits: number
}

export interface ModeTextures {
  matcap: THREE.Texture
  checker: THREE.Texture
}

type ShadedMaterial = THREE.Material & { flatShading?: boolean }
type ColoredMaterial = THREE.Material & {
  color?: THREE.Color
  map?: THREE.Texture | null
  alphaMap?: THREE.Texture | null
}

const CLAY_COLOR = 0xb9bdc6

/** three's alpha map reads green, this chunk reads alpha. */
const ALPHA_FROM_ALPHA_CHANNEL = /* glsl */ `
#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).a;
#endif
`

interface PatchableShader {
  fragmentShader: string
}

/**
 * Shader patches by `<material kind>:<channel>`. `a` reads alpha instead of green.
 * MeshNormalMaterial has no alpha-map or alpha-test code, `normal:*` adds it.
 */
const ALPHA_PATCHES: Record<string, (shader: PatchableShader) => void> = {
  'standard:a': (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', ALPHA_FROM_ALPHA_CHANNEL)
  },
  'normal:g': (shader) => patchNormalShader(shader, '#include <alphamap_fragment>'),
  'normal:a': (shader) => patchNormalShader(shader, ALPHA_FROM_ALPHA_CHANNEL)
}

function patchNormalShader(shader: PatchableShader, alphaChunk: string): void {
  const declarations = ['#include <uv_pars_fragment>', '#include <alphamap_pars_fragment>', '#include <alphatest_pars_fragment>']
  const start = 'vec4 diffuseColor = vec4( 0.0, 0.0, 0.0, opacity );'
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <uv_pars_fragment>', declarations.join('\n'))
    .replace(start, [start, alphaChunk, '#include <alphatest_fragment>'].join('\n'))
}

export class MaterialModes {
  readonly meshes: THREE.Mesh[] = []
  readonly originals: (THREE.Material | THREE.Material[])[] = []
  private readonly saved: (THREE.Material | THREE.Material[])[] = []
  private readonly authored = new Map<THREE.Material, Authored>()
  private readonly variants = new Map<THREE.Material, Partial<Record<SwappedMode, THREE.Material>>>()
  private mode: RenderMode = 'pbr'
  private flat = false
  private fillOffset = false
  private overridden = false

  constructor(
    root: THREE.Object3D,
    private readonly textures: ModeTextures
  ) {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || isHelper(mesh) || isCollider(mesh)) return
      this.meshes.push(mesh)
      this.originals.push(mesh.material)
      this.saved.push(mesh.material)
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!this.authored.has(m)) {
          this.authored.set(m, {
            flatShading: (m as ShadedMaterial).flatShading === true,
            polygonOffset: m.polygonOffset,
            polygonOffsetFactor: m.polygonOffsetFactor,
            polygonOffsetUnits: m.polygonOffsetUnits
          })
        }
      }
    })
  }

  *allMaterials(): IterableIterator<THREE.Material> {
    yield* this.authored.keys()
    for (const set of this.variants.values()) yield* Object.values(set)
  }

  setMode(mode: RenderMode): void {
    this.mode = mode
    this.apply()
  }

  setFlatShading(flat: boolean): void {
    this.flat = flat
    this.refreshToggles()
  }

  /** Polygon offset against z-fighting with the wire overlays. */
  setFillOffset(enabled: boolean): void {
    this.fillOffset = enabled
    this.refreshToggles()
  }

  /** null restores the mode's materials. */
  override(material: THREE.Material | null): void {
    const meshes = this.meshes
    if (material) {
      if (!this.overridden) for (let i = 0; i < meshes.length; i++) this.saved[i] = (meshes[i] as THREE.Mesh).material
      for (let i = 0; i < meshes.length; i++) (meshes[i] as THREE.Mesh).material = material
      this.overridden = true
    } else if (this.overridden) {
      for (let i = 0; i < meshes.length; i++) (meshes[i] as THREE.Mesh).material = this.saved[i] as THREE.Material | THREE.Material[]
      this.overridden = false
    }
  }

  /** 局部修色 */
  swapMap(from: THREE.Texture, to: THREE.Texture): void {
    for (const material of this.authored.keys()) {
      const coloured = material as ColoredMaterial
      if (coloured.map !== from) continue
      coloured.map = to
      material.needsUpdate = true
    }
    for (const set of this.variants.values()) {
      for (const variant of Object.values(set)) {
        const coloured = variant as ColoredMaterial
        if (coloured.map === from) {
          coloured.map = to
          variant.needsUpdate = true
        }
        if (coloured.alphaMap === from) {
          coloured.alphaMap = to
          variant.needsUpdate = true
        }
      }
    }
  }

  dispose(): void {
    this.override(null)
    for (let i = 0; i < this.meshes.length; i++) (this.meshes[i] as THREE.Mesh).material = this.originals[i] as THREE.Material | THREE.Material[]
    for (const [material, a] of this.authored) {
      if ('flatShading' in material) (material as ShadedMaterial).flatShading = a.flatShading
      material.polygonOffset = a.polygonOffset
      material.polygonOffsetFactor = a.polygonOffsetFactor
      material.polygonOffsetUnits = a.polygonOffsetUnits
    }
    for (const set of this.variants.values()) for (const v of Object.values(set)) v.dispose()
    this.variants.clear()
    this.authored.clear()
    this.meshes.length = 0
    this.originals.length = 0
    this.saved.length = 0
  }

  private apply(): void {
    this.override(null)
    for (let i = 0; i < this.meshes.length; i++) {
      const mesh = this.meshes[i] as THREE.Mesh
      const original = this.originals[i] as THREE.Material | THREE.Material[]
      mesh.material = Array.isArray(original) ? original.map((m) => this.resolve(m)) : this.resolve(original)
    }
  }

  private resolve(source: THREE.Material): THREE.Material {
    if (this.mode === 'pbr') {
      this.applyToggles(source, source)
      return source
    }
    let set = this.variants.get(source)
    if (!set) {
      set = {}
      this.variants.set(source, set)
    }
    let variant = set[this.mode]
    if (!variant) {
      variant = this.createVariant(source, this.mode)
      set[this.mode] = variant
    }
    this.applyToggles(variant, source)
    return variant
  }

  private createVariant(source: THREE.Material, mode: SwappedMode): THREE.Material {
    const src = source as ColoredMaterial
    let material: THREE.Material
    switch (mode) {
      case 'clay':
        material = new THREE.MeshStandardMaterial({ color: CLAY_COLOR, roughness: 0.62, metalness: 0 })
        break
      case 'matcap':
        material = new THREE.MeshMatcapMaterial({ matcap: this.textures.matcap, color: 0xffffff, toneMapped: false })
        break
      case 'normal':
        material = new THREE.MeshNormalMaterial()
        break
      case 'basecolor':
        material = new THREE.MeshBasicMaterial({
          color: src.color ? src.color : 0xffffff,
          map: src.map ?? null,
          alphaMap: src.alphaMap ?? null,
          vertexColors: source.vertexColors,
          transparent: source.transparent,
          opacity: source.opacity,
          alphaTest: source.alphaTest,
          depthWrite: source.depthWrite,
          toneMapped: false
        })
        break
      case 'uv':
        material = new THREE.MeshBasicMaterial({ map: this.textures.checker, toneMapped: false })
        break
    }
    material.name = `${source.name || 'material'} (${mode})`
    material.side = source.side
    if (mode !== 'basecolor') this.copyTransparency(material, src)
    return material
  }

  private copyTransparency(variant: THREE.Material, source: ColoredMaterial): void {
    if (!source.transparent && !(source.alphaTest > 0)) return
    variant.transparent = source.transparent
    variant.opacity = source.opacity
    variant.alphaTest = source.alphaTest
    variant.depthWrite = source.depthWrite
    const alphaSource = source.alphaMap ?? source.map ?? null
    if (!alphaSource) return
    ;(variant as ColoredMaterial).alphaMap = alphaSource
    const kind = (variant as THREE.MeshNormalMaterial).isMeshNormalMaterial === true ? 'normal' : 'standard'
    const key = `${kind}:${source.alphaMap ? 'g' : 'a'}`
    const patch = ALPHA_PATCHES[key]
    if (patch) {
      variant.onBeforeCompile = patch
      variant.customProgramCacheKey = () => `m3d-alpha:${key}`
    }
  }

  private applyToggles(material: THREE.Material, source: THREE.Material): void {
    const a = this.authored.get(source)
    if (!a) return
    if ('flatShading' in material) {
      const shaded = material as ShadedMaterial
      const flat = this.flat || a.flatShading
      if (shaded.flatShading !== flat) {
        shaded.flatShading = flat
        material.needsUpdate = true
      }
    }
    material.polygonOffset = this.fillOffset || a.polygonOffset
    material.polygonOffsetFactor = this.fillOffset ? 1 : a.polygonOffsetFactor
    material.polygonOffsetUnits = this.fillOffset ? 1 : a.polygonOffsetUnits
  }

  private refreshToggles(): void {
    for (const [source] of this.authored) {
      if (this.mode === 'pbr') {
        this.applyToggles(source, source)
      } else {
        const variant = this.variants.get(source)?.[this.mode]
        if (variant) this.applyToggles(variant, source)
      }
    }
  }
}
