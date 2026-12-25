import type {
  CloudOp,
  ExtraParamSpec,
  GenerateOp,
  GenerationParams,
  IntRange,
  Model3dDescriptor,
  Model3dFeature,
  Model3dOpCaps,
  Model3dProviderCatalog,
  ModelFileFormat,
  SourceCaps
} from '@shared/domain/provider'
import { TRIPO_ANIMATION_PRESETS } from './animations'
import {
  ANIMATIONS_PER_TASK,
  CONVERT_TEXTURE_SIZE_MAX,
  IMAGE_MAX_BYTES,
  MODEL_MAX_BYTES,
  MODEL_P1,
  MODEL_P2,
  MODEL_V30,
  MODEL_V31,
  MODEL_V35,
  NEGATIVE_PROMPT_MAX_CHARS,
  PROMPT_MAX_CHARS,
  RIG_V10,
  RIG_V25,
  RIG_V30,
  SEGMENT_V20,
  TEXTURE_V30,
  TEXTURE_V35,
  TRIPO_REGIONS
} from './wire'

const GENERATE_OPS: GenerateOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']

export const POOL_GEN_H = 'gen_h'
export const POOL_GEN_P = 'gen_p'
export const POOL_ANIMATION = 'animation'
export const POOL_PROCESSING = 'processing'
export const POOL_MESH = 'mesh'

const SMART_LOW_POLY_TRI: IntRange = { min: 500, max: 20_000 }
const SMART_LOW_POLY_QUAD: IntRange = { min: 500, max: 10_000 }

function defaults(model: string, overrides: Partial<GenerationParams> = {}): GenerationParams {
  return {
    model,
    texture: true,
    pbr: true,
    textureQuality: 'standard',
    geometryQuality: 'standard',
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
    extra: {},
    ...overrides
  }
}

const BASE_FEATURES: Model3dFeature[] = ['texture', 'pbr', 'seed', 'texture_seed', 'negative_prompt', 'enhance_input']
const V3_FEATURES: Model3dFeature[] = ['texture_fast', 'texture_detailed', 'texture_extreme', 'auto_size', 'delight']

