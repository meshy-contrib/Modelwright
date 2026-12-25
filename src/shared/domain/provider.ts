// Cloud providers: ids, capability catalog, normalised requests, task handles, cost and balance.
// Provider-specific knobs travel in `extra` and are merged into the wire body as they are.

import type { AppError, ImageId, IsoDateTime, JsonObject, JsonValue, LocalizedText, VersionId } from '../common'
import type { ViewSlot } from './image'
import type { AppSettings, KeySlot, SecretStatus } from './settings'

// ids

/** `demo` is the offline provider with bundled models. */
export type Model3dProviderId = 'tripo' | 'meshy' | 'hunyuan' | 'demo'
/** `tripo-image` uses the Tripo key and region. */
export type ImageProviderId = 'openai-compat' | 'tripo-image' | 'gemini'
export type LlmProviderId = 'anthropic' | 'openai-compat'
export type ProviderFamily = 'model3d' | 'image' | 'llm'

export const MODEL3D_PROVIDER_IDS = ['tripo', 'meshy', 'hunyuan', 'demo'] as const satisfies readonly Model3dProviderId[]
export const IMAGE_PROVIDER_IDS = ['openai-compat', 'tripo-image', 'gemini'] as const satisfies readonly ImageProviderId[]
export const LLM_PROVIDER_IDS = ['anthropic', 'openai-compat'] as const satisfies readonly LlmProviderId[]

export type ProviderRef =
  | { family: 'model3d'; id: Model3dProviderId }
  | { family: 'image'; id: ImageProviderId }
  | { family: 'llm'; id: LlmProviderId }

// operations and enumerations

export type CloudOp =
  | 'text_to_3d'
  | 'image_to_3d'
  | 'multiview_to_3d'
  | 'texture'
  | 'remesh'
  | 'rig'
  | 'animate'
  | 'convert'
  | 'segment'

export const CLOUD_OPS = [
  'text_to_3d',
  'image_to_3d',
  'multiview_to_3d',
  'texture',
  'remesh',
  'rig',
  'animate',
  'convert',
  'segment'
] as const satisfies readonly CloudOp[]

export type GenerateOp = 'text_to_3d' | 'image_to_3d' | 'multiview_to_3d'
export type PostOp = Exclude<CloudOp, GenerateOp>

export function isGenerateOp(op: CloudOp): op is GenerateOp {
  return op === 'text_to_3d' || op === 'image_to_3d' || op === 'multiview_to_3d'
}

/** `zip` is the download of Hunyuan's OBJ result. */
export type ModelFileFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl' | 'usdz' | '3mf' | 'ply' | 'blend' | 'zip'

/** Tripo returns `quad` output as FBX. */
export type Topology = 'triangle' | 'quad'

export type TextureQuality = 'fast' | 'standard' | 'detailed' | 'extreme'
export type GeometryQuality = 'standard' | 'detailed'
export type PoseHint = 'a-pose' | 't-pose'

export const RIG_TYPES = ['biped', 'quadruped', 'hexapod', 'octopod', 'avian', 'serpentine', 'aquatic'] as const
export type RigType = (typeof RIG_TYPES)[number]
/** `provider` = the provider's own bone names, the ones Tripo's retarget accepts. */
export type SkeletonSpec = 'provider' | 'mixamo'
export type ForwardAxis = '+x' | '-x' | '+y' | '-y'

// capability catalog (data)

export interface IntRange {
  min: number
  max: number
}

export type Model3dFeature =
  | 'texture'
  | 'pbr'
  | 'quad'
  | 'low_poly'
  | 'parts'
  | 'geometry_detailed'
  | 'texture_fast'
  | 'texture_detailed'
  | 'texture_extreme'
  | 'auto_size'
  | 'pose'
  | 'delight'
  | 'seed'
  | 'texture_seed'
  | 'negative_prompt'
  | 'enhance_input'

