// Sidecar manifest `<Slug>.modelwright.json`, schema 1, written after all other files and their `.meta`. Field names
// match the C# classes in unity/com.modelwright.bridge/Editor/Core/BridgeCore.cs. Every field is written: JsonUtility
// reads an absent one as 0 / false / null. "" and [] mean none.

export const SIDECAR_SCHEMA = 1
export const SIDECAR_SUFFIX = '.modelwright.json'
export const DEFAULT_IMPORT_ROOT = 'Assets/Modelwright'

export type SidecarKind = 'static' | 'rigged' | 'animated'
export type SidecarModelFormat = 'glb' | 'fbx' | 'obj'
export type SidecarTextureRole = 'baseColor' | 'normal' | 'mask' | 'emission'
export type SidecarAlphaMode = 'OPAQUE' | 'MASK' | 'BLEND'
export type SidecarMeshCompression = 'off' | 'low' | 'medium' | 'high'
export type SidecarAnimationType = 'none' | 'generic' | 'humanoid'
/** `project` = the plugin's project setting. */
export type SidecarCollider = 'none' | 'box' | 'mesh' | 'convex' | 'capsule' | 'project'

/** For plugins before 0.1.39: `off` keeps them from re-skinning a skirt, `baked` = the model has the helper joints. */
export type SidecarCloth = 'off' | 'baked'
export type SidecarFace = 'auto' | 'off'

/**
 * A GLB has no compression, no `Colliders` subtree and, for a project with the plugin, no textures. LOD nodes and their
 * meshes end in `_LOD<n>`.
 */
export interface ManifestModel {
  file: string
  format: SidecarModelFormat
  /** 32 lowercase hex chars, not read by the plugin. */
  guid: string
  /** Metres, Unity space */
  boundsCenter: [number, number, number]
  /** Metres, [0,0,0] = unknown. Target size when `import.fitToBounds` is set. */
  boundsSize: [number, number, number]
  triangles: number
  vertices: number
}

/** C# `ManifestMaterial`. Textures are file names in the delivery folder, "" = none. */
export interface ManifestMaterial {
  name: string
  /** Name in the model file, unique and non-empty. */
  sourceName: string
  baseColor: string
  normal: string
  /** Linear: R = metallic, G = occlusion (255 if none), B = 255, A = 1 − roughness. */
  mask: string
  emission: string
  /** RGBA, linear */
  baseColorFactor: [number, number, number, number]
  metallicFactor: number
  roughnessFactor: number
  /** RGB, linear. [0,0,0] = no emission. */
  emissiveFactor: [number, number, number]
  normalScale: number
  occlusionStrength: number
  maskHasOcclusion: boolean
  alphaMode: SidecarAlphaMode
  alphaCutoff: number
  doubleSided: boolean
  /** For materials the native Lit shader cannot show (vertex colours, another UV set, a texture transform). */
  keepImported: boolean
}

export interface ManifestTexture {
  file: string
  guid: string
  role: SidecarTextureRole
  sRGB: boolean
  hasAlpha: boolean
  /** true for DirectX-style (−Y) normal maps, the app delivers OpenGL (+Y). */
  flipGreen: boolean
  maxSize: number
}

export interface ManifestAnimation {
  file: string
  guid: string
  name: string
  loop: boolean
}

/** C# `ManifestFile`. The next delivery replaces or removes a file only while it still has this hash. */
export interface ManifestFile {
  name: string
  sha256: string
}

export interface ManifestImport {
  scale: number
  /** FBX / OBJ: correct globalScale when the imported size is off by more than ×1.5. */
  fitToBounds: boolean
  meshCompression: SidecarMeshCompression
  readWrite: boolean
  generateLightmapUVs: boolean
  importBlendShapes: boolean
  keepQuads: boolean
  bakeAxisConversion: boolean
  /** Unity 6.2+, ModelImporter formats */
  generateMeshLods: boolean
  animationType: SidecarAnimationType
  collider: SidecarCollider
  lodGroup: boolean
  /** Unity screenRelativeTransitionHeight per LOD, descending. The last one is the culling height. */
  lodScreenHeights: number[]
  staticFlags: boolean
  createPrefab: boolean
  cloth: SidecarCloth
  face: SidecarFace
  playground: boolean
}

