// Scriptable fake 3D provider. Its tasks outlive app runs, and their status depends on the time since the stage
// was created.

import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { AppFailure, appError } from '@shared/common'
import type { AppError, JsonObject } from '@shared/common'
import { CLOUD_OPS } from '@shared/domain/provider'
import type {
  CloudOp,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  GenerationParams,
  Model3dProviderCatalog,
  ParamValidation,
  ProviderInputRef,
  ResolvedCloudRequest,
  SourceCaps,
  TaskHandle,
  TaskSnapshot,
  TaskStatus,
  UpstreamFacts
} from '@shared/domain/provider'
import type { Model3dProvider, ProviderContext } from '@main/core/providers/model3d/types'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** Next submit or advance, first in first out. */
type CreationScript =
  | { type: 'ok' }
  | { type: 'reject'; error: AppError }
  /** The connection breaks before the task is created. */
  | { type: 'indeterminate' }

interface TaskBehaviour {
  queueMs: number
  durationMs: number
  stages: 1 | 2
  result: 'succeeded' | 'failed'
  error: AppError | null
  /** null = the list price */
  credits: number | null
  /** `TaskSnapshot.info` once the stage has ended. */
  info?: JsonObject
}

interface FakeTask {
  id: string
  request: ResolvedCloudRequest
  stage: number
  createdAt: number
  behaviour: TaskBehaviour
}

interface SubmitRecord {
  kind: 'submit' | 'advance'
  op: CloudOp
  at: number
  request: ResolvedCloudRequest
}

export const PARAMS: GenerationParams = {
  model: 'm1',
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
  extra: {}
}

const PRICES: Record<CloudOp, number> = {
  text_to_3d: 20,
  image_to_3d: 30,
  multiview_to_3d: 30,
  texture: 10,
  remesh: 10,
  rig: 25,
  animate: 10,
  convert: 5,
  segment: 20
}

const GEN_OPS: CloudOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']

function source(taskOps: CloudOp[], upload = true): SourceCaps {
  return { task: true, upload, url: false, formats: ['glb', 'fbx', 'obj'], maxBytes: null, taskOps }
}

export class FakeCloud {
  readonly id = 'tripo'
  tasks = new Map<string, FakeTask>()
  /** First stage of each second-stage task. */
  private earlier = new Map<string, TaskHandle>()

  cancel: 'none' | 'pending_only' | 'any' = 'none'
  poolLimits = { gen: 2, post: 2 }
  pollIntervalMs = 2000
  defaults: TaskBehaviour = { queueMs: 1000, durationMs: 10_000, stages: 1, result: 'succeeded', error: null, credits: null }
  behaviours: Partial<Record<CloudOp, Partial<TaskBehaviour>>> = {}
  /** Credits a finished first stage reports. The next stage reports them too until it has its own total. */
  stageCredits: number | null = null
  creations: CreationScript[] = []
  /** Holds `collect` open before the files arrive. */
  collectGate: Deferred<void> | null = null
  cancelGate: Deferred<void> | null = null
  pollGate: Deferred<void> | null = null
  validateWith: ((request: CloudRequest) => ParamValidation<CloudRequest> | null) | null = null
  /** The provider has `keepStage`, like Meshy's preview. */
  keepStageEnabled = false
  /** First stages made the result, with the refusal of the next one. */
  kept = new Map<string, JsonObject>()

  creationLog: SubmitRecord[] = []
  /** Snapshots given by `poll` and `pollMany`. */
  snapshots = 0
  cancelCalls: string[] = []
  collectCalls: string[] = []
  prepareCalls: Array<{ sha256: string; purpose: string }> = []
  validateCalls: Array<{ request: CloudRequest; upstream: UpstreamFacts | null }> = []

  sent(kind?: 'submit' | 'advance'): SubmitRecord[] {
    return this.creationLog.filter((r) => kind === undefined || r.kind === kind)
  }

  private stateOf(task: FakeTask, now: number): { status: TaskStatus; needsAdvance: boolean; progress: number } {
    const elapsed = now - task.createdAt
    const b = task.behaviour
    if (elapsed < b.queueMs) return { status: 'queued', needsAdvance: false, progress: 0 }
    if (elapsed < b.durationMs) {
      return { status: 'running', needsAdvance: false, progress: Math.floor(((elapsed - b.queueMs) / Math.max(1, b.durationMs - b.queueMs)) * 100) }
    }
    if (task.stage < b.stages) {
      if (this.kept.has(task.id)) return { status: 'succeeded', needsAdvance: false, progress: 100 }
      return { status: 'running', needsAdvance: true, progress: 50 }
    }
    return { status: b.result, needsAdvance: false, progress: 100 }
  }

  private handleOf(task: FakeTask): TaskHandle {
    return { provider: this.id, op: task.request.op, taskId: task.id, region: null, expiresAt: null, data: this.kept.has(task.id) ? { kept: true } : {} }
  }

