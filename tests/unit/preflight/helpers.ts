import type { ImageId, VersionId } from '@shared/common'
import type { Asset, AssetVersion, Folder } from '@shared/domain/asset'
import type { UnityProject } from '@shared/domain/engine'
import type { ImageFinding, InputImage } from '@shared/domain/image'
import type { GenerateJobRequest, ModelOpJobRequest } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES, PIPELINE_MANIFEST_SCHEMA } from '@shared/domain/postprocess'
import type { PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import type { PresetSelection } from '@shared/domain/preset'
import type { Model3dProviderCatalog } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import { createPreflightService } from '@main/core/preflight'
import type { PreflightService } from '@main/core/preflight/types'
import { createPresetService } from '@main/core/presets'
import type { PresetService } from '@main/core/presets/types'
import { fakeClock, fakeProvider, fakeRegistry, fakeSettingsStore, selection, silentLog, tripoLikeCatalog } from '../presets/fakes'
import type { FakeProviderOptions } from '../presets/fakes'

export const IMG_FRONT: ImageId = 'img_0000000000000000000a'
const VERSION: VersionId = 'ver_00000000000000000001'
export const PROJECT = 'D:/Unity/MyGame'

export function image(id: ImageId, patch: Partial<InputImage> = {}): InputImage {
  return {
    id,
    kind: 'prepared',
    path: `inputs/${id}.png`,
    url: `m3d-asset://lib/inputs/${id}.png`,
    mime: 'image/png',
    width: 1024,
    height: 1024,
    bytes: 900_000,
    hasAlpha: true,
    sha256: 'f'.repeat(64),
    origin: { type: 'prepared', sourceImageId: null },
    prep: null,
    createdAt: '2026-10-04T08:00:00.000Z',
    ...patch
  }
}

export function finding(id: ImageFinding['id'], severity: ImageFinding['severity'], patch: Partial<ImageFinding>): ImageFinding {
  return { id, severity, where: 'local', imageId: IMG_FRONT, view: null, value: null, threshold: null, autofix: null, ...patch }
}

const UNITY_PROJECT: UnityProject = {
  path: PROJECT,
  name: 'MyGame',
  editor: null,
  renderPipeline: 'urp',
  openState: 'open',
  gltfImporter: { id: 'gltfast', version: '6.14.1', recommendedGltfast: '6.14.1' },
  plugin: { installed: true, version: '0.1.0', mode: 'embedded', bundledVersion: '0.1.0', state: 'up_to_date' },
  connectedEditorId: 'ed_1',
  hub: null,
  source: 'manual',
  supported: true,
  problems: [],
  prefs: { pinned: false, format: 'auto', importRoot: null },
  lastDeliveryAt: null
}

export interface HarnessOptions {
  catalog?: Model3dProviderCatalog
  provider?: FakeProviderOptions
  keyRejected?: boolean
  settings?: AppSettings
  versions?: AssetVersion[]
  assets?: Asset[]
  folders?: Folder[]
}

export function harness(options: HarnessOptions = {}): {
  preflight: PreflightService
  presets: PresetService
  catalog: Model3dProviderCatalog
  clock: ReturnType<typeof fakeClock>
  calls: { balance: number }
} {
  const catalog = options.catalog ?? tripoLikeCatalog()
  const calls = { balance: 0 }
  const providers = fakeRegistry([fakeProvider(catalog, { ...options.provider, calls })], options.keyRejected)
  const settings = fakeSettingsStore(options.settings)
  const presets = createPresetService({ settings, providers })
  const clock = fakeClock()
  const preflight = createPreflightService({
    providers,
    presets,
    settings,
    clock,
    log: silentLog,
    library: {
      getVersion: (id) => options.versions?.find((v) => v.id === id) ?? null,
      getImage: (id) => image(id),
      getAsset: (id) => options.assets?.find((a) => a.id === id) ?? null,
      getFolder: (id) => options.folders?.find((f) => f.id === id) ?? null,
      abs: (rel) => `D:/ModelwrightLibrary/${rel}`,
      setAnalysis: () => Promise.reject(new Error('not faked')),
      findChainHandle: () => null
    },
    mesh: { inspect: () => Promise.reject(new Error('not faked')) },
    unity: { inspectProject: () => Promise.resolve(UNITY_PROJECT), deliveriesOfVersion: () => [], onDelivery: () => () => undefined }
  })
  return { preflight, presets, catalog, clock, calls }
}

export function generateRequest(
  h: { presets: PresetService; catalog: Model3dProviderCatalog },
  preset: PresetSelection | null = selection('prop_medium', 'mobile_mid', 'stylized'),
  patch: Partial<GenerateJobRequest> = {}
): GenerateJobRequest {
  const input: GenerateJobRequest['input'] = patch.input ?? { mode: 'image', imageId: IMG_FRONT }
  const mode = input.mode === 'text' ? 'text' : 'image'
  const defaultModel = h.catalog.models.find((m) => m.default)!
  const mapped = preset !== null ? h.presets.mapToProvider(preset, h.catalog.id, { mode }, h.catalog).mapping : null
  return {
    kind: 'generate',
    provider: h.catalog.id,
    input,
    params: mapped?.params ?? defaultModel.defaults,
    preset,
    chain: mapped?.chain ?? [],
    postprocess: { overrides: NO_POSTPROCESS_OVERRIDES },
    deliver: null,
    naming: { name: '木桶', slug: 'WoodenBarrel', category: null, tags: [] },
    targetAssetId: null,
    batch: null,
    acks: null,
    ...patch
  }
}

export function modelOpRequest(op: ModelOpJobRequest['op'], patch: Partial<ModelOpJobRequest>): ModelOpJobRequest {
  return { kind: 'modelOp', provider: 'tripo', versionId: VERSION, op, postprocess: null, deliver: null, acks: null, ...patch }
}

export function row(report: PreflightReport, id: PreflightCheck['id']): PreflightCheck {
  const found = report.checks.find((c) => c.id === id)
  if (found === undefined) throw new Error(`row ${id} is not in the report: ${report.checks.map((c) => c.id).join(', ')}`)
  return found
}

export function asset(patch: Partial<Asset>): Asset {
  return {
    id: 'ast_00000000000000000001',
    name: '木桶',
    slug: 'WoodenBarrel',
    category: 'prop',
    assetType: 'prop_medium',
    tags: [],
    favourite: false,
    folderId: null,
    origin: 'import',
    provider: null,
    prompt: null,
    batchId: null,
    currentVersionId: VERSION,
    versionCount: 1,
    kind: 'static',
    flags: { textured: true, pbr: true, rigged: false, animated: false, quad: false, lods: false, collider: false, postprocessed: false },
    triangles: 1400,
    grade: null,
    thumbnailUrl: null,
    turntableUrl: null,
    thumbnailFailed: false,
    deliveryCount: 0,
    createdAt: '2026-10-04T08:00:00.000Z',
    updatedAt: '2026-10-04T08:00:00.000Z',
    deletedAt: null,
    ...patch
  }
}

export function version(): AssetVersion {
  const dir = `assets/ast_00000000000000000001/${VERSION}`
  return {
    id: VERSION,
    assetId: 'ast_00000000000000000001',
    parentId: null,
    index: 1,
    op: 'postprocess',
    label: null,
    jobId: null,
    provenance: null,
    recipe: { kind: 'import', fileName: 'barrel.glb' },
    prompt: null,
    inputImageIds: [],
    preset: null,
    files: [
      { role: 'model', format: 'glb', path: `${dir}/WoodenBarrel.glb`, bytes: 1_500_000, sha256: null, label: null },
      { role: 'manifest', format: 'json', path: `${dir}/pipeline.modelwright.json`, bytes: 2000, sha256: null, label: null }
    ],
    modelPath: `${dir}/WoodenBarrel.glb`,
    modelFormat: 'glb',
    kind: 'static',
    flags: { textured: true, pbr: true, rigged: false, animated: false, quad: false, lods: true, collider: true, postprocessed: true },
    stats: null,
    quality: null,
    acceptance: null,
    pipeline: {
      schema: PIPELINE_MANIFEST_SCHEMA,
      name: 'WoodenBarrel',
      assetId: 'ast_00000000000000000001',
      versionId: VERSION,
      preset: selection('prop_medium', 'mobile_mid', 'stylized'),
      coordinateSpace: 'gltf',
      unitsPerMetre: 1,
      bounds: { min: [-0.5, 0, -0.3], max: [0.5, 0.8, 0.3] },
      transform: { scaleApplied: 1.2, yawDegrees: 0, pivot: 'bottom-center', baked: true },
      triangles: 1400,
      vertices: 900,
      lods: [{ level: 0, nodes: ['WoodenBarrel_LOD0'], triangles: 1400, screenHeight: 0.6 }],
      cullHeight: 0.08,
      colliders: [],
      materials: [],
      rig: null,
      quality: { grade: 'A', issues: [] },
      generator: { app: 'Modelwright', version: '0.1.0' },
      createdAt: '2026-10-04T08:31:00.000Z'
    },
    thumbnailUrl: null,
    createdAt: '2026-10-04T08:31:00.000Z'
  }
}
