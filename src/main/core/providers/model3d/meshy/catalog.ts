// Meshy models, limits and prices (docs.meshy.ai: openapi.json, /api/pricing, /api/changelog; 2026-12).
// `meshy-5`, `meshy-t1` and `model_type: "lowpoly"` are retired.

import type { LocalizedText } from '@shared/common'
import type {
  ExtraParamSpec,
  GenerateOp,
  GenerationParams,
  IntRange,
  Model3dDescriptor,
  Model3dFeature,
  Model3dProviderCatalog,
  ModelFileFormat,
  SourceCaps
} from '@shared/domain/provider'

export const MESHY_ID = 'meshy' as const
export const MESHY_BASE_URL = 'https://api.meshy.ai/openapi'
/** One queue per account: Pro 10, Studio 20, Premium 30, Ultra 100 tasks. */
export const MESHY_POOL = 'meshy.queue'

/** `prompt`, `texture_prompt` and `text_style_prompt` */
export const MESHY_PROMPT_MAX = 800
/** `target_polycount` of /v1/remesh, and of standard models with `should_remesh: true` */
export const FACES_REMESH: IntRange = { min: 100, max: 300_000 }
/** `target_polycount` of meshy-t2, default 4 000 */
export const FACES_SMART: IntRange = { min: 100, max: 15_000 }
/** `target_polycount` of meshy-t2.5, default 15 000 */
const FACES_SMART_T25: IntRange = { min: 100, max: 30_000 }
/** Below Meshy's own limit of 380,000 triangles (docs.meshy.ai/en/api/rigging, 2026-11). */
const RIG_MAX_FACES = 320_000
/** `action_ids`: 1–10 unique ids, each 0..32767 */
export const ANIMATIONS_MAX = 10
export const ACTION_ID_MAX = 32_767
/** 25 MB are 33 MB of base64. Meshy's limit for a data URI is 100 MB. */
export const INLINE_MODEL_MAX_BYTES = 25 * 1024 * 1024
export const INLINE_IMAGE_MAX_BYTES = 20 * 1024 * 1024

export const ALSO_FORMATS: ModelFileFormat[] = ['obj', 'fbx', 'stl', 'usdz', '3mf']
export const CONVERT_FORMATS: ModelFileFormat[] = ['glb', 'fbx', 'obj', 'usdz', 'stl', '3mf', 'blend']
/** can store quads; glTF, STL and 3MF are triangle-only */
export const QUAD_FORMATS: ModelFileFormat[] = ['fbx', 'obj', 'usdz', 'blend']
const UPLOAD_MODEL_FORMATS: ModelFileFormat[] = ['glb', 'gltf', 'obj', 'fbx', 'stl']

export interface MeshyModelFacts {
  id: string
  label: LocalizedText
  /** `model_type: "smart-topology"` (meshy-t2, meshy-t2.5): triangles only, no multi-image */
  smartTopology: boolean
  smartFaces: IntRange | null
  /** `geometry_resolution` 2k / 4k (meshy-7.5, meshy-7.1) */
  ultraGeometry: boolean
  /** `texture_resolution` 4k / 8k (not on meshy-6-lite) */
  hiResTexture: boolean
  /** `remove_lighting` ("Only supported when ai_model is meshy-6") */
  removeLighting: boolean
  imageEnhancement: boolean
  ops: GenerateOp[]
  meshCredits: number
  /** credits of an image task with 2K or 4K textures, then with 8K (null = not available) */
  textured2k4kCredits: number
  textured8kCredits: number | null
}

const ALL_GENERATE_OPS: GenerateOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']

