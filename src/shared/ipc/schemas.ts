// zod schemas of every IpcInvoke payload, keyed by channel. The router parses with them before a handler runs,
// main also parses the settings file with the settings schemas.

import type { WeightFixRequest } from '../mesh/skirtFix'
import { SEAM_GAP_MM_MAX, SEAM_GAP_MM_MIN } from '../mesh/seams'
import { z } from 'zod'
import type { IdPrefix, Id } from '../common'
import { LOCALES, isId } from '../common'
import type { AssetPatch, AssetQuery, PostprocessPlanRequest } from '../domain/asset'
import type { DeliveryOptions, UnityProjectPrefs } from '../domain/engine'
import { isAbsoluteFsPath } from '../domain/engine'
import type {
  ConceptImageRequest,
  ImageFinding,
  ImageOrigin,
  ImagePrepOptions,
  ImagePrepSummary
} from '../domain/image'
import { IMAGE_AUTOFIX_IDS, VIEW_SLOTS } from '../domain/image'
import type {
  AssetNaming,
  BatchRequest,
  DeliverStage,
  JobRequest,
  JobResolution,
  PostprocessStage,
  StyleLock
} from '../domain/job'
import { ASSET_BRIEF_MAX, BATCH_NAME_MAX, GENERATE_BATCH_ITEMS_MAX, RUN_ITEMS_MAX } from '../domain/job'
import { EXPORT_VERSIONS_MAX, LIBRARY_ASSET_IDS_MAX, VERSION_LOOKUP_MAX } from './limits'
import type { NeuronRigRequest, PostProcessOverrides } from '../domain/postprocess'
import type { PartsPlan } from '../domain/parts'
import type { MotionsFile } from '../motion/recipe'
import { SIMPLIFY_ERROR_MAX, SIMPLIFY_ERROR_MIN } from '../domain/postprocess'
import type { AcceptanceRuleId, PreflightAcks } from '../domain/preflight'
import type {
  AssetProfile,
  PlatformProfile,
  PresetInputMode,
  PresetOverrides,
  PresetSelection,
  PresetTableOverrides,
  ScaleTableRow,
  StyleProfile
} from '../domain/preset'
import { ASSET_TYPE_IDS, PLATFORM_IDS, STYLE_IDS } from '../domain/preset'
import type { DirectorRequest, DirectorWarning, ImageReview } from '../domain/prompt'
import type {
  ChainOpSpec,
  CloudRequest,
  GenerationParams,
  ImageInput,
  ModelInput,
  ProviderInputRef,
  TaskHandle
} from '../domain/provider'
import { CLOUD_OPS, IMAGE_PROVIDER_IDS, LLM_PROVIDER_IDS, MODEL3D_PROVIDER_IDS } from '../domain/provider'
import { PLAIN_HTTP_HOSTS_MAX } from '../domain/endpoint'
import type { ProxySettings, SettingsPatch } from '../domain/settings'
import {
  BRIDGE_PORT_MAX,
  BRIDGE_PORT_MIN,
  NAMING_FOLDER_PATTERN_MAX,
  NAMING_MAX_PATH_MAX,
  NAMING_MAX_PATH_MIN,
  NAMING_PART_PATTERN,
  NAMING_PREFIX_MAX,
  NAMING_SUFFIX_MAX,
  PROXY_PORT_MAX,
  PROXY_PORT_MIN,
  SECRET_MAX_LENGTH
} from '../domain/settings'
import type { ExportRequest, IpcInvoke, RendererModelFacts, StoreImageRequest } from './contract'

const typed =
  <T>() =>
  <S extends z.ZodType<T>>(schema: S): S =>
    schema

// primitives

const idSchema = <P extends IdPrefix>(prefix: P): z.ZodType<Id<P>> =>
  z.custom<Id<P>>((v) => isId(prefix, v), { message: `expected a ${prefix}_ id` })

const assetIdSchema = idSchema('ast')
const versionIdSchema = idSchema('ver')
const jobIdSchema = idSchema('job')
const imageIdSchema = idSchema('img')
const folderIdSchema = idSchema('fld')
const planIdSchema = idSchema('pln')
const deliveryIdSchema = idSchema('dlv')
const batchIdSchema = idSchema('bat')

const jsonValue = z.json()
const jsonObject = z.record(z.string(), jsonValue)
const extraParams = jsonObject
const nonEmpty = z.string().min(1)
/** Drive letter or UNC share, without device names or NUL. */
const absPath = z
  .string()
  .min(1)
  .max(1024)
  .superRefine((value, ctx) => {
    if (!isAbsoluteFsPath(value)) ctx.addIssue({ code: 'invalid_format', format: 'absolute_path', message: 'expected an absolute path' })
  })
const requestId = z.string().min(1).max(64)
const bytes = z.instanceof(Uint8Array)
const convertToken = z.string().regex(/^cvt_[A-Za-z0-9_-]{8,64}$/)
const posInt = z.number().int().positive()
const nonNegInt = z.number().int().nonnegative()
const isoDate = z.string().min(1)

const model3dProvider = z.enum(MODEL3D_PROVIDER_IDS)
const imageProvider = z.enum(IMAGE_PROVIDER_IDS)
const llmProvider = z.enum(LLM_PROVIDER_IDS)
const cloudOp = z.enum(CLOUD_OPS)
const viewSlot = z.enum(VIEW_SLOTS)
const assetType = z.enum(ASSET_TYPE_IDS)
const platform = z.enum(PLATFORM_IDS)
const style = z.enum(STYLE_IDS)
const assetCategory = z.enum([
  'character',
  'vehicle',
  'creature',
  'building',
  'furniture',
  'prop',
  'weapon',
  'clothing',
  'machine',
  'food',
  'nature',
  'abstract'
])
const modelFileFormat = z.enum(['glb', 'gltf', 'fbx', 'obj', 'stl', 'usdz', '3mf', 'ply', 'blend', 'zip'])
const topology = z.enum(['triangle', 'quad'])
const textureQuality = z.enum(['fast', 'standard', 'detailed', 'extreme'])
const poseHint = z.enum(['a-pose', 't-pose'])
const pivotRule = z.enum(['bottom-center', 'center', 'grip', 'grid-corner', 'keep-origin'])
const colliderMode = z.enum(['none', 'auto', 'box', 'sphere', 'capsule', 'convex', 'mesh'])
const yaw = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
const localExport = z.enum(['obj', 'stl', 'ply'])
const secretSlot = z.enum([
  'tripo',
  'tripo_global',
  'meshy',
  'hunyuan',
  'image.openai-compat',
  'image.gemini',
  'llm.anthropic',
  'llm.openai-compat',
  'proxy.password'
])
const rect = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
const vec3 = z.tuple([z.number(), z.number(), z.number()])
const localizedText = z.object({ zh: z.string(), en: z.string(), ja: z.string().optional() }).transform((text) => ({ ...text, ja: text.ja ?? text.en }))

// provider requests

const taskHandleSchema = typed<TaskHandle>()(
  z.object({
    provider: model3dProvider,
    op: cloudOp,
    taskId: nonEmpty,
    region: z.string().nullable(),
    expiresAt: isoDate.nullable(),
    data: jsonObject
  })
)

/** Upload token or link. References of kind `local` are built in main (core/jobs/inputs.ts). */
const providerInputRefSchema = typed<ProviderInputRef>()(
  z.object({
    provider: model3dProvider,
    kind: z.enum(['token', 'url']),
    value: nonEmpty,
    mime: z.string(),
    bytes: nonNegInt,
    sha256: z.string().nullable(),
    expiresAt: isoDate.nullable()
  })
)

const imageInput = typed<ImageInput>()(
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('library'), imageId: imageIdSchema }),
    z.object({ kind: z.literal('provider'), ref: providerInputRefSchema }),
    z.object({ kind: z.literal('task'), handle: taskHandleSchema })
  ])
)

const modelInput = typed<ModelInput>()(
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('version'), versionId: versionIdSchema }),
    z.object({ kind: z.literal('previous') }),
    z.object({ kind: z.literal('task'), handle: taskHandleSchema }),
    z.object({ kind: z.literal('provider'), ref: providerInputRefSchema })
  ])
)

