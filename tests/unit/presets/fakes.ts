// Fake settings, provider catalogs and adapters: one like Tripo, one like Hunyuan.

import { AppFailure, appError } from '@shared/common'
import type { Clock, Logger } from '@shared/common'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetOverrides, PresetSelection } from '@shared/domain/preset'
import { isGenerateRequest } from '@shared/domain/provider'
import type {
  CloudOp,
  GenerationParams,
  Model3dDescriptor,
  Model3dProviderCatalog,
  Model3dProviderId,
  ParamIssue,
  ProviderImageSpec,
  SourceCaps
} from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import { defaultSettings } from '@main/settings/defaults'
import type { ProviderRegistry } from '@main/services'
import type { Model3dProvider, ProviderContext } from '@main/core/providers/model3d/types'

const GEN_OPS = ['text_to_3d', 'image_to_3d', 'multiview_to_3d'] as const

export function params(model: string, patch: Partial<GenerationParams> = {}): GenerationParams {
  return {
    model,
    texture: true,
    pbr: false,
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
    extra: {},
    ...patch
  }
}

function model(id: string, patch: Partial<Model3dDescriptor>): Model3dDescriptor {
  return {
    id,
    label: { zh: id, en: id, ja: id },
    family: 'high_detail',
    status: 'stable',
    default: false,
    ops: [...GEN_OPS],
    features: [],
    faces: null,
    facesQuad: null,
    facesLowPoly: null,
    facesLowPolyQuad: null,
    facesDetailedMax: null,
    typicalSeconds: { untextured: null, textured: null },
    extraFormats: null,
    defaults: params(id),
    ...patch
  }
}

function taskSource(taskOps: CloudOp[]): SourceCaps {
  return { task: true, upload: true, url: false, formats: ['glb', 'fbx', 'obj'], maxBytes: null, taskOps }
}

const IMAGE_SPEC: ProviderImageSpec = {
  accept: ['png', 'jpeg', 'webp'],
  prefer: 'png',
  minSide: 256,
  maxSide: 6000,
  maxBytes: 20 * 1024 * 1024,
  maxBase64Bytes: null,
  size: 1024,
  foregroundRatio: 0.85
}

function catalog(id: 'tripo' | 'hunyuan', patch: Partial<Model3dProviderCatalog>): Model3dProviderCatalog {
  return {
    id,
    label: { zh: `${id} 平台`, en: `${id} provider`, ja: `${id} provider` },
    homepage: `https://example.invalid/${id}`,
    regions: [],
    credentials: [{ id: 'key', label: { zh: '密钥', en: 'Key', ja: 'Key' }, slots: [id], keyPrefix: null, ops: null, models: null }],
    ops: [...GEN_OPS],
    models: [],
    opCaps: {},
    multiview: null,
    prompt: { maxChars: 1024, negativeMaxChars: 255 },
    image: IMAGE_SPEC,
    cancel: 'none',
    balance: true,
    resultUrlTtlSec: 300,
    pricing: { unit: 'credits', unitLabel: { zh: '积分', en: 'credits', ja: 'credits' }, money: null },
    pools: [{ id: 'standard', label: { zh: '标准生成', en: 'Standard generation', ja: 'Standard generation' }, defaultLimit: 10 }],
    pollIntervalMs: 2000,
    taskTimeoutSec: 1800,
    extras: [],
    ...patch
  }
}