const MESHY_MODELS: readonly MeshyModelFacts[] = [
  {
    // same parameters and price as 7.1, often 2–3× the faces
    id: 'meshy-7.5',
    label: { zh: 'Meshy 7.5（面数较多）', en: 'Meshy 7.5 (denser meshes)', ja: 'Meshy 7.5（ポリゴン数多め）' },
    smartTopology: false,
    smartFaces: null,
    ultraGeometry: true,
    hiResTexture: true,
    removeLighting: false,
    imageEnhancement: true,
    ops: ALL_GENERATE_OPS,
    meshCredits: 20,
    textured2k4kCredits: 30,
    textured8kCredits: 35
  },
  {
    id: 'meshy-7.1',
    label: { zh: 'Meshy 7.1（最高细节）', en: 'Meshy 7.1 (highest detail)', ja: 'Meshy 7.1（最高ディテール）' },
    smartTopology: false,
    smartFaces: null,
    ultraGeometry: true,
    hiResTexture: true,
    removeLighting: false,
    imageEnhancement: true,
    ops: ALL_GENERATE_OPS,
    meshCredits: 20,
    textured2k4kCredits: 30,
    textured8kCredits: 35
  },
  {
    id: 'meshy-6',
    label: { zh: 'Meshy 6', en: 'Meshy 6', ja: 'Meshy 6' },
    smartTopology: false,
    smartFaces: null,
    ultraGeometry: false,
    hiResTexture: true,
    removeLighting: true,
    imageEnhancement: true,
    ops: ALL_GENERATE_OPS,
    meshCredits: 20,
    textured2k4kCredits: 30,
    textured8kCredits: 35
  },
  {
    id: 'meshy-6-lite',
    label: { zh: 'Meshy 6 Lite（省积分）', en: 'Meshy 6 Lite (economy)', ja: 'Meshy 6 Lite（クレジット節約）' },
    smartTopology: false,
    smartFaces: null,
    ultraGeometry: false,
    hiResTexture: false,
    removeLighting: false,
    imageEnhancement: false,
    ops: ALL_GENERATE_OPS,
    meshCredits: 5,
    textured2k4kCredits: 15,
    textured8kCredits: null
  },
  {
    id: 'meshy-t2.5',
    label: { zh: 'Meshy T2.5 智能拓扑（原生低模，最多 3 万面）', en: 'Meshy T2.5 Smart Topology (native low-poly, up to 30k faces)', ja: 'Meshy T2.5 スマートトポロジー（ネイティブローポリ、最大 3 万ポリゴン）' },
    smartTopology: true,
    smartFaces: { ...FACES_SMART_T25 },
    ultraGeometry: false,
    hiResTexture: true,
    removeLighting: false,
    imageEnhancement: false,
    ops: ['text_to_3d', 'image_to_3d'],
    meshCredits: 5,
    textured2k4kCredits: 15,
    textured8kCredits: 20
  },
  {
    id: 'meshy-t2',
    label: { zh: 'Meshy T2 智能拓扑（原生低模，最多 1.5 万面）', en: 'Meshy T2 Smart Topology (native low-poly, up to 15k faces)', ja: 'Meshy T2 スマートトポロジー（ネイティブローポリ、最大 1.5 万ポリゴン）' },
    smartTopology: true,
    smartFaces: { ...FACES_SMART },
    ultraGeometry: false,
    hiResTexture: true,
    removeLighting: false,
    imageEnhancement: false,
    ops: ['text_to_3d', 'image_to_3d'],
    meshCredits: 5,
    textured2k4kCredits: 15,
    textured8kCredits: 20
  }
]

const MESHY_DEFAULT_MODEL = 'meshy-7.1'
export const MESHY_SMART_MODEL = 'meshy-t2.5'

export function meshyModel(id: string): MeshyModelFacts | undefined {
  return MESHY_MODELS.find((m) => m.id === id)
}

/** `ai_model` of /v1/retexture, where `latest` means Meshy 7 */
export const RETEXTURE_MODELS = ['meshy-7', 'meshy-6', 'meshy-6-lite'] as const
/** multi-view retexturing "Requires an explicit ai_model: meshy-7" */
export const RETEXTURE_MULTIVIEW_MODEL = 'meshy-7'

