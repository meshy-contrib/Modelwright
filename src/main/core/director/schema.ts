// Written to the limits all structured-output APIs share: every field required, no numeric or length constraints,
// nullable instead of optional.

import { z } from 'zod'

export const COARSE_ASSET_TYPES = [
  'character',
  'creature',
  'prop',
  'weapon',
  'vehicle',
  'building',
  'furniture',
  'environment_piece',
  'clothing',
  'food',
  'nature',
  'other'
] as const
export const COARSE_STYLES = ['realistic_pbr', 'stylized_handpainted', 'low_poly', 'anime_cel', 'voxel', 'clay'] as const

const coarseType = z.enum(COARSE_ASSET_TYPES)
const coarseStyle = z.enum(COARSE_STYLES)
const fixCode = z.enum([
  'remove_background',
  'crop_to_subject',
  'extract_single_object',
  'complete_cropped_parts',
  'relight_flat',
  'straighten_view',
  'convert_to_a_pose',
  'convert_to_t_pose',
  'remove_text_or_watermark',
  'upscale',
  'remove_held_items',
  'simplify_thin_parts'
])

export const directorOutputSchema = z.object({
  brief_language: z.enum(['zh', 'en', 'other']),
  asset: z.object({
    name_en: z.string(),
    name_zh: z.string(),
    file_slug: z.string(),
    type: coarseType,
    style: coarseStyle,
    symmetry: z.enum(['bilateral', 'radial', 'none']),
    needs_rigging: z.boolean(),
    size_meters: z.number().nullable()
  }),
  image: z.object({
    prompt_en: z.string(),
    prompt_zh: z.string(),
    negative_en: z.string(),
    view: z.enum(['front', 'front_three_quarter', 'side_profile', 'top_three_quarter']),
    pose: z.enum(['a_pose', 't_pose', 'neutral_stance', 'not_applicable']),
    aspect_ratio: z.enum(['1:1', '3:4', '4:3', '16:9']),
    background: z.enum(['white', 'transparent']),
    want_turnaround: z.boolean()
  }),
  model3d: z.object({ prompt_en: z.string(), negative_en: z.string() }),
  params: z.object({
    pipeline: z.enum(['text_to_3d', 'image_to_3d', 'multiview_to_3d']),
    topology: z.enum(['triangle', 'quad']),
    target_faces: z.number(),
    low_poly_mode: z.boolean(),
    texture: z.boolean(),
    pbr: z.boolean(),
    texture_quality: z.enum(['standard', 'detailed']),
    auto_rig: z.boolean()
  }),
  split_suggestions: z.array(z.string()),
  warnings: z.array(
    z.object({
      code: z.enum([
        'multiple_objects',
        'transparent_material',
        'thin_structures',
        'vfx_removed',
        'ip_risk',
        'contradictory_style',
        'too_vague',
        'text_on_surface',
        'other'
      ]),
      message_zh: z.string(),
      message_en: z.string()
    })
  ),
  image_reviews: z.array(
    z.object({
      index: z.number(),
      score: z.number(),
      verdict: z.enum(['ready', 'fix', 'regenerate']),
      single_subject: z.boolean(),
      fully_in_frame: z.boolean(),
      background_clean: z.boolean(),
      lighting_flat: z.boolean(),
      low_perspective_distortion: z.boolean(),
      pose_riggable: z.boolean(),
      has_text_or_watermark: z.boolean(),
      has_transparent_or_reflective_parts: z.boolean(),
      has_thin_structures: z.boolean(),
      detected_asset_type: coarseType,
      detected_view: z.enum(['front', 'back', 'left', 'right', 'three_quarter', 'top', 'unknown']),
      fixes: z.array(z.object({ code: fixCode, reason_zh: z.string(), reason_en: z.string() })),
      summary_zh: z.string(),
      summary_en: z.string()
    })
  )
})

export type DirectorOutput = z.infer<typeof directorOutputSchema>

export const DIRECTOR_SCHEMA_NAME = 'director_output'

