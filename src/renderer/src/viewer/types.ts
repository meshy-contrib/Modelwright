import { pickText } from '@shared/common'
import type { LocalizedText, Locale } from '@shared/common'
import type { PartEditEvent, PartSelection } from './partEditor'

export type RenderMode = 'pbr' | 'clay' | 'matcap' | 'normal' | 'basecolor' | 'uv'

export const RENDER_MODES: readonly RenderMode[] = ['pbr', 'clay', 'matcap', 'normal', 'basecolor', 'uv']

/** Side the camera looks from: `front` = +Z (glTF front), `back` = −Z, `right` = +X, `left` = −X, `top` = +Y. */
export type ViewPreset = 'front' | 'back' | 'left' | 'right' | 'top' | 'threeQuarter'

export const VIEW_PRESETS: readonly ViewPreset[] = ['front', 'back', 'left', 'right', 'top', 'threeQuarter']

export type ModelFormat = 'glb' | 'gltf' | 'fbx' | 'obj'

export type ModelSource = string | ArrayBuffer

export type Vec3Tuple = [number, number, number]

export type BackgroundColor = string | number | null

export interface LoadProgress {
  /** 0..1 over the whole load (download 0..0.9, parse 0.9..1), null = unknown total */
  fraction: number | null
}

export interface LoadOptions {
  faceSmoothing?: boolean
  /** Detected from magic bytes, then the URL extension, when absent. */
  format?: ModelFormat
  signal?: AbortSignal
  onProgress?: (progress: LoadProgress) => void
  resourcePath?: string
  /** Rejects with code `timeout`. 0 or undefined = no limit. */
  timeoutMs?: number
}

export interface AnimationInfo {
  index: number
  name: string
  /** Seconds. */
  duration: number
  designed?: boolean
}

export interface AnimationState {
  /** −1 = no active clip */
  index: number
  name: string | null
  /** Seconds into the clip */
  time: number
  duration: number
  playing: boolean
  speed: number
}

export interface TextureStats {
  count: number
  maxSize: number
}

export interface PolygonCounts {
  triangles: number
  quads: number
  ngons: number
  polygons: number
}

export interface LodLevelInfo {
  level: number
  triangles: number
  vertices: number
}

export interface BoundsInfo {
  min: Vec3Tuple
  max: Vec3Tuple
  center: Vec3Tuple
  /** Metres */
  size: Vec3Tuple
}

export interface ModelStats {
  fileBytes: number
  triangles: number
  /** GPU vertices at LOD0, split at UV seams and hard edges. */
  vertices: number
  meshes: number
  materials: number
  textures: TextureStats
  /** World-space bounds of LOD0 in metres, without colliders. */
  bounds: BoundsInfo
  skinned: boolean
  bones: number
  animations: AnimationInfo[]
  /** Read from the FBX file, null for formats that store only triangles. */
  polygons: PolygonCounts | null
  lods: LodLevelInfo[]
  colliders: number
  failedResources: string[]
}

export interface ViewerOptions {
  background?: BackgroundColor
  environmentIntensity?: number
  /** Radians around Y */
  environmentRotation?: number
  grid?: boolean
  shadow?: boolean
  /** Default 2, which is also the maximum. */
  maxPixelRatio?: number
  /** Vertical, degrees. Default 35 */
  fov?: number
  antialias?: boolean
}

export interface ViewerEventMap {
  load: ModelStats
  contextlost: undefined
  contextrestored: undefined
  partSelect: PartSelection
  partEdit: PartEditEvent
  animation: AnimationState
  animations: AnimationInfo[]
}

export class ViewerError extends Error {
  /**
   * `aborted` signal, newer load, unload or dispose · `network` file could not be fetched · `unsupported` format
   * `parse` broken file, or a Draco / KTX2 decoder did not start · `context` WebGL context lost
   */
  readonly code: 'aborted' | 'network' | 'unsupported' | 'parse' | 'timeout' | 'disposed' | 'context'
  readonly text: LocalizedText

  constructor(code: ViewerError['code'], text: LocalizedText, options?: { cause?: unknown }) {
    super(text.zh, options)
    this.name = 'ViewerError'
    this.code = code
    this.text = text
  }
}

export function describeViewerError(error: unknown, locale: Locale): string {
  if (error instanceof ViewerError) return pickText(error.text, locale)
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (locale === 'en') return detail === '' ? 'The model could not be shown.' : `The model could not be shown: ${detail}`
  if (locale === 'ja') return detail === '' ? 'モデルを表示できません。' : `モデルを表示できません：${detail}`
  return detail === '' ? '模型无法显示。' : `模型无法显示：${detail}`
}
