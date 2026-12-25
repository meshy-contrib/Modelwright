import { AppFailure, abortError } from '@shared/common'
import type { AppError, IsoDateTime, LocalizedText } from '@shared/common'
import { CLOUD_STEP_KINDS } from '@shared/domain/job'
import type { Job, JobStep, JobStepKind } from '@shared/domain/job'
import { isGenerateOp } from '@shared/domain/provider'
import type { CloudOp, CloudRequest, ImageInput, ModelInput, PostOp, TexturePrompt } from '@shared/domain/provider'
import type { ImageId, VersionId } from '@shared/common'
import type { StepPlan } from './types'

type CloudStepKind = (typeof CLOUD_STEP_KINDS)[number]

const CLOUD_KINDS: ReadonlySet<JobStepKind> = new Set<JobStepKind>(CLOUD_STEP_KINDS)

export function isCloudKind(kind: JobStepKind): boolean {
  return CLOUD_KINDS.has(kind)
}

export function stepKindOfOp(op: CloudOp): CloudStepKind {
  switch (op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return 'generate'
    default:
      return op
  }
}

export function isPostOp(op: CloudOp): op is PostOp {
  return !isGenerateOp(op)
}

export function newStep(id: string, index: number, plan: StepPlan): JobStep {
  return {
    id,
    index,
    kind: plan.kind,
    op: plan.cloud?.request.op ?? null,
    status: 'pending',
    progress: null,
    progressEstimated: false,
    stage: null,
    queuePosition: null,
    bytes: null,
    retrying: null,
    handle: null,
    taskStatus: null,
    submittedAt: null,
    pendingSubmitAt: null,
    cost: { estimated: plan.estimatedCredits, actual: null },
    outputVersionId: null,
    deliveryId: null,
    error: null,
    startedAt: null,
    finishedAt: null
  }
}

export function iso(ms: number): IsoDateTime {
  return new Date(ms).toISOString()
}

export function msOf(value: string | null | undefined, fallback: number): number {
  if (typeof value !== 'string') return fallback
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : fallback
}

/** An AbortError, or an `AppFailure` of kind `cancelled`. */
export function isAbort(thrown: unknown): boolean {
  if (thrown instanceof AppFailure) return thrown.error.kind === 'cancelled'
  return thrown instanceof Error && thrown.name === 'AbortError'
}

export type StopReason = 'user' | 'hold' | 'shutdown'

export class StopRequest extends Error {
  readonly why: StopReason
  constructor(why: StopReason) {
    super(`Stopped (${why})`)
    this.name = 'AbortError'
    this.why = why
  }
}

export function stopReasonOf(signal: AbortSignal): StopReason | null {
  if (!signal.aborted) return null
  const reason: unknown = signal.reason
  return reason instanceof StopRequest ? reason.why : null
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError()
}

export function stepKey(jobId: string, stepId: string): string {
  return `${jobId}/${stepId}`
}

/** The provider failed, cancelled or refused the task. */
export function isProviderVerdict(step: Pick<JobStep, 'taskStatus'>, error: AppError): boolean {
  if (step.taskStatus === 'failed' || step.taskStatus === 'cancelled') return true
  return error.kind === 'provider' || error.kind === 'invalid_input' || error.kind === 'content_policy'
}

export function sourceOf(request: CloudRequest): ModelInput | null {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return null
    default:
      return request.source
  }
}

function imageInputsOf(request: CloudRequest): ImageInput[] {
  switch (request.op) {
    case 'image_to_3d':
      return [request.image]
    case 'multiview_to_3d':
      return definedValues(request.views)
    case 'texture':
      return texturePromptImages(request.prompt)
    default:
      return []
  }
}

function texturePromptImages(prompt: TexturePrompt): ImageInput[] {
  switch (prompt.kind) {
    case 'text':
      return prompt.styleImage === null ? [] : [prompt.styleImage]
    case 'image':
      return [prompt.image]
    case 'multiview':
      return definedValues(prompt.views)
    case 'original':
      return []
  }
}

export function libraryImageIdsOf(request: CloudRequest): ImageId[] {
  const ids: ImageId[] = []
  for (const input of imageInputsOf(request)) {
    if (input.kind === 'library' && !ids.includes(input.imageId)) ids.push(input.imageId)
  }
  return ids
}

export function sourceVersionOf(request: CloudRequest): VersionId | null {
  const source = sourceOf(request)
  return source !== null && source.kind === 'version' ? source.versionId : null
}

function definedValues<T>(record: Partial<Record<string, T>>): T[] {
  const values: T[] = []
  for (const value of Object.values(record)) {
    if (value !== undefined) values.push(value)
  }
  return values
}

export const STEP_LABELS: Record<CloudStepKind, LocalizedText> = {
  generate: { zh: '生成 3D 模型', en: 'Generate 3D model', ja: '3D モデルを生成' },
  texture: { zh: '生成贴图', en: 'Texture', ja: 'テクスチャを生成' },
  remesh: { zh: '重拓扑', en: 'Remesh', ja: 'リトポロジー' },
  rig: { zh: '自动绑骨', en: 'Rig', ja: '自動リギング' },
  animate: { zh: '生成动画', en: 'Animate', ja: 'アニメーションを生成' },
  convert: { zh: '格式转换', en: 'Convert', ja: '形式を変換' },
  segment: { zh: '部件分割', en: 'Segment', ja: 'パーツ分割' }
}

const STEP_WEIGHTS: Record<JobStepKind, number> = {
  upload: 3,
  generate: 50,
  texture: 30,
  remesh: 20,
  rig: 20,
  animate: 20,
  convert: 10,
  segment: 20,
  download: 8,
  postprocess: 12,
  thumbnail: 2,
  deliver: 8,
  import: 10,
  motions: 3,
  bake: 10,
  prepare: 10
}

/** 0..100, weighted by kind */
export function overallProgress(steps: readonly JobStep[]): number | null {
  let total = 0
  let done = 0
  for (const step of steps) {
    const weight = STEP_WEIGHTS[step.kind]
    total += weight
    if (step.status === 'succeeded' || step.status === 'skipped') done += weight
    else if (step.status === 'running' || step.status === 'waiting_stopped') done += (weight * (step.progress ?? 0)) / 100
  }
  if (total === 0) return null
  return Math.min(100, Math.round((done / total) * 1000) / 10)
}

/** No cloud step has a handle or a creation of unknown outcome. `submittedAt` is also set by refused requests. */
export function isUnsubmitted(job: Job): boolean {
  return job.steps.every((s) => s.op === null || (s.handle === null && s.pendingSubmitAt === null))
}

export function titleFromPrompt(prompt: string, max = 40): string {
  const flat = prompt.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}