export interface Model3dDescriptor {
  /** Wire value, e.g. "v3.1-20260211". */
  id: string
  label: LocalizedText
  family: 'high_detail' | 'low_poly'
  status: 'stable' | 'preview' | 'deprecated'
  default: boolean
  ops: GenerateOp[]
  features: Model3dFeature[]
  /** Triangles, null = no numeric control. */
  faces: IntRange | null
  facesQuad: IntRange | null
  facesLowPoly: IntRange | null
  facesLowPolyQuad: IntRange | null
  facesDetailedMax: number | null
  /** Median, null = unknown. */
  typicalSeconds: { untextured: number | null; textured: number | null }
  /** Formats the same task can return on top (`alsoFormats`), null = none. */
  extraFormats: { formats: ModelFileFormat[]; max: number } | null
  defaults: GenerationParams
}

export interface OpModelOption {
  id: string
  label: LocalizedText
  default: boolean
  note: LocalizedText | null
}

export interface SourceCaps {
  task: boolean
  upload: boolean
  url: boolean
  formats: ModelFileFormat[]
  /** Bytes, null = undocumented. */
  maxBytes: number | null
  taskOps: CloudOp[]
}

export interface AnimationPreset {
  /** "preset:walk" (Tripo) or a Meshy action id as a string. */
  id: string
  label: LocalizedText
  category: string | null
  rigModels: string[] | null
  rigTypes: RigType[] | null
}

export type ConvertOption =
  | 'quad'
  | 'targetFaces'
  | 'textureSize'
  | 'textureFormat'
  | 'pivotToBottomCenter'
  | 'flattenBottom'
  | 'scaleFactor'
  | 'forwardAxis'
  | 'withAnimation'
  | 'animateInPlace'
  | 'packUv'
  | 'bake'

export interface Model3dOpCaps {
  texture?: {
    source: SourceCaps
    models: OpModelOption[]
    promptModes: Array<'text' | 'image' | 'multiview'>
    /** Formats of the reference images when they differ from `image.accept`. */
    imageAccept?: Array<'png' | 'jpeg' | 'webp'>
    styleImage: boolean
    promptMaxChars: number
    qualities: TextureQuality[]
    pbr: boolean
  }
  remesh?: {
    source: SourceCaps
    modes: Array<{
      mode: RemeshMode
      faces: IntRange | null
      facesQuad: IntRange | null
      facesRequired: boolean
      bakeTextures: boolean
    }>
    quad: boolean
  }
  rig?: {
    source: SourceCaps
    models: OpModelOption[]
    rigTypes: RigType[]
    autoDetect: boolean
    /** Free "can this be rigged?" check (Tripo `animate_prerigcheck`). */
    precheck?: boolean
    skeletons: SkeletonSpec[]
    outFormats: Array<'glb' | 'fbx'>
    /** Set where the provider's FBX loses something its GLB keeps. */
    defaultOutFormat?: 'glb' | 'fbx'
    maxFaces: number | null
    requiresTextured: boolean
    /** Takes the character's height (Meshy `height_meters`, 1.7 m by default). */
    heightMeters?: boolean
  }
  animate?: {
    source: SourceCaps
    presetSource: 'catalog' | 'api'
    presets: AnimationPreset[]
    maxPerTask: number
    outFormats: Array<'glb' | 'fbx'>
    inPlace: boolean
    textMotion?: TextMotionCaps | null
  }
  convert?: {
    source: SourceCaps
    formats: ModelFileFormat[]
    riggedFormats: ModelFileFormat[]
    options: ConvertOption[]
    textureSizeMax: number | null
    textureFormats: Array<'png' | 'jpeg'>
    /** Tripo: FBX only. */
    quadFormats: ModelFileFormat[]
  }
  segment?: {
    source: SourceCaps
    models: OpModelOption[]
  }
}

export interface MultiviewCaps {
  /** Empty = unlabelled images (Meshy takes the first as front). */
  views: ViewSlot[]
  required: ViewSlot[]
  min: number
  max: number
  modelViews: Record<string, ViewSlot[]>
  accept: Array<'png' | 'jpeg' | 'webp'> | null
  /** Sum of all views (Hunyuan 6 MB). */
  maxTotalBytes: number | null
  /** Sum of the base64 of all views (Hunyuan 8 MB). */
  maxTotalBase64Bytes: number | null
}