const generationParamsSchema = typed<GenerationParams>()(
  z.object({
    model: nonEmpty,
    texture: z.boolean(),
    pbr: z.boolean(),
    textureQuality,
    geometryQuality: z.enum(['standard', 'detailed']),
    targetFaces: posInt.nullable(),
    topology,
    lowPoly: z.boolean(),
    parts: z.boolean(),
    pose: poseHint.nullable(),
    autoSize: z.boolean(),
    delight: z.boolean().nullable(),
    enhanceInput: z.boolean().nullable(),
    seed: nonNegInt.nullable(),
    textureSeed: nonNegInt.nullable(),
    alsoFormats: z.array(modelFileFormat),
    extra: extraParams
  })
)

const viewImages = z.partialRecord(viewSlot, imageInput)

const texturePrompt = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: nonEmpty, styleImage: imageInput.nullable() }),
  z.object({ kind: z.literal('image'), image: imageInput }),
  z.object({ kind: z.literal('multiview'), views: viewImages }),
  z.object({ kind: z.literal('original') })
])

const textureSpec = z.object({
  op: z.literal('texture'),
  prompt: texturePrompt,
  model: z.string().nullable(),
  pbr: z.boolean(),
  textureQuality,
  seed: nonNegInt.nullable(),
  partNames: z.array(z.string()).nullable(),
  extra: extraParams
})
const remeshSpec = z.object({
  op: z.literal('remesh'),
  mode: z.enum(['retopology', 'decimate']),
  targetFaces: posInt.nullable(),
  topology,
  bakeTextures: z.boolean(),
  extra: extraParams
})
const rigSpec = z.object({
  op: z.literal('rig'),
  rigType: z.enum(['biped', 'quadruped', 'hexapod', 'octopod', 'avian', 'serpentine', 'aquatic', 'auto']),
  skeleton: z.enum(['provider', 'mixamo']),
  outFormat: z.enum(['glb', 'fbx']),
  heightMeters: z.number().positive().nullable(),
  model: z.string().nullable(),
  extra: extraParams
})
const animateSpec = z.object({
  op: z.literal('animate'),
  animations: z.array(nonEmpty).min(1),
  // payload size only, the real limits differ per provider
  textMotion: z.object({ prompt: z.string().max(2000), durationSec: z.number().positive().max(600).nullable() }).nullable().optional(),
  outFormat: z.enum(['glb', 'fbx']),
  inPlace: z.boolean(),
  withGeometry: z.boolean(),
  extra: extraParams
})
const convertSpec = z.object({
  op: z.literal('convert'),
  format: modelFileFormat,
  quad: z.boolean(),
  targetFaces: posInt.nullable(),
  textureSize: posInt.nullable(),
  textureFormat: z.enum(['png', 'jpeg']).nullable(),
  pivotToBottomCenter: z.boolean(),
  flattenBottom: z.boolean(),
  scaleFactor: z.number().positive(),
  forwardAxis: z.enum(['+x', '-x', '+y', '-y']).nullable(),
  withAnimation: z.boolean(),
  animateInPlace: z.boolean(),
  packUv: z.boolean(),
  bake: z.boolean(),
  extra: extraParams
})
const segmentSpec = z.object({
  op: z.literal('segment'),
  granularity: z.enum(['simple', 'balanced', 'detailed']).nullable(),
  model: z.string().nullable(),
  extra: extraParams
})

const chainOpSpecSchema = typed<ChainOpSpec>()(
  z.discriminatedUnion('op', [textureSpec, remeshSpec, rigSpec, animateSpec, convertSpec, segmentSpec])
)

const withSource = { provider: model3dProvider, source: modelInput }

const cloudRequestSchema = typed<CloudRequest>()(
  z.discriminatedUnion('op', [
    z.object({
      op: z.literal('text_to_3d'),
      provider: model3dProvider,
      prompt: nonEmpty,
      negativePrompt: z.string().nullable(),
      params: generationParamsSchema
    }),
    z.object({ op: z.literal('image_to_3d'), provider: model3dProvider, image: imageInput, params: generationParamsSchema }),
    z.object({ op: z.literal('multiview_to_3d'), provider: model3dProvider, views: viewImages, params: generationParamsSchema }),
    textureSpec.extend(withSource),
    remeshSpec.extend(withSource),
    rigSpec.extend(withSource),
    animateSpec.extend(withSource),
    convertSpec.extend(withSource),
    segmentSpec.extend(withSource)
  ])
)

// presets / post-processing

const presetOverridesShape = {
  tris: posInt.nullable(),
  texturePx: posInt.nullable(),
  sizeMeters: z.number().positive().nullable(),
  sizeSubtype: z.string().nullable(),
  sizeSource: z.enum(['user', 'provider_auto', 'llm', 'type_default']).nullable(),
  quad: z.boolean().nullable(),
  rig: z.boolean().nullable(),
  parts: z.boolean().nullable()
}

const presetOverridesSchema = typed<PresetOverrides>()(z.object(presetOverridesShape))

export const presetSelectionSchema = typed<PresetSelection>()(
  z.object({ assetType, platform, style, overrides: presetOverridesSchema })
)

const presetInputMode = typed<PresetInputMode>()(
  z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('text') }),
    z.object({ mode: z.literal('image') }),
    z.object({ mode: z.literal('multiview'), views: z.array(viewSlot) })
  ])
)

const neuronRole = z.enum(['head', 'arm', 'leg', 'tail', 'ear', 'other', 'floating'])
const neuronMotion = z.enum(['swing', 'flap', 'wag', 'none'])
const neuronOverride = z.object({ role: neuronRole.optional(), motion: neuronMotion.optional(), amplitude: z.number().min(0).max(180).optional() })
const NEURON_RESOLUTION_MIN = 24
const NEURON_RESOLUTION_MAX = 96
const neuronRigRequestSchema = typed<NeuronRigRequest>()(
  z.object({
    resolution: z.number().int().min(NEURON_RESOLUTION_MIN).max(NEURON_RESOLUTION_MAX),
    blendRings: z.number().int().min(0).max(12),
    neurons: z.record(z.string().min(1).max(40), neuronOverride).refine((r) => Object.keys(r).length <= 128, { message: 'too many neurons' }),
    clips: z.object({ idle: z.boolean(), walk: z.boolean(), action: z.boolean() })
  })
)

const jointRole = z.enum(['hips', 'spine', 'chest', 'neck', 'head', 'shoulder', 'upperArm', 'lowerArm', 'hand', 'upperLeg', 'lowerLeg', 'foot', 'toes', 'tail', 'ear', 'wing', 'other'])
const motionTemplate = z.enum(['idle', 'walk', 'run', 'jump', 'wave', 'bow', 'part'])
const motionParams = z.object({
  speed: z.number().min(0.5).max(2),
  stride: z.number().min(0.2).max(2),
  bounce: z.number().min(0).max(2),
  sway: z.number().min(0).max(2),
  lean: z.number().min(-20).max(40),
  side: z.enum(['L', 'R']),
  part: z.enum(['arm', 'leg', 'head', 'tail']).default('arm')
})
// `stance`: absent in older files = rest pose
// `revision`: absent = 1, 0 = unreadable value kept from a file (INVALID_MOTION_REVISION)
const motionRecipe = z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(40), template: motionTemplate, params: motionParams, stance: z.enum(['rest', 'natural']).optional(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), createdAt: z.string().max(40) })
// imported clip: up to two minutes at 30 keys/s, one track per joint
// a track may have its own key times and step interpolation
const importedTrack = z.object({ joint: z.string().min(1).max(128), path: z.enum(['rotation', 'translation']), values: z.array(z.number()).max(3600 * 4), times: z.array(z.number().min(0)).min(1).max(3600).optional(), interpolation: z.literal('step').optional() })
const importedClip = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(40),
  source: z.string().max(200),
  origin: z.object({ path: z.string().min(1).max(512), clip: z.string().max(200), sha256: z.string().max(64).nullable() }).optional(),
  fps: z.number().min(1).max(120),
  keys: z.number().int().min(1).max(3600),
  loop: z.boolean(),
  tracks: z.array(importedTrack).max(256),
  createdAt: z.string().max(40)
})
const motionsFileSchema = typed<MotionsFile>()(
  z.object({
    schema: z.literal('modelwright.motions/1'),
    mapping: z.object({
      joints: z.record(z.string().min(1).max(128), z.object({ role: jointRole, side: z.enum(['L', 'R', 'C']) })).refine((r) => Object.keys(r).length <= 256, { message: 'too many joints' }),
      forward: vec3.nullable()
    }),
    recipes: z.array(motionRecipe).max(32),
    imported: z.array(importedClip).max(32).optional()
  })
)