const MODELS: Model3dDescriptor[] = [
  {
    id: MODEL_V31,
    label: { zh: 'H3.1 高精度', en: 'H3.1 high detail', ja: 'H3.1 高精度' },
    family: 'high_detail',
    status: 'stable',
    default: true,
    ops: GENERATE_OPS,
    features: [...BASE_FEATURES, ...V3_FEATURES, 'quad', 'low_poly', 'parts', 'geometry_detailed'],
    // H series: no documented minimum, 1.5 M at most (2 M with Ultra geometry)
    faces: { min: 1, max: 1_500_000 },
    facesQuad: { min: 1, max: 150_000 },
    facesLowPoly: SMART_LOW_POLY_TRI,
    facesLowPolyQuad: SMART_LOW_POLY_QUAD,
    facesDetailedMax: 2_000_000,
    typicalSeconds: { untextured: 40, textured: 120 },
    extraFormats: null,
    defaults: defaults(MODEL_V31)
  },
  {
    // H3.5 (developers.tripo3d.com/zh/docs/h35-model, 2026-12): public preview without `quad` and `smart_low_poly`.
    // At most 2 M triangles, 5 M with Ultra geometry; Tripo recommends at least 20,000.
    id: MODEL_V35,
    label: { zh: 'H3.5 高精度（预览版）', en: 'H3.5 high detail (preview)', ja: 'H3.5 高精度（プレビュー版）' },
    family: 'high_detail',
    status: 'preview',
    default: false,
    ops: GENERATE_OPS,
    features: [...BASE_FEATURES, ...V3_FEATURES, 'parts', 'geometry_detailed'],
    faces: { min: 20_000, max: 2_000_000 },
    facesQuad: null,
    facesLowPoly: null,
    facesLowPolyQuad: null,
    facesDetailedMax: 5_000_000,
    typicalSeconds: { untextured: 40, textured: 120 },
    extraFormats: null,
    defaults: defaults(MODEL_V35)
  },
  {
    id: MODEL_V30,
    label: { zh: 'H3.0 高精度', en: 'H3.0 high detail', ja: 'H3.0 高精度' },
    family: 'high_detail',
    status: 'stable',
    default: false,
    ops: GENERATE_OPS,
    features: [...BASE_FEATURES, ...V3_FEATURES, 'quad', 'low_poly', 'parts', 'geometry_detailed'],
    faces: { min: 1, max: 1_000_000 },
    facesQuad: { min: 1, max: 150_000 },
    facesLowPoly: SMART_LOW_POLY_TRI,
    facesLowPolyQuad: SMART_LOW_POLY_QUAD,
    facesDetailedMax: 2_000_000,
    typicalSeconds: { untextured: null, textured: null },
    extraFormats: null,
    defaults: defaults(MODEL_V30)
  },
  {
    id: MODEL_P1,
    label: { zh: 'P1 原生低模（拓扑干净）', en: 'P1 native low-poly (clean topology)', ja: 'P1 ネイティブローポリ（きれいなトポロジー）' },
    family: 'low_poly',
    status: 'stable',
    default: false,
    ops: GENERATE_OPS,
    // P1 rejects the keys quad / smart_low_poly / generate_parts / geometry_quality
    features: [...BASE_FEATURES, ...V3_FEATURES],
    // minimum is 50 on the China platform, 48 on global
    faces: { min: 50, max: 20_000 },
    facesQuad: null,
    facesLowPoly: null,
    facesLowPolyQuad: null,
    facesDetailedMax: null,
    typicalSeconds: { untextured: 10, textured: 60 },
    extraFormats: null,
    defaults: defaults(MODEL_P1)
  },
  {
    // `preview` ranks it below H3.1 with smart low-poly for quads
    id: MODEL_P2,
    label: { zh: 'P2 原生低模（预览版，支持四边面）', en: 'P2 native low-poly (preview, quads)', ja: 'P2 ネイティブローポリ（プレビュー版、四角ポリゴン対応）' },
    family: 'low_poly',
    status: 'preview',
    default: false,
    ops: GENERATE_OPS,
    features: [...BASE_FEATURES, ...V3_FEATURES, 'quad'],
    faces: { min: 48, max: 50_000 },
    facesQuad: { min: 48, max: 25_000 },
    facesLowPoly: null,
    facesLowPolyQuad: null,
    facesDetailedMax: null,
    typicalSeconds: { untextured: null, textured: null },
    extraFormats: null,
    defaults: defaults(MODEL_P2)
  },
]

/** `.gltf` cannot be uploaded (external buffers). */
const UPLOAD_FORMATS: ModelFileFormat[] = ['glb', 'fbx', 'obj', 'stl']

function meshSource(taskOps: CloudOp[]): SourceCaps {
  return { task: true, upload: true, url: true, formats: UPLOAD_FORMATS, maxBytes: MODEL_MAX_BYTES, taskOps }
}

/** Mesh edits strip a rig, so they chain from static meshes. */
const STATIC_MESH_OPS: CloudOp[] = [...GENERATE_OPS, 'texture', 'remesh']
const STATIC_OR_SEGMENTED_OPS: CloudOp[] = [...STATIC_MESH_OPS, 'segment']

function extrasFor(ops: readonly CloudOp[], spec: Omit<ExtraParamSpec, 'op'>): ExtraParamSpec[] {
  return ops.map((op) => ({ op, ...spec }))
}

