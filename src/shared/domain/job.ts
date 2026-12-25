import { detailsOf } from '../common'
import type { AppError, AssetId, BatchId, DeliveryId, FolderId, ImageId, IsoDateTime, JobId, LocalizedText, VersionId } from '../common'
import type { AssetCategory } from './asset'
import type { AskDecision, DeliveryOptions, FormatChoice } from './engine'
import type { ViewSlot } from './image'
import type { PostProcessOverrides } from './postprocess'
import type { PreflightAcks } from './preflight'
import type { AssetTypeId, PresetSelection } from './preset'
import type { MotionStance, MotionTemplateId } from '../motion/templates'
import type {
  ChainOpSpec,
  CloudOp,
  CostEstimate,
  CostUnit,
  GenerationParams,
  Model3dProviderId,
  SubmitCandidate,
  TaskHandle,
  TaskStatus
} from './provider'

// requests

export type GenerateInput =
  | { mode: 'text'; prompt: string; negativePrompt: string | null }
  | { mode: 'image'; imageId: ImageId }
  | { mode: 'multiview'; views: Partial<Record<ViewSlot, ImageId>> }

/** `referenceImageId` goes to chained texture ops that have a text prompt and no style image. */
export interface StyleLock {
  referenceImageId: ImageId | null
}

export interface PostprocessStage {
  preset: PresetSelection | null
  overrides: PostProcessOverrides
}

export interface DeliverStage {
  projectPath: string
  options: DeliveryOptions
  /** 重新发送: updates the copy that history record wrote, or makes a new one when it is gone (`resend_copy_missing`). */
  resendOf?: DeliveryId
  /** The user picked the project; without it main checks that the record's project is still at `projectPath`. */
  targetConfirmed?: boolean
}

export const ASSET_BRIEF_MAX = 400

export interface AssetNaming {
  name: string
  /** ASCII PascalCase; null = derived from the name, else the brief, else the asset type. */
  slug: string | null
  /** The user's own prompt or the picture's file stem, for deriving a slug. */
  brief?: string | null
  /** null = from the preset's asset type, else `prop` */
  category: AssetCategory | null
  tags: string[]
  /** null = 未归类, absent = by provenance */
  folderId?: FolderId | null
}

/**
 * upload -> generate -> download -> [chain op -> download]… -> postprocess -> thumbnail -> deliver
 * Each cloud step has its own `download` that commits a version.
 */
export interface GenerateJobRequest {
  kind: 'generate'
  provider: Model3dProviderId
  input: GenerateInput
  params: GenerationParams
  preset: PresetSelection | null
  chain: ChainOpSpec[]
  postprocess: { overrides: PostProcessOverrides } | null
  deliver: DeliverStage | null
  /** Base motions, saved as `motions.json` after the last model step, and baked into a new GLB when the job delivers. */
  motions?: BaseMotionsStage | null
  naming: AssetNaming
  targetAssetId: AssetId | null
  batch: { batchId: BatchId; index: number; styleLock: StyleLock | null } | null
  acks: PreflightAcks | null
}

/** Templates of the motion studio, saved as editable recipes on top of `stance`. */
export interface BaseMotionsStage {
  templates: MotionTemplateId[]
  stance: MotionStance
  /** `MOTION_REVISION` when the job was created, absent = 1. */
  revision?: number
  /** Derive a GLB version locally when the rigged result is an FBX, then save and bake the motions on it. */
  derive?: 'glb'
}

/** 补全基础动作 on an existing rigged version, all local. Sources and hashes are fixed at creation. */
export interface LocalCompletionStage {
  motions: BaseMotionsStage
}

/** Base motions of a standard humanoid. The revisions are listed in shared/motion/templates.ts. */
export const STANDARD_BASE_MOTIONS: BaseMotionsStage = { templates: ['idle', 'walk', 'wave'], stance: 'natural', revision: 7 }

export interface StepMotionsOutcome {
  versionId: VersionId
  saved: string[]
  keptUser: string[]
  keptNative?: string[]
  sha256: string | null
}

export interface ModelOpJobRequest {
  kind: 'modelOp'
  provider: Model3dProviderId
  versionId: VersionId
  /** Chained from the version's own task handle when there is one, else its file is uploaded. */
  op: ChainOpSpec
  postprocess: PostprocessStage | null
  deliver: DeliverStage | null
  acks: PreflightAcks | null
}

export interface BatchRef {
  batchId: BatchId
  index: number
}

