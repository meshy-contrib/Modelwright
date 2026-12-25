// Turns library image ids, `version` sources and `previous` sources into what `Model3dProvider.submit` accepts.
// A `version` source chains from that version's own task when possible, else its file is uploaded. A `previous` source
// is the nearest earlier cloud step the op may chain from, else the job's latest version.

import { abortError, failure, toAppError } from '@shared/common'
import type { Clock, ImageId, VersionId } from '@shared/common'
import { factsOfVersion, remoteSourceOf } from '@shared/domain/asset'
import type { AssetFile, AssetVersion } from '@shared/domain/asset'
import { isGenerateRequest, upstreamFactsAfter } from '@shared/domain/provider'
import { handleExpired } from '@shared/domain/retention'
import type {
  CloudOp,
  CloudRequest,
  ImageInput,
  Model3dProviderId,
  ModelInput,
  PostOp,
  ProviderInputRef,
  ResolvedCloudRequest,
  ResolvedImageInput,
  ResolvedModelInput,
  SourceCaps,
  TaskHandle,
  TexturePrompt,
  UpstreamFacts
} from '@shared/domain/provider'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { ViewSlot } from '@shared/domain/image'
import type { JobRequest } from '@shared/domain/job'
import { chainRequest } from '@shared/domain/provider'
import type { TransferProgress } from '../../net/types'
import { hashFile } from '../library/fsx'
import { verifyRemoteModel } from '../library/remoteModel'
import type { LocalInputFile } from '../providers/model3d/types'
import type { JobLibrary, JobProviders } from './deps'
import { isAbort, libraryImageIdsOf, msOf, sourceVersionOf, throwIfAborted } from './model'
import { jobProviderContext } from './runners/shared'
import type { JobStore, StepContext } from './types'

/** Preferred format, else the primary model file, else an accepted model_export. null when nothing fits. */
export function pickUploadFile(version: AssetVersion, caps: SourceCaps, prefer: readonly string[] = []): AssetFile | null {
  const accepted = (file: AssetFile): boolean => caps.formats.length === 0 || caps.formats.some((f) => f === file.format)
  const candidates = version.files.filter((f) => (f.role === 'model' || f.role === 'model_export') && accepted(f))
  for (const format of prefer) {
    const preferred = candidates.find((f) => f.role === 'model' && f.format === format) ?? candidates.find((f) => f.format === format)
    if (preferred !== undefined) return preferred
  }
  const model = version.files.find((f) => f.role === 'model')
  if (model !== undefined && accepted(model)) return model
  return version.files.find((f) => f.role === 'model_export' && accepted(f)) ?? null
}

const EXPIRY_MARGIN_MS = 60_000
const UPLOAD_ATTEMPTS = 4
const UPLOAD_RETRY_MS = 2_000

export const MODEL_MIME: Record<string, string> = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'model/obj',
  stl: 'model/stl',
  fbx: 'model/fbx'
}

export function imageIdsOfJobRequest(request: JobRequest): ImageId[] {
  const ids = new Set<ImageId>()
  switch (request.kind) {
    case 'generate': {
      if (request.input.mode === 'image') ids.add(request.input.imageId)
      if (request.input.mode === 'multiview') {
        for (const imageId of Object.values(request.input.views)) if (imageId !== undefined) ids.add(imageId)
      }
      const reference = request.batch?.styleLock?.referenceImageId ?? null
      if (reference !== null) ids.add(reference)
      for (const spec of request.chain) for (const imageId of libraryImageIdsOf(chainRequest(spec, request.provider))) ids.add(imageId)
      break
    }
    case 'modelOp':
      for (const imageId of libraryImageIdsOf(chainRequest(request.op, request.provider))) ids.add(imageId)
      break
    case 'postprocess':
    case 'deliver':
    case 'import':
      break
  }
  return [...ids]
}

export interface InputResolver {
  prepareFollowing(ctx: StepContext): Promise<void>
  resolve(ctx: StepContext, request: CloudRequest): Promise<ResolvedCloudRequest>
  upstreamFacts(ctx: StepContext, request: CloudRequest): UpstreamFacts | null
  /** The chained task is gone: upload the version's file from now on. false = nothing to swap in. */
  uploadInstead(ctx: StepContext, request: CloudRequest): Promise<boolean>
}