// credit table (docs.meshy.ai/api/pricing)

export const CREDITS = {
  ultraGeometry: 5,
  texture2k4k: 10,
  texture8k: 15,
  remesh: 5,
  convert: 1,
  rig: 5,
  animation: 3,
  /** text to motion, `prime` mode (FBX clip) */
  textMotionPrime: 10,
  motionApply: 3
} as const

/** Text to motion: up to 400 characters, 2–10 s in 0.5 s steps. */
export const TEXT_MOTION_PROMPT_MAX = 400
export const TEXT_MOTION_DURATION = { min: 2, max: 10, step: 0.5, default: 4 } as const

// descriptors

function defaultsFor(model: MeshyModelFacts): GenerationParams {
  return {
    model: model.id,
    texture: true,
    pbr: true,
    textureQuality: 'standard',
    geometryQuality: 'standard',
    targetFaces: null,
    topology: 'triangle',
    lowPoly: model.smartTopology,
    parts: false,
    pose: null,
    autoSize: false,
    delight: null,
    enhanceInput: null,
    seed: null,
    textureSeed: null,
    alsoFormats: [],
    extra: {}
  }
}

function featuresOf(model: MeshyModelFacts): Model3dFeature[] {
  // `seed` exists for text-to-3D only
  const features: Model3dFeature[] = ['texture', 'pbr', 'auto_size', 'pose']
  if (model.smartTopology) features.push('low_poly')
  else features.push('quad')
  if (model.ultraGeometry) features.push('geometry_detailed')
  if (model.hiResTexture) features.push('texture_detailed')
  if (model.textured8kCredits !== null) features.push('texture_extreme')
  if (model.removeLighting) features.push('delight')
  if (model.imageEnhancement) features.push('enhance_input')
  return features
}

function describe(model: MeshyModelFacts): Model3dDescriptor {
  return {
    id: model.id,
    label: model.label,
    family: model.smartTopology ? 'low_poly' : 'high_detail',
    status: 'stable',
    default: model.id === MESHY_DEFAULT_MODEL,
    ops: [...model.ops],
    features: featuresOf(model),
    faces: model.smartFaces !== null ? { ...model.smartFaces } : { ...FACES_REMESH },
    facesQuad: null,
    facesLowPoly: model.smartFaces !== null ? { ...model.smartFaces } : null,
    facesLowPolyQuad: null,
    facesDetailedMax: null,
    typicalSeconds: { untextured: null, textured: null },
    extraFormats: { formats: [...ALSO_FORMATS], max: ALSO_FORMATS.length },
    defaults: defaultsFor(model)
  }
}

const GENERATION_SOURCE_OPS = ['text_to_3d', 'image_to_3d', 'multiview_to_3d'] as const

function meshSource(taskOps: SourceCaps['taskOps'], formats: ModelFileFormat[]): SourceCaps {
  return { task: true, upload: true, url: true, formats, maxBytes: INLINE_MODEL_MAX_BYTES, taskOps }
}

const DECIMATION_MODE: IntRange = { min: 1, max: 4 }