  private create(kind: 'submit' | 'advance', request: ResolvedCloudRequest, ctx: ProviderContext, stage: number): TaskHandle {
    const now = ctx.clock.now()
    this.creationLog.push({ kind, op: request.op, at: now, request })
    const script = this.creations.shift() ?? { type: 'ok' }
    if (script.type === 'reject') throw new AppFailure(script.error)
    if (script.type === 'indeterminate') throw new AppFailure(appError('submit_indeterminate', 'The connection was reset after the request was sent'))
    const task: FakeTask = {
      id: `task_${this.tasks.size + 1}`,
      request,
      stage,
      createdAt: now,
      behaviour: { ...this.defaults, ...this.behaviours[request.op] }
    }
    this.tasks.set(task.id, task)
    return this.handleOf(task)
  }

  private snapshotOf(handle: TaskHandle, now: number): TaskSnapshot {
    this.snapshots += 1
    const task = this.tasks.get(handle.taskId)
    const base: TaskSnapshot = {
      handle,
      status: 'lost',
      progress: null,
      progressEstimated: false,
      stage: null,
      queuePosition: null,
      creditsUsed: null,
      needsAdvance: false,
      lostReason: 'missed',
      outputs: [],
      error: null,
      nextPollMs: null,
      info: {}
    }
    if (task === undefined) return base
    const state = this.stateOf(task, now)
    const format = this.primaryFormat(task.request)
    const refusal = this.kept.get(task.id)
    return {
      ...base,
      handle: this.handleOf(task),
      status: state.status,
      progress: state.progress,
      stage: task.behaviour.stages > 1 ? `stage${task.stage}` : null,
      queuePosition: state.status === 'queued' ? 1 : null,
      needsAdvance: state.needsAdvance,
      lostReason: null,
      creditsUsed: this.creditsOf(task, state),
      outputs:
        state.status === 'succeeded'
          ? [{ role: 'model', primary: true, url: `https://cdn.example.test/${task.id}/model.${format}?sig=secret`, format, label: null }]
          : [],
      error: state.status === 'failed' ? task.behaviour.error : null,
      info: {
        ...(now - task.createdAt >= task.behaviour.durationMs ? task.behaviour.info : undefined),
        ...(refusal === undefined ? {} : { stageKept: { taskId: task.id, textured: false, pbr: false, reason: refusal } })
      }
    }
  }

  private creditsOf(task: FakeTask, state: { status: TaskStatus; needsAdvance: boolean }): number | null {
    if (state.status === 'succeeded') return task.behaviour.credits ?? PRICES[task.request.op]
    return state.needsAdvance || task.stage > 1 ? this.stageCredits : null
  }

  private primaryFormat(request: CloudRequest): string {
    switch (request.op) {
      case 'text_to_3d':
      case 'image_to_3d':
      case 'multiview_to_3d':
        return request.params.topology === 'quad' ? 'fbx' : 'glb'
      case 'rig':
      case 'animate':
        return request.outFormat
      case 'convert':
        return request.format
      default:
        return 'glb'
    }
  }

  catalog(): Model3dProviderCatalog {
    const label = { zh: '假服务商', en: 'Fake provider', ja: 'Fake provider' }
    const meshOps: CloudOp[] = [...GEN_OPS, 'texture', 'remesh']
    return {
      id: this.id,
      label,
      homepage: null,
      regions: [],
      credentials: [{ id: 'key', label, slots: [], keyPrefix: null, ops: null, models: null }],
      ops: [...CLOUD_OPS],
      models: [
        {
          id: 'm1',
          label,
          family: 'high_detail',
          status: 'stable',
          default: true,
          ops: ['text_to_3d', 'image_to_3d', 'multiview_to_3d'],
          features: ['texture', 'pbr', 'quad'],
          faces: null,
          facesQuad: null,
          facesLowPoly: null,
          facesLowPolyQuad: null,
          facesDetailedMax: null,
          typicalSeconds: { untextured: 10, textured: 30 },
          extraFormats: null,
          defaults: PARAMS
        }
      ],
      opCaps: {
        texture: {
          source: source(meshOps),
          models: [],
          promptModes: ['text', 'image'],
          styleImage: true,
          promptMaxChars: 1000,
          qualities: ['standard'],
          pbr: true
        },
        remesh: { source: source([...GEN_OPS, 'texture']), modes: [], quad: true },
        rig: {
          source: source(meshOps),
          models: [],
          rigTypes: ['biped', 'quadruped'],
          autoDetect: true,
          skeletons: ['provider', 'mixamo'],
          outFormats: ['glb', 'fbx'],
          maxFaces: null,
          requiresTextured: false
        },
        animate: { source: source(['rig'], false), presetSource: 'catalog', presets: [], maxPerTask: 5, outFormats: ['glb', 'fbx'], inPlace: true },
        convert: {
          source: source([...meshOps, 'rig', 'animate', 'segment']),
          formats: ['glb', 'fbx', 'obj', 'usdz'],
          riggedFormats: ['glb', 'fbx'],
          options: ['withAnimation', 'textureFormat'],
          textureSizeMax: 4096,
          textureFormats: ['png', 'jpeg'],
          quadFormats: ['fbx']
        },
        segment: { source: source(GEN_OPS), models: [] }
      },
      multiview: { views: ['front', 'left', 'back', 'right'], required: ['front'], min: 2, max: 4, modelViews: {}, accept: null, maxTotalBytes: null, maxTotalBase64Bytes: null },
      prompt: { maxChars: 1000, negativeMaxChars: 200 },
      image: { accept: ['png', 'jpeg'], prefer: 'png', minSide: 256, maxSide: null, maxBytes: 20_000_000, maxBase64Bytes: null, size: 1024, foregroundRatio: 0.85 },
      cancel: this.cancel,
      balance: true,
      resultUrlTtlSec: 300,
      pricing: { unit: 'credits', unitLabel: { zh: '积分', en: 'credits', ja: 'credits' }, money: null },
      pools: [
        { id: 'gen', label, defaultLimit: this.poolLimits.gen },
        { id: 'post', label, defaultLimit: this.poolLimits.post }
      ],
      pollIntervalMs: this.pollIntervalMs,
      taskTimeoutSec: 1800,
      extras: []
    }
  }