/** A `low_poly` family model (48–20 000 triangles) and a high-detail one with low-poly mode, quads and parts. */
export function tripoLikeCatalog(): Model3dProviderCatalog {
  return catalog('tripo', {
    ops: [...GEN_OPS, 'texture', 'remesh', 'rig', 'animate', 'convert', 'segment'],
    models: [
      model('hd-3.1', {
        default: true,
        features: ['texture', 'pbr', 'quad', 'low_poly', 'parts', 'geometry_detailed', 'texture_detailed', 'texture_extreme', 'auto_size', 'seed', 'negative_prompt', 'enhance_input'],
        faces: { min: 500, max: 1_500_000 },
        facesQuad: { min: 500, max: 150_000 },
        facesLowPoly: { min: 1000, max: 20_000 },
        facesLowPolyQuad: { min: 500, max: 10_000 },
        facesDetailedMax: 2_000_000,
        defaults: params('hd-3.1', { geometryQuality: 'detailed', textureQuality: 'detailed' })
      }),
      model('lp-1', {
        family: 'low_poly',
        features: ['texture', 'pbr', 'auto_size', 'seed', 'negative_prompt', 'enhance_input'],
        faces: { min: 48, max: 20_000 },
        defaults: params('lp-1', { targetFaces: 5000 })
      }),
      model('hd-2.5', { status: 'deprecated', features: ['texture', 'pbr'], faces: { min: 500, max: 500_000 }, defaults: params('hd-2.5') })
    ],
    opCaps: {
      texture: {
        source: taskSource([...GEN_OPS, 'texture', 'remesh']),
        models: [{ id: 'tex-3', label: { zh: '贴图 v3', en: 'Texture v3', ja: 'Texture v3' }, default: true, note: null }],
        promptModes: ['text', 'image', 'multiview'],
        styleImage: true,
        promptMaxChars: 1024,
        qualities: ['standard', 'detailed'],
        pbr: true
      },
      remesh: {
        source: taskSource([...GEN_OPS, 'texture']),
        modes: [{ mode: 'retopology', faces: { min: 1000, max: 20_000 }, facesQuad: { min: 500, max: 10_000 }, facesRequired: false, bakeTextures: true }],
        quad: true
      },
      rig: {
        source: taskSource([...GEN_OPS, 'texture', 'remesh']),
        models: [{ id: 'rig-2.5', label: { zh: '绑骨 v2.5', en: 'Rig v2.5', ja: 'Rig v2.5' }, default: true, note: null }],
        rigTypes: ['biped', 'quadruped', 'hexapod', 'octopod', 'avian', 'serpentine', 'aquatic'],
        autoDetect: true,
        skeletons: ['provider', 'mixamo'],
        outFormats: ['glb', 'fbx'],
        maxFaces: null,
        requiresTextured: false
      },
      convert: {
        source: taskSource([...GEN_OPS, 'texture', 'remesh', 'rig', 'animate']),
        formats: ['gltf', 'fbx', 'obj', 'stl', 'usdz', '3mf'],
        riggedFormats: ['gltf', 'fbx'],
        options: ['quad', 'targetFaces', 'textureSize', 'textureFormat', 'pivotToBottomCenter', 'flattenBottom', 'scaleFactor', 'withAnimation', 'packUv', 'bake'],
        textureSizeMax: 4096,
        textureFormats: ['png', 'jpeg'],
        quadFormats: ['fbx']
      },
      segment: {
        source: taskSource([...GEN_OPS]),
        models: [{ id: 'seg-1', label: { zh: '分割 v1', en: 'Segment v1', ja: 'Segment v1' }, default: true, note: null }]
      }
    },
    multiview: { views: ['front', 'left', 'back', 'right'], required: ['front'], min: 2, max: 4, modelViews: {}, accept: null, maxTotalBytes: null, maxTotalBase64Bytes: null }
  })
}

/** Hunyuan-like: no balance API, no numeric face control in low-poly mode, no rig op. */
export function plainCatalog(): Model3dProviderCatalog {
  return catalog('hunyuan', {
    ops: [...GEN_OPS, 'texture', 'convert'],
    credentials: [{ id: 'key', label: { zh: 'API Key', en: 'API key', ja: 'API key' }, slots: ['hunyuan'], keyPrefix: 'sk-', ops: null, models: null }],
    models: [
      model('hy-3.1', { default: true, features: ['texture', 'pbr'], faces: { min: 3000, max: 1_500_000 }, defaults: params('hy-3.1', { targetFaces: 500_000 }) }),
      model('hy-3.0', { features: ['texture', 'pbr', 'low_poly', 'quad'], faces: { min: 3000, max: 1_500_000 }, defaults: params('hy-3.0', { targetFaces: 500_000 }) })
    ],
    multiview: {
      views: ['front', 'left', 'right', 'back'],
      required: ['front'],
      min: 2,
      max: 4,
      modelViews: { 'hy-3.1': ['top', 'bottom', 'left_front', 'right_front'] },
      accept: ['png', 'jpeg'],
      maxTotalBytes: 8 * 1024 * 1024,
      maxTotalBase64Bytes: 6 * 1024 * 1024
    },
    image: { ...IMAGE_SPEC, minSide: 128, maxSide: 5000, maxBytes: 8 * 1024 * 1024, maxBase64Bytes: 6 * 1024 * 1024 },
    balance: false
  })
}

