// LLM answer (snake_case, coarse vocabulary) -> DirectorResult. The user's own picks win over the model's.

import { clamp } from '@shared/common'
import type { ImageId, LocalizedText } from '@shared/common'
import type { AssetTypeId, StyleId } from '@shared/domain/preset'
import type { ConceptPose, DirectorRequest, DirectorResult, DirectorWarning, ImageReview } from '@shared/domain/prompt'
import type { LlmProviderId } from '@shared/domain/provider'
import {
  assetTypeLabels,
  clampFaces,
  limitsFor,
  matchSizeSubtype,
  model3dNegative,
  pipelineFor,
  resolveFor,
  slugFor,
  styledPrompt,
  topologyFor
} from './compose'
import type { DirectorEnv } from './compose'
import { composeConceptPrompt, conceptNegative } from './expand'
import type { COARSE_ASSET_TYPES, COARSE_STYLES, DirectorOutput } from './schema'

type CoarseType = (typeof COARSE_ASSET_TYPES)[number]
type CoarseStyle = (typeof COARSE_STYLES)[number]

/** metres: hand-sized below, set piece above 1.5 m */
const PROP_SMALL_MAX_M = 0.5
const PROP_MEDIUM_MAX_M = 1.5
/** metres, estimates outside are dropped */
const SIZE_SANITY_M = { min: 0.005, max: 500 }

const STYLE_MAP: Record<CoarseStyle, StyleId> = {
  realistic_pbr: 'realistic',
  stylized_handpainted: 'stylized',
  low_poly: 'lowpoly_flat',
  anime_cel: 'anime_toon',
  voxel: 'voxel',
  // no clay preset: nearest row
  clay: 'stylized'
}

const POSE_MAP: Record<DirectorOutput['image']['pose'], ConceptPose> = {
  a_pose: 'a-pose',
  t_pose: 't-pose',
  neutral_stance: 'neutral_stance',
  not_applicable: 'not_applicable'
}

/** The model answers in Chinese and English. */
function answered(zh: string, en: string): LocalizedText {
  return { zh: zh.trim(), en: en.trim(), ja: en.trim() }
}

function mapCoarseType(type: CoarseType, sizeMeters: number | null): AssetTypeId | null {
  switch (type) {
    case 'character':
      return 'character_humanoid'
    case 'creature':
      return 'creature_quadruped'
    case 'prop':
      if (sizeMeters === null) return 'prop_medium'
      return sizeMeters <= PROP_SMALL_MAX_M ? 'prop_small' : sizeMeters <= PROP_MEDIUM_MAX_M ? 'prop_medium' : 'prop_large'
    case 'weapon':
      return 'weapon'
    case 'vehicle':
      return 'vehicle'
    case 'building':
      return 'building'
    case 'furniture':
      return 'furniture'
    case 'environment_piece':
      return 'env_modular'
    case 'clothing':
      return 'clothing_accessory'
    case 'food':
      return 'food'
    case 'nature':
      return 'foliage'
    case 'other':
      return null
  }
}

function saneSize(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value >= SIZE_SANITY_M.min && value <= SIZE_SANITY_M.max ? value : null
}

function mapReviews(output: DirectorOutput, reviewed: readonly ImageId[]): ImageReview[] {
  const byIndex = new Map<number, ImageReview>()
  for (const review of output.image_reviews) {
    const index = Math.round(review.index)
    const imageId = reviewed[index]
    if (imageId === undefined || byIndex.has(index)) continue
    const score = Math.round(clamp(Number.isFinite(review.score) ? review.score : 0, 0, 100))
    byIndex.set(index, {
      imageId,
      score,
      // "ready" is defined as 80 or more
      verdict: review.verdict === 'ready' && score < 80 ? 'fix' : review.verdict,
      singleSubject: review.single_subject,
      fullyInFrame: review.fully_in_frame,
      backgroundClean: review.background_clean,
      lightingFlat: review.lighting_flat,
      lowPerspectiveDistortion: review.low_perspective_distortion,
      poseRiggable: review.pose_riggable,
      hasTextOrWatermark: review.has_text_or_watermark,
      hasTransparentOrReflectiveParts: review.has_transparent_or_reflective_parts,
      hasThinStructures: review.has_thin_structures,
      detectedView: review.detected_view,
      fixes: review.fixes.map((fix) => ({ code: fix.code, reason: answered(fix.reason_zh, fix.reason_en) })),
      summary: answered(review.summary_zh, review.summary_en)
    })
  }
  return [...byIndex.entries()].sort(([a], [b]) => a - b).map(([, review]) => review)
}

