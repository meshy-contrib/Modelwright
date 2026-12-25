import { detailsOf } from '../common'
import type { ImageId, IsoDateTime, LocalizedText, Rect, AppError } from '../common'
import type { AssetTypeId, StyleId } from './preset'
import type { Currency, ImageProviderId, MainlandAvailability, Model3dProviderId, MultiviewCaps, PoseHint, ProviderImageSpec } from './provider'

// views

/** The UI shows the first four, some providers take the others too. `left` = the subject's own left side faces the camera. */
export type ViewSlot = 'front' | 'left' | 'back' | 'right' | 'top' | 'bottom' | 'left_front' | 'right_front'

/** Canonical order: 0°, 90°, 180°, 270°. */
export const UI_VIEW_SLOTS = ['front', 'left', 'back', 'right'] as const satisfies readonly ViewSlot[]

export const VIEW_SLOTS = [
  'front',
  'left',
  'back',
  'right',
  'top',
  'bottom',
  'left_front',
  'right_front'
] as const satisfies readonly ViewSlot[]

/** Scale of the views of one object: `independent` = relative to each canvas, `sharedHeight` = pixels of one sheet. */
export type ViewScaleMode = 'independent' | 'sharedHeight'

// stored images

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp'

export type InputImageKind = 'source' | 'prepared' | 'concept'

export type ImageOrigin =
  | { type: 'file'; name: string }
  | { type: 'clipboard' }
  | { type: 'url'; url: string }
  | { type: 'prepared'; sourceImageId: ImageId | null }
  /** `tileImageId` = the panel as cut out of the sheet */
  | { type: 'sheet_split'; sourceImageId: ImageId; view: ViewSlot | null; tileImageId?: ImageId | null }
  /** `collect` = which result of which task (Tripo native multiview) */
  | { type: 'concept'; provider: ImageProviderId; model: string; template: ConceptTemplateId; prompt: string; view: ViewSlot | null; collect?: TaskResultIdentity }
  | { type: 'provider_render'; provider: Model3dProviderId }

/** Identifies one result of a provider task (Tripo: by view slot, its signed URLs change on every query). */
export interface TaskResultIdentity {
  requestId: string
  remoteTaskId: string
  key: ViewSlot
}

export interface InputImage {
  id: ImageId
  kind: InputImageKind
  path: string
  /** `m3d-asset://lib/<path>` */
  url: string
  mime: ImageMime
  width: number
  height: number
  bytes: number
  hasAlpha: boolean
  sha256: string
  origin: ImageOrigin
  prep: ImagePrepSummary | null
  createdAt: IsoDateTime
}

// preparation (image worker)

export type PrepBackground = 'white' | 'gray' | 'black' | 'transparent'

export type MattingModelId = 'u2netp'

export type MaskSource = 'input-alpha' | 'flood' | MattingModelId | 'cloud' | 'manual'

export interface ImagePrepOptions {
  provider: Model3dProviderId | null
  matting: {
    /** `auto` = input alpha, else flood fill on a plain border, else the matting model. */
    method: 'auto' | 'flood' | MattingModelId | 'none'
    refine: boolean
    decontaminate: boolean
  }
  frame: {
    /** Output side in pixels: 1024, or 2048 for HD textures. */
    size: number
    /** Share of the canvas the longer side fills, 0.5..1. */
    foregroundRatio: number
    /** `auto` = white, or mid-grey for a subject with a very bright rim. */
    background: PrepBackground | 'auto'
    /** Alpha 0..255 above which a pixel is subject. */
    alphaThreshold: number
    /** false = enlarge up to the provider's minimum at most. */
    allowUpscale: boolean
  }
}

export interface ImagePrepSummary {
  options: ImagePrepOptions
  maskSource: MaskSource
  background: PrepBackground
  foregroundRatio: number
  /** In source pixels. */
  sourceBBox: Rect | null
  manualEdits: boolean
}

export interface PrepLimits {
  image: ProviderImageSpec
  multiview: MultiviewCaps | null
}

/** Store the source image first, then this one, and put its id into `findings[].imageId` before `preflight:run`. */
export interface ImagePrepResult {
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
  hasAlpha: boolean
  summary: ImagePrepSummary
  findings: ImageFinding[]
}

