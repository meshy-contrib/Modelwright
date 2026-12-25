// JobRequest -> ordered steps and cost. Synchronous, without side effects.
//
//   generate     [upload] generate download ([op download])… [postprocess] [[prepare] motions] thumbnail [bake] [deliver]
//   modelOp      upload op download [postprocess] thumbnail [deliver]
//   postprocess  postprocess thumbnail [deliver], with `complete`: prepare motions bake thumbnail [deliver]
//   deliver      [upload convert download] deliver, the bracket for `formatChoice: 'cloud-fbx'`
//   import       import [postprocess] thumbnail

import { AppFailure, appError, failure } from '@shared/common'
import type { VersionId } from '@shared/common'
import { factsOfVersion, remoteSourceOf } from '@shared/domain/asset'
import type { AssetVersion } from '@shared/domain/asset'
import type {
  DeliverJobRequest,
  GenerateJobRequest,
  ImportJobRequest,
  JobRequest,
  ModelOpJobRequest,
  PostprocessJobRequest
} from '@shared/domain/job'
import { chainRequest, upstreamFactsAfter } from '@shared/domain/provider'
import { VIEW_SLOTS } from '@shared/domain/image'
import type {
  CloudRequest,
  CostEstimate,
  GenerateRequest,
  Model3dProviderId,
  MultiviewTo3dRequest,
  PostOpRequest,
  ProviderConfigStatus,
  UpstreamFacts
} from '@shared/domain/provider'
import type { ProviderRegistry } from '../../services'
import { isImportFormat } from '../library/import-check'
import { extensionOf } from '../library/paths'
import { checkRemoteModelUrl } from '../library/remoteModel'
import type { Library } from '../library/types'
import type { Model3dProvider } from '../providers/model3d/types'
import { chooseCloudFbxRoute } from '../unity/cloudFbx'
import {
  STEP_LABELS,
  isPostOp,
  libraryImageIdsOf,
  sourceVersionOf,
  stepKindOfOp,
  titleFromPrompt
} from './model'
import type { JobPlanner, PlannedJob, StepPlan } from './types'

export interface JobPlannerDeps {
  library: Pick<Library, 'getVersion' | 'getAsset' | 'findChainHandle'>
  providers: Pick<ProviderRegistry, 'model3d'>
  /** Cached `ProviderRegistry.status()`, which is async; null = not loaded yet. */
  providerStatus: () => readonly ProviderConfigStatus[] | null
  defaultProvider?: () => Model3dProviderId | null
}

export interface CloudFbxPlan {
  steps: StepPlan[]
  cost: CostEstimate | null
}

export interface EnginePlanner extends JobPlanner {
  /** Route of `chooseCloudFbxRoute` (../unity/cloudFbx.ts). Throws `validation` when no provider can convert. */
  planCloudFbx(versionId: VersionId): CloudFbxPlan
}

type PrimaryFormat = 'glb' | 'fbx' | 'obj'

interface Chain {
  provider: Model3dProvider
  steps: StepPlan[]
  requests: CloudRequest[]
  facts: UpstreamFacts | null
  primary: PrimaryFormat
}

function localStep(kind: StepPlan['kind']): StepPlan {
  return { kind, cloud: null, estimatedCredits: null }
}

function generationModelOf(request: CloudRequest): string | null {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return request.params.model
    default:
      return null
  }
}

