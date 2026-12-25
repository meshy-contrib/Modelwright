// Tencent Hunyuan3D adapter on TokenHub.
//  - No upload endpoint: images go inline as base64, post actions take result URLs (24 h) or imported links.
//  - No progress percentage, no cancel, no balance, no task list.

import { AppFailure, abortError } from '@shared/common'
import type { IsoDateTime, LocalizedText } from '@shared/common'
import type {
  Balance,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  Model3dProviderCatalog,
  ParamValidation,
  ProviderInputRef,
  ProviderOutput,
  ResolvedCloudRequest,
  TaskHandle,
  TaskSnapshot,
  UpstreamFacts
} from '@shared/domain/provider'
import type { SecretSlot, SecretTestResult } from '@shared/domain/settings'
import { urlExtension } from '../../../../net/download'
import type { TransferProgress } from '../../../../net/types'
import { brokenKeyTest, keyTestResult } from '../../keyTest'
import { collectOutputs } from '../shared/collect'
import { fail, providerError } from '../shared/errors'
import { httpUrl, urlWithoutQuery, writeTaskRecord } from '../shared/files'
import { imageMime } from '../shared/localInput'
import { LOST_AFTER_STRIKES, blankSnapshot } from '../shared/polling'
import type { CancelOutcome, LocalInputFile, Model3dProvider, ProviderContext, ReconcileOutcome } from '../types'
import { HUNYUAN_CATALOG, HUNYUAN_ID, INLINE_IMAGE_MAX_BYTES, JOB_TTL_MS, KIND_MODEL, POOLS, TOKENHUB_REGIONS, isHunyuanRegionId } from './catalog'
import type { HunyuanKind } from './catalog'
import { cosDownload } from './cos'
import { estimateHunyuanCost } from './cost'
import { estimateProgress } from './progress'
import { validateHunyuan } from './rules'
import { handleDataSchema, resultItemSchema } from './schema'
import type { HunyuanHandleData, HunyuanJob } from './schema'
import { jobError, keyFingerprint, listModels, overrideBase, probeFailure, probeRegions, queryJob, readKey, rememberRegion, resolveEndpoint, submitJob } from './transport'
import { planFacts, planSubmit, tooLarge } from './wire'
import type { Resolvers, SourceFile } from './wire'

function kindOfModel(model: string): HunyuanKind {
  for (const [kind, id] of Object.entries(KIND_MODEL) as Array<[Exclude<HunyuanKind, 'pro'>, string]>) if (id === model) return kind
  return 'pro'
}

function dataOf(handle: TaskHandle): HunyuanHandleData {
  const parsed = handle.provider === HUNYUAN_ID ? handleDataSchema.safeParse(handle.data) : null
  if (parsed === null || !parsed.success) {
    throw fail(HUNYUAN_ID, 'internal', 'This task cannot be read. Tasks of the old Hunyuan platform can no longer be queried; submit it again.', {
      messageZh: '无法读取此任务。旧版混元平台的任务已无法查询，请重新提交。',
      messageJa: 'このタスクを読み取れません。旧 Hunyuan プラットフォームのタスクは照会できなくなったため、もう一度送信してください。'
    })
  }
  return parsed.data
}

function handleWith(handle: TaskHandle, data: HunyuanHandleData): TaskHandle {
  return { ...handle, data: { ...data } }
}

function strike(handle: TaskHandle, data: HunyuanHandleData, reason: 'missed' | 'unknown'): TaskSnapshot {
  const next: HunyuanHandleData = { ...data, strikes: data.strikes + 1 }
  const lost = next.strikes >= LOST_AFTER_STRIKES
  const snapshot = blankSnapshot(handleWith(handle, next), lost ? 'lost' : 'running')
  if (lost) snapshot.lostReason = reason
  else if (next.runStartedAtMs !== null) {
    snapshot.progress = next.progress
    snapshot.progressEstimated = true
  }
  return snapshot
}

const NON_MODEL_TYPES: ReadonlySet<string> = new Set(['mp4', 'gif', 'png', 'jpg', 'jpeg', 'webp', 'image', 'texture_image', 'mtl', 'zip'])