const partId = z.string().min(1).max(64)
const partSpec = z.object({
  id: partId,
  role: z.enum(['head', 'hair', 'body', 'outer', 'shoes', 'accessory', 'movable']),
  label: localizedText,
  draw: localizedText,
  faceShare: z.number().min(0).max(1),
  maxShells: posInt.max(64),
  nests: z.array(partId).max(32)
})
const checkResult = z.object({
  id: z.enum(['C1_views', 'C2_height', 'C3_silhouette', 'C4_part', 'C5_clean', 'C6_style', 'G1_closed', 'G2_shells', 'G3_faces', 'G4_proportion', 'G5_relief', 'G6_backface', 'G7_waves']),
  level: z.enum(['pass', 'warn', 'fail']),
  value: z.number().nullable(),
  text: localizedText
})
const sheetStatus = z.enum(['pending', 'drawing', 'checking', 'review', 'approved', 'redo', 'failed'])
const partSheet = z.object({
  kind: z.enum(['geometry', 'texture']),
  status: sheetStatus,
  attempt: nonNegInt.max(9999),
  imageId: imageIdSchema.nullable(),
  views: z.partialRecord(viewSlot, imageIdSchema).nullable(),
  checks: z.array(checkResult).max(32),
  note: z.string().max(500).nullable(),
  trial: z.object({ attempt: posInt.max(9999), imageId: imageIdSchema.nullable() }).nullable().optional(),
  previous: z
    .object({ status: sheetStatus, imageId: imageIdSchema.nullable(), views: z.partialRecord(viewSlot, imageIdSchema).nullable(), checks: z.array(checkResult).max(32) })
    .nullable()
    .optional()
})
const partGeometryReport = z.object({
  triangles: nonNegInt,
  openEdges: nonNegInt,
  shells: nonNegInt,
  checks: z.array(checkResult).max(32)
})
const partMould = z.object({
  tier: z.enum(['original', 'derived']),
  license: z.string().max(120)
})
const partModel = z.object({
  status: z.enum(['pending', 'generating', 'checking', 'ready', 'failed']),
  jobId: jobIdSchema.nullable(),
  assetId: assetIdSchema.nullable(),
  versionId: versionIdSchema.nullable(),
  geometry: partGeometryReport.nullable(),
  mould: partMould.nullable().optional(),
  previous: z
    .object({ jobId: jobIdSchema.nullable(), assetId: assetIdSchema, versionId: versionIdSchema, geometry: partGeometryReport.nullable(), mould: partMould.nullable().optional() })
    .nullable()
    .optional()
})
const partEntry = z.object({
  spec: partSpec,
  origin: z.enum(['template', 'user', 'analysis']),
  enabled: z.boolean(),
  sheets: z.object({ geometry: partSheet, texture: partSheet }),
  model: partModel,
  orientation: z.object({ versionId: versionIdSchema }).nullable().optional()
})
const partsGate = z.enum(['plan', 'sheets', 'sheets_review', 'models', 'assembly_review', 'done'])
const occlusionVerdict = z.object({
  route: z.enum(['whole', 'parts']),
  reasons: z
    .array(
      z.object({
        code: z.enum(['hair_over_face', 'loose_garment', 'separable_accessory', 'static_asset', 'nothing_to_split', 'user']),
        text: localizedText
      })
    )
    .max(16)
})
const partsLogEntry = z.object({
  event: z.string().min(1).max(64),
  partId: partId.nullable(),
  data: z.record(z.string().max(64), z.union([z.number(), z.string().max(200), z.boolean(), z.null()]))
})
const finiteVec3 = z.tuple([z.number().min(-1000).max(1000), z.number().min(-1000).max(1000), z.number().min(-1000).max(1000)])
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)
const partPlacementRecord = z.object({
  versionId: versionIdSchema,
  scale: z.number().positive().max(1000),
  translation: finiteVec3,
  yaw: z.number().min(-720).max(720),
  pitch: z.number().min(-720).max(720),
  roll: z.number().min(-720).max(720),
  rotation: z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)]).nullable().optional(),
  sha256: sha256Hex.nullable().optional(),
  slot: z.object({ min: finiteVec3, max: finiteVec3 })
})
const partsLayout = z.object({
  confirmedAt: isoDate,
  baseVersionId: versionIdSchema,
  assembledVersionId: versionIdSchema.nullable(),
  baseSha256: sha256Hex.nullable().optional(),
  frame: z.number().int().min(1).max(100).nullable().optional(),
  parts: z.record(partId, partPlacementRecord)
})
const faceRegion = z
  .object({ bottom: z.number().min(0).max(1), top: z.number().min(0).max(1), halfWidth: z.number().gt(0).max(0.5), headVersionId: versionIdSchema.nullable().optional() })
  .refine((region) => region.bottom < region.top, { message: 'the face region must have its bottom below its top' })
const pendingLayout = z.object({
  jobId: jobIdSchema,
  kind: z.enum(['confirm', 'replay']).optional(),
  layout: partsLayout,
  status: z.enum(['importing', 'failed']),
  error: z.string().max(500).nullable()
})
const partsPlanSchema = typed<PartsPlan>()(
  z.object({
    schema: z.literal(1),
    id: planIdSchema,
    assetId: assetIdSchema,
    assetType,
    style,
    source: z.object({ sheetImageId: imageIdSchema.nullable(), views: z.partialRecord(viewSlot, imageIdSchema), subjectImageId: imageIdSchema.nullable().optional() }),
    baseVersionId: versionIdSchema.nullable(),
    verdict: occlusionVerdict,
    parts: z.array(partEntry).max(32),
    gate: partsGate,
    assembledVersionId: versionIdSchema.nullable(),
    layout: partsLayout.nullable().optional(),
    pendingLayout: pendingLayout.nullable().optional(),
    faceRegion: faceRegion.nullable().optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
    log: z.array(partsLogEntry).max(1000)
  })
)

export const weightFixRequestSchema = typed<WeightFixRequest>()(
  z.object({
    version: z.literal(1),
    anchors: z.array(z.object({ node: z.string().min(1).max(256), joint: z.string().min(1).max(128), part: z.string().max(64).nullable() })).max(32),
    skirt: z
      .object({ node: z.string().min(1).max(256), part: z.string().max(64).nullable(), topY: z.number().finite(), sleeveRadius: z.number().min(0).max(5) })
      .nullable(),
    // 接缝权重统一, absent in older requests
    seams: z.object({ gapMm: z.number().min(SEAM_GAP_MM_MIN).max(SEAM_GAP_MM_MAX) }).nullable().optional()
  })
)

const postProcessOverridesSchema = typed<PostProcessOverrides>()(
  z.object({
    triangleTarget: posInt.nullable(),
    textureMaxSize: posInt.nullable(),
    pivot: pivotRule.nullable(),
    pivotPoint: vec3.nullable(),
    sizeMeters: z.number().positive().nullable(),
    yawDegrees: yaw.nullable(),
    lodLevels: nonNegInt.max(3).nullable(),
    colliderMode: colliderMode.nullable(),
    exports: z.array(localExport).nullable(),
    simplifyError: z.number().min(SIMPLIFY_ERROR_MIN).max(SIMPLIFY_ERROR_MAX).nullable().optional(),
    neuronRig: neuronRigRequestSchema.nullable().optional(),
    motions: motionsFileSchema.nullable().optional(),
    motionsOnly: z.boolean().optional(),
    motionsSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
    weightFix: weightFixRequestSchema.nullable().optional()
  })
)