export interface PostprocessJobRequest {
  kind: 'postprocess'
  versionId: VersionId
  stage: PostprocessStage
  deliver: DeliverStage | null
  complete?: LocalCompletionStage | null
  batch?: BatchRef | null
}

export interface DeliverJobRequest {
  kind: 'deliver'
  versionId: VersionId
  stage: DeliverStage
  /** Answer to an earlier format question. `cloud-fbx` adds `convert` and `download` before the deliver step. */
  formatChoice: FormatChoice | null
  batch?: BatchRef | null
}

export interface ImportJobRequest {
  kind: 'import'
  filePath: string
  /** 从链接导入: https link of a public .glb or .fbx file. */
  sourceUrl?: string | null
  naming: AssetNaming
  assetType: AssetTypeId | null
  postprocess: PostprocessStage | null
}

export type JobRequest =
  | GenerateJobRequest
  | ModelOpJobRequest
  | PostprocessJobRequest
  | DeliverJobRequest
  | ImportJobRequest

export type JobKind = JobRequest['kind']

export type BatchKind = 'generate' | 'postprocess' | 'deliver'

export type BatchItemRequest = GenerateJobRequest | PostprocessJobRequest | DeliverJobRequest

export const GENERATE_BATCH_ITEMS_MAX = 200

export const RUN_ITEMS_MAX = 2000

export const BATCH_NAME_MAX = 120

export function batchRefOf(request: JobRequest): BatchRef | null {
  switch (request.kind) {
    case 'generate':
    case 'postprocess':
    case 'deliver':
      return request.batch ?? null
    default:
      return null
  }
}

/** `details.batchItem` of a refused `jobs:createBatch`, null when absent. */
export function refusedItem(error: AppError): number | null {
  const index = detailsOf(error)['batchItem']
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : null
}

/** Created whole or not at all, see `refusedItem`. */
export interface BatchRequest {
  name: string
  styleLock: StyleLock | null
  items: BatchItemRequest[]
  /** Credits after which no new item is submitted, null = no cap. Items in flight count with their estimate. */
  budgetCapCredits: number | null
}

// status machines

/**
 * queued -> running -> succeeded | failed | cancelled
 * running -> waiting_stopped: "停止等待", also while the provider is asked to cancel. The cloud task goes on and may be
 *   billed; slow polling still downloads its result. After a stage that another billed one follows, or once that one
 *   is cancelled, the step is `pending` again. `jobs:resume` continues the job.
 * running -> needs_attention: see JobAttention, `jobs:resolve` continues.
 * waiting_stopped | needs_attention -> cancelled: `jobs:abandon`.
 * failed -> queued: `jobs:retry`. A step with a handle is polled first and resubmitted only when its task failed or was
 *   cancelled, which providers do not bill.
 * running -> queued (held): `jobs:stopBatch` or the budget, before a creation request was sent.
 *
 * `held` is a flag on a queued job (`Job.held`).
 */
export type JobStatus =
  | 'queued'
  | 'running'
  | 'waiting_stopped'
  | 'needs_attention'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

export function isJobSettled(status: JobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled'
}

export type JobStepKind =
  | 'upload'
  | 'generate'
  | 'texture'
  | 'remesh'
  | 'rig'
  | 'animate'
  | 'convert'
  | 'segment'
  | 'download'
  | 'postprocess'
  | 'thumbnail'
  | 'deliver'
  | 'import'
  | 'motions'
  | 'bake'
  | 'prepare'

export const CLOUD_STEP_KINDS = ['generate', 'texture', 'remesh', 'rig', 'animate', 'convert', 'segment'] as const satisfies readonly JobStepKind[]

/** A `rig` step whose task failed at the provider goes running -> skipped and keeps its error. */
export type JobStepStatus = 'pending' | 'running' | 'waiting_stopped' | 'succeeded' | 'failed' | 'skipped' | 'cancelled'

export const STEP_STAGE_RIG_FAILED = 'rig_failed'

/** The next attempt of a failed transfer: "连接超时（host），正在重试（第 2 / 5 次）…" */
export interface StepRetrying {
  attempt: number
  maxAttempts: number
  host: string
  /** `server` = HTTP error status, `network` = broken connection. */
  reason: 'timeout' | 'server' | 'network'
  httpStatus: number | null
}