/** Perspective, pose, transparency, text and swapped-view ids come from the vision review in main. */
export type ImageFindingId =
  | 'res.below_min'
  | 'res.subject_low'
  | 'file.over_limit'
  | 'subject.touches_edge'
  | 'subject.too_small'
  | 'subject.multiple'
  | 'mask.empty'
  | 'mask.full'
  | 'mask.uncertain'
  | 'bg.busy'
  | 'bg.low_separation'
  | 'sharpness.blurry'
  | 'exposure.under'
  | 'exposure.over'
  | 'exposure.low_contrast'
  | 'lighting.cast_shadow'
  | 'input.looks_like_sheet'
  | 'subject.extreme_aspect'
  | 'color.grayscale'
  | 'geometry.perspective'
  | 'pose.not_a_or_t'
  | 'material.transparent_or_reflective'
  | 'content.text_or_watermark'
  | 'multiview.front_missing'
  | 'multiview.too_few'
  | 'multiview.duplicate'
  | 'multiview.lookalike'
  | 'multiview.height_mismatch'
  | 'multiview.width_mismatch'
  | 'multiview.silhouette_mismatch'
  | 'multiview.color_drift'
  | 'multiview.swapped'
  | 'multiview.same_side'

export const IMAGE_AUTOFIX_IDS = [
  'crop-reframe',
  'keep-largest',
  'remove-islands',
  'auto-levels',
  'harden-bottom-edge',
  'reencode',
  'split-sheet',
  'use-flood',
  'mirror',
  'strip-outline'
] as const

export type ImageAutofixId = (typeof IMAGE_AUTOFIX_IDS)[number]

export interface ImageFinding {
  id: ImageFindingId
  severity: 'block' | 'warn' | 'info'
  /** `local` = image worker, `cloud` = vision review. */
  where: 'local' | 'cloud'
  imageId: ImageId | null
  view: ViewSlot | null
  value: number | null
  threshold: number | null
  autofix: ImageAutofixId | null
}

// concept images

export type ConceptTemplateId =
  | 'text_to_concept' // T1: text to one 3D-ready concept image
  | 'clean_up' // T2: sketch or photo to a clean reference
  | 'extract_subject' // T3: cut one object out of a scene and complete it
  | 'turnaround_sheet' // T4: four views in one wide image, split locally
  | 'single_view' // T5: one extra view per call from an approved front image
  | 'repose' // T6: A-pose or T-pose
  | 'delight' // T7: remove baked lighting
  | 'restyle' // T8: redraw in a target art style
  | 'multiview_native' // endpoint that returns four separate views
  | 'custom' // prompt used verbatim

export type ImageAspectRatio = '1:1' | '3:4' | '4:3' | '2:3' | '3:2' | '9:16' | '16:9' | '21:9' | '3:1' | '4:1'
export type ImageResolutionTier = '1K' | '1.5K' | '2K' | '4K'
/** `transparent` falls back to white plus local matting where unsupported. */
export type ImageBackground = 'opaque' | 'transparent' | 'auto'
export type ImageQualityTier = 'draft' | 'standard' | 'high'

export interface ConceptImageRef {
  imageId: ImageId
  role: 'subject' | 'style' | 'pose' | 'view'
}

interface ConceptRequestBase {
  requestId: string
  provider: ImageProviderId
  model: string
  aspectRatio: ImageAspectRatio
  resolutionTier: ImageResolutionTier
  background: ImageBackground
  count: number
  seed: number | null
  quality: ImageQualityTier
  assetType: AssetTypeId | null
  style: StyleId | null
}

export interface ConceptGenerateRequest extends ConceptRequestBase {
  task: 'generate'
  /** Complete prompt in the model's `promptLang`, sent verbatim. */
  prompt: string
  negativePrompt: string | null
}

export interface ConceptEditRequest extends ConceptRequestBase {
  task: 'edit'
  template: Exclude<ConceptTemplateId, 'text_to_concept'>
  refs: ConceptImageRef[]
  prompt: string
  negativePrompt: string | null
  view: ViewSlot | null
  pose: PoseHint | null
}

export type ConceptImageRequest = ConceptGenerateRequest | ConceptEditRequest

export interface ConceptImageResult {
  requestId: string
  images: InputImage[]
  views: Partial<Record<ViewSlot, ImageId>> | null
  collection: ImageTaskCollection | null
  /** Images that were generated but could not be saved. Missing views are in `collection`. */
  lost: number
}

