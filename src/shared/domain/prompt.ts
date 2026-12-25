// Prompt director: brief (+ images) -> concept-image prompt, 3D prompt, parameter suggestions, image review.

import type { AppError, ImageId, LocalizedText } from '../common'
import type { ConceptTemplateId, ImageAspectRatio } from './image'
import type { AssetTypeId, PlatformId, StyleId } from './preset'
import type { GenerateOp, LlmProviderId, Model3dProviderId, PoseHint, TextureQuality, Topology } from './provider'

// request

export interface DirectorRequest {
  requestId: string
  /** May be empty when images are attached. */
  brief: string
  platform: PlatformId
  /** null = the director picks */
  style: StyleId | null
  assetType: AssetTypeId | null
  provider: Model3dProviderId | null
  /** At most 4. */
  imageIds: ImageId[]
  /** `auto` = LLM when configured and reachable, else the offline templates. */
  mode: 'auto' | 'llm' | 'offline'
}

// result

export type ConceptView = 'front' | 'front_three_quarter' | 'side_profile' | 'top_three_quarter'

export type ConceptPose = PoseHint | 'neutral_stance' | 'not_applicable'

export type DirectorWarningCode =
  | 'multiple_objects'
  | 'transparent_material'
  | 'thin_structures'
  | 'vfx_removed'
  | 'ip_risk'
  | 'contradictory_style'
  | 'too_vague'
  | 'text_on_surface'
  | 'other'

export interface DirectorWarning {
  code: DirectorWarningCode
  message: LocalizedText
}

export type ImageFixCode =
  | 'remove_background'
  | 'crop_to_subject'
  | 'extract_single_object'
  | 'complete_cropped_parts'
  | 'relight_flat'
  | 'straighten_view'
  | 'convert_to_a_pose'
  | 'convert_to_t_pose'
  | 'remove_text_or_watermark'
  | 'upscale'
  | 'remove_held_items'
  | 'simplify_thin_parts'

export interface ImageReview {
  imageId: ImageId
  /** 0..100 */
  score: number
  /** `ready` = 80 and up, `fix` = fixable by editing, `regenerate` = wrong content. */
  verdict: 'ready' | 'fix' | 'regenerate'
  singleSubject: boolean
  fullyInFrame: boolean
  backgroundClean: boolean
  lightingFlat: boolean
  lowPerspectiveDistortion: boolean
  poseRiggable: boolean
  hasTextOrWatermark: boolean
  hasTransparentOrReflectiveParts: boolean
  hasThinStructures: boolean
  detectedView: 'front' | 'back' | 'left' | 'right' | 'three_quarter' | 'top' | 'unknown'
  fixes: Array<{ code: ImageFixCode; reason: LocalizedText }>
  summary: LocalizedText
}

export interface DirectorResult {
  requestId: string
  source: 'llm' | 'offline'
  fallback: AppError | null
  llm: { provider: LlmProviderId; model: string } | null
  asset: {
    nameZh: string
    nameEn: string
    slug: string
    assetType: AssetTypeId
    style: StyleId
    /** Metres along the asset type's scale axis, null = no estimate. */
    sizeMeters: number | null
    sizeSubtype: string | null
  }
  /** Complete prompts, with the style clause and the 3D-ready block appended. */
  image: {
    promptEn: string
    promptZh: string
    negativeEn: string
    aspectRatio: Extract<ImageAspectRatio, '1:1' | '3:4' | '4:3' | '16:9'>
  }
  /** English, object first, style suffix included, clamped to the provider limit. */
  model3d: { promptEn: string; negativeEn: string }
  params: {
    pipeline: GenerateOp
    topology: Topology
    /** Triangle budget, with quads too. */
    targetFaces: number
    lowPoly: boolean
    texture: boolean
    pbr: boolean
    textureQuality: Extract<TextureQuality, 'standard' | 'detailed'>
    autoRig: boolean
  }
  splitSuggestions: string[]
  warnings: DirectorWarning[]
  imageReviews: ImageReview[]
}

// templates (offline building blocks)

export interface AssetPromptTemplate {
  assetType: AssetTypeId
  view: ConceptView
  pose: ConceptPose
  aspectRatio: ImageAspectRatio
  imagePromptCoreEn: string
  imagePromptCoreZh: string
  model3dPromptEn: string
  avoidEn: string[]
  avoidZh: string[]
}

export interface StylePromptTemplate {
  style: StyleId
  imageClauseEn: string
  imageClauseZh: string
  model3dSuffixEn: string
}

/** T1–T8. Slots: {SUBJECT} {STYLE} {VIEW} {POSE}. */
export interface ConceptTemplate {
  id: ConceptTemplateId
  textEn: string
  textZh: string
  appendBase: boolean
}

export interface PromptTemplateSet {
  base3dReadyEn: string
  base3dReadyZh: string
  negativeImageEn: string
  /** At most 255 characters. */
  negative3dEn: string
  assetTypes: AssetPromptTemplate[]
  styles: StylePromptTemplate[]
}