export interface ProviderImageSpec {
  accept: Array<'png' | 'jpeg' | 'webp'>
  prefer: 'png' | 'jpeg'
  minSide: number
  /** Pixels, null = undocumented. */
  maxSide: number | null
  maxBytes: number
  maxBase64Bytes: number | null
  /** Side of the prepared square image in pixels. */
  size: number
  /** Share of the canvas the subject's longer side fills, 0..1. */
  foregroundRatio: number
}

export interface ConcurrencyPool {
  id: string
  label: LocalizedText
  defaultLimit: number
}

/**
 * Access from mainland China: `direct` = domestic endpoint, `proxy` = endpoint abroad that needs a proxy,
 * `unavailable` = the official API is closed there. The value of a region or profile overrides the catalog's.
 */
export type MainlandAvailability = 'direct' | 'proxy' | 'unavailable'

export interface ProviderRegion {
  id: string
  label: LocalizedText
  baseUrl: string
  /** Console that creates this region's keys. A key works in one region only. */
  console?: string
  mainlandChina?: MainlandAvailability
}

export interface CredentialMode {
  id: string
  label: LocalizedText
  slots: KeySlot[]
  /** Prefix of the first slot's value ("tsk_", "msy_", "sk-"). */
  keyPrefix: string | null
  /** null = every op */
  ops: CloudOp[] | null
  models: string[] | null
  region?: string
}

export interface ExtraParamSpec {
  op: CloudOp
  key: string
  label: LocalizedText
  type: 'boolean' | 'number' | 'enum' | 'string'
  values: string[] | null
  /** Whole numbers the provider accepts. */
  range?: IntRange
  default: JsonValue
  note: LocalizedText | null
  /** Sent even when equal to `default`: the provider's default differs by model version (Tripo `delight`). */
  alwaysSent?: true
  /** Generation models that accept the key (Tripo `upscale`: H3.5 only, else a 400), absent = all. */
  models?: readonly string[]
}

export interface Model3dProviderCatalog {
  id: Model3dProviderId
  label: LocalizedText
  homepage: string | null
  mainlandChina?: MainlandAvailability
  regions: ProviderRegion[]
  credentials: CredentialMode[]
  ops: CloudOp[]
  models: Model3dDescriptor[]
  opCaps: Model3dOpCaps
  multiview: MultiviewCaps | null
  /** Characters. `negativeMaxChars: null` = no negative prompt. */
  prompt: { maxChars: number; negativeMaxChars: number | null }
  image: ProviderImageSpec
  /** `pending_only` = cancellable and refunded while queued (Meshy). */
  cancel: 'none' | 'pending_only' | 'any'
  balance: boolean
  /** Tripo: about 300 s. */
  resultUrlTtlSec: number
  /** `moneyByRegion` holds prices known for some regions only. Read both through `unitMoneyOf`. */
  pricing: { unit: CostUnit; unitLabel: LocalizedText; money: UnitMoney | null; moneyByRegion?: Partial<Record<string, UnitMoney>> }
  pools: ConcurrencyPool[]
  pollIntervalMs: number
  taskTimeoutSec: number
  extras: ExtraParamSpec[]
}

export interface LlmModelDescriptor {
  id: string
  label: LocalizedText
  vision: boolean
  structured: 'json_schema' | 'json_object' | 'none'
  default: boolean
  note?: LocalizedText
}

export interface LlmProviderProfile {
  id: string
  label: LocalizedText
  baseUrl: string
  models: LlmModelDescriptor[]
  homepage?: string
  mainlandChina?: MainlandAvailability
  /** No API key needed (a local runtime such as Ollama). A stored key is still sent. */
  keyOptional?: boolean
}

export interface LlmProviderCatalog {
  id: LlmProviderId
  label: LocalizedText
  homepage?: string
  mainlandChina?: MainlandAvailability
  profiles: LlmProviderProfile[]
  customEndpoint: boolean
}

// inputs

/** An uploaded file. `local` = the adapter inlines it at submit time. */
export interface ProviderInputRef {
  provider: Model3dProviderId
  kind: 'token' | 'url' | 'local'
  value: string
  mime: string
  bytes: number
  sha256: string | null
  expiresAt: IsoDateTime | null
  /** Region the token was uploaded to. Tokens are not visible from other regions. */
  region?: string | null
}

