// Images and masks stay in the worker, addressed by handle id. `null` limits = generic 1024² PNG.

import type { Rect } from '@shared/common'
import type { PartSheetCheckOptions } from '@shared/domain/parts'
import type { SheetSplitOutcome } from './image/sheet'
import type { PartSheetReport } from './image/partsChecks'
import type {
  ImageAutofixId,
  ImageFinding,
  ImagePrepOptions,
  ImagePrepResult,
  MaskSource,
  PrepLimits,
  ViewScaleMode,
  ViewSlot
} from '@shared/domain/image'

export interface WorkerImage {
  id: string
  width: number
  height: number
  hasAlpha: boolean
  mime: string
}

export interface WorkerMask {
  id: string
  source: MaskSource
}

export type WorkerFix = Extract<ImageAutofixId, 'remove-islands' | 'strip-outline' | 'harden-bottom-edge'>

export interface ImageAdjustment {
  /** Above 1 brightens. */
  gamma: number
  /** Levels, 0..255 */
  black: number
  white: number
}

export interface ImagePrepApi {
  init(cfg: { ortBaseUrl: string; modelUrl: string }): Promise<void>

  // input
  /** Applies EXIF orientation and caps the long side at 4096. `name` is used in error messages. */
  decode(data: ArrayBuffer, name: string | null): Promise<WorkerImage>
  encodeSource(imageId: string): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number; hasAlpha: boolean }>
  release(id: string): Promise<void>

  // matting
  removeBackground(imageId: string, opt: ImagePrepOptions['matting']): Promise<WorkerMask>

  // manual edits, each returns the dirty rect. `points` = x, y, pressure triples in image pixels.
  brush(maskId: string, stroke: { points: Float32Array; radius: number; hardness: number; mode: 'restore' | 'erase' }): Promise<Rect>
  wand(maskId: string, seed: { x: number; y: number }, opt: { tolerance: number; mode: 'add' | 'subtract' }): Promise<Rect>
  keepComponentAt(maskId: string, at: { x: number; y: number } | 'largest'): Promise<Rect>
  morph(maskId: string, op: 'grow' | 'shrink' | 'feather', px: number): Promise<Rect>
  undo(maskId: string): Promise<Rect | null>
  adjust(imageId: string, a: ImageAdjustment | null): Promise<void>
  autoLevels(imageId: string, maskId: string | null): Promise<ImageAdjustment | null>
  flipHorizontal(imageId: string): Promise<void>

  // measuring and output
  measure(imageId: string, maskId: string | null, limits: PrepLimits | null): Promise<ImageFinding[]>
  applyAutofix(imageId: string, maskId: string, fix: WorkerFix): Promise<Rect | null>
  /** mask or own alpha → refine → decontaminate → frame → encode within `limits.image` → measure */
  prepare(imageId: string, maskId: string | null, options: ImagePrepOptions, limits: PrepLimits | null): Promise<ImagePrepResult>

  /** Any window (source pixels, may reach outside) at `width × height`. `maskId` null = the picture itself. */
  previewRegion(imageId: string, maskId: string | null, region: Rect, width: number, height: number, decontaminate: boolean): Promise<ImageBitmap>

  // multi-view
  splitSheet(imageId: string, maskId: string): Promise<SheetSplitOutcome>
  checkPartSheet(imageId: string, maskId: string, options: PartSheetCheckOptions): Promise<PartSheetReport>
  /** `erase`: areas painted with the background and removed from the mask, in image coordinates. */
  cropToNew(imageId: string, maskId: string, rect: Rect, erase?: readonly Rect[]): Promise<{ imageId: string; maskId: string }>
  checkViews(
    views: Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>>,
    scaleMode: ViewScaleMode,
    limits: PrepLimits | null
  ): Promise<ImageFinding[]>
  /** All at one scale, for the views of one sheet. */
  prepareViews(
    views: Partial<Record<ViewSlot, { imageId: string; maskId: string | null }>>,
    options: ImagePrepOptions,
    limits: PrepLimits | null
  ): Promise<Partial<Record<ViewSlot, ImagePrepResult>>>
}