function extrasForGeneration(op: GenerateOp): ExtraParamSpec[] {
  const specs: ExtraParamSpec[] = [
    {
      op,
      key: 'geometry_resolution',
      label: { zh: 'Ultra 几何精度', en: 'Ultra geometry', ja: 'Ultra ジオメトリ精度' },
      type: 'enum',
      values: op === 'multiview_to_3d' ? ['standard', '2k'] : ['standard', '2k', '4k'],
      default: 'standard',
      note: {
        zh: '优先于「几何精度」。2k / 4k 需 meshy-7.5 或 7.1 及账号权限，加 5 积分。',
        en: 'Overrides “Geometry”. 2k / 4k need meshy-7.5 or 7.1 and account access, and cost 5 extra credits.',
        ja: '「ジオメトリ精度」より優先されます。2k / 4k には meshy-7.5 か 7.1 とアカウントの権限が必要で、5 クレジット加算されます。'
      }
    },
    {
      op,
      key: 'decimation_mode',
      label: { zh: '自适应减面档位', en: 'Adaptive decimation level', ja: '適応型ポリゴン削減レベル' },
      type: 'number',
      values: null,
      range: DECIMATION_MODE,
      default: null,
      note: {
        zh: '1（超高）到 4（低），优先于「目标面数」。仅在开启重拓扑时生效。',
        en: '1 (ultra) to 4 (low). Overrides “Face target”. Only applies when remeshing is on.',
        ja: '1（超高）～ 4（低）。「目標ポリゴン数」より優先され、リトポロジーがオンのときのみ有効です。'
      }
    },
    {
      op,
      key: 'origin_at',
      label: { zh: '原点位置', en: 'Origin position', ja: '原点の位置' },
      type: 'enum',
      values: ['bottom', 'center'],
      default: 'bottom',
      note: { zh: '仅在「估算真实尺寸」开启时生效。', en: 'Only applies when “Estimate real size” is on.', ja: '「実寸サイズを推定」がオンのときのみ有効です。' }
    },
    {
      op,
      key: 'moderation',
      label: { zh: '内容审核', en: 'Content moderation', ja: 'コンテンツ審査' },
      type: 'boolean',
      values: null,
      default: false,
      note: { zh: '先审核输入内容，通过后才执行任务。', en: 'Checks the input first and runs the task only if it passes.', ja: '入力内容を先に審査し、通過した場合のみタスクを実行します。' }
    }
  ]
  if (op !== 'text_to_3d') {
    specs.push({
      op,
      key: 'save_pre_remeshed_model',
      label: { zh: '保留重拓扑前的原始模型', en: 'Keep the pre-remesh model', ja: 'リトポロジー前の元モデルを保持' },
      type: 'boolean',
      values: null,
      default: false,
      note: { zh: '需同时设置目标面数，将额外输出一个高模 GLB。', en: 'Needs a face target. Also outputs the high-poly GLB.', ja: '目標ポリゴン数の設定が必要です。ハイポリの GLB も追加で出力します。' }
    })
  }
  return specs
}

const MESHY_EXTRAS: ExtraParamSpec[] = [
  ...extrasForGeneration('text_to_3d'),
  ...extrasForGeneration('image_to_3d'),
  ...extrasForGeneration('multiview_to_3d'),
  {
    op: 'texture',
    key: 'enable_original_uv',
    label: { zh: '保留原有 UV', en: 'Keep the original UVs', ja: '元の UV を維持' },
    type: 'boolean',
    values: null,
    default: false,
    note: {
      zh: '仅适用于已有 UV 的模型。',
      en: 'Only for models that already have UVs.',
      ja: 'UV 付きのモデルにのみ使えます。'
    }
  },
  {
    op: 'remesh',
    key: 'decimation_mode',
    label: { zh: '自适应减面档位', en: 'Adaptive decimation level', ja: '適応型ポリゴン削減レベル' },
    type: 'number',
    values: null,
    range: DECIMATION_MODE,
    default: null,
    note: { zh: '1（超高）到 4（低），优先于「目标面数」。', en: '1 (ultra) to 4 (low). Overrides “Face target”.', ja: '1（超高）～ 4（低）。「目標ポリゴン数」より優先されます。' }
  }
]