export type ImageInput =
  | { kind: 'library'; imageId: ImageId }
  | ResolvedImageInput

export type ResolvedImageInput =
  | { kind: 'provider'; ref: ProviderInputRef }
  | { kind: 'task'; handle: TaskHandle }

/**
 * `version` = the version's own task handle if chainable, else an upload of its file.
 * `previous` = output of the nearest earlier step of the same job, resolved before `submit`.
 */
export type ModelInput =
  | { kind: 'version'; versionId: VersionId }
  | { kind: 'previous' }
  | ResolvedModelInput

export type ResolvedModelInput =
  | { kind: 'task'; handle: TaskHandle }
  | { kind: 'provider'; ref: ProviderInputRef }

// normalised parameters and requests

/** Merged into the wire body last. Keys are the provider's own field names. */
export type ExtraParams = { [key: string]: JsonValue }

/** `null` = provider default. */
export interface GenerationParams {
  model: string
  texture: boolean
  pbr: boolean
  textureQuality: TextureQuality
  geometryQuality: GeometryQuality
  /** Triangles, or quads with quad topology. null = adaptive */
  targetFaces: number | null
  topology: Topology
  lowPoly: boolean
  parts: boolean
  pose: PoseHint | null
  autoSize: boolean
  /** Remove baked lighting from the reference before texturing. */
  delight: boolean | null
  enhanceInput: boolean | null
  seed: number | null
  textureSeed: number | null
  alsoFormats: ModelFileFormat[]
  extra: ExtraParams
}

export interface TextTo3dRequest {
  op: 'text_to_3d'
  provider: Model3dProviderId
  prompt: string
  negativePrompt: string | null
  params: GenerationParams
}

export interface ImageTo3dRequest<I = ImageInput> {
  op: 'image_to_3d'
  provider: Model3dProviderId
  image: I
  params: GenerationParams
}

export interface MultiviewTo3dRequest<I = ImageInput> {
  op: 'multiview_to_3d'
  provider: Model3dProviderId
  /** "left" = the subject's own left side faces the camera. */
  views: Partial<Record<ViewSlot, I>>
  params: GenerationParams
}

export type TexturePrompt<I = ImageInput> =
  | { kind: 'text'; text: string; styleImage: I | null }
  | { kind: 'image'; image: I }
  | { kind: 'multiview'; views: Partial<Record<ViewSlot, I>> }
  | { kind: 'original' }

export interface TextureRequest<I = ImageInput, M = ModelInput> {
  op: 'texture'
  provider: Model3dProviderId
  source: M
  prompt: TexturePrompt<I>
  model: string | null
  pbr: boolean
  textureQuality: TextureQuality
  seed: number | null
  partNames: string[] | null
  extra: ExtraParams
}

export type RemeshMode = 'retopology' | 'decimate'

export interface RemeshRequest<M = ModelInput> {
  op: 'remesh'
  provider: Model3dProviderId
  source: M
  mode: RemeshMode
  targetFaces: number | null
  topology: Topology
  bakeTextures: boolean
  extra: ExtraParams
}

export interface RigRequest<M = ModelInput> {
  op: 'rig'
  provider: Model3dProviderId
  source: M
  rigType: RigType | 'auto'
  skeleton: SkeletonSpec
  outFormat: 'glb' | 'fbx'
  /** Metres (Meshy), null = provider default. */
  heightMeters: number | null
  model: string | null
  extra: ExtraParams
}

/** Entry of `animations` that stands for the clip of `textMotion`. */
export const TEXT_MOTION_PRESET = 'motion:text'

/** Meshy: text-to-motion, then animation with `motion_task_id`. 混元: hy-3d-motion with `retarget_file`. */
export interface TextMotionSpec {
  prompt: string
  durationSec: number | null
}

export interface TextMotionCaps {
  promptMaxChars: number
  duration: { min: number; max: number; step: number; default: number }
  note: LocalizedText
}