  provider(): Model3dProvider {
    const cloud = this
    return {
      id: cloud.id,
      catalog: () => cloud.catalog(),

      validate<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
        cloud.validateCalls.push({ request, upstream: upstream ?? null })
        const custom = cloud.validateWith?.(request) ?? null
        if (custom !== null) return { ok: custom.ok, issues: custom.issues, request: custom.request as R }
        return { ok: true, request, issues: [] }
      },

      estimateCost(requests): CostEstimate {
        const lines = requests.map((r) => ({ label: { zh: r.op, en: r.op, ja: r.op }, op: r.op, amount: PRICES[r.op], min: PRICES[r.op], max: PRICES[r.op] }))
        const amount = lines.reduce((sum, l) => sum + l.amount, 0)
        return { provider: cloud.id, unit: 'credits', amount, min: amount, max: amount, money: null, lines, basis: 'list_price' }
      },

      poolOf: (request) => (GEN_OPS.includes(request.op) ? 'gen' : 'post'),

      async prepareInput(file, _ctx, onProgress): Promise<ProviderInputRef> {
        cloud.prepareCalls.push({ sha256: file.sha256, purpose: file.purpose })
        onProgress?.({ done: file.bytes, total: file.bytes })
        return { provider: cloud.id, kind: 'token', value: `tok_${file.sha256.slice(0, 8)}`, mime: file.mime, bytes: file.bytes, sha256: file.sha256, expiresAt: null }
      },

      submit: async (request, ctx) => cloud.create('submit', request, ctx, 1),

      async advance(handle, request, ctx) {
        const next = cloud.create('advance', request, ctx, 2)
        cloud.earlier.set(next.taskId, handle)
        return next
      },

      earlierStage: (handle) => cloud.earlier.get(handle.taskId) ?? null,

      keepStage(handle, reason) {
        if (!cloud.keepStageEnabled) return null
        cloud.kept.set(handle.taskId, JSON.parse(JSON.stringify(reason)) as JsonObject)
        return { ...handle, data: { ...handle.data, kept: true } }
      },

      creditsAhead(handle, request) {
        const task = cloud.tasks.get(handle.taskId)
        return task !== undefined && task.stage < task.behaviour.stages ? PRICES[request.op] - (cloud.stageCredits ?? 0) : 0
      },

      async poll(handle, ctx) {
        if (cloud.pollGate !== null) await cloud.pollGate.promise
        return cloud.snapshotOf(handle, ctx.clock.now())
      },

      pollMany: async (handles, ctx) => handles.map((h) => cloud.snapshotOf(h, ctx.clock.now())),

      async collect(snapshot, destDir, _ctx, onProgress): Promise<CollectedFile[]> {
        cloud.collectCalls.push(snapshot.handle.taskId)
        if (cloud.collectGate !== null) await cloud.collectGate.promise
        const files: CollectedFile[] = []
        for (const output of snapshot.outputs) {
          const format = output.format ?? 'bin'
          const file = path.join(destDir, `model.${format}`)
          const bytes = Buffer.from(`fake ${format} of ${snapshot.handle.taskId}`)
          writeFileSync(file, bytes)
          onProgress?.({ done: bytes.length, total: bytes.length })
          files.push({ role: output.role, primary: output.primary, path: file, format, bytes: bytes.length, sha256: 'ab'.repeat(32), label: output.label })
        }
        writeFileSync(path.join(destDir, 'task.json'), JSON.stringify({ taskId: snapshot.handle.taskId }))
        return files
      },

      async cancel(handle, ctx) {
        cloud.cancelCalls.push(handle.taskId)
        if (cloud.cancelGate !== null) await cloud.cancelGate.promise
        const task = cloud.tasks.get(handle.taskId)
        if (task === undefined) return 'not_supported'
        if (cloud.cancel === 'pending_only' && cloud.stateOf(task, ctx.clock.now()).status !== 'queued') return 'too_late'
        return 'cancelled'
      },

      reconcile: async () => ({ result: 'unsupported' }),

      accountOf: async () => ({ id: 'acct-A', region: null }),

      balance: async () => null,

      testKey: async () => {
        throw new Error('not faked')
      }
    }
  }
}