/** Wire fields already covered by the normalised request; not allowed in `extra`. */
export const NORMALISED_WIRE_KEYS: Record<string, readonly string[]> = {
  text_to_3d: [
    'mode', 'prompt', 'negative_prompt', 'preview_task_id', 'ai_model', 'model_type', 'topology', 'target_polycount',
    'should_remesh', 'should_texture', 'enable_pbr', 'texture_resolution', 'hd_texture', 'ultra_mode', 'pose_mode',
    'is_a_t_pose', 'seed', 'remove_lighting', 'auto_size', 'target_formats'
  ],
  image_to_3d: [
    'image_url', 'input_task_id', 'ai_model', 'model_type', 'topology', 'target_polycount', 'should_remesh',
    'should_texture', 'enable_pbr', 'texture_resolution', 'hd_texture', 'ultra_mode', 'pose_mode', 'is_a_t_pose',
    'image_enhancement', 'remove_lighting', 'auto_size', 'target_formats'
  ],
  multiview_to_3d: [
    'image_urls', 'input_task_id', 'ai_model', 'topology', 'target_polycount', 'should_remesh', 'should_texture',
    'enable_pbr', 'texture_resolution', 'hd_texture', 'ultra_mode', 'pose_mode', 'is_a_t_pose', 'image_enhancement',
    'remove_lighting', 'auto_size', 'target_formats'
  ],
  texture: [
    'input_task_id', 'model_url', 'text_style_prompt', 'image_style_url', 'multiview_image_urls', 'ai_model',
    'enable_pbr', 'texture_resolution', 'hd_texture'
  ],
  remesh: ['input_task_id', 'model_url', 'topology', 'target_polycount', 'target_formats', 'convert_format_only'],
  convert: ['input_task_id', 'model_url', 'target_formats', 'topology', 'target_polycount', 'convert_format_only'],
  rig: ['input_task_id', 'model_url', 'height_meters'],
  animate: ['rig_task_id', 'action_id', 'action_ids', 'motion_task_id']
}

