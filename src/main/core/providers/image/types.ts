// Result URLs live 10 min – 24 h: adapters write every result to disk right away.

import type { Clock, ImageId, LocalizedText, Logger } from '@shared/common'
import type {
  ConceptImageProgress,
  ConceptImageRequest,
  ConceptImageResult,
  ImageCost,
  ImageMime,
  ImageModelDescriptor,
  ImageProviderCatalog,
  ImageTaskRecord,
  ViewSlot
} from '@shared/domain/image'
import type { ImageProviderId } from '@shared/domain/provider'
import type { ImageSettings, SecretSlot, SecretTestResult } from '@shared/domain/settings'
import type { DownloadOptions, DownloadResult, FetchLike } from '../../../net/types'
import type { SecretReader } from '../../../secrets/types'

export interface ImageProviderContext {
  fetch: FetchLike
  download(options: DownloadOptions): Promise<DownloadResult>
  secrets: SecretReader
  settings: ImageSettings
  /** Tripo region with its base URL and key slot; null without a Tripo configuration and for other providers. */
  tripo: { region: string; baseUrl: string; slot?: SecretSlot } | null
  log: Logger
  signal: AbortSignal
  clock: Clock
  tempDir: string
  onTaskCreated?: (taskId: string, region: string | null) => void
  /** The task succeeded at the provider, downloads follow. */
  onTaskSettled?: (taskId: string) => void
  /** Expected and listed views of a multiview task, reported before the download. */
  onResultsListed?: (listing: { expected: ViewSlot[]; listed: ViewSlot[] }) => void
  haveResult?: (view: ViewSlot) => boolean
}

export interface ResolvedImageRef {
  imageId: ImageId
  path: string
  mime: ImageMime
  width: number
  height: number
  hasAlpha: boolean
  bytes: number
  role: 'subject' | 'style' | 'pose' | 'view'
}

export interface ImageRunRequest {
  request: ConceptImageRequest
  model: ImageModelDescriptor
  /** `generate`: `request.prompt` verbatim. `edit`: the expanded template, empty only for `multiview_native`. */
  prompt: string
  negativePrompt: string | null
  refs: ResolvedImageRef[]
}

export interface ImageRunFile {
  path: string
  mime: ImageMime
  view: ViewSlot | null
}

export interface ImageRunResult {
  files: ImageRunFile[]
  /** Images the provider listed that could not be saved. */
  lost: number
}

export type Progress = (p: Omit<ConceptImageProgress, 'requestId'>) => void

export interface ImageProvider {
  readonly id: ImageProviderId
  catalog(): ImageProviderCatalog
  /** Problems that rule out the request for this model; empty = ok. Pure. */
  validate(run: ImageRunRequest): Array<{ code: string; message: LocalizedText }>
  /** null = unknown. Pure. */
  estimateCost(request: ConceptImageRequest): ImageCost | null
  /** Writes the results into `outDir` (absolute, exists). Throws `AppFailure`. */
  run(
    run: ImageRunRequest,
    outDir: string,
    ctx: ImageProviderContext,
    onProgress?: Progress
  ): Promise<ImageRunResult>
  /** Absent for Tripo: the 3D adapter tests its key. */
  testKey?(ctx: ImageProviderContext): Promise<SecretTestResult>
  /** Collects a task created earlier. Absent when the provider's calls cannot be asked again. */
  resume?(taskId: string, outDir: string, ctx: ImageProviderContext, onProgress?: Progress): Promise<ImageRunResult>
}

export interface ConceptImageService {
  generate(request: ConceptImageRequest, onProgress: (p: ConceptImageProgress) => void): Promise<ConceptImageResult>
  estimate(request: ConceptImageRequest): ImageCost | null
  cancel(requestId: string): void
  /** Open tasks first, then the latest settled ones. */
  listTasks(): ImageTaskRecord[]
  /** One ledger row of any age. `active` = this process is working on it. */
  task(requestId: string): { record: ImageTaskRecord | null; active: boolean }
  /** Collects a task with a known provider id; a `partial` one downloads the missing views only. */
  resume(requestId: string, onProgress: (p: ConceptImageProgress) => void): Promise<ConceptImageResult>
  dismissTask(requestId: string): void
  start(): string[]
}