export interface JobStep {
  /** "s0", "s1", … */
  id: string
  index: number
  kind: JobStepKind
  op: CloudOp | null
  status: JobStepStatus
  progress: number | null
  progressEstimated: boolean
  /** Machine label such as "queued", "preview", "refine", "writing". */
  stage: string | null
  queuePosition: number | null
  bytes: { done: number; total: number | null } | null
  retrying?: StepRetrying | null
  /** Current provider task, stored before the step counts as running. */
  handle: TaskHandle | null
  taskStatus: TaskStatus | null
  submittedAt: IsoDateTime | null
  /** Set before a billed creation POST, cleared once its handle is stored; left over after a crash in between. */
  pendingSubmitAt: IsoDateTime | null
  /**
   * Credits. `actual` covers every stage of the current chain, `partial` = a stage reported nothing, `ahead` = price of
   * the stages still to create.
   */
  cost: { estimated: number | null; actual: number | null; partial?: true; ahead?: number }
  /** Creation chain `handle` and `cost.actual` belong to: 0 for the first, one more per new creation. */
  attempt?: number
  outputVersionId: VersionId | null
  deliveryId: DeliveryId | null
  motions?: StepMotionsOutcome | null
  error: AppError | null
  startedAt: IsoDateTime | null
  finishedAt: IsoDateTime | null
}

/** Something to tell the user about a job that went on. `rig_skipped`: it went on as a static character. */
export type JobNotice =
  | { type: 'rig_skipped'; stepId: string; error: AppError; at: IsoDateTime }
  /** Meshy text motion: clip of the prime task, stored 3 days. `no_link` = answered without the file's link. */
  | { type: 'stage_file_missing'; stepId: string; taskId: string; reason: 'expired' | 'gone' | 'no_link' | 'failed'; at: IsoDateTime }
  | { type: 'stage_kept'; stepId: string; taskId: string; error: AppError; at: IsoDateTime }
  | { type: 'formats_skipped'; stepId: string; formats: string[]; at: IsoDateTime }
  /** Pictures and material files an imported OBJ or FBX refers to that were not found. */
  | { type: 'textures_missing'; stepId: string; files: string[]; at: IsoDateTime }
  | { type: 'resubmitted'; stepId: string; taskId: string; reason: string; expiredTaskId?: string; at: IsoDateTime }
  /** `not_gltf` = the model is an FBX. For `not_humanoid`, `detail` names what is missing. */
  | { type: 'motions_skipped'; stepId: string; reason: 'no_skeleton' | 'not_gltf' | 'not_humanoid' | 'nothing_moves'; detail: string | null; at: IsoDateTime }
  /** `reach` = footholds past the legs, `crouch` = pelvis drops into a lunge, `limit` = largest stride that works */
  | { type: 'motions_partial'; stepId: string; left: Array<{ template: MotionTemplateId; reason: 'reach' | 'crouch'; limit: number | null }>; at: IsoDateTime }
  /** glTF errors the source did not have: saved as `versionId`, `keptVersionId` stays current, no delivery */
  | { type: 'version_held_back'; stepId: string; versionId: VersionId; keptVersionId: VersionId; codes: string[]; deliverySkipped?: boolean; at: IsoDateTime }

export type JobAttention =
  /** No definite answer to a billed creation. `accountChanged`: the stored key belongs to another account now. */
  | { type: 'submit_indeterminate'; stepId: string; candidates: SubmitCandidate[]; accountChanged?: boolean }
  /** no usable report from the provider, or past `catalog.taskTimeoutSec`; slow polling goes on */
  | { type: 'task_lost'; stepId: string; taskId: string; reason: 'missed' | 'unknown' | 'no_output' | 'timeout' }
  | { type: 'format_choice'; stepId: string; decision: AskDecision }
  | { type: 'insufficient_credits'; stepId: string; needed: number | null; available: number | null; provider?: Model3dProviderId; region?: string | null }

export type JobResolution =
  | { type: 'submit_indeterminate'; action: 'adopt'; taskId: string }
  | { type: 'submit_indeterminate'; action: 'resubmit' }
  | { type: 'submit_indeterminate'; action: 'look_again' }
  | { type: 'submit_indeterminate'; action: 'abandon' }
  | { type: 'task_lost'; action: 'keep_waiting' | 'resubmit' | 'abandon' }
  | { type: 'format_choice'; choice: FormatChoice }
  | { type: 'insufficient_credits'; action: 'retry' | 'abandon' }

export type JobWaitPool = 'provider' | 'mesh' | 'io' | 'engine'