export interface ModelwrightManifest {
  schema: typeof SIDECAR_SCHEMA
  assetId: string
  deliveryId: string
  revision: number
  name: string
  slug: string
  kind: SidecarKind
  provider: string
  prompt: string
  model: ManifestModel
  /** [] keeps the importer's materials. */
  materials: ManifestMaterial[]
  textures: ManifestTexture[]
  animations: ManifestAnimation[]
  import: ManifestImport
  files: ManifestFile[]
}

/** Order of the keys in the written file, for clean diffs in version control. */
export const SIDECAR_KEY_ORDER = {
  root: [
    'schema',
    'assetId',
    'deliveryId',
    'revision',
    'name',
    'slug',
    'kind',
    'provider',
    'prompt',
    'model',
    'materials',
    'textures',
    'animations',
    'import',
    'files'
  ],
  model: ['file', 'format', 'guid', 'boundsCenter', 'boundsSize', 'triangles', 'vertices'],
  material: [
    'name',
    'sourceName',
    'baseColor',
    'normal',
    'mask',
    'emission',
    'baseColorFactor',
    'metallicFactor',
    'roughnessFactor',
    'emissiveFactor',
    'normalScale',
    'occlusionStrength',
    'maskHasOcclusion',
    'alphaMode',
    'alphaCutoff',
    'doubleSided',
    'keepImported'
  ],
  texture: ['file', 'guid', 'role', 'sRGB', 'hasAlpha', 'flipGreen', 'maxSize'],
  animation: ['file', 'guid', 'name', 'loop'],
  file: ['name', 'sha256'],
  import: [
    'scale',
    'fitToBounds',
    'meshCompression',
    'readWrite',
    'generateLightmapUVs',
    'importBlendShapes',
    'keepQuads',
    'bakeAxisConversion',
    'generateMeshLods',
    'animationType',
    'collider',
    'lodGroup',
    'lodScreenHeights',
    'staticFlags',
    'createPrefab',
    'cloth',
    'face',
    'playground'
  ]
} as const satisfies {
  root: ReadonlyArray<keyof ModelwrightManifest>
  model: ReadonlyArray<keyof ManifestModel>
  material: ReadonlyArray<keyof ManifestMaterial>
  texture: ReadonlyArray<keyof ManifestTexture>
  animation: ReadonlyArray<keyof ManifestAnimation>
  file: ReadonlyArray<keyof ManifestFile>
  import: ReadonlyArray<keyof ManifestImport>
}

// compile-time check: fields missing in SIDECAR_KEY_ORDER are not written
type MissingKeys<T, A extends ReadonlyArray<keyof T>> = Exclude<keyof T, A[number]>
type AssertNoKeys<T extends never> = T
/** @internal */
export type _SidecarKeyOrderComplete = AssertNoKeys<
  | MissingKeys<ModelwrightManifest, typeof SIDECAR_KEY_ORDER.root>
  | MissingKeys<ManifestModel, typeof SIDECAR_KEY_ORDER.model>
  | MissingKeys<ManifestMaterial, typeof SIDECAR_KEY_ORDER.material>
  | MissingKeys<ManifestTexture, typeof SIDECAR_KEY_ORDER.texture>
  | MissingKeys<ManifestAnimation, typeof SIDECAR_KEY_ORDER.animation>
  | MissingKeys<ManifestFile, typeof SIDECAR_KEY_ORDER.file>
  | MissingKeys<ManifestImport, typeof SIDECAR_KEY_ORDER.import>
>