export interface MapArgs {
  output: DirectorOutput
  request: DirectorRequest
  env: DirectorEnv
  llm: { provider: LlmProviderId; model: string }
  reviewed: readonly ImageId[]
  extraWarnings: readonly DirectorWarning[]
}

export function mapDirectorOutput({ output, request, env, llm, reviewed, extraWarnings }: MapArgs): DirectorResult {
  const sizeEstimate = saneSize(output.asset.size_meters)
  const assetType = request.assetType ?? mapCoarseType(output.asset.type, sizeEstimate) ?? 'prop_medium'
  const style = request.style ?? STYLE_MAP[output.asset.style]
  const resolved = resolveFor(env, assetType, request.platform, style)
  const limits = limitsFor(request.provider, env)
  const labels = assetTypeLabels(env, assetType)

  const nameEn = output.asset.name_en.trim() || labels.en
  const nameZh = output.asset.name_zh.trim() || labels.zh
  const subtype = matchSizeSubtype(env, assetType, nameEn, output.asset.file_slug)

  const view = output.image.view
  const pose = POSE_MAP[output.image.pose]
  const subjectEn = output.image.prompt_en.trim()
  const subjectZh = output.image.prompt_zh.trim() || subjectEn

  const lowPoly = output.params.low_poly_mode
  const texture = output.params.texture

  const warnings: DirectorWarning[] = [
    ...output.warnings
      .map((w) => ({ code: w.code, message: answered(w.message_zh, w.message_en) }))
      .filter((w) => w.message.zh.length > 0 || w.message.en.length > 0),
    ...extraWarnings
  ]

  return {
    requestId: request.requestId,
    source: 'llm',
    fallback: null,
    llm,
    asset: {
      nameZh,
      nameEn,
      slug: slugFor([output.asset.file_slug, nameEn], labels.en),
      assetType,
      style,
      sizeMeters: sizeEstimate ?? subtype?.meters ?? null,
      sizeSubtype: subtype?.subtype ?? null
    },
    image: {
      promptEn: composeConceptPrompt('en', subjectEn, assetType, style, view, pose),
      promptZh: composeConceptPrompt('zh', subjectZh, assetType, style, view, pose),
      negativeEn: conceptNegative(assetType, output.image.negative_en),
      aspectRatio: output.image.aspect_ratio
    },
    model3d: {
      promptEn: styledPrompt(output.model3d.prompt_en, style, limits.promptMax),
      negativeEn: model3dNegative(limits, output.model3d.negative_en)
    },
    params: {
      pipeline: pipelineFor(request, output.params.pipeline),
      topology: topologyFor(request, env, resolved, output.params.topology, output.params.auto_rig),
      targetFaces: clampFaces(output.params.target_faces, resolved.tris.target, limits.faces(lowPoly)),
      lowPoly,
      texture,
      pbr: texture && output.params.pbr,
      textureQuality: output.params.texture_quality,
      autoRig: output.params.auto_rig
    },
    splitSuggestions: output.split_suggestions.map((s) => s.trim()).filter((s) => s.length > 0).slice(0, 12),
    warnings,
    imageReviews: mapReviews(output, reviewed)
  }
}