export type JobWait =
  | { reason: 'held' }
  /** `position` 1 = next. `blockedBy` = oldest `waiting_stopped` job when such jobs hold every slot. */
  | { reason: 'slot'; pool: JobWaitPool; poolLabel: LocalizedText | null; position: number; limit: number; blockedBy: { jobId: JobId; title: string } | null }
  | { reason: 'rate_limited'; until: IsoDateTime }
  | { reason: 'concurrency_limited'; until: IsoDateTime }

export interface Job {
  id: JobId
  kind: JobKind
  request: JobRequest
  status: JobStatus
  /** Queued, but its batch was stopped or reached its budget cap. */
  held: boolean
  wait?: JobWait | null
  title: string
  thumbnailUrl: string | null
  provider: Model3dProviderId | null
  /** Region per provider, fixed at creation; ops chained from an existing task use that task's region. */
  regions?: Partial<Record<Model3dProviderId, string>>
  batchId: BatchId | null
  assetId: AssetId | null
  versionIds: VersionId[]
  steps: JobStep[]
  currentStep: number | null
  progress: number | null
  stopMode: 'cancel' | 'stop_waiting' | 'none'
  cost: {
    estimate: CostEstimate | null
    actualCredits: number | null
    /** Something may have been billed without a figure, `actualCredits` is the known part. */
    unreported?: boolean
  }
  attention: JobAttention | null
  error: AppError | null
  notices?: JobNotice[]
  createdAt: IsoDateTime
  startedAt: IsoDateTime | null
  finishedAt: IsoDateTime | null
}

export interface BatchSummary {
  id: BatchId
  kind?: BatchKind
  name: string
  styleLock: StyleLock | null
  total: number
  counts: Record<JobStatus, number>
  estimatedCredits: number | null
  actualCredits: number | null
  unreported?: boolean
  budgetCapCredits: number | null
  /** Included in `counts.queued`. */
  held: number
  budgetStopped: boolean
  /** After `jobs:stopBatch`: ordered work is collected, no new billed creation until `jobs:resumeBatch`. */
  stopped?: boolean
  createdAt: IsoDateTime
}

export function batchKindOf(batch: Pick<BatchSummary, 'kind'>): BatchKind {
  return batch.kind ?? 'generate'
}

/** A cloud step is still open. `jobs:stopBatch` lets running jobs without one finish. */
export function hasBilledStepAhead(job: Pick<Job, 'steps'>): boolean {
  return job.steps.some((step) => step.op !== null && step.status !== 'succeeded' && step.status !== 'skipped')
}

// what a retry spends

export interface RetrySpend {
  stepIds: string[]
  amount: number
}

/** null = the step orders nothing more. A usable task is picked up, failed tasks were not billed. */
function creditsToOrder(step: Pick<JobStep, 'op' | 'status' | 'handle' | 'pendingSubmitAt' | 'taskStatus' | 'cost'>): number | null {
  if (step.op === null || step.status === 'succeeded' || step.status === 'skipped') return null
  const usable = step.handle !== null && step.pendingSubmitAt === null && step.taskStatus !== 'failed' && step.taskStatus !== 'cancelled'
  return step.cost.ahead ?? (usable ? null : (step.cost.estimated ?? 0))
}

/** What an unfinished job still orders when it goes on. */
export function spendAhead(job: Pick<Job, 'steps'>): RetrySpend {
  const spend: RetrySpend = { stepIds: [], amount: 0 }
  for (const step of job.steps) {
    const credits = creditsToOrder(step)
    if (credits === null) continue
    spend.stepIds.push(step.id)
    spend.amount += credits
  }
  return spend
}

export function retrySpend(job: Pick<Job, 'status' | 'steps'>): RetrySpend {
  return job.status === 'failed' ? spendAhead(job) : { stepIds: [], amount: 0 }
}

/** Above `confirmCostAboveCredits`, or any amount in money. */
export function retryNeedsConfirmation(spend: RetrySpend, unit: CostUnit, confirmCostAboveCredits: number): boolean {
  if (spend.stepIds.length === 0 || spend.amount <= 0) return false
  return unit !== 'credits' || spend.amount > confirmCostAboveCredits
}

/** The whole job, at most one event per job per 100 ms. Apply those with a higher `seq` than the snapshot. */
export type JobEvent =
  | { seq: number; type: 'job'; job: Job }
  | { seq: number; type: 'removed'; jobId: JobId }
  | { seq: number; type: 'batch'; batch: BatchSummary }

export interface JobSnapshot {
  seq: number
  jobs: Job[]
  batches: BatchSummary[]
}