const colliderRule = z.enum(['none', 'box', 'capsule', 'capsule-z', 'capsule-trunk', 'sphere', 'convex', 'mesh-simplified'])
const unityStaticFlag = z.enum(['ContributeGI', 'OccluderStatic', 'OccludeeStatic', 'ReflectionProbeStatic', 'BatchingStatic'])
const meshCompression = z.enum(['Off', 'Low', 'Medium', 'High'])

const assetProfile = typed<AssetProfile>()(
  z.object({
    id: assetType,
    zh: nonEmpty,
    en: nonEmpty,
    ja: nonEmpty.optional(),
    sizeClass: z.enum(['S', 'M', 'L']),
    input: z.object({
      views: z.array(z.enum(['front', 'left', 'back', 'right'])),
      minViews: nonNegInt.max(4),
      pose: z.enum(['a-pose', 'neutral-stand']).nullable(),
      background: z.literal('transparent'),
      framing: z.enum([
        'full-body',
        'three-quarter',
        'side-profile',
        'elevated-three-quarter',
        'orthographic-front',
        'full-object-side',
        'front',
        'three-quarter-above',
        'any'
      ])
    }),
    rig: z.union([
      z.object({ apply: z.literal(true), kind: z.enum(['humanoid', 'generic']), unityAnimationType: z.enum(['Human', 'Generic']) }),
      z.object({ apply: z.literal(false) })
    ]),
    topology: z.enum(['quad-preferred', 'triangle']),
    parts: z.enum(['recommended', 'optional', 'no', 'required-for-wheels', 'generate-with-body']),
    symmetry: z.enum(['symmetric', 'balanced', 'asymmetric', 'unknown']),
    pivot: pivotRule,
    collider: colliderRule,
    staticFlags: z.array(unityStaticFlag),
    lod: nonNegInt.max(3),
    scale: z.object({
      axis: z.enum(['height', 'longest']),
      default: z.number().positive(),
      min: z.number().positive(),
      max: z.number().positive(),
      snapToGrid: z.number().positive().optional()
    })
  })
)

const platformProfile = typed<PlatformProfile>()(
  z.object({
    id: platform,
    zh: nonEmpty,
    en: nonEmpty,
    ja: nonEmpty.optional(),
    frame: z.object({ tris: z.string(), drawCalls: z.string() }),
    frameZh: z.object({ tris: z.string(), drawCalls: z.string() }).optional(),
    texPx: z.object({ S: posInt, M: posInt, L: posInt }),
    texelDensityPxPerM: z.number().positive(),
    maps: z.array(z.enum(['baseColor', 'normal', 'mask', 'mask@half', 'emissive?'])),
    pbr: z.boolean(),
    normalMap: z.boolean(),
    materialsMax: posInt,
    bonesMax: posInt,
    influencesMax: posInt.max(8),
    lodScreenHeights: z.array(z.number().min(0).max(1)).min(1).max(8),
    maxVertsPerMesh: posInt.nullable(),
    meshCompression,
    geometry: z.enum(['standard', 'detailed']).optional(),
    allowQuads: z.boolean().optional()
  })
)

const styleProfile = typed<StyleProfile>()(
  z.object({
    id: style,
    zh: nonEmpty,
    en: nonEmpty,
    ja: nonEmpty.optional(),
    triMul: z.number().positive(),
    texMul: z.number().positive(),
    pbr: z.boolean(),
    normalMap: z.union([z.boolean(), z.literal('pc-only')]),
    delight: z.boolean(),
    shading: z.enum(['smooth', 'flat']),
    filter: z.literal('point').optional(),
    promptEn: z.string().max(1000),
    promptZh: z.string().max(1000),
    negativeEn: z.string().max(1000).optional()
  })
)

const scaleTableRow = typed<ScaleTableRow>()(
  z.object({
    default: z.object({ h: z.number().positive().optional(), longest: z.number().positive().optional() }),
    subtypes: z.record(z.string(), z.number().positive()).optional(),
    rules: z.record(z.string(), z.number()).optional(),
    grid: z.number().positive().optional()
  })
)

export const presetTableOverridesSchema = typed<PresetTableOverrides>()(
  z.object({
    assetTypes: z.partialRecord(assetType, assetProfile),
    platforms: z.partialRecord(platform, platformProfile),
    styles: z.partialRecord(style, styleProfile),
    triMatrix: z.partialRecord(assetType, z.partialRecord(platform, z.tuple([posInt, posInt, posInt]))),
    scale: z.partialRecord(assetType, scaleTableRow)
  })
)

// engine

const deliveryOptionsShape = {
  format: z.enum(['auto', 'glb', 'fbx', 'obj']),
  placeInScene: z.boolean(),
  select: z.boolean(),
  ping: z.boolean(),
  frame: z.boolean(),
  collider: z.enum(['auto', 'none', 'box', 'mesh', 'convex', 'capsule', 'project']),
  lodGroup: z.boolean(),
  createPrefab: z.boolean(),
  staticFlags: z.boolean(),
  asNewCopy: z.boolean(),
  focusEditor: z.boolean(),
  textureMaxSize: posInt.nullable(),
  playground: z.boolean().optional()
}

export const deliveryOptionsSchema = typed<DeliveryOptions>()(z.object(deliveryOptionsShape))

const unityProjectPrefs = typed<UnityProjectPrefs>()(
  z.object({
    pinned: z.boolean(),
    format: z.enum(['auto', 'glb', 'fbx', 'obj']),
    importRoot: z.string().nullable()
  })
)

const formatChoice = z.enum(['install-gltfast', 'cloud-fbx', 'local-obj', 'glb-generic'])

// preflight

const acceptanceRuleId = z.custom<AcceptanceRuleId>((v) => typeof v === 'string' && /^QG-[A-Z]{1,4}-\d{2}$/.test(v), { message: 'expected an acceptance row id' })

const preflightAcksSchema = typed<PreflightAcks>()(
  z.object({
    costAmount: z.number().nonnegative().nullable(),
    contentRights: z.boolean()
  })
)

/** Keep in step with `IMAGE_FINDING_TEXTS`. */
const imageFindingId = z.enum([
  'res.below_min',
  'res.subject_low',
  'file.over_limit',
  'subject.touches_edge',
  'subject.too_small',
  'subject.multiple',
  'mask.empty',
  'mask.full',
  'mask.uncertain',
  'bg.busy',
  'bg.low_separation',
  'sharpness.blurry',
  'exposure.under',
  'exposure.over',
  'exposure.low_contrast',
  'lighting.cast_shadow',
  'input.looks_like_sheet',
  'subject.extreme_aspect',
  'color.grayscale',
  'geometry.perspective',
  'pose.not_a_or_t',
  'material.transparent_or_reflective',
  'content.text_or_watermark',
  'multiview.front_missing',
  'multiview.too_few',
  'multiview.duplicate',
  'multiview.lookalike',
  'multiview.same_side',
  'multiview.height_mismatch',
  'multiview.width_mismatch',
  'multiview.silhouette_mismatch',
  'multiview.color_drift',
  'multiview.swapped'
])

const imageFindingSchema = typed<ImageFinding>()(
  z.object({
    id: imageFindingId,
    severity: z.enum(['block', 'warn', 'info']),
    where: z.enum(['local', 'cloud']),
    imageId: imageIdSchema.nullable(),
    view: viewSlot.nullable(),
    value: z.number().nullable(),
    threshold: z.number().nullable(),
    autofix: z.enum(IMAGE_AUTOFIX_IDS).nullable()
  })
)

const imageFixCode = z.enum([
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

const imageReviewSchema = typed<ImageReview>()(
  z.object({
    imageId: imageIdSchema,
    score: z.number().min(0).max(100),
    verdict: z.enum(['ready', 'fix', 'regenerate']),
    singleSubject: z.boolean(),
    fullyInFrame: z.boolean(),
    backgroundClean: z.boolean(),
    lightingFlat: z.boolean(),
    lowPerspectiveDistortion: z.boolean(),
    poseRiggable: z.boolean(),
    hasTextOrWatermark: z.boolean(),
    hasTransparentOrReflectiveParts: z.boolean(),
    hasThinStructures: z.boolean(),
    detectedView: z.enum(['front', 'back', 'left', 'right', 'three_quarter', 'top', 'unknown']),
    fixes: z.array(z.object({ code: imageFixCode, reason: localizedText })).max(24),
    summary: localizedText
  })
)

const directorWarningSchema = typed<DirectorWarning>()(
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
    message: localizedText
  })
)