function outputsOf(job: HunyuanJob, data: HunyuanHandleData): ProviderOutput[] {
  const files: Array<{ type: string; url: string; preview: string | null }> = []
  for (const row of job.data ?? []) {
    const parsed = resultItemSchema.safeParse(row)
    if (!parsed.success) continue
    const url = httpUrl(parsed.data.url)
    if (url === null) continue
    const type = (parsed.data.type ?? parsed.data.format ?? urlExtension(url) ?? '').toLowerCase()
    files.push({ type, url, preview: httpUrl(parsed.data.preview_image_url) })
  }
  const isModel = (type: string): boolean => !NON_MODEL_TYPES.has(type)
  const models = files.filter((f) => isModel(f.type))
  const primary = data.primaryFormats.map((format) => models.find((f) => f.type === format)).find((f) => f !== undefined) ?? models[0]

  const outputs: ProviderOutput[] = []
  const previews = new Set<string>()
  if (primary !== undefined) outputs.push({ role: 'model', primary: true, url: primary.url, format: urlExtension(primary.url), label: primary.type || null })
  for (const file of files) {
    if (file === primary) continue
    // `format` is the URL's extension (the OBJ result is a .zip), `label` the type
    const role = isModel(file.type) ? 'model_alt' : file.type === 'texture_image' || file.type === 'mtl' ? 'texture' : 'preview'
    outputs.push({ role, primary: false, url: file.url, format: urlExtension(file.url), label: file.type || null })
  }
  for (const file of files) {
    if (file.preview === null || previews.has(urlWithoutQuery(file.preview))) continue
    outputs.push({ role: previews.size === 0 ? 'thumbnail' : 'preview', primary: false, url: file.preview, format: urlExtension(file.preview), label: previews.size === 0 ? null : file.type || null })
    previews.add(urlWithoutQuery(file.preview))
  }
  return outputs
}

function snapshotOf(handle: TaskHandle, data: HunyuanHandleData, job: HunyuanJob, nowMs: number): TaskSnapshot {
  const fresh: HunyuanHandleData = { ...data, strikes: 0 }
  switch (job.status) {
    case 'queued': {
      const snapshot = blankSnapshot(handleWith(handle, fresh), 'queued')
      snapshot.progress = 0
      snapshot.progressEstimated = true
      return snapshot
    }
    case 'in_progress': {
      const startedAt = fresh.runStartedAtMs ?? nowMs
      const estimate = Math.max(fresh.progress, estimateProgress(fresh.kind, nowMs - startedAt))
      const next: HunyuanHandleData = { ...fresh, runStartedAtMs: startedAt, progress: estimate }
      const snapshot = blankSnapshot(handleWith(handle, next), 'running')
      snapshot.progress = estimate
      snapshot.progressEstimated = true
      return snapshot
    }
    case 'completed': {
      const snapshot = blankSnapshot(handleWith(handle, fresh), 'succeeded')
      const outputs = outputsOf(job, fresh)
      const primary = outputs.find((o) => o.primary)
      if (primary === undefined) {
        snapshot.status = 'failed'
        snapshot.error = providerError(HUNYUAN_ID, 'provider', 'The Hunyuan3D task finished but returned no model file. Try again.', {
          messageZh: '混元生3D 任务已完成，但未返回模型文件，请重试。',
          messageJa: 'Hunyuan3D のタスクは完了しましたが、モデルファイルが返されませんでした。もう一度お試しください。',
          requestId: job.request_id ?? null,
          code: 'missing_output',
          retryable: true
        })
        return snapshot
      }
      snapshot.progress = 100
      snapshot.outputs = outputs
      const consumed = job.result_credit_consumed
      if (typeof consumed === 'number' && Number.isFinite(consumed) && consumed >= 0) snapshot.creditsUsed = consumed
      const wanted = fresh.primaryFormats[0]
      if (wanted !== undefined && wanted !== 'glb' && primary.label === 'glb') {
        // quads were asked for and only the GLB came back
        snapshot.info = { primaryFallback: { wanted, got: 'glb' } }
      }
      return snapshot
    }
    case 'failed': {
      const error = jobError(job)
      // An unknown job id answers as a failed job. Right after creation it may not have propagated yet.
      if (error.kind === 'not_found') return strike(handle, data, 'missed')
      const snapshot = blankSnapshot(handleWith(handle, fresh), 'failed')
      // "任务不返回可用结果不计费"
      snapshot.creditsUsed = 0
      snapshot.error = error
      return snapshot
    }
    default:
      return strike(handle, data, 'unknown')
  }
}

