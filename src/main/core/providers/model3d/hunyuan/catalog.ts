// Tencent Hunyuan3D on TokenHub (2026-12). Docs under cloud.tencent.com/document/product/1823: /130078 API usage,
// /131595 error codes, /130055 prices, /137181 HY-3D, /137175 Express, /137183 Texture, /137778 Retopology,
// /137779 Rigging, /137780 Motion, /137182 Format.

import type { LocalizedText } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import type {
  CloudOp,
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
import { HUNYUAN_ANIMATION_PRESETS } from './motions'

export const HUNYUAN_ID = 'hunyuan' as const

// regions

export type HunyuanRegionId = 'cn' | 'global'

/** China-site hosts, Guangzhou and Singapore. A key works in the region it was created in. */
export const TOKENHUB_REGIONS: Record<HunyuanRegionId, { baseUrl: string; console: string; label: LocalizedText }> = {
  cn: {
    baseUrl: 'https://tokenhub.tencentmaas.com/v1',
    console: 'https://console.cloud.tencent.com/tokenhub/apikey',
    label: { zh: '广州（中国站账号，默认）', en: 'Guangzhou (China-site account, default)', ja: '広州（中国サイトのアカウント、デフォルト）' }
  },
  global: {
    baseUrl: 'https://tokenhub-intl.tencentmaas.com/v1',
    console: 'https://console.cloud.tencent.com/tokenhub/apikey',
    label: { zh: '新加坡（中国站账号）', en: 'Singapore (China-site account)', ja: 'シンガポール（中国サイトのアカウント）' }
  }
}
export function isHunyuanRegionId(value: unknown): value is HunyuanRegionId {
  return value === 'cn' || value === 'global'
}
export const TOKENHUB_CONSOLE = 'https://console.cloud.tencent.com/tokenhub'

// models and job kinds

const HY_3D_36 = 'hy-3d-3.6'
const HY_3D_31 = 'hy-3d-3.1'
const HY_3D_30 = 'hy-3d-3.0'
const HY_3D_EXPRESS = 'hy-3d-express'
export const HY_TEXTURE = 'hy-3d-texture'
export const HY_RETOPOLOGY = 'hy-3d-retopology'
export const HY_RIGGING = 'hy-3d-rigging'
export const HY_MOTION = 'hy-3d-motion'
export const HY_FORMAT = 'hy-3d-format'

/** Job kinds, one per TokenHub model; `pro` = hy-3d-3.x. */
export type HunyuanKind = 'pro' | 'express' | 'texture' | 'retopology' | 'rig' | 'motion' | 'convert'
export const HUNYUAN_KINDS = ['pro', 'express', 'texture', 'retopology', 'rig', 'motion', 'convert'] as const satisfies readonly HunyuanKind[]

export const KIND_MODEL: Record<Exclude<HunyuanKind, 'pro'>, string> = {
  express: HY_3D_EXPRESS,
  texture: HY_TEXTURE,
  retopology: HY_RETOPOLOGY,
  rig: HY_RIGGING,
  motion: HY_MOTION,
  convert: HY_FORMAT
}

/** Default concurrency: 3 for hy-3d-3.x, 1 for everything else. One pool per kind. */
export const POOLS: Record<HunyuanKind, string> = {
  pro: 'hunyuan.pro',
  express: 'hunyuan.express',
  texture: 'hunyuan.texture',
  retopology: 'hunyuan.retopology',
  rig: 'hunyuan.rig',
  motion: 'hunyuan.motion',
  convert: 'hunyuan.convert'
}

// documented limits

/** hy-3d-3.x and Express: "最多支持1024个 utf-8 字符" */
const PROMPT_MAX_PRO = 1024
/** HY-3D-Motion: "限定最大字符为128" */
export const PROMPT_MAX_MOTION = 128
/** `face_count`, default 500 000; ignored in LowPoly */
export const FACES_PRO: IntRange = { min: 3000, max: 1_500_000 }
/** Hy3D 3.6 `face_count`, a suggested value, default 2 000 000 */
const FACES_36: IntRange = { min: 1000, max: 2_000_000 }
/** `image_base64`: "大小≤6m (因 base64编码后会大30%左右)", at most 8 MB of text; the other views share one such budget */
export const INLINE_IMAGE_MAX_BYTES = 6 * 1024 * 1024
export const BASE64_MAX_BYTES = 8 * 1024 * 1024
/** TokenHub answers 413001 above an undocumented size; its predecessor documented 10 MB. */
export const REQUEST_MAX_BYTES = 9.5 * 1024 * 1024
/** rigging / UV / conversion: "文件大小不超过60mb" */
const SOURCE_MESH_MAX_BYTES = 60 * 1024 * 1024
/** task ids and result URLs: "任务 id（有效期24小时）" */
export const JOB_TTL_MS = 24 * 3600 * 1000
/** motion `duration` in seconds, default 5 */
export const MOTION_DURATION: IntRange = { min: 1, max: 12 }

/** `multi_view_images`; the front view is the main image. 3.1 adds four more. */
export const VIEWS_BASE: ViewSlot[] = ['left', 'right', 'back']
export const VIEWS_3_1: ViewSlot[] = ['top', 'bottom', 'left_front', 'right_front']

/** `result_format` of hy-3d-3.x: one extra format next to OBJ + GLB */
export const ALSO_FORMATS: ModelFileFormat[] = ['stl', 'usdz', 'fbx']
export const CONVERT_FORMATS: ModelFileFormat[] = ['stl', 'usdz', 'fbx', 'glb', 'obj']

// prices

/**
 * Credits per call (/130055, 2026-10). The page gives a band of 15–60 for hy-3d-3.x; the add-on steps are those of the
 * predecessor platform.
 */
export const CREDITS = {
  pro: { Normal: 20, LowPoly: 25, Geometry: 15, Sketch: 25 },
  proMultiView: 10,
  proPbr: 10,
  proFaceCount: 10,
  proResultFormat: 5,
  express: 15,
  expressPbr: 10,
  texture: 30,
  retopology: 50,
  rig: 10,
  motion: 10,
  convert: 5
} as const

/** Hy3D 3.6 (/130055, 2026-12): white model, textured (2K / 4K), textured 8K. No add-ons are listed. */
export const CREDITS_36 = {
  image: { Geometry: 25, Normal: 45, Normal8k: 60 },
  text: { Geometry: 30, Normal: 50, Normal8k: 65 }
} as const

const CNY_PER_CREDIT = 0.12

// generation models

export interface HunyuanModelFacts {
  id: string
  label: LocalizedText
  kind: 'pro' | 'express'
  /** `generate_type: LowPoly` + `polygon_type` (3.0 only: "选择 hy-3d-3.1 版本时，low_poly 参数不可用") */
  lowPoly: boolean
  faceCount: boolean
  faces: IntRange | null
  sketch: boolean
  /** `tex_res` 2k / 4k / 8k (3.6, default 4k) */
  texRes: boolean
  flatPrice: boolean
  status: 'stable' | 'preview'
  extraFormat: boolean
  views: ViewSlot[]
  ops: GenerateOp[]
  promptMax: number
}

const HUNYUAN_MODELS: readonly HunyuanModelFacts[] = [
  {
    id: HY_3D_31,
    faces: { ...FACES_PRO },
    sketch: true,
    texRes: false,
    flatPrice: false,
    status: 'stable',
    label: { zh: '混元 3D 3.1（最多 8 视图）', en: 'HY-3D 3.1 (up to 8 views)', ja: 'HY-3D 3.1（最大 8 ビュー）' },
    kind: 'pro',
    lowPoly: false,
    faceCount: true,
    extraFormat: true,
    views: [...VIEWS_BASE, ...VIEWS_3_1],
    ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d'],
    promptMax: PROMPT_MAX_PRO
  },
  {
    // Hy3D 3.6 takes extra views as URLs only (`view_image_url`). `preview` keeps the preset mapper on 3.1.
    id: HY_3D_36,
    label: { zh: '混元 3D 3.6（最多 200 万面）', en: 'HY-3D 3.6 (up to 2M faces)', ja: 'HY-3D 3.6（最大 200 万ポリゴン）' },
    kind: 'pro',
    lowPoly: false,
    faceCount: true,
    faces: { ...FACES_36 },
    sketch: false,
    texRes: true,
    flatPrice: true,
    status: 'preview',
    extraFormat: true,
    views: [],
    ops: ['text_to_3d', 'image_to_3d'],
    promptMax: PROMPT_MAX_PRO
  },
  {
    id: HY_3D_30,
    faces: { ...FACES_PRO },
    sketch: true,
    texRes: false,
    flatPrice: false,
    status: 'stable',
    label: { zh: '混元 3D 3.0（支持智能拓扑低模）', en: 'HY-3D 3.0 (with LowPoly smart topology)', ja: 'HY-3D 3.0（スマートトポロジーのローポリ対応）' },
    kind: 'pro',
    lowPoly: true,
    faceCount: true,
    extraFormat: true,
    views: [...VIEWS_BASE],
    ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d'],
    promptMax: PROMPT_MAX_PRO
  },
  {
    id: HY_3D_EXPRESS,
    faces: null,
    sketch: false,
    texRes: false,
    flatPrice: false,
    status: 'stable',
    label: { zh: '混元 3D 极速版', en: 'HY-3D Express', ja: 'HY-3D 高速版' },
    kind: 'express',
    lowPoly: false,
    faceCount: false,
    extraFormat: false,
    views: [],
    ops: ['text_to_3d', 'image_to_3d'],
    promptMax: PROMPT_MAX_PRO
  }
]

const HUNYUAN_DEFAULT_MODEL = HY_3D_31
export const HUNYUAN_LOW_POLY_MODEL = HY_3D_30

const MODEL_ALIASES: Record<string, string> = { '3.1': HY_3D_31, '3.0': HY_3D_30, rapid: HY_3D_EXPRESS, express: HY_3D_EXPRESS }

export function canonicalModel(id: string): string {
  return MODEL_ALIASES[id] ?? id
}

export function hunyuanModel(id: string): HunyuanModelFacts | undefined {
  const canonical = canonicalModel(id)
  return HUNYUAN_MODELS.find((m) => m.id === canonical)
}

function defaultsFor(model: HunyuanModelFacts): GenerationParams {
  return {
    model: model.id,
    texture: true,
    pbr: false,
    textureQuality: 'standard',
    geometryQuality: 'standard',
    // null = the server's default
    targetFaces: null,
    topology: 'triangle',
    lowPoly: false,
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

function describe(model: HunyuanModelFacts): Model3dDescriptor {
  const features: Model3dFeature[] = ['texture', 'pbr']
  // quads exist in LowPoly mode only (`polygon_type: quadrilateral`, mixed quad / tri)
  if (model.lowPoly) features.push('low_poly', 'quad')
  if (model.texRes) features.push('texture_extreme')
  return {
    id: model.id,
    label: model.label,
    family: 'high_detail',
    status: model.status,
    default: model.id === HUNYUAN_DEFAULT_MODEL,
    ops: [...model.ops],
    features,
    faces: model.faceCount && model.faces !== null ? { ...model.faces } : null,
    facesQuad: null,
    // "face_count 参数不生效" in LowPoly
    facesLowPoly: null,
    facesLowPolyQuad: null,
    facesDetailedMax: null,
    typicalSeconds: { untextured: model.kind === 'express' ? 60 : 180, textured: model.kind === 'express' ? 80 : 260 },
    extraFormats: model.extraFormat ? { formats: [...ALSO_FORMATS], max: 1 } : null,
    defaults: defaultsFor(model)
  }
}

// op capabilities

const GENERATION_OPS: CloudOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']

/** Post actions take the mesh as a public URL: the result of a Hunyuan task or an imported link. */
function meshSource(formats: ModelFileFormat[], taskOps: CloudOp[], maxBytes: number | null): SourceCaps {
  return { task: true, upload: false, url: true, formats, maxBytes, taskOps }
}

const HUNYUAN_EXTRAS: ExtraParamSpec[] = [
  {
    op: 'image_to_3d',
    key: 'sketch',
    label: { zh: '草图 / 线稿模式', en: 'Sketch mode', ja: 'スケッチ / 線画モード' },
    type: 'boolean',
    values: null,
    default: false,
    models: [HY_3D_31, HY_3D_30],
    note: { zh: '可同时提供图片和提示词。', en: 'An image and a prompt can be given together.', ja: '画像とプロンプトを同時に指定できます。' }
  },
  {
    op: 'texture',
    key: 'enable_keep_uv',
    label: { zh: '保留原有 UV', en: 'Keep the original UVs', ja: '元の UV を維持' },
    type: 'boolean',
    values: null,
    default: false,
    note: null
  },
  {
    op: 'texture',
    key: 'texture_size',
    label: { zh: '贴图分辨率', en: 'Texture size', ja: 'テクスチャ解像度' },
    type: 'number',
    values: null,
    range: { min: 720, max: 4096 },
    default: 4096,
    note: { zh: '720–4096 像素（正方形），默认 4096。', en: '720–4096 pixels (square), default 4096.', ja: '720～4096 px（正方形）、デフォルトは 4096。' }
  },
  {
    op: 'remesh',
    key: 'face_level',
    label: { zh: '减面档位', en: 'Face reduction level', ja: 'ポリゴン削減レベル' },
    type: 'enum',
    values: ['high', 'medium', 'low'],
    default: null,
    note: { zh: '留空时使用服务端默认值。', en: 'Leave empty for the server default.', ja: '空欄の場合はサーバーのデフォルト値を使います。' }
  },
  {
    op: 'rig',
    key: 'motion_type',
    label: { zh: '绑骨时附带的预设动作编号', en: 'Preset motion index applied while rigging', ja: 'リギング時に付けるプリセットモーションの番号' },
    type: 'number',
    values: null,
    range: { min: 1, max: 48 },
    default: null,
    note: { zh: '1–48，对应动作库中的预设动作。', en: '1–48, the preset motions of the library.', ja: '1～48。モーションライブラリのプリセットモーションの番号です。' }
  },
  {
    op: 'animate',
    key: 'motion_prompt',
    label: { zh: '文字描述动作', en: 'Motion from text', ja: '文章で指定するモーション' },
    type: 'string',
    values: null,
    default: null,
    note: { zh: '用一句中文或英文描述动作，最多 128 个字符，例如「A person walks forward then waves」。', en: 'One sentence in English or Chinese, at most 128 characters, e.g. “A person walks forward then waves”.', ja: 'モーションを英語または中国語の 1 文で説明します（128 文字まで）。例：「A person walks forward then waves」。' }
  },
  {
    op: 'animate',
    key: 'motion_duration',
    label: { zh: '文字动作时长（秒）', en: 'Text motion duration (s)', ja: 'テキストモーションの長さ（秒）' },
    type: 'number',
    values: null,
    range: MOTION_DURATION,
    default: 5,
    note: { zh: '1–12 秒，默认 5。', en: '1–12 seconds, default 5.', ja: '1～12 秒、デフォルトは 5。' }
  },
  {
    op: 'animate',
    key: 'enable_rewrite',
    label: { zh: '自动扩写描述', en: 'Expand the description automatically', ja: '説明文を自動で補足' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '仅对文字描述动作有效。', en: 'Text motions only.', ja: '文章で指定するモーションにのみ有効です。' }
  },
  {
    op: 'animate',
    key: 'enable_duration_est',
    label: { zh: '按描述自动匹配时长', en: 'Match the duration to the description', ja: '説明に合わせて長さを自動設定' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '开启后忽略「文字动作时长」。仅对文字描述动作有效。', en: 'Overrides “Text motion duration”. Text motions only.', ja: 'オンにすると「テキストモーションの長さ」を無視します。文章で指定するモーションにのみ有効です。' }
  }
]

/** Wire fields already covered by the normalised request; not allowed in `extra`. */
export const NORMALISED_WIRE_KEYS: Record<string, readonly string[]> = {
  text_to_3d: ['model', 'prompt', 'image_base64', 'image_url', 'multi_view_images', 'enable_pbr', 'face_count', 'generate_type', 'polygon_type', 'result_format', 'enable_geometry'],
  image_to_3d: ['model', 'prompt', 'image_base64', 'image_url', 'multi_view_images', 'enable_pbr', 'face_count', 'generate_type', 'polygon_type', 'result_format', 'enable_geometry'],
  multiview_to_3d: ['model', 'prompt', 'image_base64', 'image_url', 'multi_view_images', 'enable_pbr', 'face_count', 'generate_type', 'polygon_type', 'result_format', 'enable_geometry'],
  texture: ['model', 'file_3d', 'image', 'multi_view_images', 'enable_pbr'],
  remesh: ['model', 'file_3d', 'polygon_type'],
  rig: ['model', 'file_3d'],
  animate: ['model', 'file_3d', 'motion_type', 'prompt', 'retarget_file', 'enable_mesh', 'duration'],
  convert: ['model', 'file', 'format']
}

export const HUNYUAN_CATALOG: Model3dProviderCatalog = {
  id: HUNYUAN_ID,
  label: { zh: '腾讯混元生3D（TokenHub）', en: 'Tencent Hunyuan3D (TokenHub)', ja: 'Tencent Hunyuan3D（TokenHub）' },
  homepage: TOKENHUB_REGIONS.cn.console,
  regions: [
    { id: 'cn', label: TOKENHUB_REGIONS.cn.label, baseUrl: TOKENHUB_REGIONS.cn.baseUrl, console: TOKENHUB_REGIONS.cn.console, mainlandChina: 'direct' },
    { id: 'global', label: TOKENHUB_REGIONS.global.label, baseUrl: TOKENHUB_REGIONS.global.baseUrl, console: TOKENHUB_REGIONS.global.console }
  ],
  credentials: [
    {
      id: 'tokenhub',
      label: { zh: 'TokenHub API Key', en: 'TokenHub API key', ja: 'TokenHub API キー' },
      slots: ['hunyuan'],
      keyPrefix: 'sk-',
      ops: null,
      models: null
    }
  ],
  ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'texture', 'remesh', 'rig', 'animate', 'convert'],
  models: HUNYUAN_MODELS.map(describe),
  opCaps: {
    texture: {
      // hy-3d-texture: `file_3d` obj | glb. Chained tasks pass their GLB, an OBJ result is a ZIP.
      source: meshSource(['glb', 'obj'], [...GENERATION_OPS, 'remesh'], null),
      models: [],
      promptModes: ['image', 'multiview'],
      imageAccept: ['png', 'jpeg'],
      styleImage: false,
      promptMaxChars: 0,
      qualities: ['standard'],
      pbr: true
    },
    remesh: {
      source: meshSource(['glb', 'obj', 'fbx'], [...GENERATION_OPS, 'texture'], null),
      modes: [
        {
          mode: 'retopology',
          faces: null,
          facesQuad: null,
          facesRequired: false,
          // undocumented whether textures survive
          bakeTextures: false
        }
      ],
      quad: true
    },
    rig: {
      // hy-3d-rigging: fbx | glb up to 60 MB; humanoids in A / T pose, single biped / quadruped / bird creatures
      source: meshSource(['fbx', 'glb'], [...GENERATION_OPS, 'texture', 'remesh'], SOURCE_MESH_MAX_BYTES),
      models: [],
      rigTypes: ['biped', 'quadruped', 'avian'],
      autoDetect: true,
      skeletons: ['provider'],
      outFormats: ['fbx'],
      maxFaces: null,
      requiresTextured: false
    },
    animate: {
      // Preset clip = the rigging job again with `motion_type`; text motion = hy-3d-motion with the rig's FBX as
      // `retarget_file`. One clip per job.
      source: { task: true, upload: false, url: false, formats: [], maxBytes: null, taskOps: ['rig'] },
      presetSource: 'catalog',
      presets: [...HUNYUAN_ANIMATION_PRESETS],
      maxPerTask: 1,
      outFormats: ['fbx'],
      inPlace: false,
      textMotion: {
        promptMaxChars: PROMPT_MAX_MOTION,
        duration: { min: MOTION_DURATION.min, max: MOTION_DURATION.max, step: 1, default: 5 },
        note: {
          zh: '约 10 积分，结果为带网格和动作的 FBX。',
          en: 'About 10 credits. The result is an FBX with the mesh and the motion.',
          ja: '約 10 クレジット。結果はメッシュとモーションを含む FBX です。'
        }
      }
    },
    convert: {
      // hy-3d-format: fbx / glb up to 60 MB (OBJ only zipped, /137182)
      source: meshSource(['glb', 'fbx'], [...GENERATION_OPS, 'texture', 'remesh', 'rig', 'animate'], SOURCE_MESH_MAX_BYTES),
      formats: [...CONVERT_FORMATS],
      riggedFormats: ['fbx', 'glb'],
      options: [],
      textureSizeMax: null,
      textureFormats: [],
      quadFormats: []
    }
  },
  multiview: {
    views: ['front', ...VIEWS_BASE],
    required: ['front'],
    min: 2,
    max: 1 + VIEWS_BASE.length + VIEWS_3_1.length,
    modelViews: { [HY_3D_31]: [...VIEWS_3_1] },
    accept: ['png', 'jpeg'],
    maxTotalBytes: INLINE_IMAGE_MAX_BYTES,
    maxTotalBase64Bytes: BASE64_MAX_BYTES
  },
  prompt: { maxChars: PROMPT_MAX_PRO, negativeMaxChars: null },
  image: {
    accept: ['png', 'jpeg', 'webp'],
    prefer: 'png',
    minSide: 128,
    maxSide: 5000,
    maxBytes: INLINE_IMAGE_MAX_BYTES,
    maxBase64Bytes: BASE64_MAX_BYTES,
    size: 1024,
    foregroundRatio: 0.85
  },
  cancel: 'none',
  balance: false,
  resultUrlTtlSec: JOB_TTL_MS / 1000,
  pricing: { unit: 'credits', unitLabel: { zh: '积分', en: 'credits', ja: 'クレジット' }, money: null, moneyByRegion: { cn: { currency: 'CNY', perUnit: CNY_PER_CREDIT } } },
  pools: [
    { id: POOLS.pro, label: { zh: '混元 3D 3.0 / 3.1', en: 'HY-3D 3.0 / 3.1', ja: 'HY-3D 3.0 / 3.1' }, defaultLimit: 3 },
    { id: POOLS.express, label: { zh: '混元 3D 极速版', en: 'HY-3D Express', ja: 'HY-3D 高速版' }, defaultLimit: 1 },
    { id: POOLS.texture, label: { zh: '纹理生成', en: 'Texture generation', ja: 'テクスチャ生成' }, defaultLimit: 1 },
    { id: POOLS.retopology, label: { zh: '智能拓扑', en: 'Smart topology', ja: 'スマートトポロジー' }, defaultLimit: 1 },
    { id: POOLS.rig, label: { zh: '绑骨蒙皮', en: 'Auto-rigging', ja: 'リギングとスキン' }, defaultLimit: 1 },
    { id: POOLS.motion, label: { zh: '文字生成动作', en: 'Text to motion', ja: '文章からのモーション生成' }, defaultLimit: 1 },
    { id: POOLS.convert, label: { zh: '模型格式转换', en: 'Format conversion', ja: 'モデル形式の変換' }, defaultLimit: 1 }
  ],
  pollIntervalMs: 6000,
  taskTimeoutSec: 1800,
  extras: HUNYUAN_EXTRAS
}