export const MESHY_CATALOG: Model3dProviderCatalog = {
  id: MESHY_ID,
  label: { zh: 'Meshy', en: 'Meshy', ja: 'Meshy' },
  homepage: 'https://www.meshy.ai/developers/keys',
  regions: [],
  credentials: [
    {
      id: 'api-key',
      label: { zh: 'Meshy API 密钥', en: 'Meshy API key', ja: 'Meshy API キー' },
      slots: ['meshy'],
      keyPrefix: 'msy_',
      ops: null,
      models: null
    }
  ],
  ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'texture', 'remesh', 'rig', 'animate', 'convert'],
  models: MESHY_MODELS.map(describe),
  opCaps: {
    texture: {
      // "must be one of: Text to 3D Preview, Text to 3D Refine, Image to 3D or Remesh"
      source: meshSource(['text_to_3d', 'image_to_3d', 'remesh'], [...UPLOAD_MODEL_FORMATS]),
      models: [
        {
          id: 'meshy-7',
          label: { zh: 'Meshy 7（默认）', en: 'Meshy 7 (default)', ja: 'Meshy 7（デフォルト）' },
          default: true,
          note: {
            zh: '多视图贴图需使用此模型。部分账号可能尚未开通。',
            en: 'Required for multi-view texturing. Some accounts may not have it yet.',
            ja: 'マルチビューのテクスチャ生成に必要なモデルです。アカウントによってはまだ使えません。'
          }
        },
        { id: 'meshy-6', label: { zh: 'Meshy 6', en: 'Meshy 6', ja: 'Meshy 6' }, default: false, note: null },
        {
          id: 'meshy-6-lite',
          label: { zh: 'Meshy 6 Lite', en: 'Meshy 6 Lite', ja: 'Meshy 6 Lite' },
          default: false,
          note: { zh: '仅 2K 贴图。', en: '2K textures only.', ja: '2K テクスチャのみ。' }
        }
      ],
      promptModes: ['text', 'image', 'multiview'],
      // "if both text_style_prompt and image_style_url are provided, image_style_url takes priority"
      styleImage: false,
      promptMaxChars: MESHY_PROMPT_MAX,
      qualities: ['standard', 'detailed', 'extreme'],
      pbr: true
    },
    remesh: {
      // "Text to 3D Preview, Text to 3D Refine, Image to 3D or Retexture"
      source: meshSource(['text_to_3d', 'image_to_3d', 'texture'], [...UPLOAD_MODEL_FORMATS]),
      modes: [
        {
          mode: 'decimate',
          faces: { ...FACES_REMESH },
          facesQuad: { ...FACES_REMESH },
          facesRequired: false,
          bakeTextures: true
        }
      ],
      quad: true
    },
    rig: {
      source: { ...meshSource([...GENERATION_SOURCE_OPS, 'texture', 'remesh'], ['glb']) },
      models: [],
      // The docs say "not suitable for non-humanoid assets"; openapi.json also lists `animation_type: quadruped`.
      rigTypes: ['biped'],
      autoDetect: false,
      skeletons: ['provider'],
      outFormats: ['glb', 'fbx'],
      maxFaces: RIG_MAX_FACES,
      requiresTextured: true,
      heightMeters: true
    },
    animate: {
      source: { task: true, upload: false, url: false, formats: [], maxBytes: null, taskOps: ['rig'] },
      presetSource: 'api',
      presets: [],
      maxPerTask: ANIMATIONS_MAX,
      outFormats: ['glb', 'fbx'],
      inPlace: false,
      // Two billed stages: POST /v1/text-to-motion (`prime`: FBX clip, 10 credits, kept 3 days), then
      // POST /v1/animations with `motion_task_id` (3 credits).
      textMotion: {
        promptMaxChars: TEXT_MOTION_PROMPT_MAX,
        duration: { ...TEXT_MOTION_DURATION },
        note: {
          zh: '先按文字生成动作（约 10 积分），再应用到本次绑骨（约 3 积分）。',
          en: 'Generates the motion from the text (about 10 credits), then applies it to this rig (about 3 credits).',
          ja: '文章からモーションを生成し（約 10 クレジット）、今回のリギングに適用します（約 3 クレジット）。'
        }
      }
    },
    convert: {
      // With `quad` / `targetFaces` the conversion runs on /v1/remesh, which takes fewer task kinds (rules.ts).
      source: meshSource([...GENERATION_SOURCE_OPS, 'texture', 'remesh'], [...UPLOAD_MODEL_FORMATS]),
      formats: [...CONVERT_FORMATS],
      riggedFormats: [],
      options: ['quad', 'targetFaces'],
      textureSizeMax: null,
      textureFormats: [],
      quadFormats: [...QUAD_FORMATS]
    }
  },
  multiview: {
    // unlabelled, front first: "the first image is used as the primary view"
    views: [],
    required: [],
    min: 1,
    max: 4,
    modelViews: {},
    accept: null,
    maxTotalBytes: null,
    maxTotalBase64Bytes: null
  },
  prompt: { maxChars: MESHY_PROMPT_MAX, negativeMaxChars: null },
  image: {
    // image-to-3D docs: .jpg, .jpeg, .png and .webp, at most 20 MB, at least 32 px a side
    accept: ['png', 'jpeg', 'webp'],
    prefer: 'png',
    minSide: 32,
    maxSide: null,
    maxBytes: INLINE_IMAGE_MAX_BYTES,
    maxBase64Bytes: null,
    size: 1024,
    foregroundRatio: 0.85
  },
  cancel: 'pending_only',
  balance: true,
  // 3 days for non-Enterprise accounts (`expires_at`)
  resultUrlTtlSec: 3 * 24 * 3600,
  pricing: { unit: 'credits', unitLabel: { zh: '积分', en: 'credits', ja: 'クレジット' }, money: null },
  pools: [{ id: MESHY_POOL, label: { zh: 'Meshy 任务队列', en: 'Meshy task queue', ja: 'Meshy タスクキュー' }, defaultLimit: 10 }],
  pollIntervalMs: 5000,
  taskTimeoutSec: 1800,
  extras: MESHY_EXTRAS
}