export function createHunyuanProvider(): Model3dProvider {
  const taskFile = async (source: TaskHandle, accept: readonly string[], ctx: ProviderContext): Promise<SourceFile> => {
    if (source.provider !== HUNYUAN_ID) {
      throw fail(HUNYUAN_ID, 'internal', 'Hunyuan3D cannot continue from a task of another provider.', { messageZh: '无法基于其他服务商的任务继续执行混元生3D 操作。', messageJa: 'ほかのプロバイダーのタスクから Hunyuan3D の操作を続けることはできません。' })
    }
    const data = dataOf(source)
    const snapshot = await provider.poll(source, ctx)
    if (snapshot.status !== 'succeeded') {
      throw fail(HUNYUAN_ID, 'invalid_input', 'The source task has no result to pass on (not finished, failed, or older than 24 hours).', {
        messageZh: '源任务没有可用结果（未完成、失败或已超过 24 小时有效期）。',
        messageJa: '元のタスクに使える結果がありません（未完了、失敗、または 24 時間の有効期限切れ）。'
      })
    }
    for (const type of accept) {
      // the OBJ result is a ZIP, which no action reads
      const hit = snapshot.outputs.find((o) => (o.role === 'model' || o.role === 'model_alt') && o.format === type)
      if (hit !== undefined) return { type, url: hit.url, task: { taskId: source.taskId, model: data.model } }
    }
    throw fail(HUNYUAN_ID, 'invalid_input', `The source task delivered no ${accept.join(' / ')} file this action can read.`, {
      messageZh: `源任务没有可用的 ${accept.join(' / ')} 文件。`,
      messageJa: `元のタスクに使える ${accept.join(' / ')} ファイルがありません。`
    })
  }

  const rebuiltHandle = (rig: TaskHandle, task: { taskId: string; model: string }, createdAtMs: number): TaskHandle => {
    const data: HunyuanHandleData = {
      v: 2,
      kind: kindOfModel(task.model),
      model: task.model,
      createdAtMs,
      runStartedAtMs: null,
      progress: 0,
      strikes: 0,
      primaryFormats: ['glb', 'fbx', 'obj'],
      inputUrl: null,
      inputTask: null,
      wire: {}
    }
    return { provider: HUNYUAN_ID, op: 'image_to_3d', taskId: task.taskId, region: rig.region, expiresAt: rig.expiresAt, data: { ...data } }
  }

  const resolvers = (ctx: ProviderContext): Resolvers => ({
    taskFile: (handle, accept) => taskFile(handle, accept, ctx),
    rigMesh: async (rig) => {
      const data = dataOf(rig)
      if (data.kind !== 'rig') {
        throw fail(HUNYUAN_ID, 'validation', 'Preset motions need a Hunyuan rig task.', { messageZh: '预设动作只能用于混元的绑骨任务。', messageJa: 'プリセットモーションは Hunyuan のリギングタスクにのみ使えます。' })
      }
      const preferred = data.inputUrl === null ? null : urlExtension(data.inputUrl)
      const accept = preferred === 'fbx' ? ['fbx', 'glb'] : ['glb', 'fbx']
      if (data.inputTask !== null) {
        return taskFile(rebuiltHandle(rig, data.inputTask, data.createdAtMs), accept, ctx)
      }
      if (data.inputUrl !== null) return { type: preferred ?? 'glb', url: data.inputUrl, task: null }
      throw fail(HUNYUAN_ID, 'invalid_input', 'Motions cannot be added to this rig task. Rig the model again, then add them.', {
        messageZh: '无法为此绑骨任务添加动作，请重新绑骨后再添加。',
        messageJa: 'このリギングタスクにはモーションを追加できません。リギングし直してから追加してください。'
      })
    },
    rigFbx: async (rig) => {
      const data = dataOf(rig)
      if (data.kind !== 'rig' && data.kind !== 'motion') {
        throw fail(HUNYUAN_ID, 'validation', 'Text motions need a Hunyuan rig task.', { messageZh: '文字动作只能用于混元的绑骨任务。', messageJa: 'テキストモーションは Hunyuan のリギングタスクにのみ使えます。' })
      }
      const file = await taskFile(rig, ['fbx'], ctx)
      return file.url
    }
  })

  const provider: Model3dProvider = {
    id: HUNYUAN_ID,

    catalog(): Model3dProviderCatalog {
      return HUNYUAN_CATALOG
    },

    validate<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
      return validateHunyuan(request, upstream)
    },

    estimateCost(requests: readonly CloudRequest[]): CostEstimate {
      return estimateHunyuanCost(requests)
    },

    poolOf(request: CloudRequest): string {
      return POOLS[planFacts(request).kind]
    },

    async prepareInput(file: LocalInputFile, _ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef> {
      if (file.purpose !== 'image') {
        throw fail(HUNYUAN_ID, 'unsupported', 'TokenHub takes no file uploads: the source model must come from a finished Hunyuan task or a public URL.', {
          messageZh: 'TokenHub 不支持上传文件，源模型只能来自混元已完成的任务或可公开访问的链接。',
          messageJa: 'TokenHub はファイルのアップロードに対応していません。元のモデルには、完了した Hunyuan のタスクか、公開アクセスできるリンクを使ってください。'
        })
      }
      const mime = imageMime(file.mime)
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
        throw fail(HUNYUAN_ID, 'invalid_input', 'Hunyuan3D accepts PNG, JPEG and WebP reference images.', { messageZh: '混元生3D 只接受 PNG / JPEG / WebP 参考图。', messageJa: 'Hunyuan3D が受け付ける参考画像は PNG / JPEG / WebP のみです。' })
      }
      if (file.bytes > INLINE_IMAGE_MAX_BYTES) throw tooLarge(file.bytes, { zh: '参考图', en: 'The reference image', ja: '参考画像' })
      onProgress?.({ done: file.bytes, total: file.bytes })
      return { provider: HUNYUAN_ID, kind: 'local', value: file.path, mime: file.mime, bytes: file.bytes, sha256: file.sha256, expiresAt: null }
    },

    async submit(request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      if (ctx.signal.aborted) throw abortError()
      const ep = await resolveEndpoint(ctx)
      const plan = await planSubmit(request, resolvers(ctx), ctx.localInputRoots)
      const taskId = await submitJob(ctx, ep, plan.body)
      const now = ctx.clock.now()
      ctx.log.info('hunyuan task created', { op: request.op, model: plan.model, taskId, region: ep.region })
      const data: HunyuanHandleData = {
        v: 2,
        kind: plan.kind,
        model: plan.model,
        createdAtMs: now,
        runStartedAtMs: null,
        progress: 0,
        strikes: 0,
        primaryFormats: plan.primaryFormats,
        inputUrl: plan.inputUrl,
        inputTask: plan.inputTask,
        wire: plan.redacted
      }
      const expiresAt: IsoDateTime = new Date(now + JOB_TTL_MS).toISOString()
      return { provider: HUNYUAN_ID, op: request.op, taskId, region: ep.region, expiresAt, data: { ...data } }
    },

    async poll(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot> {
      const data = dataOf(handle)
      const ep = await resolveEndpoint(ctx, handle.region)
      let job: HunyuanJob
      try {
        job = await queryJob(ctx, ep, data.model, handle.taskId)
      } catch (thrown) {
        if (!(thrown instanceof AppFailure)) throw thrown
        const error = thrown.error
        if (error.retryable || ['auth', 'insufficient_credits', 'internal', 'cancelled'].includes(error.kind)) throw thrown
        // the job is gone (24 h validity) or belongs to another account
        if (error.kind === 'not_found' || error.kind === 'invalid_input') return strike(handle, data, 'missed')
        ctx.log.warn(`hunyuan: job query answered ${error.provider?.code ?? error.kind}`)
        return strike(handle, data, 'unknown')
      }
      return snapshotOf(handle, data, job, ctx.clock.now())
    },

    async collect(snapshot: TaskSnapshot, destDir: string, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<CollectedFile[]> {
      const data = dataOf(snapshot.handle)
      const collected = await collectOutputs({
        snapshot,
        destDir,
        ctx: { ...ctx, download: cosDownload(ctx) },
        refresh: async () => (await provider.poll(snapshot.handle, ctx)).outputs,
        names: 'link',
        spareModels: ['model_alt'],
        progress: 'all',
        onProgress
      })
      await writeTaskRecord(
        destDir,
        snapshot,
        collected,
        {
          taskType: data.model,
          stage: snapshot.stage,
          creditsUsed: snapshot.creditsUsed,
          createdAt: new Date(data.createdAtMs).toISOString(),
          completedAt: null,
          expiresAt: snapshot.handle.expiresAt,
          input: data.wire
        },
        ctx.clock.now()
      )
      return collected.files
    },

    async cancel(): Promise<CancelOutcome> {
      return 'not_supported'
    },

    async reconcile(): Promise<ReconcileOutcome> {
      return { result: 'unsupported' }
    },

    async balance(): Promise<Balance | null> {
      return null
    },

    async testKey(ctx: ProviderContext, slot: SecretSlot): Promise<SecretTestResult> {
      const started = ctx.clock.now()
      const result = (failure: SecretTestResult['failure'], message: LocalizedText): SecretTestResult => keyTestResult(slot, failure, message, ctx.clock.now() - started)
      if (slot !== 'hunyuan') return result('other', { zh: '该密钥不属于混元生3D。', en: 'This key does not belong to Hunyuan3D.', ja: 'この API キーは Hunyuan3D のものではありません。' })
      const key = await readKey(ctx)
      if (key === null) return result('auth', { zh: '尚未填写 TokenHub API 密钥。', en: 'No TokenHub API key is stored.', ja: 'TokenHub API キーが未入力です。' })
      const works = (region: string | null): SecretTestResult => ({
        ...result(null, {
          zh: `密钥有效${region === 'cn' ? '（广州）' : region === 'global' ? '（新加坡）' : ''}。部分 HY-3D 模型首次调用时自动领取免费额度，其余模型需先在 TokenHub「开通管理」中开通后付费。`,
          en: `The key works${region === 'cn' ? ' (Guangzhou)' : region === 'global' ? ' (Singapore)' : ''}. Some HY-3D models claim their free quota on the first call; enable postpaid billing for the others on TokenHub's Activation Management page.`,
          ja: `API キーは有効です${region === 'cn' ? '（広州）' : region === 'global' ? '（シンガポール）' : ''}。一部の HY-3D モデルは初回の呼び出し時に無料枠を自動で受け取ります。それ以外のモデルは、先に TokenHub の「開通管理」で後払いを有効にしてください。`
        }),
        region
      })
      try {
        const override = overrideBase(ctx.settings)
        if (override !== null) {
          await listModels(ctx, override, key)
          return works(null)
        }
        const wanted = isHunyuanRegionId(ctx.settings.region) ? ctx.settings.region : null
        if (wanted !== null) {
          await listModels(ctx, TOKENHUB_REGIONS[wanted].baseUrl, key)
          return works(wanted)
        }
        const probe = await probeRegions(ctx, key)
        if (ctx.signal.aborted) throw abortError()
        if (probe.region === null) throw probeFailure(probe)
        await rememberRegion(ctx, keyFingerprint(key), probe.region)
        return works(probe.region)
      } catch (thrown) {
        return brokenKeyTest(slot, thrown, { zh: '腾讯云 TokenHub', en: 'Tencent Cloud TokenHub', ja: 'Tencent Cloud TokenHub' }, ctx.clock.now() - started)
      }
    }
  }
  return provider
}

export { HUNYUAN_CATALOG, TOKENHUB_REGIONS } from './catalog'
export { validateHunyuan } from './rules'
export { estimateHunyuanCost } from './cost'
export { estimateProgress } from './progress'