export interface InputResolverDeps {
  library: Pick<JobLibrary, 'abs' | 'getImage' | 'getVersion' | 'findChainHandle'>
  providers: JobProviders
  store: Pick<JobStore, 'stepPlan'>
  clock: Clock
  /** aborts on engine shutdown */
  lifetime: AbortSignal
}

/** Stops waiting when `signal` aborts; the work goes on for other waiters. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

export function createInputResolver(deps: InputResolverDeps): InputResolver {
  const uploads = new Map<string, ProviderInputRef>()
  const inflight = new Map<string, Promise<ProviderInputRef>>()

  const usable = (expiresAt: string | null): boolean =>
    expiresAt === null || msOf(expiresAt, 0) > deps.clock.now() + EXPIRY_MARGIN_MS

  const handleUsable = (handle: TaskHandle): boolean => !handleExpired(handle, deps.clock.now(), EXPIRY_MARGIN_MS)

  const refUsable = (input: ResolvedImageInput | ResolvedModelInput): boolean =>
    input.kind === 'task' ? handleUsable(input.handle) : usable(input.ref.expiresAt)

  /** Retries `prepareInput`: Tripo allows 10 uploads per minute. */
  const prepare = async (ctx: StepContext, provider: Model3dProviderId, file: LocalInputFile, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef> => {
    let delay = UPLOAD_RETRY_MS
    for (let attempt = 1; ; attempt++) {
      try {
        // an upload token is valid in its own region only
        return await deps.providers.model3d(provider).prepareInput(file, jobProviderContext(deps.providers, ctx.job, provider, deps.lifetime), onProgress)
      } catch (thrown) {
        const error = toAppError(thrown)
        if (isAbort(thrown) || !error.retryable || attempt >= UPLOAD_ATTEMPTS) throw thrown
        await deps.clock.sleep(error.retryAfterMs ?? delay, deps.lifetime)
        delay *= 2
      }
    }
  }

  const upload = (
    ctx: StepContext,
    provider: Model3dProviderId,
    file: LocalInputFile,
    onProgress?: (p: TransferProgress) => void
  ): Promise<ProviderInputRef> => {
    const key = `${provider}:${ctx.job.regions?.[provider] ?? ''}:${file.purpose}:${file.sha256}`
    const cached = uploads.get(key)
    if (cached !== undefined && usable(cached.expiresAt)) return Promise.resolve(cached)
    if (ctx.signal.aborted) return Promise.reject(abortError())
    let pending = inflight.get(key)
    if (pending === undefined) {
      // one upload per file, several jobs may wait for it
      pending = prepare(ctx, provider, file, onProgress)
        .then((ref) => {
          uploads.set(key, ref)
          return ref
        })
        .finally(() => inflight.delete(key))
      inflight.set(key, pending)
      pending.catch(() => undefined)
    }
    return abortable(pending, ctx.signal)
  }

  const imageFile = (imageId: ImageId): LocalInputFile => {
    const image = deps.library.getImage(imageId)
    if (image === null) {
      throw failure('validation', 'The input image is no longer in the library. Choose it again.', '输入图片已不在资产库中，请重新选择', '入力画像がライブラリにありません。もう一度選んでください。')
    }
    return { path: deps.library.abs(image.path), mime: image.mime, bytes: image.bytes, sha256: image.sha256, purpose: 'image' }
  }

  const resolveImage = async (
    ctx: StepContext,
    provider: Model3dProviderId,
    input: ImageInput,
    onProgress?: (p: TransferProgress) => void
  ): Promise<ResolvedImageInput> => {
    if (input.kind !== 'library') return input
    const known = ctx.state.images[input.imageId]
    if (known !== undefined && refUsable(known)) return known
    const resolved: ResolvedImageInput = { kind: 'provider', ref: await upload(ctx, provider, imageFile(input.imageId), onProgress) }
    ctx.state.images[input.imageId] = resolved
    ctx.saveState()
    return resolved
  }

  const versionOf = (versionId: VersionId): AssetVersion => {
    const version = deps.library.getVersion(versionId)
    if (version === null) {
      throw failure('validation', 'The source version no longer exists', '源版本已不存在，无法继续', '元のバージョンが存在しないため、続行できません')
    }
    return version
  }

  const sourceCaps = (provider: Model3dProviderId, op: PostOp): SourceCaps => {
    const caps = deps.providers.model3d(provider).catalog().opCaps[op]
    if (caps === undefined) {
      throw failure('validation', 'The provider does not support this operation', '该服务商不支持此操作', 'このプロバイダーはこの操作に対応していません')
    }
    return caps.source
  }

  const uploadableFile = (version: AssetVersion, caps: SourceCaps, prefer: readonly string[] = []): AssetFile => {
    const file = pickUploadFile(version, caps, prefer)
    if (file === null) {
      throw failure(
        'validation',
        `This operation does not accept "${version.modelFormat}" models (accepted: ${caps.formats.join(', ')})`,
        `该操作不接受「${version.modelFormat}」格式的模型（支持：${caps.formats.join('、')}）`,
        `この操作は「${version.modelFormat}」形式のモデルに対応していません（対応形式：${caps.formats.join('、')}）`
      )
    }
    if (caps.maxBytes !== null && file.bytes > caps.maxBytes) {
      throw failure(
        'validation',
        'The model file is over the provider’s size limit',
        '模型文件超过服务商的大小上限',
        'モデルファイルが、プロバイダーのサイズ上限を超えています'
      )
    }
    return file
  }

  /** Public link the version was imported from (TokenHub has no upload), checked against the library's bytes. */
  const linkOfVersion = async (ctx: StepContext, provider: Model3dProviderId, caps: SourceCaps, version: AssetVersion): Promise<ResolvedModelInput | null> => {
    if (!caps.url) return null
    const remote = remoteSourceOf(version)
    if (remote === null) return null
    if (caps.formats.length > 0 && !caps.formats.some((f) => f === remote.format)) {
      throw failure(
        'validation',
        `This operation does not accept "${remote.format}" models (accepted: ${caps.formats.join(', ')})`,
        `该操作不接受「${remote.format}」格式的模型（支持：${caps.formats.join('、')}）`,
        `この操作は「${remote.format}」形式のモデルに対応していません（対応形式：${caps.formats.join('、')}）`
      )
    }
    if (caps.maxBytes !== null && remote.bytes > caps.maxBytes) {
      throw failure('validation', 'The model file is over the provider’s size limit', '模型文件超过服务商的大小上限', 'モデルファイルが、プロバイダーのサイズ上限を超えています')
    }
    ctx.report.update({ stage: 'uploading' })
    const checked = await verifyRemoteModel(remote.url, remote.sha256, deps.providers.context(provider, ctx.signal).fetch, ctx.signal)
    return {
      kind: 'provider',
      ref: {
        provider,
        kind: 'url',
        value: checked.url,
        mime: MODEL_MIME[remote.format] ?? 'application/octet-stream',
        bytes: remote.bytes,
        sha256: remote.sha256,
        expiresAt: null
      }
    }
  }

  const uploadVersion = async (
    ctx: StepContext,
    provider: Model3dProviderId,
    op: PostOp,
    version: AssetVersion,
    onProgress?: (p: TransferProgress) => void
  ): Promise<ResolvedModelInput> => {
    const caps = sourceCaps(provider, op)
    if (!caps.upload) {
      const linked = await linkOfVersion(ctx, provider, caps, version)
      if (linked !== null) return linked
      throw failure(
        'validation',
        caps.url ? 'This operation only works on a result of the same provider, or on a model imported from a public link' : 'This operation only works on a result of the same provider; this version cannot be used',
        caps.url ? '该操作仅支持同一服务商生成的结果，或「从链接导入」的公网模型' : '该操作仅支持同一服务商生成的结果，当前版本无法使用',
        caps.url ? 'この操作の対象は、同じプロバイダーで生成した結果か、「リンクからインポート」した公開モデルのみです' : 'この操作の対象は、同じプロバイダーで生成した結果のみです。現在のバージョンは使えません。'
      )
    }
    // the free pre-check (Tripo) prefers GLB and also takes FBX, OBJ and STL
    const prefer = op === 'rig' && deps.providers.model3d(provider).catalog().opCaps.rig?.precheck === true ? ['glb'] : []
    const file = uploadableFile(version, caps, prefer)
    const path = deps.library.abs(file.path)
    const local: LocalInputFile = {
      path,
      mime: MODEL_MIME[file.format] ?? 'application/octet-stream',
      bytes: file.bytes,
      sha256: file.sha256 ?? (await hashFile(path)).sha256,
      purpose: 'model'
    }
    return { kind: 'provider', ref: await upload(ctx, provider, local, onProgress) }
  }

  const resolveVersion = async (
    ctx: StepContext,
    provider: Model3dProviderId,
    op: PostOp,
    versionId: VersionId,
    allowChain: boolean,
    onProgress?: (p: TransferProgress) => void
  ): Promise<ResolvedModelInput> => {
    const caps = sourceCaps(provider, op)
    const known = ctx.state.models[versionId]
    if (known !== undefined && refUsable(known)) {
      if (known.kind === 'provider' || (allowChain && caps.task && caps.taskOps.includes(known.handle.op))) return known
    }
    let resolved: ResolvedModelInput | null = null
    if (allowChain && caps.task) {
      const handle = deps.library.findChainHandle(versionId, provider, op)
      if (handle !== null) resolved = { kind: 'task', handle }
    }
    resolved ??= await uploadVersion(ctx, provider, op, versionOf(versionId), onProgress)
    ctx.state.models[versionId] = resolved
    ctx.saveState()
    return resolved
  }

  const nearestTask = (ctx: StepContext, taskOps: readonly CloudOp[]): TaskHandle | null => {
    for (let i = ctx.step.index - 1; i >= 0; i--) {
      const earlier = ctx.job.steps[i]
      if (earlier === undefined || earlier.op === null || earlier.handle === null) continue
      if (earlier.status !== 'succeeded' || !taskOps.includes(earlier.op)) continue
      // expired: an older task has another mesh
      return handleUsable(earlier.handle) ? earlier.handle : null
    }
    return null
  }

  const resolveModel = async (ctx: StepContext, provider: Model3dProviderId, op: PostOp, source: ModelInput): Promise<ResolvedModelInput> => {
    switch (source.kind) {
      case 'task':
      case 'provider':
        return source
      case 'version':
        return resolveVersion(ctx, provider, op, source.versionId, true)
      case 'previous': {
        const caps = sourceCaps(provider, op)
        const handle = caps.task ? nearestTask(ctx, caps.taskOps) : null
        if (handle !== null) return { kind: 'task', handle }
        const latest = ctx.state.lastVersionId
        if (latest === null) {
          throw failure('validation', 'This step has no earlier result to work on', '该步骤没有可用的上一步结果', 'このステップで使える、前のステップの結果がありません')
        }
        return resolveVersion(ctx, provider, op, latest, false)
      }
    }
  }

  const resolveViews = async (
    ctx: StepContext,
    provider: Model3dProviderId,
    views: Partial<Record<ViewSlot, ImageInput>>
  ): Promise<Partial<Record<ViewSlot, ResolvedImageInput>>> => {
    const resolved: Partial<Record<ViewSlot, ResolvedImageInput>> = {}
    for (const slot of VIEW_SLOTS) {
      const input = views[slot]
      if (input !== undefined) resolved[slot] = await resolveImage(ctx, provider, input)
    }
    return resolved
  }

  const resolvePrompt = async (
    ctx: StepContext,
    provider: Model3dProviderId,
    prompt: TexturePrompt
  ): Promise<TexturePrompt<ResolvedImageInput>> => {
    switch (prompt.kind) {
      case 'text':
        return { ...prompt, styleImage: prompt.styleImage === null ? null : await resolveImage(ctx, provider, prompt.styleImage) }
      case 'image':
        return { kind: 'image', image: await resolveImage(ctx, provider, prompt.image) }
      case 'multiview':
        return { kind: 'multiview', views: await resolveViews(ctx, provider, prompt.views) }
      case 'original':
        return prompt
    }
  }

  return {
    async prepareFollowing(ctx) {
      const images: Array<{ provider: Model3dProviderId; imageId: ImageId; bytes: number }> = []
      const versions: Array<{ provider: Model3dProviderId; op: PostOp; versionId: VersionId }> = []
      for (const later of ctx.job.steps) {
        if (later.index <= ctx.step.index || later.op === null) continue
        const request = deps.store.stepPlan(ctx.job.id, later.id)?.cloud?.request
        if (request === undefined) continue
        for (const imageId of libraryImageIdsOf(request)) {
          if (!images.some((i) => i.imageId === imageId && i.provider === request.provider)) {
            images.push({ provider: request.provider, imageId, bytes: deps.library.getImage(imageId)?.bytes ?? 0 })
          }
        }
        const versionId = sourceVersionOf(request)
        if (versionId !== null && !isGenerateRequest(request)) {
          versions.push({ provider: request.provider, op: request.op, versionId })
        }
      }

      const total = images.reduce((sum, i) => sum + i.bytes, 0)
      let finished = 0
      const report = (current: number): void => {
        const done = finished + current
        ctx.report.update({
          bytes: { done, total: total > 0 ? Math.max(total, done) : null },
          progress: total > 0 ? Math.min(100, (done / total) * 100) : null
        })
      }
      for (const image of images) {
        throwIfAborted(ctx.signal)
        ctx.report.update({ stage: 'uploading' })
        await resolveImage(ctx, image.provider, { kind: 'library', imageId: image.imageId }, (p) => report(p.done))
        finished += image.bytes
        report(0)
      }
      for (const source of versions) {
        throwIfAborted(ctx.signal)
        ctx.report.update({ stage: 'uploading' })
        await resolveVersion(ctx, source.provider, source.op, source.versionId, true)
      }
    },

    async resolve(ctx, request) {
      const provider = request.provider
      switch (request.op) {
        case 'text_to_3d':
          return request
        case 'image_to_3d':
          return { ...request, image: await resolveImage(ctx, provider, request.image) }
        case 'multiview_to_3d':
          return { ...request, views: await resolveViews(ctx, provider, request.views) }
        case 'texture':
          return {
            ...request,
            source: await resolveModel(ctx, provider, 'texture', request.source),
            prompt: await resolvePrompt(ctx, provider, request.prompt)
          }
        case 'remesh':
          return { ...request, source: await resolveModel(ctx, provider, 'remesh', request.source) }
        case 'rig':
          return { ...request, source: await resolveModel(ctx, provider, 'rig', request.source) }
        case 'animate':
          return { ...request, source: await resolveModel(ctx, provider, 'animate', request.source) }
        case 'convert':
          return { ...request, source: await resolveModel(ctx, provider, 'convert', request.source) }
        case 'segment':
          return { ...request, source: await resolveModel(ctx, provider, 'segment', request.source) }
      }
    },

    upstreamFacts(ctx, request) {
      let facts: UpstreamFacts | null = null
      const fromVersion = (versionId: VersionId | null): void => {
        if (versionId === null) return
        const version = deps.library.getVersion(versionId)
        facts = version === null ? null : factsOfVersion(version)
      }
      for (const earlier of ctx.job.steps) {
        if (earlier.index >= ctx.step.index) break
        if (earlier.op === null) continue
        const prior = deps.store.stepPlan(ctx.job.id, earlier.id)?.cloud?.request
        if (prior === undefined) continue
        fromVersion(sourceVersionOf(prior))
        facts = upstreamFactsAfter(prior, facts)
      }
      fromVersion(sourceVersionOf(request))
      return facts
    },

    async uploadInstead(ctx, request) {
      if (isGenerateRequest(request)) return false
      if (request.source.kind !== 'version') return false
      const versionId = request.source.versionId
      const known = ctx.state.models[versionId]
      if (known === undefined || known.kind !== 'task') return false
      if (!sourceCaps(request.provider, request.op).upload) return false
      ctx.state.models[versionId] = await uploadVersion(ctx, request.provider, request.op, versionOf(versionId))
      ctx.saveState()
      return true
    }
  }
}
