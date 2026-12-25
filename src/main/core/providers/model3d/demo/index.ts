// Offline demo provider: simulates submit -> queued -> running -> succeeded and returns a model of the bundled library
// (`<resourcesDir>/demo`), picked by prompt keywords, asset type or seed.

import { randomUUID } from 'node:crypto'
import { access, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { AppFailure, appError } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'
import { ASSET_TYPE_IDS } from '@shared/domain/preset'
import { isGenerateRequest } from '@shared/domain/provider'
import type {
  Balance,
  CloudRequest,
  CollectedFile,
  CostEstimate,
  ExtraParamSpec,
  GenerateOp,
  GenerateRequest,
  GenerationParams,
  Model3dProviderCatalog,
  ParamIssue,
  ParamValidation,
  ProviderInputRef,
  ProviderOutput,
  ResolvedCloudRequest,
  TaskHandle,
  TaskSnapshot,
  UpstreamFacts
} from '@shared/domain/provider'
import type { SecretSlot, SecretTestResult } from '@shared/domain/settings'
import { hashFile } from '@main/core/library/fsx'
import type { TransferProgress } from '../../../../net/types'
import { keyTestResult } from '../../keyTest'
import type { CancelOutcome, LocalInputFile, Model3dProvider, ProviderContext, ReconcileOutcome } from '../types'
import { throwIfAborted, unplannable } from '../shared/errors'
import { writeTaskRecord } from '../shared/files'
import { blankSnapshot } from '../shared/polling'
import { demoModelPath, loadDemoLibrary, pickDemoModel } from './library'
import type { DemoModel } from './library'

export interface DemoProviderOptions {
  /** simulated queue + run in ms, default 6000 */
  durationMs?: number
}

const DEFAULT_DURATION_MS = 6000
const DEMO_MODEL_ID = 'demo-library'
const POOL = 'demo'
const GENERATE_OPS: GenerateOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']
const PROMPT_MAX_CHARS = 1024
const CANCEL_FLAG_TTL_MS = 24 * 3600 * 1000

const DEFAULTS: GenerationParams = {
  model: DEMO_MODEL_ID,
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

function extras(spec: Omit<ExtraParamSpec, 'op'>): ExtraParamSpec[] {
  return GENERATE_OPS.map((op) => ({ op, ...spec }))
}

const CATALOG: Model3dProviderCatalog = {
  id: 'demo',
  label: { zh: '演示（离线）', en: 'Demo (offline)', ja: 'デモ（オフライン）' },
  homepage: null,
  regions: [],
  credentials: [{ id: 'none', label: { zh: '无需密钥', en: 'No key needed', ja: 'API キー不要' }, slots: [], keyPrefix: null, ops: null, models: null }],
  ops: [...GENERATE_OPS],
  models: [
    {
      id: DEMO_MODEL_ID,
      label: { zh: '内置示例模型库', en: 'Built-in sample library', ja: '内蔵サンプルモデルライブラリ' },
      family: 'low_poly',
      status: 'stable',
      default: true,
      ops: [...GENERATE_OPS],
      features: ['texture', 'pbr', 'seed'],
      faces: null,
      facesQuad: null,
      facesLowPoly: null,
      facesLowPolyQuad: null,
      facesDetailedMax: null,
      typicalSeconds: { untextured: DEFAULT_DURATION_MS / 1000, textured: DEFAULT_DURATION_MS / 1000 },
      extraFormats: null,
      defaults: DEFAULTS
    }
  ],
  opCaps: {},
  multiview: {
    views: ['front', 'left', 'back', 'right'],
    required: ['front'],
    min: 1,
    max: 4,
    modelViews: {},
    accept: null,
    maxTotalBytes: null,
    maxTotalBase64Bytes: null
  },
  prompt: { maxChars: PROMPT_MAX_CHARS, negativeMaxChars: null },
  image: {
    accept: ['png', 'jpeg', 'webp'],
    prefer: 'png',
    minSide: 64,
    maxSide: null,
    maxBytes: 20 * 1024 * 1024,
    maxBase64Bytes: null,
    size: 1024,
    foregroundRatio: 0.85
  },
  cancel: 'any',
  balance: false,
  resultUrlTtlSec: 365 * 24 * 3600,
  pricing: { unit: 'credits', unitLabel: { zh: '积分', en: 'credits', ja: 'クレジット' }, money: null },
  pools: [{ id: POOL, label: { zh: '演示任务', en: 'Demo tasks', ja: 'デモタスク' }, defaultLimit: 2 }],
  pollIntervalMs: 500,
  taskTimeoutSec: 120,
  extras: extras({
    key: 'asset_type',
    label: { zh: '资产类型', en: 'Asset type', ja: 'アセットの種類' },
    type: 'enum',
    values: [...ASSET_TYPE_IDS],
    default: null,
    note: {
      zh: '提示词未匹配到示例时，返回该类型的示例模型',
      en: 'The type of sample returned when the prompt matches none',
      ja: 'プロンプトに一致するサンプルがないときに返すモデルの種類'
    }
  })
}

function seedKeyOf(request: GenerateRequest): string {
  if (request.params.seed !== null) return `seed:${request.params.seed}`
  if (request.op === 'text_to_3d') return `text:${request.prompt}`
  const image = request.op === 'image_to_3d' ? request.image : (request.views.front ?? Object.values(request.views)[0])
  if (!image) return 'none'
  if (image.kind === 'library') return `image:${image.imageId}`
  if (image.kind === 'task') return `task:${image.handle.taskId}`
  return `image:${image.ref.sha256 ?? image.ref.value}`
}

function validateDemo<R extends CloudRequest>(request: R): ParamValidation<R> {
  const issues: ParamIssue[] = []
  const block = (code: string, path: string, zh: string, en: string, ja: string): void => {
    issues.push({ code, severity: 'block', path, message: { zh, en, ja }, fix: null })
  }
  const input: CloudRequest = request
  if (!isGenerateRequest(input)) {
    block(
      'op_unsupported',
      'op',
      '演示模式仅支持生成模型。其他操作请先在「设置 → 生成服务」中配置生成服务。',
      'The demo can only generate models. For other operations, set up a provider in Settings → 3D providers first.',
      'デモモードで使えるのはモデルの生成のみです。ほかの操作は「設定 → 生成サービス」で生成サービスを設定してから行ってください。'
    )
    return { ok: false, request, issues }
  }

  const draft: GenerateRequest = structuredClone(input)
  let changed = false
  const p = draft.params
  const reset = <K extends keyof GenerationParams>(key: K, value: GenerationParams[K], zh: string, en: string, ja: string): void => {
    const from = p[key]
    if (JSON.stringify(from) === JSON.stringify(value)) return
    p[key] = value
    changed = true
    issues.push({
      code: key === 'model' ? 'model_unknown' : 'demo_param_ignored',
      severity: 'info',
      path: `params.${key}`,
      message: { zh, en, ja },
      fix: { from: from as JsonValue, to: value as JsonValue }
    })
  }

  if (draft.op === 'text_to_3d') {
    if (draft.prompt.trim() === '') block('prompt_empty', 'prompt', '请输入提示词', 'Enter a prompt', 'プロンプトを入力してください')
    else if (draft.prompt.length > PROMPT_MAX_CHARS) block('prompt_too_long', 'prompt', `提示词最长 ${PROMPT_MAX_CHARS} 个字符`, `The prompt is limited to ${PROMPT_MAX_CHARS} characters`, `プロンプトは ${PROMPT_MAX_CHARS} 文字までです`)
  } else if (draft.op === 'multiview_to_3d' && draft.views.front === undefined) {
    block('multiview_front_missing', 'views.front', '多视图生成必须提供正面视图', 'Multi-view generation needs a front view', 'マルチビュー生成には正面ビューが必要です')
  }

  reset('model', DEMO_MODEL_ID, '演示模式只有内置示例模型', 'The demo only has its built-in samples', 'デモモードで使えるのは内蔵サンプルモデルのみです')
  const ignored = (zh: string, en: string, ja: string): [string, string, string] => [`演示模式返回内置示例模型，${zh}`, `The demo returns a bundled sample model; ${en}`, `デモモードは内蔵サンプルモデルを返します。${ja}`]
  if (!p.texture || !p.pbr) {
    issues.push({
      code: 'demo_sample_textured',
      severity: 'info',
      path: p.texture ? 'params.pbr' : 'params.texture',
      message: { zh: '演示模式的示例模型均带 PBR 贴图，此开关无效', en: 'The demo samples always have PBR textures; this switch has no effect', ja: 'デモモードのサンプルモデルには PBR テクスチャが付いているため、このスイッチは無効です' },
      fix: null
    })
  }
  reset('textureQuality', 'standard', ...ignored('贴图质量不可调', 'texture quality cannot be chosen', 'テクスチャ品質は変更できません'))
  reset('geometryQuality', 'standard', ...ignored('几何精度不可调', 'geometry quality cannot be chosen', 'ジオメトリ精度は変更できません'))
  reset('targetFaces', null, ...ignored('面数不可指定，可在本地后处理中减面', 'the face count cannot be chosen; reduce it in local post-processing', 'ポリゴン数は指定できません。ローカルの後処理で削減できます'))
  reset('topology', 'triangle', ...ignored('只有三角面', 'triangles only', '三角ポリゴンのみです'))
  reset('lowPoly', false, ...ignored('不支持智能低模', 'smart low-poly is not supported', 'スマートローポリには対応していません'))
  reset('parts', false, ...ignored('不支持分部件生成', 'separate parts are not supported', 'パーツ分け生成には対応していません'))
  reset('pose', null, ...ignored('姿势不可指定', 'the pose cannot be chosen', 'ポーズは指定できません'))
  reset('autoSize', false, ...ignored('不支持估算真实尺寸', 'size estimation is not supported', '実寸サイズの推定には対応していません'))
  reset('delight', null, ...ignored('不支持去光照', 'de-lighting is not supported', 'ライティング除去には対応していません'))
  reset('enhanceInput', null, ...ignored('不处理输入图', 'the input image is not processed', '入力画像は補正しません'))
  reset('textureSeed', null, ...ignored('贴图种子无效', 'the texture seed has no effect', 'テクスチャのシードは無効です'))
  reset('alsoFormats', [], ...ignored('只提供 GLB', 'GLB only', 'GLB のみです'))

  for (const [key, value] of Object.entries(p.extra)) {
    const spec = CATALOG.extras.find((e) => e.op === draft.op && e.key === key)
    if (!spec) {
      issues.push({
        code: 'extra_unknown',
        severity: 'warn',
        path: `params.extra.${key}`,
        message: { zh: `演示模式不支持附加参数 ${key}，已忽略`, en: `The demo does not support the extra parameter "${key}"; it is ignored`, ja: `デモモードは追加パラメーター「${key}」に対応していないため、無視されます` },
        fix: null
      })
    } else if (value !== null && !(typeof value === 'string' && (spec.values ?? []).includes(value))) {
      block('extra_invalid_value', `params.extra.${key}`, `附加参数 ${key} 的取值无效`, `Extra parameter "${key}" has an invalid value`, `追加パラメーター「${key}」の値が無効です`)
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'block'),
    request: changed ? (draft as CloudRequest as R) : request,
    issues
  }
}

interface DemoState {
  slug: string
  startedAt: number
  queuedMs: number
  totalMs: number
  info: JsonObject
}

function stateOf(handle: TaskHandle): DemoState | null {
  const d = handle.data
  if (typeof d['slug'] !== 'string' || typeof d['startedAt'] !== 'number' || typeof d['queuedMs'] !== 'number' || typeof d['totalMs'] !== 'number') return null
  const info = d['info']
  return {
    slug: d['slug'],
    startedAt: d['startedAt'],
    queuedMs: d['queuedMs'],
    totalMs: d['totalMs'],
    info: info !== null && typeof info === 'object' && !Array.isArray(info) ? info : {}
  }
}

function cancelKey(taskId: string): string {
  return `cancelled:${taskId}`
}

export function createDemoProvider(options: DemoProviderOptions = {}): Model3dProvider {
  const totalMs = Math.max(1, Math.round(options.durationMs ?? DEFAULT_DURATION_MS))

  const pick = async (ctx: ProviderContext, request: GenerateRequest): Promise<DemoModel> => {
    const library = await loadDemoLibrary(ctx.resourcesDir)
    const assetType = request.params.extra['asset_type']
    const model = pickDemoModel(library, {
      prompt: request.op === 'text_to_3d' ? request.prompt : null,
      assetType: typeof assetType === 'string' ? assetType : null,
      seedKey: seedKeyOf(request)
    })
    try {
      await access(demoModelPath(library, model))
    } catch (cause) {
      throw new AppFailure(
        appError('io', `The demo model "${model.slug}" is missing from the app files. Reinstall the app.`, { messageZh: '内置演示模型文件缺失，请重新安装应用', messageJa: '内蔵デモモデルのファイルが見つかりません。アプリを再インストールしてください。' }),
        { cause }
      )
    }
    return model
  }

  const handleOf = (request: GenerateRequest, model: DemoModel, taskId: string, startedAt: number): TaskHandle => {
    return {
      provider: 'demo',
      op: request.op,
      taskId,
      region: null,
      expiresAt: null,
      data: {
        slug: model.slug,
        startedAt,
        queuedMs: Math.min(1000, Math.round(totalMs * 0.15)),
        totalMs,
        info: {
          demo: true,
          slug: model.slug,
          name: model.name,
          category: model.category,
          triangles: model.triangles,
          rigged: model.rigged,
          animations: model.animations
        }
      }
    }
  }

  const provider: Model3dProvider = {
    id: 'demo',

    catalog(): Model3dProviderCatalog {
      return CATALOG
    },

    validate<R extends CloudRequest>(request: R, _upstream?: UpstreamFacts | null): ParamValidation<R> {
      return validateDemo(request)
    },

    estimateCost(requests: readonly CloudRequest[]): CostEstimate {
      return {
        provider: 'demo',
        unit: 'credits',
        amount: 0,
        min: 0,
        max: 0,
        money: null,
        lines: requests.map((r) => ({ label: { zh: '演示生成（免费）', en: 'Demo generation (free)', ja: 'デモ生成（無料）' }, op: r.op, amount: 0, min: 0, max: 0 })),
        basis: 'list_price'
      }
    },

    poolOf(): string {
      return POOL
    },

    async prepareInput(file: LocalInputFile, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<ProviderInputRef> {
      throwIfAborted(ctx.signal)
      onProgress?.({ done: file.bytes, total: file.bytes })
      return { provider: 'demo', kind: 'local', value: file.path, mime: file.mime, bytes: file.bytes, sha256: file.sha256, expiresAt: null }
    },

    async submit(request: ResolvedCloudRequest, ctx: ProviderContext): Promise<TaskHandle> {
      throwIfAborted(ctx.signal)
      if (!isGenerateRequest(request)) {
        throw unplannable(request.op)
      }
      const model = await pick(ctx, request)
      const taskId = `demo-${randomUUID()}`
      ctx.log.info('demo task created', { taskId, slug: model.slug, op: request.op })
      return handleOf(request, model, taskId, ctx.clock.now())
    },

    async poll(handle: TaskHandle, ctx: ProviderContext): Promise<TaskSnapshot> {
      throwIfAborted(ctx.signal)
      const base: TaskSnapshot = { ...blankSnapshot(handle, 'running'), creditsUsed: 0 }
      const state = stateOf(handle)
      // handle written by another build
      if (!state) return { ...base, status: 'lost', lostReason: 'missed', creditsUsed: null }
      if ((await ctx.cache.get<boolean>(cancelKey(handle.taskId))) === true) return { ...base, status: 'cancelled' }

      const elapsed = Math.max(0, ctx.clock.now() - state.startedAt)
      if (elapsed < state.queuedMs) {
        return { ...base, status: 'queued', progress: 0, queuePosition: 0, nextPollMs: Math.min(500, state.queuedMs - elapsed) }
      }
      const runMs = Math.max(1, state.totalMs - state.queuedMs)
      const t = Math.min(1, (elapsed - state.queuedMs) / runMs)

      if (t < 1) {
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * t)
        return { ...base, status: 'running', progress: Math.min(99, Math.round(eased * 100)), nextPollMs: Math.min(500, Math.ceil(state.totalMs - elapsed)) }
      }

      const library = await loadDemoLibrary(ctx.resourcesDir)
      const model = library.models.find((m) => m.slug === state.slug)
      if (!model) {
        return { ...base, status: 'failed', error: appError('io', `The demo model "${state.slug}" is no longer in the library`, { messageZh: '内置演示模型已不存在', messageJa: '内蔵デモモデルが見つかりません' }) }
      }
      return {
        ...base,
        status: 'succeeded',
        progress: 100,
        info: state.info,
        outputs: [{ role: 'model', primary: true, url: pathToFileURL(demoModelPath(library, model)).href, format: 'glb', label: null }]
      }
    },

    async collect(snapshot: TaskSnapshot, destDir: string, ctx: ProviderContext, onProgress?: (p: TransferProgress) => void): Promise<CollectedFile[]> {
      throwIfAborted(ctx.signal)
      const [model] = snapshot.outputs as [ProviderOutput]
      const file = path.join(destDir, 'model.glb')
      await copyFile(fileURLToPath(model.url), file)
      const digest = await hashFile(file)
      onProgress?.({ done: digest.bytes, total: digest.bytes })
      const files: CollectedFile[] = [{ role: 'model', primary: true, path: file, format: 'glb', ...digest, label: null }]
      const state = stateOf(snapshot.handle)
      await writeTaskRecord(
        destDir,
        snapshot,
        { files, skipped: [] },
        {
          taskType: 'demo',
          creditsUsed: 0,
          createdAt: state ? new Date(state.startedAt).toISOString() : null,
          completedAt: state ? new Date(state.startedAt + state.totalMs).toISOString() : null,
          input: null
        },
        ctx.clock.now()
      )
      return files
    },

    async cancel(handle: TaskHandle, ctx: ProviderContext): Promise<CancelOutcome> {
      const state = stateOf(handle)
      if (state && ctx.clock.now() - state.startedAt >= state.totalMs) return 'too_late'
      await ctx.cache.set(cancelKey(handle.taskId), true, CANCEL_FLAG_TTL_MS)
      return 'cancelled'
    },

    async reconcile(): Promise<ReconcileOutcome> {
      return { result: 'not_created' }
    },

    async balance(): Promise<Balance | null> {
      return null
    },

    async testKey(_ctx: ProviderContext, slot: SecretSlot): Promise<SecretTestResult> {
      return keyTestResult(slot, null, { zh: '演示模式无需密钥', en: 'The demo needs no key', ja: 'デモモードでは API キーは不要です' }, 0)
    }
  }
  return provider
}