export interface ImageTaskCollection {
  expected: ViewSlot[]
  listed: ViewSlot[] | null
  /** Union over all answers. */
  everListed: ViewSlot[]
  collected: Partial<Record<ViewSlot, ImageId>>
  /** Views whose bytes changed on a later download; the stored image is kept. */
  conflicts: Array<{ view: ViewSlot }>
}

export type CollectionGapReason =
  | 'download_failed'
  | 'not_returned'
  | 'no_longer_listed'
  | 'not_asked'

export function collectionGaps(collection: ImageTaskCollection): Array<{ view: ViewSlot; reason: CollectionGapReason }> {
  return collection.expected
    .filter((view) => collection.collected[view] === undefined)
    .map((view) => ({
      view,
      reason:
        collection.listed === null
          ? 'not_asked'
          : collection.listed.includes(view)
            ? 'download_failed'
            : collection.everListed.includes(view)
              ? 'no_longer_listed'
              : 'not_returned'
    }))
}

export interface ImageCost {
  amount: number
  currency: Currency | 'credits'
}

/** `unknown` = the creation may have happened, `partial` = some views of a Tripo native multiview are missing. */
export interface ImageTaskRecord {
  requestId: string
  provider: ImageProviderId
  model: string
  template: ConceptTemplateId
  region: string | null
  keyFingerprint: string | null
  remoteTaskId: string | null
  status: 'running' | 'resumed' | 'succeeded' | 'partial' | 'failed' | 'unknown'
  open: boolean
  request: ConceptImageRequest | null
  prompt: string
  imageIds: ImageId[]
  views: Partial<Record<ViewSlot, ImageId>> | null
  error: AppError | null
  collection: ImageTaskCollection | null
  createdAt: IsoDateTime
  finishedAt: IsoDateTime | null
}

export function knownTaskId(task: Pick<ImageTaskRecord, 'remoteTaskId' | 'error'>): string | null {
  if (task.remoteTaskId !== null) return task.remoteTaskId
  const id = task.error === null ? null : detailsOf(task.error)['taskId']
  return typeof id === 'string' && id.length > 0 ? id : null
}

export interface ConceptImageProgress {
  requestId: string
  stage: 'uploading' | 'queued' | 'generating' | 'downloading'
  progress: number | null
}

export interface ImageRefSpec {
  accept: ImageMime[]
  maxBytes: number | null
  /** width × height, null = undocumented */
  maxPixels: number | null
  /** width / height, null = undocumented */
  aspect: { min: number; max: number } | null
}

export interface ImageModelDescriptor {
  id: string
  label: LocalizedText
  default: boolean
  /** 0 = text only */
  maxRefs: number
  /** Limits the references are resized and re-encoded to; null when `maxRefs` is 0. */
  refImage: ImageRefSpec | null
  /** `native-i2i-alpha-input` = only when the single input has alpha, `prompt` = best effort. */
  transparent: 'native' | 'native-i2i-alpha-input' | 'prompt' | 'none'
  tiers: ImageResolutionTier[]
  aspectRatios: ImageAspectRatio[]
  maxCount: number
  promptLang: 'zh' | 'en' | 'any'
  maxPromptChars: number | null
  negativePrompt: boolean
  nativeTemplates: ConceptTemplateId[]
  /** List price per image at the `standard` tier, null = unknown. `from` = starting price. */
  price: { amount: number; currency: Currency | 'credits'; from?: boolean } | null
  retiresAt: string | null
  /** Deprecated since this ISO date but still served. */
  deprecated?: { since: string; replacement: string | null }
  note?: LocalizedText
}

export type ImageDialect = 'openai' | 'ark' | 'dashscope' | 'siliconflow' | 'zhipu' | 'custom'

export interface ImageProviderProfile {
  id: ImageDialect | 'default'
  label: LocalizedText
  baseUrl: string
  models: ImageModelDescriptor[]
  homepage?: string
  mainlandChina?: MainlandAvailability
}

export interface ImageProviderCatalog {
  id: ImageProviderId
  label: LocalizedText
  /** Page where API keys are created, for a provider with one endpoint; else per profile. */
  homepage?: string
  mainlandChina?: MainlandAvailability
  profiles: ImageProviderProfile[]
  customEndpoint: boolean
  /** Assumed for a model id found in no profile; null when `customEndpoint` is false. */
  unlistedModel: ImageModelDescriptor | null
  /** Secret slot of the key; tripo-image shares `tripo`. */
  secretSlot: string
}