const EXTRAS: ExtraParamSpec[] = [
  ...extrasFor(['image_to_3d', 'multiview_to_3d', 'texture'], {
    key: 'texture_alignment',
    label: { zh: '贴图对齐', en: 'Texture alignment', ja: 'テクスチャの位置合わせ' },
    type: 'enum',
    values: ['original_image', 'geometry'],
    default: 'original_image',
    note: { zh: '「original_image」贴合参考图，「geometry」贴合网格', en: '"original_image" follows the picture, "geometry" follows the mesh', ja: '「original_image」は参考画像に合わせ、「geometry」はメッシュに合わせます' }
  }),
  ...extrasFor(['image_to_3d', 'multiview_to_3d'], {
    key: 'orientation',
    label: { zh: '朝向', en: 'Orientation', ja: '向き' },
    type: 'enum',
    values: ['default', 'align_image'],
    default: 'default',
    note: { zh: '「align_image」将模型转到参考图的视角，仅在生成贴图时有效', en: '"align_image" turns the model to the viewpoint of the reference; only with textures', ja: '「align_image」はモデルを参考画像の視点に合わせて回転します。テクスチャ生成時のみ有効です' }
  }),
  ...extrasFor(GENERATE_OPS, {
    key: 'texture_version',
    label: { zh: '贴图模型版本', en: 'Texture model', ja: 'テクスチャモデルのバージョン' },
    type: 'enum',
    values: [TEXTURE_V35, TEXTURE_V30],
    default: null,
    // an omitted version runs v3.5 without delighting, so does v3.0 unless `delight` is set (Tripo blog)
    note: { zh: '默认 v3.5。v3.0 也按 v3.5 生成，默认不去光照', en: 'v3.5 by default. v3.0 also runs as v3.5, without de-lighting by default', ja: 'デフォルトは v3.5 です。v3.0 も v3.5 で生成され、ライティング除去は既定でオフです' }
  }),
  ...extrasFor(GENERATE_OPS, {
    key: 'export_uv',
    label: { zh: '导出 UV', en: 'Export UVs', ja: 'UV を出力' },
    type: 'boolean',
    values: null,
    default: true,
    note: { zh: '关闭后更快、文件更小，UV 在贴图阶段生成', en: 'Off is faster and gives smaller files. The UVs are then made when texturing', ja: 'オフにすると高速でファイルも小さくなります。UV はテクスチャ生成の段階で作られます' }
  }),
  ...extrasFor(GENERATE_OPS, {
    // v3.5-20261108 only, a real boolean (other models: 400 / 1004); no surcharge during the preview
    key: 'upscale',
    label: { zh: '输入图超分', en: 'Upscale input', ja: '入力画像の超解像' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '仅 H3.5（预览版）支持，预览期不加价', en: 'H3.5 (preview) only, at no extra charge during the preview', ja: 'H3.5（プレビュー版）のみ対応。プレビュー期間中の追加料金はありません' },
    models: [MODEL_V35]
  }),
  ...extrasFor([...GENERATE_OPS, 'texture'], {
    key: 'compress',
    label: { zh: '几何压缩', en: 'Geometry compression', ja: 'ジオメトリ圧縮' },
    type: 'enum',
    values: ['geometry'],
    default: null,
    note: { zh: 'meshopt 压缩的 GLB（v3.0 及以上）；需要支持 meshopt 的加载器', en: 'Meshopt-compressed GLB (v3.0+); needs a meshopt-aware loader', ja: 'meshopt 圧縮の GLB（v3.0 以上）。meshopt に対応したローダーが必要です' }
  }),
  {
    op: 'text_to_3d',
    key: 'image_seed',
    label: { zh: '参考图种子', en: 'Image seed', ja: '参考画像のシード' },
    type: 'number',
    values: null,
    default: null,
    note: { zh: '文生 3D 先生成参考图时使用的随机种子', en: 'Seed of the reference image that text to 3D creates first', ja: 'テキストから 3D で先に生成される参考画像の乱数シード' }
  },
  {
    op: 'texture',
    key: 'bake',
    label: { zh: '烘焙材质效果', en: 'Bake material effects', ja: 'マテリアル効果をベイク' },
    type: 'boolean',
    values: null,
    default: true,
    note: null
  },
  {
    // an omitted `delight` is on for v3.5, off for v3.0 and an omitted version
    op: 'texture',
    key: 'delight',
    label: { zh: '去除参考图光照', en: 'Remove lighting from the reference', ja: '参考画像のライティングを除去' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '未设置时使用 Tripo 的默认值（v3.5 开启，其他版本关闭）', en: 'If unset, Tripo’s default applies (on for v3.5, off for other versions)', ja: '未設定の場合は Tripo の既定値になります（v3.5 はオン、ほかのバージョンはオフ）' },
    alwaysSent: true
  },
  {
    op: 'convert',
    key: 'fbx_preset',
    label: { zh: 'FBX 预设', en: 'FBX preset', ja: 'FBX プリセット' },
    type: 'enum',
    values: ['blender', '3dsmax', 'mixamo', 'bake_scale'],
    default: 'blender',
    note: { zh: '仅 FBX；Unity Humanoid 建议 mixamo', en: 'FBX only; use mixamo for Unity Humanoid', ja: 'FBX のみ。Unity Humanoid では mixamo を推奨' }
  },
  {
    op: 'convert',
    key: 'force_symmetry',
    label: { zh: '强制对称', en: 'Force symmetry', ja: '左右対称を強制' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '仅在四边面重拓扑时有效', en: 'Only with quad remeshing', ja: '四角ポリゴンのリトポロジー時のみ有効' }
  },
  {
    op: 'convert',
    key: 'export_vertex_colors',
    label: { zh: '导出顶点色', en: 'Export vertex colors', ja: '頂点カラーを出力' },
    type: 'boolean',
    values: null,
    default: false,
    note: { zh: '仅 OBJ / GLB', en: 'OBJ / GLB only', ja: 'OBJ / GLB のみ' }
  },
  {
    op: 'convert',
    key: 'flatten_bottom_threshold',
    label: { zh: '底部压平阈值', en: 'Flatten-bottom threshold', ja: '底面を平らにするしきい値' },
    type: 'number',
    values: null,
    default: 0.01,
    note: null
  },
  {
    op: 'segment',
    key: 'split_by_connectivity',
    label: { zh: '按连通性拆分', en: 'Split by connectivity', ja: '連結性で分割' },
    type: 'boolean',
    values: null,
    default: true,
    note: { zh: '仅分割模型 v2.0', en: 'Segmentation model v2.0 only', ja: '分割モデル v2.0 のみ' }
  }
]

