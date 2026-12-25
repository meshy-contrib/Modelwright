// 3D provider adapter contract: submit -> handle, poll -> snapshot, (advance -> handle,) collect -> local files.
// `submit` and `advance` send one billed request each, detached from `ctx.signal` and without retries, and throw
// `submit_indeterminate` when its outcome is unknown. `validate`, `estimateCost` and `poolOf` are pure.

import type { AppError, Clock, Logger } from '@shared/common'
import type {
  AnimationPreset,
  Balance,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  Model3dProviderCatalog,
  Model3dProviderId,
  ParamValidation,
  ProviderInputRef,
  ResolvedCloudRequest,
  ResolvedModelInput,
  RigCheckAnswer,
  SubmitCandidate,
  TaskHandle,
  TaskSnapshot,
  UpstreamFacts
} from '@shared/domain/provider'
import type { Model3dProviderSettings, SecretSlot, SecretTestResult } from '@shared/domain/settings'
import type { DownloadOptions, DownloadResult, FetchLike, TransferProgress } from '../../../net/types'
import type { SecretReader } from '../../../secrets/types'

export interface ProviderCache {
  get<T>(key: string): Promise<T | null>
  /** `ttlMs` omitted = no expiry. JSON values. */
  set<T>(key: string, value: T, ttlMs?: number): Promise<void>
  delete(key: string): Promise<void>
}

export interface ProviderContext {
  fetch: FetchLike
  /** A fresh connection per request (net/once.ts). */
  fetchOnce: FetchLike
  download(options: DownloadOptions): Promise<DownloadResult>
  secrets: SecretReader
  settings: Model3dProviderSettings
  rememberRegion(region: string, slot?: SecretSlot): Promise<void>
  cache: ProviderCache
  log: Logger
  /** Aborts on stop or app quit. Creation requests ignore it once sent. */
  signal: AbortSignal
  clock: Clock
  /** Folders that local input files may come from. */
  localInputRoots: readonly string[]
  resourcesDir: string
  appVersion: string
}

export interface LocalInputFile {
  path: string
  mime: string
  bytes: number
  sha256: string
  purpose: 'image' | 'model'
}

export type CancelOutcome =
  | 'cancelled'
  /** No cancel endpoint: the task keeps running and can be billed. */
  | 'not_supported'
  | 'too_late'

export type ReconcileOutcome =
  /** `free`: the request could only have created a free task (rig pre-check). */
  | { result: 'not_created'; free?: boolean }
  | { result: 'ambiguous'; candidates: SubmitCandidate[] }
  | { result: 'unsupported' }

/** Account a creation goes to. `id` = provider, address / region and key fingerprint. */
export interface ProviderAccount {
  id: string
  /** Tripo `cn` / `global`, `custom` for a base-URL override, null = no regions. */
  region: string | null
}

export interface Model3dProvider {
  readonly id: Model3dProviderId

  catalog(): Model3dProviderCatalog

  /**
   * Clamps ranges, resolves conflicts and blocks what cannot work. Idempotent, accepts unresolved sources.
   * `upstream` = facts about the source of a post op; rules that need them are skipped without.
   */
  validate<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R>

  estimateCost(requests: readonly CloudRequest[]): CostEstimate

  poolOf(request: CloudRequest): string

  /** Uploads a file (Tripo), or returns a `local` ref for providers that inline it (Meshy, Hunyuan). */
  prepareInput(file: LocalInputFile, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef>

  submit(request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle>

  /** Creates the next stage after a snapshot with `needsAdvance`; `handle` = the finished stage. */
  advance?(handle: TaskHandle, request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle>

  /** List price of the stages `advance` creates after `handle`, 0 for the last one. */
  creditsAhead?(handle: TaskHandle, request: CloudRequest): number

  /** The billed stage before `handle`, `advance` can follow it again. null = none, or its result is about to expire. */
  earlierStage?(handle: TaskHandle, nowMs: number): TaskHandle | null

  /**
   * Finished stage as the final result when `advance` was rejected (Meshy text-to-3D: the untextured preview).
   * null = the stage has no result to keep.
   */
  keepStage?(handle: TaskHandle, reason: AppError): TaskHandle | null

  /** Throws retryable failures; a failed task is returned as `failed`, a vanished one as `lost`. */
  poll(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot>

  /** Up to 100 handles (Tripo `/tasks/list`), results in input order. */
  pollMany?(handles: readonly TaskHandle[], ctx: ProviderContext): Promise<TaskSnapshot[]>

  collect(
    snapshot: TaskSnapshot,
    destDir: string,
    ctx: ProviderContext,
    onProgress?: (p: TransferProgress) => void
  ): Promise<CollectedFile[]>

  /**
   * Files of an earlier stage that the final result lacks (Meshy text motion: the clip, kept 3 days).
   * null = none; kind `not_found` once the provider dropped them.
   */
  stageFiles?(handle: TaskHandle, destDir: string, ctx: ProviderContext): Promise<{ taskId: string; files: CollectedFile[] } | null>

  cancel(handle: TaskHandle, ctx: ProviderContext): Promise<CancelOutcome>

  /** Free rig pre-check of an input, waits for the answer (catalog `opCaps.rig.precheck`). */
  rigCheck?(source: ResolvedModelInput, ctx: ProviderContext): Promise<RigCheckAnswer>

  /** `current` = handle of the finished earlier stage when the unanswered creation was an `advance`. */
  reconcile?(
    request: ResolvedCloudRequest,
    submittedAt: string,
    excludeTaskIds: readonly string[],
    current: TaskHandle | null,
    ctx: ProviderContext
  ): Promise<ReconcileOutcome>

  /** Account a creation of `request` would go to now, from stored keys and settings. null = no key. */
  accountOf?(request: ResolvedCloudRequest, current: TaskHandle | null, ctx: ProviderContext): Promise<ProviderAccount | null>

  balance(ctx: ProviderContext): Promise<Balance | null>

  testKey(ctx: ProviderContext, slot: SecretSlot): Promise<SecretTestResult>

  /** Animation library for `presetSource: 'api'` providers. */
  listAnimations?(ctx: ProviderContext, search: string | null): Promise<AnimationPreset[]>
}