export function createJobPlanner(deps: JobPlannerDeps): EnginePlanner {
  const adapterOf = (id: Model3dProviderId): Model3dProvider => {
    try {
      return deps.providers.model3d(id)
    } catch (cause) {
      throw new AppFailure(
        appError('validation', `Unknown 3D provider "${id}"`, { messageZh: `未知的 3D 服务商「${id}」`, messageJa: `不明な 3D プロバイダー「${id}」` }),
        { cause }
      )
    }
  }

  const versionOf = (versionId: VersionId): AssetVersion => {
    const version = deps.library.getVersion(versionId)
    if (version === null) {
      throw failure('validation', 'This version does not exist or was deleted', '该版本不存在或已被删除', 'このバージョンは存在しないか、削除されています')
    }
    return version
  }

  const checkCredentials = (provider: Model3dProvider, request: CloudRequest): void => {
    const status = deps.providerStatus()?.find((s) => s.ref.family === 'model3d' && s.ref.id === provider.id)
    if (status === undefined) return
    const label = provider.catalog().label
    if (!status.configured) {
      throw failure('auth', `${label.en} is not configured: add its API key in Settings`, `尚未配置 ${label.zh} 的 API 密钥，请先在设置中填写`, `${label.ja} の API キーが設定されていません。先に設定で入力してください。`)
    }
    if (status.ops !== null && !status.ops.includes(request.op)) {
      throw failure(
        'auth',
        `The current ${label.en} key cannot use this feature (${STEP_LABELS[stepKindOfOp(request.op)].en})`,
        `当前的 ${label.zh} 密钥无法使用该功能（${STEP_LABELS[stepKindOfOp(request.op)].zh}）`,
        `現在の ${label.ja} の API キーでは、この機能を使えません（${STEP_LABELS[stepKindOfOp(request.op)].ja}）`
      )
    }
    const model = generationModelOf(request)
    if (model !== null && status.models !== null) {
      if (!status.models.includes(model)) {
        throw failure(
          'auth',
          `The current ${label.en} key cannot use model "${model}"`,
          `当前的 ${label.zh} 密钥无法使用模型「${model}」`,
          `現在の ${label.ja} の API キーでは、モデル「${model}」を使えません`
        )
      }
    }
  }

  const estimate = (provider: Model3dProvider, requests: readonly CloudRequest[]): CostEstimate | null => {
    if (requests.length === 0) return null
    const cost = provider.estimateCost(requests)
    return cost.basis === 'unknown' ? null : cost
  }

  const primaryAfter = (request: CloudRequest, after: UpstreamFacts, before: PrimaryFormat): PrimaryFormat => {
    switch (request.op) {
      case 'rig':
      case 'animate':
        return request.outFormat
      case 'convert':
        return before
      default:
        return after.quad ? 'fbx' : 'glb'
    }
  }

  const addCloud = (chain: Chain, request: CloudRequest): void => {
    const provider = chain.provider
    const catalog = provider.catalog()
    const label = STEP_LABELS[stepKindOfOp(request.op)]
    if (!catalog.ops.includes(request.op) || (isPostOp(request.op) && catalog.opCaps[request.op] === undefined)) {
      throw failure(
        'validation',
        `${catalog.label.en} does not support "${label.en}"`,
        `${catalog.label.zh} 不支持「${label.zh}」`,
        `${catalog.label.ja} は「${label.ja}」に対応していません`
      )
    }
    checkCredentials(provider, request)

    const versionId = sourceVersionOf(request)
    if (versionId !== null && isPostOp(request.op)) {
      const version = versionOf(versionId)
      chain.facts = factsOfVersion(version)
      chain.primary = version.modelFormat
      const source = catalog.opCaps[request.op]?.source
      if (source !== undefined && !source.upload && deps.library.findChainHandle(versionId, provider.id, request.op) === null) {
        // a provider that reads meshes from links (TokenHub) takes versions imported from a public link
        const remote = source.url ? remoteSourceOf(version) : null
        const fits = remote !== null && source.formats.some((f) => f === remote.format) && (source.maxBytes === null || remote.bytes <= source.maxBytes)
        if (!fits) {
          throw failure(
            'validation',
            source.url ? `${catalog.label.en} can only run "${label.en}" on its own results that are still available, or on a model imported from a public link` : `${catalog.label.en} can only run "${label.en}" on its own results that are still available`,
            source.url ? `${catalog.label.zh} 的「${label.zh}」仅支持自身生成且仍有效的结果，或「从链接导入」的公网模型` : `${catalog.label.zh} 的「${label.zh}」仅支持自身生成且仍有效的结果`,
            `${catalog.label.ja} の「${label.ja}${source.url ? '」の対象は、同じプロバイダーで生成した有効期限内の結果か、「リンクからインポート」した公開モデルのみです' : '」の対象は、同じプロバイダーで生成した有効期限内の結果のみです'}`
          )
        }
      }
    }

    const validation = provider.validate(request, chain.facts)
    const blocking = validation.issues.filter((i) => i.severity === 'block')
    if (!validation.ok || blocking.length > 0) {
      const first = blocking[0]
      throw new AppFailure(
        appError('validation', first?.message.en ?? `The parameters do not meet the provider’s rules (${label.en})`, {
          messageZh: first?.message.zh ?? `参数不符合服务商规则（${label.zh}）`,
          messageJa: first?.message.ja ?? `パラメーターがプロバイダーの規則に合っていません（${label.ja}）`,
          details: validation.issues.map((i) => ({ code: i.code, severity: i.severity, path: i.path, zh: i.message.zh, en: i.message.en }))
        })
      )
    }

    const validated = validation.request
    const after = upstreamFactsAfter(validated, chain.facts)
    chain.primary = primaryAfter(validated, after, chain.primary)
    chain.facts = after
    chain.requests.push(validated)
    chain.steps.push({
      kind: stepKindOfOp(validated.op),
      cloud: { request: validated },
      estimatedCredits: estimate(provider, [validated])?.amount ?? null
    })
    chain.steps.push(localStep('download'))
  }

  const newChain = (provider: Model3dProvider): Chain => ({
    provider,
    steps: [],
    requests: [],
    facts: null,
    primary: 'glb'
  })

  const needsUpload = (requests: readonly CloudRequest[]): boolean =>
    requests.some((r) => libraryImageIdsOf(r).length > 0 || sourceVersionOf(r) !== null)

  const generationRequest = (request: GenerateJobRequest): GenerateRequest => {
    const { provider, params, input } = request
    switch (input.mode) {
      case 'text':
        return { op: 'text_to_3d', provider, prompt: input.prompt, negativePrompt: input.negativePrompt, params }
      case 'image':
        return { op: 'image_to_3d', provider, image: { kind: 'library', imageId: input.imageId }, params }
      case 'multiview': {
        const views: MultiviewTo3dRequest['views'] = {}
        for (const slot of VIEW_SLOTS) {
          const imageId = input.views[slot]
          if (imageId !== undefined) views[slot] = { kind: 'library', imageId }
        }
        return { op: 'multiview_to_3d', provider, views, params }
      }
    }
  }

  const withStyleLock = (op: PostOpRequest, request: GenerateJobRequest, chain: Chain): PostOpRequest => {
    const reference = request.batch?.styleLock?.referenceImageId ?? null
    if (reference === null || op.op !== 'texture' || op.prompt.kind !== 'text' || op.prompt.styleImage !== null) return op
    if (chain.provider.catalog().opCaps.texture?.styleImage !== true) return op
    return { ...op, prompt: { ...op.prompt, styleImage: { kind: 'library', imageId: reference } } }
  }

  const planGenerate = (request: GenerateJobRequest): PlannedJob => {
    if (request.targetAssetId !== null && deps.library.getAsset(request.targetAssetId) === null) {
      throw failure(
        'validation',
        'The asset to regenerate does not exist or was deleted',
        '要重新生成的资产不存在或已被删除',
        '再生成するアセットは存在しないか、削除されています'
      )
    }
    const chain = newChain(adapterOf(request.provider))
    addCloud(chain, generationRequest(request))
    for (const spec of request.chain) {
      addCloud(chain, withStyleLock(chainRequest(spec, request.provider), request, chain))
    }
    const steps: StepPlan[] = []
    if (needsUpload(chain.requests)) steps.push(localStep('upload'))
    steps.push(...chain.steps)
    if (request.postprocess !== null) steps.push(localStep('postprocess'))
    // base motions come after the last step that makes a model and need a rig in the chain
    const motions = request.motions ?? null
    const rigs = chain.requests.some((r) => r.op === 'rig')
    // `derive: 'glb'`: an FBX rig result becomes a local GLB first, and the motions are always baked
    const derive = motions !== null && rigs && motions.derive === 'glb'
    if (motions !== null && rigs) {
      if (derive && chain.primary !== 'glb') steps.push(localStep('prepare'))
      steps.push(localStep('motions'))
    }
    steps.push(localStep('thumbnail'))
    if (motions !== null && rigs && (request.deliver !== null || derive)) steps.push(localStep('bake'))
    if (request.deliver !== null) steps.push(localStep('deliver'))
    const name = request.naming.name.trim()
    const title = name.length > 0 ? name : request.input.mode === 'text' ? titleFromPrompt(request.input.prompt) : 'Asset'
    return { title, steps, cost: estimate(chain.provider, chain.requests) }
  }

  const assetTitle = (version: AssetVersion): string => deps.library.getAsset(version.assetId)?.name ?? version.assetId

  const planModelOp = (request: ModelOpJobRequest): PlannedJob => {
    const version = versionOf(request.versionId)
    const chain = newChain(adapterOf(request.provider))
    const op: PostOpRequest = {
      ...chainRequest(request.op, request.provider),
      source: { kind: 'version', versionId: request.versionId }
    }
    addCloud(chain, op)
    const steps: StepPlan[] = [localStep('upload'), ...chain.steps]
    if (request.postprocess !== null) steps.push(localStep('postprocess'))
    steps.push(localStep('thumbnail'))
    if (request.deliver !== null) steps.push(localStep('deliver'))
    return { title: assetTitle(version), steps, cost: estimate(chain.provider, chain.requests) }
  }

  const planPostprocess = (request: PostprocessJobRequest): PlannedJob => {
    const version = versionOf(request.versionId)
    const complete = request.complete ?? null
    if (complete !== null) {
      // 补全基础动作
      const steps: StepPlan[] = [localStep('prepare'), localStep('motions'), localStep('bake'), localStep('thumbnail')]
      if (request.deliver !== null) steps.push(localStep('deliver'))
      return { title: assetTitle(version), steps, cost: null }
    }
    const steps: StepPlan[] = [localStep('postprocess'), localStep('thumbnail')]
    if (request.deliver !== null) steps.push(localStep('deliver'))
    return { title: assetTitle(version), steps, cost: null }
  }

  const planCloudFbx = (versionId: VersionId): CloudFbxPlan => {
    const version = versionOf(versionId)
    const rule = { library: deps.library, adapter: adapterOf, defaultProvider: deps.defaultProvider?.() ?? null }
    const route = chooseCloudFbxRoute(version, { ...rule, status: deps.providerStatus() }) ?? chooseCloudFbxRoute(version, { ...rule, status: null })
    if (route === null) {
      throw failure(
        'validation',
        'No provider can convert this asset to FBX in the cloud. Set a default 3D provider that can convert uploaded models.',
        '没有可将该资产转换为 FBX 的服务商。请将默认 3D 服务商更换为支持转换上传模型的服务商。',
        'このアセットを FBX に変換できるプロバイダーがありません。既定の 3D プロバイダーを、アップロードしたモデルの変換に対応したものに変更してください。'
      )
    }
    const chain = newChain(adapterOf(route.provider))
    addCloud(chain, route.request)
    return { steps: chain.steps, cost: estimate(chain.provider, chain.requests) }
  }

  const planDeliver = (request: DeliverJobRequest): PlannedJob => {
    const version = versionOf(request.versionId)
    if (request.stage.projectPath.trim().length === 0) {
      throw failure('validation', 'Choose the Unity project to send to first', '请先选择要发送到的 Unity 项目', '先に送信先の Unity プロジェクトを選んでください')
    }
    const steps: StepPlan[] = []
    let cost: CostEstimate | null = null
    if (request.formatChoice === 'cloud-fbx') {
      const fbx = planCloudFbx(request.versionId)
      steps.push(localStep('upload'), ...fbx.steps)
      cost = fbx.cost
    }
    steps.push(localStep('deliver'))
    return { title: assetTitle(version), steps, cost }
  }

  const planImport = (request: ImportJobRequest): PlannedJob => {
    const link = request.sourceUrl ?? null
    if (link !== null && link !== '') {
      if (request.filePath !== '') throw failure('validation', 'An import takes a file or a link, not both', '导入时只能选择本地文件或链接之一', 'インポートできるのは、ファイルかリンクのどちらか一方です')
      const { url } = checkRemoteModelUrl(link)
      const steps: StepPlan[] = [localStep('import')]
      if (request.postprocess !== null) steps.push(localStep('postprocess'))
      steps.push(localStep('thumbnail'))
      let name = request.naming.name.trim()
      if (name === '') {
        name = (url.pathname.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
        try {
          name = decodeURIComponent(name)
        } catch {
          // percent codes that are not UTF-8
        }
      }
      return { title: name || 'Asset', steps, cost: null }
    }
    if (request.filePath === '') throw failure('validation', 'No file to import', '未选择要导入的文件', 'インポートするファイルが選択されていません')
    const ext = extensionOf(request.filePath)
    if (!isImportFormat(ext)) {
      throw failure(
        'validation',
        `Cannot import ".${ext}" files (supported: GLB, glTF, FBX, OBJ)`,
        `不支持导入「.${ext}」文件（支持 GLB、glTF、FBX、OBJ）`,
        `「.${ext}」ファイルはインポートできません（対応形式：GLB、glTF、FBX、OBJ）`
      )
    }
    const steps: StepPlan[] = [localStep('import')]
    if (request.postprocess !== null) steps.push(localStep('postprocess'))
    steps.push(localStep('thumbnail'))
    const name = request.naming.name.trim()
    return { title: name.length > 0 ? name : (request.filePath.replace(/\\/g, '/').split('/').pop() ?? 'Asset'), steps, cost: null }
  }

  return {
    plan(request: JobRequest): PlannedJob {
      switch (request.kind) {
        case 'generate':
          return planGenerate(request)
        case 'modelOp':
          return planModelOp(request)
        case 'postprocess':
          return planPostprocess(request)
        case 'deliver':
          return planDeliver(request)
        case 'import':
          return planImport(request)
      }
    },
    planCloudFbx
  }
}