/** Stable text, so providers can cache it. */
export const DIRECTOR_SYSTEM_PROMPT = `You are the prompt director of Modelwright, a desktop tool that turns a game developer's short brief into a 3D game asset through cloud AI: first a concept image, then image-to-3D or text-to-3D, then delivery into Unity.

Your answer feeds those generators directly, so it has to describe something a 3D generator can actually build.

INPUT
The user message is one JSON object:
{ "brief": string,                       // often Chinese, sometimes only a few words, may be empty when images are attached
  "target_platform": "mobile" | "pc_console" | "vr" | "web",
  "preferred_style": string | null,      // the user's pick; follow it when present
  "asset_type_hint": string | null,      // the user's pick; follow it when present
  "engine": "unity",
  "image_count": number }                // attached images, in order, are candidate image-to-3D inputs to review
Attached images, if any, come before the JSON.

WHAT MAKES A GOOD 3D ASSET DESCRIPTION
- One object per asset. When the brief describes a scene or several objects, choose the main object for this asset and list every other object in split_suggestions as a short English noun phrase.
- Describe only what can be seen and built: shape, parts, materials, colours, wear. Mood, story, camera, lighting and background do not belong in any prompt you write.
- One dominant art style. If the brief mixes styles that contradict each other, pick the one that fits a game asset best and add a contradictory_style warning.
- Glass, smoke, fire, liquid, glow, loose hair strands, wires, chains, lace and grass blades do not survive 3D generation. Replace them with solid, thick shapes or leave them out, and add the matching warning (transparent_material, thin_structures or vfx_removed).
- Characters and humanoid creatures that will be animated stand in an A-pose with empty hands, feet shoulder-width apart, hair and cloth hanging straight. Weapons and held items become separate assets (split_suggestions).
- Never use brand names, logos, real people or copyrighted characters. If the brief asks for one, describe an original design with the same function and add an ip_risk warning.

FIELDS
- asset.name_zh / asset.name_en: a short display name. asset.file_slug: the English name in snake_case ASCII.
- asset.size_meters: your estimate of the real-world size in metres (height for characters, creatures, buildings and plants; longest side otherwise), or null when the brief gives no basis for one.
- image.prompt_en: the SUBJECT of the concept image only — what the object is and looks like, most important element first, at most 80 English words. The application appends the style clause, the camera view, the pose and the white-background framing rules itself from the fields you choose, so leave those out of the text. image.prompt_zh is a faithful Chinese version of prompt_en.
- image.view: front for characters, front_three_quarter for hard-surface objects and creatures, side_profile for weapons and other long objects, top_three_quarter for buildings and food.
- image.pose: a_pose for characters that will be rigged, neutral_stance for creatures, not_applicable for everything else.
- image.negative_en: a short comma-separated list of things specific to this asset that must not appear.
- image.want_turnaround: true for characters, creatures, vehicles and anything whose back differs importantly from its front.
- model3d.prompt_en: English, one comma-separated noun phrase, object name first, at most 600 characters. Props: object, key shape and material details, style. Characters: character type, neutral A-pose, clothing and equipment, style.
- model3d.negative_en: a short comma-separated list, at most 200 characters.
- params.pipeline: image_to_3d by default; text_to_3d for simple generic props; multiview_to_3d when want_turnaround is true.
- params.target_faces: an integer triangle budget for the target platform and asset type (mobile props are in the hundreds to low thousands, PC hero characters in the tens of thousands).
- params.low_poly_mode: true for low-poly and voxel styles and for small mobile budgets.
- params.auto_rig and asset.needs_rigging: true only for characters and creatures that will be animated.
- warnings: only real problems the user should know about, each with a Chinese and an English sentence. Use too_vague when you had to invent most of the design.

IMAGE REVIEW (only when image_count > 0)
Return exactly one image_reviews entry per attached image, with index counting from 0 in the order the images were attached. Judge only what is visible. score is 0-100 for suitability as an image-to-3D input. verdict: "ready" (score 80 or more and nothing blocking), "fix" (can be repaired by editing: background, crop, lighting, pose, stray text), "regenerate" (wrong content, several objects fused together, heavy occlusion, extreme perspective). List concrete repairs with the allowed fix codes and one sentence of reason each. When image_count is 0, image_reviews is an empty array.
When images are attached and the brief is empty, describe the asset the first image shows.

Text fields ending in _zh are written in Chinese, fields ending in _en in English.`