/** The source is the `rig` task of the same provider. */
export interface AnimateRequest<M = ModelInput> {
  op: 'animate'
  provider: Model3dProviderId
  source: M
  /** Preset ids, billed per animation. `[TEXT_MOTION_PRESET]` with `textMotion`. */
  animations: string[]
  textMotion?: TextMotionSpec | null
  outFormat: 'glb' | 'fbx'
  inPlace: boolean
  withGeometry: boolean
  extra: ExtraParams
}

/** Conversions chain from the model task, a convert task is not a valid source. */
export interface ConvertRequest<M = ModelInput> {
  op: 'convert'
  provider: Model3dProviderId
  source: M
  format: ModelFileFormat
  quad: boolean
  /** Quads when `quad` is set, else triangles. null = keep */
  targetFaces: number | null
  /** Pixels, null = keep. */
  textureSize: number | null
  /** null = provider default (PNG for FBX) */
  textureFormat: 'png' | 'jpeg' | null
  pivotToBottomCenter: boolean
  flattenBottom: boolean
  scaleFactor: number
  forwardAxis: ForwardAxis | null
  withAnimation: boolean
  animateInPlace: boolean
  packUv: boolean
  bake: boolean
  extra: ExtraParams
}

export type SegmentGranularity = 'simple' | 'balanced' | 'detailed'

export interface SegmentRequest<M = ModelInput> {
  op: 'segment'
  provider: Model3dProviderId
  source: M
  granularity: SegmentGranularity | null
  model: string | null
  extra: ExtraParams
}

export type GenerateRequest<I = ImageInput> = TextTo3dRequest | ImageTo3dRequest<I> | MultiviewTo3dRequest<I>

export type PostOpRequest<I = ImageInput, M = ModelInput> =
  | TextureRequest<I, M>
  | RemeshRequest<M>
  | RigRequest<M>
  | AnimateRequest<M>
  | ConvertRequest<M>
  | SegmentRequest<M>

export type CloudRequest<I = ImageInput, M = ModelInput> = GenerateRequest<I> | PostOpRequest<I, M>

export type ResolvedCloudRequest = CloudRequest<ResolvedImageInput, ResolvedModelInput>

type OmitSource<T> = T extends unknown ? Omit<T, 'source' | 'provider'> : never

export type ChainOpSpec = OmitSource<PostOpRequest<ImageInput, ModelInput>>

export function chainRequest(spec: ChainOpSpec, provider: Model3dProviderId): PostOpRequest {
  return { ...spec, provider, source: { kind: 'previous' } } as PostOpRequest
}

export function isGenerateRequest<R extends { op: CloudOp }>(request: R): request is Extract<R, { op: GenerateOp }> {
  return isGenerateOp(request.op)
}

export function specOf(request: PostOpRequest): ChainOpSpec {
  const { provider: _provider, source: _source, ...spec } = request
  return spec
}

export interface UpstreamFacts {
  /** null = imported or uploaded file */
  op: CloudOp | null
  model: string | null
  textured: boolean
  rigged: boolean
  animated: boolean
  quad: boolean
  rigType?: RigType | null
  skeleton?: SkeletonSpec | null
}

/** FBX unless the provider names another default. */
export function defaultRigOutFormat(rig: { outFormats: ReadonlyArray<'glb' | 'fbx'>; defaultOutFormat?: 'glb' | 'fbx' }): 'glb' | 'fbx' {
  if (rig.defaultOutFormat !== undefined && rig.outFormats.includes(rig.defaultOutFormat)) return rig.defaultOutFormat
  return rig.outFormats.includes('fbx') ? 'fbx' : (rig.outFormats[0] ?? 'glb')
}

export function defaultRigChoice(rig: {
  skeletons: readonly SkeletonSpec[]
  outFormats: ReadonlyArray<'glb' | 'fbx'>
  defaultOutFormat?: 'glb' | 'fbx'
  models: ReadonlyArray<{ id: string; default: boolean }>
}): { skeleton: SkeletonSpec; outFormat: 'glb' | 'fbx'; model: string | null } {
  return { skeleton: rig.skeletons[0] ?? 'provider', outFormat: defaultRigOutFormat(rig), model: rig.models.find((option) => option.default)?.id ?? null }
}

