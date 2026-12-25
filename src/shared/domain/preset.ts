// Asset types × platforms × styles, the resolved preset and its mapping onto a provider. The tables are in
// src/shared/data/ and can be edited through `AppSettings.presetOverrides`.

import type { LocalizedText, StoredText } from '../common'
import type { ChainOpSpec, GenerateOp, GenerationParams, Model3dProviderId, PoseHint, Topology } from './provider'
import type { ViewSlot } from './image'

// ids

export type AssetTypeId =
  | 'character_humanoid'
  | 'creature_quadruped'
  | 'prop_small'
  | 'prop_medium'
  | 'prop_large'
  | 'weapon'
  | 'vehicle'
  | 'building'
  | 'furniture'
  | 'env_modular'
  | 'foliage'
  | 'clothing_accessory'
  | 'food'
  | 'vfx_mesh'

/** `showcase` = no runtime budget, for demos and renders. */
export type PlatformId = 'mobile_low' | 'mobile_mid' | 'mobile_high' | 'pc_console' | 'vr_standalone' | 'vr_pc' | 'webgl' | 'showcase'

export type StyleId = 'realistic' | 'stylized' | 'lowpoly_flat' | 'anime_toon' | 'voxel'

export const ASSET_TYPE_IDS = [
  'character_humanoid',
  'creature_quadruped',
  'prop_small',
  'prop_medium',
  'prop_large',
  'weapon',
  'vehicle',
  'building',
  'furniture',
  'env_modular',
  'foliage',
  'clothing_accessory',
  'food',
  'vfx_mesh'
] as const satisfies readonly AssetTypeId[]

export const PLATFORM_IDS = [
  'mobile_low',
  'mobile_mid',
  'mobile_high',
  'pc_console',
  'vr_standalone',
  'vr_pc',
  'webgl',
  'showcase'
] as const satisfies readonly PlatformId[]

export const STYLE_IDS = ['realistic', 'stylized', 'lowpoly_flat', 'anime_toon', 'voxel'] as const satisfies readonly StyleId[]

// shared small unions

export type SizeClass = 'S' | 'M' | 'L'
/**
 * Origin after local post-processing, on the AABB in glTF space after yaw and scale:
 *   bottom-center = (cx, minY, cz), center = (cx, cy, cz), keep-origin = unchanged
 *   grid-corner   = (maxX, minY, minZ), the minimum corner in Unity, whose importer negates X
 *   grip          = `normalize.pivotPoint`, or `center` without one
 */
export type PivotRule = 'bottom-center' | 'center' | 'grip' | 'grid-corner' | 'keep-origin'
/** `capsule-z` lies along Z (quadrupeds), `capsule-trunk` fits a tree trunk. */
export type ColliderRule = 'none' | 'box' | 'capsule' | 'capsule-z' | 'capsule-trunk' | 'sphere' | 'convex' | 'mesh-simplified'
export type SymmetryHint = 'symmetric' | 'balanced' | 'asymmetric' | 'unknown'
export type UnityStaticFlag = 'ContributeGI' | 'OccluderStatic' | 'OccludeeStatic' | 'ReflectionProbeStatic' | 'BatchingStatic'
export type ScaleAxis = 'height' | 'longest'
export type ScaleSource = 'user' | 'provider_auto' | 'llm' | 'type_default'
/** `mask@half` = packed mask at half the base-colour size, `emissive?` = only if present. */
export type PlatformMap = 'baseColor' | 'normal' | 'mask' | 'mask@half' | 'emissive?'

// table rows

export interface AssetProfile extends StoredText {
  id: AssetTypeId
  sizeClass: SizeClass
  input: {
    views: Array<'front' | 'left' | 'back' | 'right'>
    minViews: number
    pose: 'a-pose' | 'neutral-stand' | null
    background: 'transparent'
    framing:
      | 'full-body'
      | 'three-quarter'
      | 'side-profile'
      | 'elevated-three-quarter'
      | 'orthographic-front'
      | 'full-object-side'
      | 'front'
      | 'three-quarter-above'
      | 'any'
  }
  rig: { apply: true; kind: 'humanoid' | 'generic'; unityAnimationType: 'Human' | 'Generic' } | { apply: false }
  topology: 'quad-preferred' | 'triangle'
  parts: 'recommended' | 'optional' | 'no' | 'required-for-wheels' | 'generate-with-body'
  symmetry: SymmetryHint
  pivot: PivotRule
  collider: ColliderRule
  staticFlags: UnityStaticFlag[]
  /** Most LOD levels beyond LOD0. */
  lod: number
  /** Metres. `snapToGrid` on modular pieces. */
  scale: { axis: ScaleAxis; default: number; min: number; max: number; snapToGrid?: number }
}

export interface PlatformProfile extends StoredText {
  id: PlatformId
  frame: { tris: string; drawCalls: string }
  /** The same figures in 万 ("10 万–20 万"), read through `platformFrameText`. */
  frameZh?: { tris: string; drawCalls: string }
  texPx: Record<SizeClass, number>
  texelDensityPxPerM: number
  maps: PlatformMap[]
  pbr: boolean
  normalMap: boolean
  materialsMax: number
  bonesMax: number
  influencesMax: number
  /** Unity screenRelativeTransitionHeight, descending: entry i hands LOD i over to i+1, the last one culls. */
  lodScreenHeights: number[]
  /** 65535 on mobile, standalone VR and WebGL; null = unlimited. */
  maxVertsPerMesh: number | null
  meshCompression: 'Off' | 'Low' | 'Medium' | 'High'
  /** `detailed` = sculpt-grade geometry (Tripo "Ultra", costs extra credits) and no native low-poly route. */
  geometry?: 'standard' | 'detailed'
  /** false = no quads, also for rigged types. */
  allowQuads?: boolean
}

