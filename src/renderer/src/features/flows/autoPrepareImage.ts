// decode → store source (re-encoded if needed) → matting, framing, encoding → store prepared picture

import type { ImageFinding, ImageMime, ImageOrigin, InputImage, MaskSource, PrepLimits } from '@shared/domain/image'
import { withoutDismissedSheet } from '../imageprep/sheetDismissals'
import type { Model3dProviderId } from '@shared/domain/provider'
import { readImageHeader } from '@shared/imageHeader'
import { invoke } from '@/ipc/client'
import { defaultPrepOptions, getImagePrepEngine, prepLimitsOf } from '@/features/imageprep/engine'
import type { PrepStage, WorkerImage } from '@/features/imageprep/engine'

export interface PixelSize {
  width: number
  height: number
}

/**
 * `file`: original bytes, type sniffed. `worker`: re-encoded, for formats the library does not keep (AVIF, BMP, GIF)
 * and pictures reduced on decoding (longer side above 4096 px, `reducedFrom` = original size).
 */
export type SourcePlan = { store: 'file'; mime: ImageMime } | { store: 'worker'; reducedFrom: PixelSize | null }

/** Same rule as `storeSource` of the image-prep pipeline. */
export function planSourceStore(bytes: Uint8Array, image: Pick<WorkerImage, 'width' | 'height' | 'mime'>): SourcePlan {
  const header = readImageHeader(bytes)
  // no PNG / JPEG / WebP
  if (header === null || header.mime !== image.mime) return { store: 'worker', reducedFrom: null }
  // reduced by the worker. EXIF rotation swaps the sides, so compare the longer ones
  if (Math.max(header.width, header.height) > Math.max(image.width, image.height)) {
    return { store: 'worker', reducedFrom: { width: header.width, height: header.height } }
  }
  return { store: 'file', mime: header.mime }
}

export interface AutoPrepareProgress {
  stage: PrepStage | 'store'
  fraction: number | null
}

export interface AutoPrepareOptions {
  provider: Model3dProviderId
  limits?: PrepLimits
  origin?: ImageOrigin
  signal?: AbortSignal
  onProgress?: (progress: AutoPrepareProgress) => void
  /** Called once the source is stored, before matting. */
  onSourceStored?: (source: InputImage) => void
}

export interface AutoPrepareResult {
  source: InputImage
  /** Matted, framed, sized for the provider. */
  prepared: InputImage
  findings: ImageFinding[]
  maskSource: MaskSource
  /** Original size when the source was reduced to 4096 px, else null. */
  reducedFrom: PixelSize | null
}

async function prepLimitsFor(provider: Model3dProviderId): Promise<PrepLimits | null> {
  const catalogs = await invoke('providers:catalog')
  const catalog = catalogs.model3d.find((entry) => entry.id === provider)
  return catalog === undefined ? null : prepLimitsOf(catalog)
}

export async function autoPrepareImage(file: Blob, options: AutoPrepareOptions): Promise<AutoPrepareResult> {
  const engine = getImagePrepEngine()
  const name = file instanceof File && file.name.length > 0 ? file.name : null
  const origin: ImageOrigin = options.origin ?? (name !== null ? { type: 'file', name } : { type: 'clipboard' })
  const limits = options.limits ?? (await prepLimitsFor(options.provider))
  const report = options.onProgress

  const original = new Uint8Array(await file.arrayBuffer())
  const image = await engine.decode(original, name, { keep: true, signal: options.signal, onProgress: report })
  try {
    report?.({ stage: 'store', fraction: null })
    // `file.type` may be wrong
    const plan = planSourceStore(original, image)
    const stored =
      plan.store === 'worker'
        ? await engine.encodeSource(image.id, { signal: options.signal })
        : { bytes: original, mime: plan.mime, width: image.width, height: image.height, hasAlpha: image.hasAlpha }
    const source = await invoke('images:store', {
      kind: 'source',
      bytes: stored.bytes,
      mime: stored.mime,
      width: stored.width,
      height: stored.height,
      hasAlpha: stored.hasAlpha,
      origin,
      prep: null
    })
    options.onSourceStored?.(source)

    // null mask: flood fill on plain backgrounds, else the matting model
    // the decoded size sets the canvas when a provider has no fixed size (defaults.ts)
    const result = await engine.prepare(image.id, null, defaultPrepOptions(options.provider, limits, { width: image.width, height: image.height }), limits, {
      signal: options.signal,
      onProgress: report
    })
    report?.({ stage: 'store', fraction: null })
    const prepared = await invoke('images:store', {
      kind: 'prepared',
      bytes: result.bytes,
      mime: result.mime,
      width: result.width,
      height: result.height,
      hasAlpha: result.hasAlpha,
      origin: { type: 'prepared', sourceImageId: source.id },
      prep: result.summary
    })
    const findings = withoutDismissedSheet(prepared.id, result.findings.map((finding) => ({ ...finding, imageId: prepared.id })))
    return {
      source,
      prepared,
      findings,
      maskSource: result.summary.maskSource,
      reducedFrom: plan.store === 'worker' ? plan.reducedFrom : null
    }
  } finally {
    void engine.release(image.id).catch(() => undefined)
  }
}