type TripoCatalog = Model3dProviderCatalog & { opCaps: Required<Model3dOpCaps> }

const CATALOG: TripoCatalog = {
  id: 'tripo',
  label: { zh: 'Tripo', en: 'Tripo', ja: 'Tripo' },
  homepage: TRIPO_REGIONS.cn.console,
  regions: [
    { id: 'cn', label: { zh: '中国区（默认）', en: 'China (default)', ja: '中国リージョン（デフォルト）' }, baseUrl: TRIPO_REGIONS.cn.baseUrl, console: TRIPO_REGIONS.cn.console, mainlandChina: 'direct' },
    { id: 'global', label: { zh: '国际区', en: 'Global', ja: 'グローバルリージョン' }, baseUrl: TRIPO_REGIONS.global.baseUrl, console: TRIPO_REGIONS.global.console }
  ],
  credentials: [
    {
      id: 'api_key',
      // two regions are two accounts (developers.tripo3d.com / .ai) with separate keys and credits
      label: { zh: '中国区密钥', en: 'China-region key', ja: '中国リージョンの API キー' },
      slots: ['tripo'],
      keyPrefix: 'tsk_',
      ops: null,
      models: null,
      region: 'cn'
    },
    {
      id: 'api_key_global',
      label: { zh: '国际区密钥', en: 'Global-region key', ja: 'グローバルリージョンの API キー' },
      slots: ['tripo_global'],
      keyPrefix: 'tsk_',
      ops: null,
      models: null,
      region: 'global'
    }
  ],
  ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'texture', 'remesh', 'rig', 'animate', 'convert', 'segment'],
  models: MODELS,
  opCaps: {
    texture: {
      source: meshSource(STATIC_OR_SEGMENTED_OPS),
      models: [
        {
          id: TEXTURE_V30,
          label: { zh: '贴图 v3.0', en: 'Texture v3.0', ja: 'テクスチャ v3.0' },
          default: true,
          note: { zh: '按 v3.5 生成，默认不去光照', en: 'Runs as v3.5, without de-lighting by default', ja: 'v3.5 で生成されます。ライティング除去は既定でオフです' }
        },
        {
          id: TEXTURE_V35,
          label: { zh: '贴图 v3.5', en: 'Texture v3.5', ja: 'テクスチャ v3.5' },
          default: false,
          note: { zh: '支持「极速」贴图与去光照', en: 'Adds “Fast” textures and de-lighting', ja: '「高速」テクスチャとライティング除去に対応' }
        }
      ],
      promptModes: ['text', 'image', 'multiview'],
      styleImage: true,
      promptMaxChars: PROMPT_MAX_CHARS,
      qualities: ['fast', 'standard', 'detailed', 'extreme'],
      pbr: true
    },
    remesh: {
      source: meshSource(STATIC_OR_SEGMENTED_OPS),
      modes: [
        {
          mode: 'retopology',
          faces: { min: 500, max: 20_000 },
          facesQuad: { min: 500, max: 10_000 },
          facesRequired: false,
          bakeTextures: true
        },
        {
          mode: 'decimate',
          faces: { min: 500, max: 2_000_000 },
          facesQuad: { min: 500, max: 150_000 },
          facesRequired: true,
          bakeTextures: false
        }
      ],
      quad: true
    },
    rig: {
      source: meshSource(STATIC_MESH_OPS),
      models: [
        // the server default is v1.0; v2.5 bipeds have 17 generic bones and cannot be retargeted (error 1004)
        {
          id: RIG_V30,
          label: { zh: '绑骨 v3.0（人形推荐）', en: 'Rig v3.0 (humanoid, recommended)', ja: 'リギング v3.0（人型推奨）' },
          default: true,
          note: {
            zh: '支持 idle / walk / run 等 11 个常用云端动作',
            en: '11 common cloud motions (idle, walk, run and more)',
            ja: 'idle / walk / run など 11 種類の定番クラウドモーションに対応'
          }
        },
        {
          id: RIG_V10,
          label: { zh: '绑骨 v1.0（双足，旧版）', en: 'Rig v1.0 (biped, legacy)', ja: 'リギング v1.0（二足、旧版）' },
          default: false,
          note: { zh: '支持双足动作库的 100 多个动作（preset:biped:*）', en: 'The biped library with 100+ motions (preset:biped:*)', ja: '100 種類以上の二足モーションライブラリ（preset:biped:*）に対応' }
        },
        {
          id: RIG_V25,
          label: { zh: '绑骨 v2.5（非人形生物）', en: 'Rig v2.5 (creatures)', ja: 'リギング v2.5（人型以外のクリーチャー）' },
          default: false,
          note: { zh: '用于四足、六足、八足、鸟类、蛇形和水生生物，各有对应的行走动作', en: 'For quadrupeds, hexapods, octopods, birds, snakes and aquatic creatures, each with its own walk motion', ja: '四足、六足、八足、鳥類、蛇型、水生のクリーチャー向け。それぞれ歩行モーションがあります' }
        }
      ],
      rigTypes: ['biped', 'quadruped', 'hexapod', 'octopod', 'avian', 'serpentine', 'aquatic'],
      precheck: true,
      autoDetect: true,
      // Tripo's presets need its own bone names, Mixamo names suit Unity Humanoid; first = default
      skeletons: ['provider', 'mixamo'],
      outFormats: ['glb', 'fbx'],
      // the FBX result has no texture, the GLB keeps the base colour; both arrive scaled to 1 m
      defaultOutFormat: 'glb',
      maxFaces: null,
      requiresTextured: false
    },
    animate: {
      // only a rig task can be retargeted (error 2012)
      source: { task: true, upload: false, url: false, formats: [], maxBytes: null, taskOps: ['rig'] },
      presetSource: 'catalog',
      presets: [...TRIPO_ANIMATION_PRESETS],
      maxPerTask: ANIMATIONS_PER_TASK,
      outFormats: ['glb', 'fbx'],
      inPlace: true
    },
    convert: {
      // a second conversion only honours `format`
      source: meshSource([...GENERATE_OPS, 'texture', 'remesh', 'segment', 'rig', 'animate']),
      // wire value `GLTF` gives a GLB
      formats: ['glb', 'fbx', 'obj', 'usdz', 'stl', '3mf'],
      riggedFormats: ['glb', 'fbx'],
      options: [
        'quad',
        'targetFaces',
        'textureSize',
        'textureFormat',
        'pivotToBottomCenter',
        'flattenBottom',
        'scaleFactor',
        'forwardAxis',
        'withAnimation',
        'animateInPlace',
        'packUv',
        'bake'
      ],
      textureSizeMax: CONVERT_TEXTURE_SIZE_MAX,
      textureFormats: ['png', 'jpeg'],
      quadFormats: ['fbx']
    },
    segment: {
      source: meshSource(STATIC_MESH_OPS),
      models: [
        {
          id: SEGMENT_V20,
          label: { zh: '分割 v2.0', en: 'Segmentation v2.0', ja: '分割 v2.0' },
          default: true,
          note: { zh: '支持分割粒度', en: 'Adds granularity control', ja: '分割の粒度の指定に対応' }
        }
      ]
    }
  },
  multiview: {
    views: ['front', 'left', 'back', 'right'],
    required: ['front'],
    min: 2,
    max: 4,
    modelViews: {},
    accept: null,
    maxTotalBytes: null,
    maxTotalBase64Bytes: null
  },
  prompt: { maxChars: PROMPT_MAX_CHARS, negativeMaxChars: NEGATIVE_PROMPT_MAX_CHARS },
  image: {
    accept: ['png', 'jpeg', 'webp'],
    prefer: 'png',
    minSide: 256,
    maxSide: null,
    maxBytes: IMAGE_MAX_BYTES,
    maxBase64Bytes: null,
    // documented: at least 256 px, 20 MB per file, no upper bound
    size: 2048,
    foregroundRatio: 0.85
  },
  // V3 has no cancel endpoint
  cancel: 'none',
  balance: true,
  // sources say 60 s, 5 min or 24 h
  resultUrlTtlSec: 300,
  // 2026-12: 1 credit = $0.01 on the global platform, ¥0.07 on the China platform.
  // Relays bill by their operator's rules.
  pricing: {
    unit: 'credits',
    unitLabel: { zh: '积分', en: 'credits', ja: 'クレジット' },
    money: null,
    moneyByRegion: { cn: { currency: 'CNY', perUnit: 0.07 }, global: { currency: 'USD', perUnit: 0.01 } }
  },
  pools: [
    { id: POOL_GEN_H, label: { zh: '生成（H 系列）', en: 'Generation (H series)', ja: '生成（H シリーズ）' }, defaultLimit: 10 },
    { id: POOL_GEN_P, label: { zh: '生成（P 系列）', en: 'Generation (P series)', ja: '生成（P シリーズ）' }, defaultLimit: 5 },
    { id: POOL_ANIMATION, label: { zh: '绑骨与动画', en: 'Rigging and animation', ja: 'リギングとアニメーション' }, defaultLimit: 10 },
    { id: POOL_PROCESSING, label: { zh: '贴图与格式转换', en: 'Texture and convert', ja: 'テクスチャと形式変換' }, defaultLimit: 5 },
    { id: POOL_MESH, label: { zh: '网格操作', en: 'Mesh operations', ja: 'メッシュ操作' }, defaultLimit: 10 }
  ],
  pollIntervalMs: 2000,
  taskTimeoutSec: 1800,
  extras: EXTRAS
}

export function tripoCatalog(): TripoCatalog {
  return CATALOG
}

export function findModel(id: string): Model3dDescriptor | undefined {
  return MODELS.find((m) => m.id === id)
}