export interface StyleProfile extends StoredText {
  id: StyleId
  triMul: number
  texMul: number
  pbr: boolean
  /** `pc-only` = on the platforms in NORMAL_MAP_PC_PLATFORMS */
  normalMap: boolean | 'pc-only'
  delight: boolean
  shading: 'smooth' | 'flat'
  filter?: 'point'
  promptEn: string
  promptZh: string
  negativeEn?: string
}

export type TriMatrix = Record<AssetTypeId, Record<PlatformId, readonly [min: number, target: number, max: number]>>

export interface ScaleTableRow {
  default: { h?: number; longest?: number }
  subtypes?: Record<string, number>
  rules?: Record<string, number>
  grid?: number
}

export type ScaleTable = Record<AssetTypeId, ScaleTableRow>

export interface PresetTables {
  assetTypes: AssetProfile[]
  platforms: PlatformProfile[]
  styles: StyleProfile[]
  triMatrix: TriMatrix
  scale: ScaleTable
}

/** An entry replaces the built-in row or matrix cell whole. Ids cannot be added or removed. */
export interface PresetTableOverrides {
  assetTypes: Partial<Record<AssetTypeId, AssetProfile>>
  platforms: Partial<Record<PlatformId, PlatformProfile>>
  styles: Partial<Record<StyleId, StyleProfile>>
  triMatrix: Partial<Record<AssetTypeId, Partial<Record<PlatformId, readonly [min: number, target: number, max: number]>>>>
  scale: Partial<Record<AssetTypeId, ScaleTableRow>>
}

export const NO_PRESET_TABLE_OVERRIDES: PresetTableOverrides = { assetTypes: {}, platforms: {}, styles: {}, triMatrix: {}, scale: {} }

// selection

export interface PresetOverrides {
  tris: number | null
  /** power of two */
  texturePx: number | null
  sizeMeters: number | null
  sizeSubtype: string | null
  sizeSource: ScaleSource | null
  quad: boolean | null
  rig: boolean | null
  parts: boolean | null
}

export interface PresetSelection {
  assetType: AssetTypeId
  platform: PlatformId
  style: StyleId
  overrides: PresetOverrides
}

export function samePreset(a: PresetSelection, b: PresetSelection): boolean {
  return a.assetType === b.assetType && a.platform === b.platform && a.style === b.style
}

export function sameSelection(a: PresetSelection, b: PresetSelection): boolean {
  return samePreset(a, b) && (Object.keys(a.overrides) as Array<keyof PresetOverrides>).every((key) => a.overrides[key] === b.overrides[key])
}

export const NO_PRESET_OVERRIDES: PresetOverrides = {
  tris: null,
  texturePx: null,
  sizeMeters: null,
  sizeSubtype: null,
  sizeSource: null,
  quad: null,
  rig: null,
  parts: null
}

// Unity import hints

export interface UnityImportHints {
  meshCompression: 'Off' | 'Low' | 'Medium' | 'High'
  animationType: 'None' | 'Generic' | 'Human'
  generateLightmapUVs: boolean
  importBlendShapes: boolean
  textureMaxSize: number
  collider: ColliderRule
  staticFlags: UnityStaticFlag[]
  lodScreenHeights: number[]
}

// resolver output

const FACE_SMOOTHING_TYPES: readonly AssetTypeId[] = ['character_humanoid', 'creature_quadruped']

export function faceSmoothingFor(resolved: Pick<ResolvedPreset, 'assetType' | 'style'> | null | undefined): 'auto' | 'off' {
  return resolved != null && resolved.style === 'anime_toon' && FACE_SMOOTHING_TYPES.includes(resolved.assetType) ? 'auto' : 'off'
}

export interface ResolvedPreset {
  assetType: AssetTypeId
  platform: PlatformId
  style: StyleId
  /** `target` goes to the provider, above `max` the local step decimates. */
  tris: { min: number; target: number; max: number }
  topology: Topology
  geometry: 'standard' | 'detailed'
  texture: {
    /** Pixels, power of two. */
    px: number
    pbr: boolean
    normalMap: boolean
    maps: PlatformMap[]
    delight: boolean
  }
  materialsMax: number
  rig: {
    apply: boolean
    kind: 'humanoid' | 'generic' | null
    pose: PoseHint | null
    bonesMax: number
    influencesMax: number
  }
  parts: boolean
  symmetry: SymmetryHint
  shading: 'smooth' | 'flat'
  lod: {
    /** Levels beyond LOD0; 0 = no chain, always so for rigged assets. */
    levels: number
    ratio: number
    /** `levels + 1` descending values: the platform's first `levels` entries, then its cull height. */
    screenHeights: number[]
  }
  local: {
    weld: boolean
    removeIslandsBelowAreaPct: number
    simplifyError: number
    pivot: PivotRule
    collider: ColliderRule
    colliderMaxTris: number
    flattenBottom: boolean
    maxVertsPerMesh: number | null
  }
  /** Metres along `axis`; `min` / `max` = plausible range of the type. */
  scale: { axis: ScaleAxis; meters: number; min: number; max: number; source: ScaleSource; snapToGrid: number | null }
  naming: {
    categoryFolder: string
  }
  unity: UnityImportHints
}

// per-provider mapping

export interface MappingNote {
  code: string
  severity: 'warn' | 'info'
  message: LocalizedText
}

export interface ProviderPresetMapping {
  provider: Model3dProviderId
  op: GenerateOp
  supported: boolean
  params: GenerationParams
  chain: ChainOpSpec[]
  notes: MappingNote[]
}

export type PresetInputMode = { mode: 'text' } | { mode: 'image' } | { mode: 'multiview'; views: ViewSlot[] }