export interface FakeProviderOptions {
  balance?: () => number
  cost?: () => number
  calls?: { balance: number }
}

const unused = (): Promise<never> => Promise.reject(new Error('not faked'))

/** Knows only the models of its catalog. A generation costs 30 credits, any other op 10. */
export function fakeProvider(catalogue: Model3dProviderCatalog, options: FakeProviderOptions = {}): Model3dProvider {
  return {
    id: catalogue.id,
    catalog: () => catalogue,
    validate(request) {
      const ok = !isGenerateRequest(request) || catalogue.models.some((m) => m.id === request.params.model)
      const unknown: ParamIssue = { code: 'model_unknown', severity: 'block', path: 'params.model', message: { zh: '未知模型', en: 'Unknown model', ja: '不明なモデルです' }, fix: null }
      return { ok, request, issues: ok ? [] : [unknown] }
    },
    estimateCost(requests) {
      const lines = requests.map((r) => {
        const amount = isGenerateRequest(r) ? 30 : 10
        return { label: { zh: r.op, en: r.op, ja: r.op }, op: r.op, amount, min: amount, max: amount }
      })
      const total = options.cost?.() ?? lines.reduce((sum, l) => sum + l.amount, 0)
      return { provider: catalogue.id, unit: 'credits', amount: total, min: total, max: total, money: null, lines, basis: 'list_price' }
    },
    poolOf: () => 'standard',
    async balance() {
      if (options.calls !== undefined) options.calls.balance++
      return { provider: catalogue.id, unit: 'credits', available: options.balance?.() ?? 1000, frozen: 0, fetchedAt: '2026-10-04T00:00:00.000Z' }
    },
    prepareInput: unused,
    submit: unused,
    poll: unused,
    collect: unused,
    cancel: unused,
    testKey: unused
  }
}

export function fakeRegistry(providers: readonly Model3dProvider[], keyRejected = false): Pick<ProviderRegistry, 'model3d' | 'catalog' | 'status' | 'context'> {
  const find = (id: Model3dProviderId): Model3dProvider => {
    const provider = providers.find((p) => p.id === id)
    if (provider === undefined) throw new AppFailure(appError('unsupported', `Unknown provider ${id}`))
    return provider
  }
  return {
    model3d: find,
    catalog: (id) => find(id).catalog(),
    status: async () =>
      providers.map((p) => {
        const { id, label, credentials, ops } = p.catalog()
        return { ref: { family: 'model3d', id }, label, configured: true, keyRejected, credentials: credentials.map((c) => c.id), ops, models: null, keyHint: null, region: null, baseUrl: null }
      }),
    context: () => ({}) as ProviderContext
  }
}

export function selection(
  assetType: PresetSelection['assetType'],
  platform: PresetSelection['platform'],
  style: PresetSelection['style'],
  overrides: Partial<PresetOverrides> = {}
): PresetSelection {
  return { assetType, platform, style, overrides: { ...NO_PRESET_OVERRIDES, ...overrides } }
}

export function fakeSettings(): AppSettings {
  return defaultSettings('D:/ModelwrightLibrary')
}

export function fakeSettingsStore(settings: AppSettings = fakeSettings()): { get(): AppSettings } {
  return { get: () => settings }
}

/** `now()` moves with `advance()`, `sleep()` never ends. */
export function fakeClock(): Clock & { advance(ms: number): void } {
  let now = Date.UTC(2026, 9, 4, 9, 0, 0)
  return {
    now: () => now,
    sleep: () => new Promise(() => undefined),
    advance(ms) {
      now += ms
    }
  }
}

export const silentLog: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silentLog
}