export const UNKNOWN_UPSTREAM: UpstreamFacts = { op: null, model: null, textured: false, rigged: false, animated: false, quad: false }

export function upstreamFactsAfter(request: CloudRequest, before: UpstreamFacts | null): UpstreamFacts {
  const b = before ?? UNKNOWN_UPSTREAM
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return {
        op: request.op,
        model: request.params.model,
        textured: request.params.texture || request.params.pbr,
        rigged: false,
        animated: false,
        quad: request.params.topology === 'quad'
      }
    case 'texture':
      return { ...b, op: 'texture', model: request.model, textured: true }
    case 'remesh':
      // a new mesh loses skin and clips (Tripo, Meshy)
      return { ...b, op: 'remesh', model: null, textured: b.textured && request.bakeTextures, quad: request.topology === 'quad', rigged: false, animated: false }
    case 'rig':
      return { ...b, op: 'rig', model: request.model, rigged: true, rigType: request.rigType === 'auto' ? null : request.rigType, skeleton: request.skeleton }
    case 'animate':
      return { ...b, op: 'animate', model: null, rigged: true, animated: true }
    case 'convert':
      return { ...b, op: 'convert', model: null, quad: b.quad || request.quad }
    case 'segment':
      return { ...b, op: 'segment', model: request.model, rigged: false, animated: false }
  }
}

// validation

export interface ParamIssue {
  code: string
  severity: 'block' | 'warn' | 'info'
  path: string
  message: LocalizedText
  fix: { from: JsonValue; to: JsonValue } | null
}

export interface ParamValidation<R = CloudRequest> {
  ok: boolean
  request: R
  issues: ParamIssue[]
}

// task handle / snapshot / outputs

/** One provider task, stored in the DB so polling resumes after a restart. Only the adapter reads `data`. */
export interface TaskHandle {
  provider: Model3dProviderId
  op: CloudOp
  /** Id of the current stage for multi-stage adapters. */
  taskId: string
  /** Tripo and Hunyuan tasks are not visible from another region. `custom` = the user's own base URL, null = n/a */
  region: string | null
  /** When the provider drops the task (Meshy `expires_at`, Hunyuan 24 h), null = unknown. */
  expiresAt: IsoDateTime | null
  data: JsonObject
}

/** `lost` = not reported by the provider (404, other region, expired) or 5 unreadable polls in a row. */
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'lost'

/** `model_alt` = another format of the primary model, stored as file role `model_export`. */
export type OutputRole =
  | 'model'
  | 'model_alt'
  | 'pbr_model'
  | 'base_model'
  | 'texture'
  | 'thumbnail'
  | 'preview'
  | 'rig'
  | 'animation'
  | 'splat'
  | 'mask'
  | 'other'

/** URLs are short-lived. */
export interface ProviderOutput {
  role: OutputRole
  /** The version's `model` file, one per succeeded snapshot. Converted files are stored as `model_export`. */
  primary: boolean
  url: string
  format: string | null
  /** Tells files of one role apart: texture channel ("base_color"), animation name, view. */
  label: string | null
}

export interface CollectedFile {
  role: OutputRole
  primary: boolean
  path: string
  /** Format by magic bytes. Members of a ZIP are listed one by one. */
  format: string
  bytes: number
  sha256: string
  label: string | null
}

export interface TaskSnapshot {
  handle: TaskHandle
  status: TaskStatus
  /** 0..100 */
  progress: number | null
  progressEstimated: boolean
  /** "preview", "refine", "rig_check", null for single-stage adapters. */
  stage: string | null
  queuePosition: number | null
  /** Credits used so far, final once succeeded. null = not reported */
  creditsUsed: number | null
  /** A billed stage of the chain reported no credits, `creditsUsed` is the known part. */
  creditsPartial?: boolean
  /** The next billed stage has to be created with `advance` (Meshy preview -> refine, Tripo rig-check -> rig). */
  needsAdvance: boolean
  /** `missed` = not reported any more, `unknown` = unreadable answer, `no_output` = succeeded without its file. */
  lostReason: 'missed' | 'unknown' | 'no_output' | null
  outputs: ProviderOutput[]
  error: AppError | null
  nextPollMs: number | null
  /** `{ riggable, rigType }`, size from auto-size, `partNames`… */
  info: JsonObject
}