// jobs

const styleLock = typed<StyleLock>()(
  z.object({ referenceImageId: imageIdSchema.nullable() })
)

const postprocessStage = typed<PostprocessStage>()(
  z.object({ preset: presetSelectionSchema.nullable(), overrides: postProcessOverridesSchema })
)

const deliverStage = typed<DeliverStage>()(z.object({ projectPath: absPath, options: deliveryOptionsSchema, resendOf: deliveryIdSchema.optional(), targetConfirmed: z.boolean().optional() }))

const assetNaming = typed<AssetNaming>()(
  z.object({
    name: z.string().min(1).max(120),
    slug: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9]{0,47}$/)
      .nullable(),
    brief: z.string().max(ASSET_BRIEF_MAX).nullable().optional(),
    category: assetCategory.nullable(),
    tags: z.array(z.string().min(1).max(40)).max(32),
    folderId: folderIdSchema.nullable().optional()
  })
)

const generateInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('text'), prompt: nonEmpty, negativePrompt: z.string().nullable() }),
  z.object({ mode: z.literal('image'), imageId: imageIdSchema }),
  z.object({ mode: z.literal('multiview'), views: z.partialRecord(viewSlot, imageIdSchema) })
])

/** `derive` = an FBX result is converted to a local GLB first. */
const baseMotionsStage = z.object({
  templates: z.array(motionTemplate.exclude(['part'])).min(1).max(6),
  stance: z.enum(['rest', 'natural']),
  revision: z.number().int().min(1).max(99).optional(),
  derive: z.literal('glb').optional()
})

const generateJobObject = z.object({
  kind: z.literal('generate'),
  provider: model3dProvider,
  input: generateInput,
  params: generationParamsSchema,
  preset: presetSelectionSchema.nullable(),
  chain: z.array(chainOpSpecSchema).max(12),
  postprocess: z.object({ overrides: postProcessOverridesSchema }).nullable(),
  deliver: deliverStage.nullable(),
  // base motions after the rig, absent in older requests
  // `revision` is fixed when the job is created
  motions: baseMotionsStage.nullable().optional(),
  naming: assetNaming,
  targetAssetId: assetIdSchema.nullable(),
  batch: z.object({ batchId: batchIdSchema, index: nonNegInt, styleLock: styleLock.nullable() }).nullable(),
  acks: preflightAcksSchema.nullable()
})

const modelOpJobObject = z.object({
  kind: z.literal('modelOp'),
  provider: model3dProvider,
  versionId: versionIdSchema,
  op: chainOpSpecSchema,
  postprocess: postprocessStage.nullable(),
  deliver: deliverStage.nullable(),
  acks: preflightAcksSchema.nullable()
})

// set by main in `jobs:createBatch`, absent in older requests
const batchRef = z.object({ batchId: batchIdSchema, index: nonNegInt }).nullable().optional()

const postprocessJobObject = z.object({
  kind: z.literal('postprocess'),
  versionId: versionIdSchema,
  stage: postprocessStage,
  deliver: deliverStage.nullable(),
  batch: batchRef,
  complete: z.object({ motions: baseMotionsStage }).nullable().optional()
})

const deliverJobObject = z.object({
  kind: z.literal('deliver'),
  versionId: versionIdSchema,
  stage: deliverStage,
  formatChoice: formatChoice.nullable(),
  batch: batchRef
})

const jobRequestSchema = typed<JobRequest>()(
  z.discriminatedUnion('kind', [
    generateJobObject,
    modelOpJobObject,
    postprocessJobObject,
    deliverJobObject,
    z.object({
      kind: z.literal('import'),
      // '' = the file comes from `sourceUrl` (从链接导入)
      filePath: z.union([absPath, z.literal('')]),
      sourceUrl: z.string().regex(/^https:\/\//i).max(2048).nullable().optional(),
      // '' = named after the file
      naming: assetNaming.extend({ name: z.string().max(120) }),
      assetType: assetType.nullable(),
      postprocess: postprocessStage.nullable()
    })
  ])
)

const batchRequestSchema = typed<BatchRequest>()(
  z.object({
    name: z.string().min(1).max(BATCH_NAME_MAX),
    styleLock: styleLock.nullable(),
    items: z
      .array(z.discriminatedUnion('kind', [generateJobObject, postprocessJobObject, deliverJobObject]))
      .min(1)
      .max(RUN_ITEMS_MAX)
      .refine((items) => items.length <= GENERATE_BATCH_ITEMS_MAX || items.every((item) => item.kind !== 'generate'), {
        message: `Too big: a generate batch holds at most ${GENERATE_BATCH_ITEMS_MAX} items`
      }),
    budgetCapCredits: z.number().positive().nullable()
  })
)

const jobResolution = typed<JobResolution>()(
  z.union([
    z.object({ type: z.literal('submit_indeterminate'), action: z.literal('adopt'), taskId: nonEmpty }),
    z.object({ type: z.literal('submit_indeterminate'), action: z.literal('resubmit') }),
    z.object({ type: z.literal('submit_indeterminate'), action: z.literal('look_again') }),
    z.object({ type: z.literal('submit_indeterminate'), action: z.literal('abandon') }),
    z.object({ type: z.literal('task_lost'), action: z.enum(['keep_waiting', 'resubmit', 'abandon']) }),
    z.object({ type: z.literal('format_choice'), choice: formatChoice }),
    z.object({ type: z.literal('insufficient_credits'), action: z.enum(['retry', 'abandon']) })
  ])
)

// images

const prepBackground = z.enum(['white', 'gray', 'black', 'transparent'])
const mattingMethod = z.enum(['auto', 'flood', 'u2netp', 'none'])
const maskSource = z.enum(['input-alpha', 'flood', 'u2netp', 'cloud', 'manual'])
const conceptTemplate = z.enum([
  'text_to_concept',
  'clean_up',
  'extract_subject',
  'turnaround_sheet',
  'single_view',
  'repose',
  'delight',
  'restyle',
  'multiview_native',
  'custom'
])
const editTemplate = conceptTemplate.exclude(['text_to_concept'])

const imagePrepOptions = typed<ImagePrepOptions>()(
  z.object({
    provider: model3dProvider.nullable(),
    matting: z.object({ method: mattingMethod, refine: z.boolean(), decontaminate: z.boolean() }),
    frame: z.object({
      size: posInt.max(4096),
      foregroundRatio: z.number().min(0).max(1),
      background: z.union([prepBackground, z.literal('auto')]),
      alphaThreshold: z.number().min(0).max(255),
      allowUpscale: z.boolean()
    })
  })
)

const imagePrepSummary = typed<ImagePrepSummary>()(
  z.object({
    options: imagePrepOptions,
    maskSource,
    background: prepBackground,
    foregroundRatio: z.number(),
    sourceBBox: rect.nullable(),
    manualEdits: z.boolean()
  })
)

const imageOrigin = typed<ImageOrigin>()(
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('file'), name: z.string() }),
    z.object({ type: z.literal('clipboard') }),
    z.object({ type: z.literal('url'), url: z.string() }),
    z.object({ type: z.literal('prepared'), sourceImageId: imageIdSchema.nullable() }),
    z.object({ type: z.literal('sheet_split'), sourceImageId: imageIdSchema, view: viewSlot.nullable(), tileImageId: imageIdSchema.nullable().optional() }),
    z.object({
      type: z.literal('concept'),
      provider: imageProvider,
      model: z.string(),
      template: conceptTemplate,
      prompt: z.string(),
      view: viewSlot.nullable()
    }),
    z.object({ type: z.literal('provider_render'), provider: model3dProvider })
  ])
)

const storeImageRequest = typed<StoreImageRequest>()(
  z.object({
    kind: z.enum(['source', 'prepared']),
    bytes,
    mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    width: posInt,
    height: posInt,
    hasAlpha: z.boolean(),
    origin: imageOrigin,
    prep: imagePrepSummary.nullable()
  })
)