export interface KeptStageInfo {
  taskId: string
  textured: boolean
  pbr: boolean
  reason: JsonObject
}

export function keptStageOf(info: JsonObject): KeptStageInfo | null {
  const value = info['stageKept']
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v['taskId'] !== 'string' || typeof v['textured'] !== 'boolean' || typeof v['pbr'] !== 'boolean') return null
  const reason = v['reason']
  if (typeof reason !== 'object' || reason === null || Array.isArray(reason)) return null
  return { taskId: v['taskId'], textured: v['textured'], pbr: v['pbr'], reason: reason as JsonObject }
}

export interface SubmitCandidate {
  handle: TaskHandle
  createdAt: IsoDateTime | null
  status: TaskStatus
  creditsUsed: number | null
  summary: string | null
}

// cost and balance

export type CostUnit = 'credits' | 'CNY' | 'USD'
export type Currency = 'CNY' | 'USD'

export interface CostLine {
  label: LocalizedText
  op: CloudOp | null
  amount: number
  /** Bounds when the price depends on something unknown before submission. */
  min: number
  max: number
}

export interface UnitMoney {
  currency: Currency
  perUnit: number
}

export interface CostEstimate {
  provider: string
  unit: CostUnit
  amount: number
  min: number
  max: number
  money: { amount: number; currency: Currency } | null
  lines: CostLine[]
  basis: 'list_price' | 'partial' | 'unknown'
}

/** Price of one unit at the endpoint in use. null for custom base URLs and regions without a published price. */
export function unitMoneyOf(
  catalog: Pick<Model3dProviderCatalog, 'pricing'>,
  endpoint: { region: string | null; customBaseUrl: boolean }
): UnitMoney | null {
  if (endpoint.customBaseUrl) return null
  const { money, moneyByRegion } = catalog.pricing
  const regional = endpoint.region !== null ? moneyByRegion?.[endpoint.region] : undefined
  return regional ?? money
}

export function costMoneyOf(cost: Pick<CostEstimate, 'unit' | 'amount' | 'basis'>, unit: UnitMoney | null): { amount: number; currency: Currency } | null {
  if (unit === null || cost.unit !== 'credits' || cost.basis === 'unknown') return null
  return { amount: Math.round(cost.amount * unit.perUnit * 100) / 100, currency: unit.currency }
}

export interface RigCheckAnswer {
  riggable: boolean
  rigType: string | null
}

export interface RigCheckRecord {
  /** `pending` = started without an answer so far, `error` = no verdict (timeout, provider error). */
  status: 'pass' | 'fail' | 'pending' | 'error'
  rigType: string | null
  checkedAt: string
  /** An earlier pass of the same input, kept while a later check has not passed. */
  lastPass: { checkedAt: string } | null
}

export interface Balance {
  provider: Model3dProviderId
  unit: CostUnit
  available: number
  /** Held by running tasks, null = not reported. */
  frozen: number | null
  fetchedAt: IsoDateTime
}

/** Changes with the account behind a balance: secret write times, region, address. */
export function accountStamp(catalog: Model3dProviderCatalog, secrets: readonly SecretStatus[], settings: AppSettings): string {
  const slots = [...new Set(catalog.credentials.flatMap((mode) => mode.slots))]
  const keys = slots.map((slot) => {
    const status = secrets.find((row) => row.slot === slot)
    return `${slot}:${status?.present === true ? (status.updatedAt ?? 'set') : 'none'}:${status?.region ?? ''}`
  })
  const own = settings.model3d.providers[catalog.id]
  return [...keys, `${own.region}|${own.baseUrl ?? ''}`].join(';')
}

// configuration status

export interface ProviderConfigStatus {
  ref: ProviderRef
  label: LocalizedText
  configured: boolean
  /** Every stored credential failed its last test; an unreachable host does not count. */
  keyRejected: boolean
  credentials: string[]
  ops: CloudOp[] | null
  models: string[] | null
  /** Last four characters of the key. */
  keyHint: string | null
  region: string | null
  baseUrl: string | null
}