const conceptBase = {
  requestId,
  provider: imageProvider,
  model: nonEmpty,
  aspectRatio: z.enum(['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9', '3:1', '4:1']),
  resolutionTier: z.enum(['1K', '1.5K', '2K', '4K']),
  background: z.enum(['opaque', 'transparent', 'auto']),
  count: posInt.max(10),
  seed: nonNegInt.nullable(),
  quality: z.enum(['draft', 'standard', 'high']),
  assetType: assetType.nullable(),
  style: style.nullable()
}

const conceptImageRequestSchema = typed<ConceptImageRequest>()(
  z.discriminatedUnion('task', [
    z.object({ ...conceptBase, task: z.literal('generate'), prompt: nonEmpty, negativePrompt: z.string().nullable() }),
    z.object({
      ...conceptBase,
      task: z.literal('edit'),
      template: editTemplate,
      refs: z
        .array(z.object({ imageId: imageIdSchema, role: z.enum(['subject', 'style', 'pose', 'view']) }))
        .min(1)
        .max(16),
      prompt: z.string(),
      negativePrompt: z.string().nullable(),
      view: viewSlot.nullable(),
      pose: poseHint.nullable()
    })
  ])
)

// prompt director

const directorRequestSchema = typed<DirectorRequest>()(
  z.object({
    requestId,
    brief: z.string().max(4000),
    platform,
    style: style.nullable(),
    assetType: assetType.nullable(),
    provider: model3dProvider.nullable(),
    imageIds: z.array(imageIdSchema).max(4),
    mode: z.enum(['auto', 'llm', 'offline'])
  })
)

// library

const assetQuerySchema = typed<AssetQuery>()(
  z.object({
    text: z.string().max(200).nullable(),
    categories: z.array(assetCategory).nullable(),
    textured: z.boolean().nullable(),
    rigged: z.boolean().nullable(),
    favourite: z.boolean().nullable(),
    maxTriangles: posInt.nullable(),
    provider: model3dProvider.nullable(),
    batchId: batchIdSchema.nullable(),
    folderId: z.union([folderIdSchema, z.literal('inbox')]).nullable().optional(),
    pbr: z.boolean().nullable().optional(),
    animated: z.boolean().nullable().optional(),
    lods: z.boolean().nullable().optional(),
    collider: z.boolean().nullable().optional(),
    postprocessed: z.boolean().nullable().optional(),
    quad: z.boolean().nullable().optional(),
    grades: z
      .array(z.enum(['A', 'B', 'C', 'D', 'none']))
      .max(5)
      .nullable()
      .optional(),
    origins: z
      .array(z.enum(['text', 'image', 'multiview', 'import']))
      .max(4)
      .nullable()
      .optional(),
    delivered: z.boolean().nullable().optional(),
    createdAfter: z.iso.datetime().nullable().optional(),
    createdBefore: z.iso.datetime().nullable().optional(),
    trash: z.enum(['exclude', 'only']),
    sort: z.enum(['created_desc', 'created_asc', 'updated_desc', 'name_asc', 'triangles_asc', 'triangles_desc', 'grade_asc', 'grade_desc']),
    offset: nonNegInt,
    limit: posInt.max(200)
  })
)

const postprocessPlanRequest = typed<PostprocessPlanRequest>()(
  z.object({
    assetIds: z.array(assetIdSchema).min(1).max(200),
    from: z.enum(['original', 'current']),
    preset: z.object({ assetType: assetType.nullable(), platform: platform.nullable(), style: style.nullable() }).nullable(),
    overrides: postProcessOverridesSchema
  })
)

const assetPatchSchema = typed<AssetPatch>()(
  z.object({
    name: z.string().min(1).max(120).optional(),
    slug: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9]{0,47}$/)
      .optional(),
    category: assetCategory.optional(),
    assetType: assetType.nullable().optional(),
    tags: z.array(z.string().min(1).max(40)).max(32).optional(),
    favourite: z.boolean().optional(),
    folderId: folderIdSchema.nullable().optional()
  })
)

const exportRequest = typed<ExportRequest>()(
  z.object({
    versionIds: z.array(versionIdSchema).min(1).max(EXPORT_VERSIONS_MAX),
    format: z.enum(['original', 'glb', 'obj', 'stl', 'ply', 'fbx', 'usdz', '3mf']),
    // the library checks the name and answers with the rule it breaks
    fileName: z.string().max(1024).nullable(),
    units: z.enum(['m', 'mm']),
    upAxis: z.enum(['y', 'z']),
    destDir: absPath,
    folderPerAsset: z.boolean(),
    includeTextures: z.boolean(),
    includeThumbnail: z.boolean()
  })
)

const rendererModelFacts = typed<RendererModelFacts>()(
  z.object({
    triangles: nonNegInt,
    vertices: nonNegInt,
    meshes: nonNegInt,
    materials: nonNegInt,
    polygons: z.object({ triangles: nonNegInt, quads: nonNegInt, ngons: nonNegInt }).nullable(),
    bboxMin: vec3,
    bboxMax: vec3,
    hasSkin: z.boolean(),
    bones: nonNegInt,
    animations: nonNegInt,
    textures: nonNegInt.optional()
  })
)

// settings

export const proxySettingsSchema = typed<ProxySettings>()(
  z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('system') }),
    z.object({ mode: z.literal('direct') }),
    z.object({
      mode: z.literal('manual'),
      scheme: z.enum(['http', 'socks5']),
      host: nonEmpty,
      port: z.number().int().min(PROXY_PORT_MIN).max(PROXY_PORT_MAX),
      username: z.string().nullable(),
      bypass: z.string().nullable()
    }),
    z.object({ mode: z.literal('pac'), url: nonEmpty })
  ])
)

const model3dProviderSettingsPatch = z
  .object({
    region: nonEmpty,
    baseUrl: z.string().nullable(),
    defaultModel: z.string().nullable(),
    poolLimits: z.record(z.string(), posInt)
  })
  .partial()

const imageDialect = z.enum(['openai', 'ark', 'dashscope', 'siliconflow', 'zhipu', 'custom'])
const namingPrefix = z.string().max(NAMING_PREFIX_MAX).regex(NAMING_PART_PATTERN)
const namingSuffix = z.string().max(NAMING_SUFFIX_MAX).regex(NAMING_PART_PATTERN)

export const settingsPatchSchema = typed<SettingsPatch>()(
  z
    .object({
      language: z.enum(LOCALES),
      proxy: proxySettingsSchema,
      network: z.object({ plainHttpHosts: z.array(nonEmpty.max(253)).max(PLAIN_HTTP_HOSTS_MAX) }).partial(),
      model3d: z
        .object({
          defaultProvider: model3dProvider,
          providers: z
            .object({
              tripo: model3dProviderSettingsPatch,
              meshy: model3dProviderSettingsPatch,
              hunyuan: model3dProviderSettingsPatch,
              demo: model3dProviderSettingsPatch
            })
            .partial()
        })
        .partial(),
      image: z
        .object({
          defaultProvider: imageProvider.nullable(),
          openaiCompat: z.object({ dialect: imageDialect, baseUrl: z.string(), model: z.string() }).partial(),
          tripoImage: z.object({ model: z.string() }).partial(),
          gemini: z.object({ baseUrl: z.string().nullable(), model: z.string() }).partial()
        })
        .partial(),
      llm: z
        .object({
          defaultProvider: llmProvider.nullable(),
          anthropic: z.object({ baseUrl: z.string().nullable(), model: z.string() }).partial(),
          openaiCompat: z
            .object({
              profile: z.string(),
              baseUrl: z.string(),
              model: z.string(),
              visionModel: z.string().nullable(),
              unlisted: z
                .object({ vision: z.boolean(), structured: z.enum(['json_schema', 'json_object', 'none']) })
                .partial()
            })
            .partial()
        })
        .partial(),
      defaults: z
        .object({
          preset: z
            .object({ assetType, platform, style, overrides: z.object(presetOverridesShape).partial() })
            .partial(),
          oneClick: z
            .object({
              enabled: z.boolean(),
              postprocess: z.boolean(),
              deliver: z.boolean(),
              projectPath: z.string().nullable()
            })
            .partial(),
          confirmCostAboveCredits: z.number().nonnegative(),
          contentRightsAcknowledged: z.boolean()
        })
        .partial(),
      presetOverrides: presetTableOverridesSchema,
      naming: z
        .object({
          preset: z.enum(['modelwright-default', 'unity-style-guide', 'custom']),
          staticMeshPrefix: namingPrefix,
          skeletalMeshPrefix: namingPrefix,
          texturePrefix: namingPrefix,
          textureSuffixes: z
            .object({ baseColor: namingSuffix, normal: namingSuffix, mask: namingSuffix, emission: namingSuffix })
            .partial(),
          folderPattern: z.string().min(1).max(NAMING_FOLDER_PATTERN_MAX),
          maxPathLength: z.number().int().min(NAMING_MAX_PATH_MIN).max(NAMING_MAX_PATH_MAX)
        })
        .partial(),
      bridge: z.object({ enabled: z.boolean(), port: z.number().int().min(BRIDGE_PORT_MIN).max(BRIDGE_PORT_MAX) }).partial(),
      unity: z
        .object({
          delivery: z.object(deliveryOptionsShape).partial(),
          projects: z.array(z.object({ path: absPath, manual: z.boolean(), prefs: unityProjectPrefs }))
        })
        .partial(),
      ui: z.object({ onboardingCompleted: z.boolean(), advanced: z.boolean(), range: z.object({ bots: z.boolean(), invincible: z.boolean() }).partial() }).partial()
    })
    .partial()
)

/** Passes the payload on as it came, the settings store names the unknown keys. */
const settingsPatchRequest: z.ZodType<SettingsPatch> = z.custom<SettingsPatch>().superRefine((payload, ctx) => {
  const parsed = settingsPatchSchema.safeParse(payload)
  if (parsed.success) return
  for (const issue of parsed.error.issues) ctx.addIssue({ ...issue, continue: false })
})

// the channel map

const none = z.void()
const page = { offset: nonNegInt, limit: posInt.max(200) }

export const ipcSchemas: { [C in keyof IpcInvoke]: z.ZodType<IpcInvoke[C]['req']> } = {
  // app
  'app:info': none,
  'app:demoModels': none,
  'app:pickFiles': z.object({ kind: z.enum(['image', 'model']), multiple: z.boolean() }),
  'app:pickFolder': z.object({ title: z.string().nullable(), defaultPath: z.string().nullable() }),
  'app:saveBytes': z.object({ name: z.string().min(1).max(200), kind: z.enum(['glb']), bytes: z.instanceof(ArrayBuffer).refine((b) => b.byteLength > 0 && b.byteLength <= 2_000_000_000, 'empty or over 2 GB') }),
  'app:openExternal': z.object({ url: z.string().regex(/^https?:\/\//i).max(2048) }),
  'app:showInFolder': z.object({ path: absPath }),
  'app:storage': none,
  'app:clearScratch': none,
  'app:eraseAllData': z.object({ confirm: z.literal('ERASE') }),
  'app:log': z.object({
    level: z.enum(['debug', 'info', 'warn', 'error']),
    scope: z.string().max(64),
    message: z.string().max(8000)
  }),
  'app:thirdPartyNotices': none,

  // settings
  'settings:get': none,
  'settings:patch': settingsPatchRequest,
  'settings:reset': none,

  // secrets
  'secrets:status': none,
  'secrets:set': z.object({ slot: secretSlot, value: z.string().min(1).max(SECRET_MAX_LENGTH), region: z.string().nullable() }),
  'secrets:delete': z.object({ slot: secretSlot }),
  'secrets:test': z.object({ slot: secretSlot.exclude(['proxy.password']) }),

  // net
  'net:probe': none,

  // providers
  'providers:catalog': none,
  'providers:status': none,
  'providers:balance': z.object({ provider: model3dProvider, force: z.boolean() }),
  'providers:rigCheck': z.object({ provider: model3dProvider, versionId: versionIdSchema, run: z.boolean() }),
  'providers:validate': z.object({ requests: z.array(cloudRequestSchema).min(1).max(32) }),
  'providers:estimateCost': z.object({ requests: z.array(cloudRequestSchema).min(1).max(32) }),
  'providers:animations': z.object({ provider: model3dProvider, search: z.string().max(100).nullable() }),

  // presets
  'presets:tables': none,
  'presets:resolve': z.object({ selection: presetSelectionSchema }),
  'presets:map': z.object({ selection: presetSelectionSchema, provider: model3dProvider, input: presetInputMode }),
  'presets:postprocessOptions': z.object({
    selection: presetSelectionSchema.nullable(),
    overrides: postProcessOverridesSchema,
    name: z.string().min(1).max(48)
  }),

  // preflight
  'preflight:run': z.object({
    request: z.discriminatedUnion('kind', [generateJobObject, modelOpJobObject]),
    imageFindings: z.array(imageFindingSchema).max(200),
    director: z
      .object({
        warnings: z.array(directorWarningSchema).max(32),
        imageReviews: z.array(imageReviewSchema).max(8),
        source: z.enum(['llm', 'offline']).nullable().optional()
      })
      .nullable()
  }),
  'preflight:acceptance': z.object({ versionId: versionIdSchema, selection: presetSelectionSchema.nullable() }),
  'preflight:confirmAcceptance': z.object({ versionId: versionIdSchema, checkId: acceptanceRuleId, confirmed: z.boolean() }),

  // images
  'images:readClipboard': none,
  'images:fetchRemote': z.object({ url: z.string().regex(/^https:\/\//i).max(2048) }),
  'images:store': storeImageRequest,
  'images:get': z.object({ ids: z.array(imageIdSchema).max(200) }),
  'images:list': z.object({ kind: z.enum(['source', 'prepared', 'concept']).nullable(), ...page }),
  'images:delete': z.object({ ids: z.array(imageIdSchema).min(1).max(200) }),
  'images:generate': conceptImageRequestSchema,
  'images:estimate': conceptImageRequestSchema,
  'images:cancel': z.object({ requestId }),
  'images:tasks': none,
  'images:task': z.object({ requestId }),
  'images:resume': z.object({ requestId }),
  'images:dismissTask': z.object({ requestId }),

  // prompt
  'prompt:direct': directorRequestSchema,
  'prompt:templates': none,

  // jobs
  'jobs:create': z.object({ request: jobRequestSchema }),
  'jobs:createBatch': batchRequestSchema,
  'jobs:snapshot': none,
  'jobs:get': z.object({ jobId: jobIdSchema }),
  'jobs:stop': z.object({ jobId: jobIdSchema }),
  'jobs:resume': z.object({ jobId: jobIdSchema }),
  'jobs:abandon': z.object({ jobId: jobIdSchema }),
  'jobs:retry': z.object({ jobId: jobIdSchema, acks: preflightAcksSchema.nullable().optional() }),
  'jobs:resolve': z.object({ jobId: jobIdSchema, resolution: jobResolution }),
  'jobs:remove': z.object({ jobIds: z.array(jobIdSchema).nullable(), discardUnsaved: z.boolean().optional() }),
  'jobs:stopBatch': z.object({ batchId: batchIdSchema }),
  'jobs:resumeBatch': z.object({ batchId: batchIdSchema, budgetCapCredits: z.number().positive().nullable() }),
  'jobs:convertPending': none,
  'jobs:convertClaim': z.object({ token: convertToken }),
  'jobs:convertRenew': z.object({ token: convertToken }),
  'jobs:convertDone': z.object({
    token: convertToken,
    glb: bytes,
    report: z.object({ failedResources: z.array(z.string().max(2048)).max(2000), skinnedMeshes: z.number().int().min(0) })
  }),
  'jobs:convertFailed': z.object({ token: convertToken, message: z.string().max(4000) }),

  // library
  'library:query': assetQuerySchema,
  'library:get': z.object({ assetId: assetIdSchema }),
  'library:versions': z.object({ versionIds: z.array(versionIdSchema).min(1).max(VERSION_LOOKUP_MAX) }),
  'library:postprocessPlan': postprocessPlanRequest,
  'library:facets': none,
  'library:availableSlugs': z.object({ wishes: z.array(z.string().min(1).max(120)).min(1).max(256) }),
  'library:update': z.object({ assetId: assetIdSchema, patch: assetPatchSchema }),
  'library:setCurrentVersion': z.object({ assetId: assetIdSchema, versionId: versionIdSchema }),
  'library:labelVersion': z.object({ versionId: versionIdSchema, label: z.string().max(80).nullable() }),
  'library:partGeometry': z.object({ versionId: versionIdSchema }),
  'library:assembleParts': z.object({
    baseVersionId: versionIdSchema,
    parts: z
      .array(
        z.object({
          partId: z.string().min(1).max(64),
          versionId: versionIdSchema,
          nominal: z.object({ y: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]), depth: z.enum(['centre', 'back', 'front']) }),
          nests: z.array(z.string().min(1).max(64)).max(16).default([]),
          wraps: z.array(z.string().min(1).max(64)).max(16).default([]),
          method: z.enum(['fit', 'wrap', 'region']).default('fit'),
          opening: z.enum(['bottom']).nullable().default(null),
          manual: z
            .object({
              scale: z.number().positive().max(100),
              translation: z.tuple([z.number().min(-100).max(100), z.number().min(-100).max(100), z.number().min(-100).max(100)]),
              yaw: z.number().min(-720).max(720),
              pitch: z.number().min(-720).max(720).optional(),
              roll: z.number().min(-720).max(720).optional(),
              rotation: z
                .tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)])
                .refine((q) => Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) < 1e-6, { message: 'the rotation must be a unit quaternion' })
                .nullable()
                .optional()
            })
            .nullable()
            .default(null),
          slot: z
            .object({
              min: z.tuple([z.number().min(-100).max(100), z.number().min(-100).max(100), z.number().min(-100).max(100)]),
              max: z.tuple([z.number().min(-100).max(100), z.number().min(-100).max(100), z.number().min(-100).max(100)]),
              yaw: z.number().min(-720).max(720),
              pitch: z.number().min(-720).max(720),
              roll: z.number().min(-720).max(720)
            })
            .nullable()
            .optional(),
          expectSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional()
        })
      )
      .min(1)
      .max(32),
    expectBaseSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional()
  }),
  'library:weightFixProposal': z.object({ versionId: versionIdSchema }),
  'library:neuronAnalyze': z.object({ versionId: versionIdSchema, resolution: z.number().int().min(NEURON_RESOLUTION_MIN).max(NEURON_RESOLUTION_MAX) }),
  'library:motions': z.object({ versionId: versionIdSchema }),
  'library:motionsSnapshot': z.object({ versionId: versionIdSchema }),
  'library:setMotions': z.object({ versionId: versionIdSchema, file: motionsFileSchema, expectedSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(), backup: z.boolean().optional() }),
  'library:textureEditOpen': z.object({ versionId: versionIdSchema }),
  'library:textureEditPixels': z.object({ sessionId: z.string().uuid(), imageIndex: z.number().int().min(0).max(4095) }),
  'library:textureEditSave': z.object({
    sessionId: z.string().uuid(),
    revision: z.number().int().min(1).max(1_000_000),
    images: z
      .array(z.object({ index: z.number().int().min(0).max(4095), runs: z.instanceof(Uint32Array), rgb: bytes }))
      .min(1)
      .max(16)
  }),
  'library:textureEditClose': z.object({ sessionId: z.string().uuid() }),
  'library:partsPlan': z.object({ assetId: assetIdSchema }),
  'library:setPartsPlan': z.object({ plan: partsPlanSchema }),
  'library:deletePartsPlan': z.object({ assetId: assetIdSchema }),
  'library:attachAnimations': z.object({ versionId: versionIdSchema, paths: z.array(absPath).min(1).max(200) }),
  'library:detachFile': z.object({ versionId: versionIdSchema, path: z.string().min(1).max(512) }),
  'library:deleteVersion': z.object({ versionId: versionIdSchema }),
  'library:delete': z.object({ assetIds: z.array(assetIdSchema).min(1).max(LIBRARY_ASSET_IDS_MAX), permanent: z.boolean() }),
  'library:deleteFromTrash': z.object({
    entries: z.array(z.object({ assetId: assetIdSchema, deletedAt: z.iso.datetime() })).min(1).max(LIBRARY_ASSET_IDS_MAX)
  }),
  'library:restore': z.object({ assetIds: z.array(assetIdSchema).min(1).max(LIBRARY_ASSET_IDS_MAX) }),
  'library:folders': none,
  'library:createFolder': z.object({ name: z.string().min(1).max(60), coverImageId: imageIdSchema.nullable().optional() }),
  'library:updateFolder': z.object({
    folderId: folderIdSchema,
    patch: z.object({ name: z.string().min(1).max(60).nullable().optional(), coverImageId: imageIdSchema.nullable().optional() })
  }),
  'library:deleteFolder': z.object({ folderId: folderIdSchema }),
  'library:moveToFolder': z.object({ assetIds: z.array(assetIdSchema).min(1).max(LIBRARY_ASSET_IDS_MAX), folderId: folderIdSchema.nullable() }),
  'library:reorderFolders': z.object({ folderIds: z.array(folderIdSchema).max(500) }),
  'library:export': exportRequest,
  'library:setThumbnail': z.object({
    versionId: versionIdSchema,
    thumbnail: bytes,
    turntable: bytes.nullable(),
    facts: rendererModelFacts.nullable()
  }),
  'library:thumbnailFailed': z.object({ versionId: versionIdSchema, message: z.string().max(2000) }),
  'library:requestThumbnails': z.object({ versionIds: z.array(versionIdSchema).max(1000).nullable() }),
  'library:relocate': z.object({ path: absPath, mode: z.enum(['move', 'switch']) }),
  'library:location': none,
  'library:keepLocation': none,

  // engine
  'engine:state': none,
  'engine:projects': z.object({ refresh: z.boolean() }),
  'engine:addProject': z.object({ path: absPath }),
  'engine:findProjects': z.object({ folder: absPath }),
  'engine:relocateProject': z.object({ from: absPath, to: absPath }),
  'engine:connectProject': z.object({ path: absPath, purpose: z.enum(['default', 'once']) }),
  'engine:connectState': z.object({ path: absPath }),
  'engine:cancelConnect': z.object({ path: absPath }),
  'engine:openHub': none,
  'engine:removeProject': z.object({ path: absPath }),
  'engine:setProjectPrefs': z.object({
    path: absPath,
    prefs: z
      .object({ pinned: z.boolean().optional(), format: z.enum(['auto', 'glb', 'fbx', 'obj']).optional(), importRoot: z.string().nullable().optional() })
      .refine((prefs) => prefs.pinned !== undefined || prefs.format !== undefined || prefs.importRoot !== undefined, { message: 'no preference to change' })
      .transform((prefs): Partial<UnityProjectPrefs> => ({
        ...(prefs.pinned !== undefined ? { pinned: prefs.pinned } : {}),
        ...(prefs.format !== undefined ? { format: prefs.format } : {}),
        ...(prefs.importRoot !== undefined ? { importRoot: prefs.importRoot } : {})
      }))
  }),
  'engine:installPlugin': z.object({ projectPath: absPath }),
  'engine:uninstallPlugin': z.object({ projectPath: absPath }),
  'engine:pluginDependents': z.object({ projectPath: absPath }),
  'engine:installGltfImporter': z.object({ projectPath: absPath }),
  'engine:planDelivery': z.object({ versionId: versionIdSchema, projectPath: absPath, options: deliveryOptionsSchema, resendOf: deliveryIdSchema.optional(), formatChoice: formatChoice.optional() }),
  'engine:deliveries': z.object({ projectPath: absPath.nullable(), assetId: assetIdSchema.nullable(), ...page }),
  'engine:reveal': z.object({ deliveryId: deliveryIdSchema }),
  'engine:deliveryHome': z.object({ deliveryId: deliveryIdSchema }),
  'engine:focusEditor': z.object({ projectPath: absPath }),
  'engine:restartBridge': none
}
