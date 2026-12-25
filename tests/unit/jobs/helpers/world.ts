// Test world: fake cloud, library, mesh, Unity, presets and clock, plus app runs that can crash and restart over the
// same database. Staging directories are real temp folders.

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppFailure, appError, newId } from '@shared/common'
import type { AppError, AssetId, ImageId, JobId, VersionId } from '@shared/common'
import { builtinPresetTables } from '@shared/data/presets'
import type { Asset, AssetFile, AssetFileFormat, AssetVersion, MeshStats, QualityReport } from '@shared/domain/asset'
import type { Delivery, DeliveryOptions } from '@shared/domain/engine'
import type { InputImage } from '@shared/domain/image'
import type { GenerateJobRequest, Job, JobEvent } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES, PIPELINE_MANIFEST_SCHEMA } from '@shared/domain/postprocess'
import type { PipelineManifest, PostProcessOptions, PostProcessProgress, PostProcessResult } from '@shared/domain/postprocess'
import type { AcceptanceReport } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetSelection, PresetTables, ResolvedPreset } from '@shared/domain/preset'
import type { ChainOpSpec, Model3dProviderId, PostOp, TaskHandle } from '@shared/domain/provider'
import { createJobEngine } from '@main/core/jobs'
import type { JobEngine } from '@main/core/jobs/types'
import type { CommitVersionInput, StagedVersion } from '@main/core/library/types'
import type { MeshCallOptions, PostProcessRequest } from '@main/core/mesh/types'
import type { AcceptanceInput } from '@main/core/preflight/types'
import type { ProviderContext } from '@main/core/providers/model3d/types'
import type { DeliverInput, DeliveryProgress } from '@main/core/unity/types'
import { openDb } from '@main/db'
import type { FetchLike } from '@main/net/types'
import { testLogger } from '../../infra/helpers'
import type { LogLine } from '../../infra/helpers'
import { FakeTime, settle } from './clock'
import type { ClockView } from './clock'
import { FakeCloud, PARAMS } from './cloud'

export const DELIVERY_OPTIONS: DeliveryOptions = {
  format: 'auto',
  placeInScene: true,
  select: true,
  ping: true,
  frame: true,
  collider: 'auto',
  lodGroup: true,
  createPrefab: true,
  staticFlags: true,
  asNewCopy: false,
  focusEditor: false,
  textureMaxSize: null
}

export const PRESET: PresetSelection = { assetType: 'prop_small', platform: 'pc_console', style: 'stylized', overrides: NO_PRESET_OVERRIDES }

export const TEXTURE: Extract<ChainOpSpec, { op: 'texture' }> = {
  op: 'texture',
  prompt: { kind: 'text', text: 'weathered oak', styleImage: null },
  model: null,
  pbr: true,
  textureQuality: 'standard',
  seed: null,
  partNames: null,
  extra: {}
}

export const RIG: Extract<ChainOpSpec, { op: 'rig' }> = { op: 'rig', rigType: 'biped', skeleton: 'provider', outFormat: 'glb', heightMeters: null, model: null, extra: {} }

export const ANIMATE: Extract<ChainOpSpec, { op: 'animate' }> = { op: 'animate', animations: ['preset:walk'], outFormat: 'glb', inPlace: true, withGeometry: true, extra: {} }

export const CONVERT_FBX: Extract<ChainOpSpec, { op: 'convert' }> = {
  op: 'convert',
  format: 'fbx',
  quad: false,
  targetFaces: null,
  textureSize: null,
  textureFormat: 'png',
  pivotToBottomCenter: false,
  flattenBottom: false,
  scaleFactor: 1,
  forwardAxis: null,
  withAnimation: false,
  animateInPlace: false,
  packUv: false,
  bake: false,
  extra: {}
}

export const PROJECT = 'D:/Games/Demo'

export function generate(patch: Partial<GenerateJobRequest> = {}): GenerateJobRequest {
  return {
    kind: 'generate',
    provider: 'tripo',
    input: { mode: 'text', prompt: 'a wooden chair', negativePrompt: null },
    params: PARAMS,
    preset: null,
    chain: [],
    postprocess: null,
    deliver: null,
    naming: { name: 'Wooden Chair', slug: null, category: null, tags: [] },
    targetAssetId: null,
    batch: null,
    acks: null,
    ...patch
  }
}

export function oneClick(patch: Partial<GenerateJobRequest> = {}): GenerateJobRequest {
  return generate({
    preset: PRESET,
    postprocess: { overrides: NO_POSTPROCESS_OVERRIDES },
    deliver: { projectPath: PROJECT, options: DELIVERY_OPTIONS },
    ...patch
  })
}

function meshStats(triangles: number): MeshStats {
  return {
    triangles,
    vertices: triangles * 2,
    drawCalls: 1,
    maxMeshVertices: triangles * 2,
    lodTriangles: [triangles],
    colliderNodes: [],
    uv0: { present: true, outOfRangeShare: 0 },
    polygons: null,
    measuredBy: 'pipeline',
    meshes: 1,
    materials: 1,
    textures: [],
    bboxMin: [0, 0, 0],
    bboxMax: [1, 1, 1],
    size: [1, 1, 1],
    hasSkin: false,
    bones: 0,
    maxInfluences: 0,
    animations: 0,
    fileBytes: 100
  }
}

function quality(triangles: number): QualityReport {
  return { grade: 'A', stats: meshStats(triangles), issues: [], topology: null, texelDensity: null, validator: { errors: 0 } }
}

class FakeLibrary {
  readonly root: string
  assets = new Map<AssetId, Asset>()
  versions = new Map<VersionId, AssetVersion>()
  images = new Map<ImageId, InputImage>()
  commits: CommitVersionInput[] = []
  thumbnails: 'stored' | 'failed' | 'never' = 'stored'
  afterCommit: (() => void) | null = null

  private readonly time: FakeTime
  private readonly cloud: FakeCloud
  private readonly clock: ClockView

  constructor(time: FakeTime, cloud: FakeCloud) {
    this.time = time
    this.cloud = cloud
    this.clock = time.view()
    this.root = mkdtempSync(path.join(tmpdir(), 'm3d-jobs-'))
  }

  dispose(): void {
    rmSync(this.root, { recursive: true, force: true })
  }

  abs(relPath: string): string {
    return path.join(this.root, relPath)
  }

  getAsset(assetId: AssetId): Asset | null {
    return this.assets.get(assetId) ?? null
  }

  getVersion(versionId: VersionId): AssetVersion | null {
    return this.versions.get(versionId) ?? null
  }

  getImage(imageId: ImageId): InputImage | null {
    return this.images.get(imageId) ?? null
  }

  versionsOf(assetId: AssetId): AssetVersion[] {
    return [...this.versions.values()].filter((v) => v.assetId === assetId).sort((a, b) => a.index - b.index)
  }

  addImage(name: string): InputImage {
    const id = newId('img', this.time.now())
    const relPath = `inputs/${id}.png`
    mkdirSync(path.join(this.root, 'inputs'), { recursive: true })
    const bytes = Buffer.from(`png ${name} ${id}`)
    writeFileSync(this.abs(relPath), bytes)
    const image: InputImage = {
      id,
      kind: 'prepared',
      path: relPath,
      url: `m3d-asset://lib/${relPath}`,
      mime: 'image/png',
      width: 1024,
      height: 1024,
      bytes: bytes.length,
      hasAlpha: true,
      sha256: Buffer.from(id).toString('hex').padEnd(64, '0').slice(0, 64),
      origin: { type: 'file', name: `${name}.png` },
      prep: null,
      createdAt: new Date(this.time.now()).toISOString()
    }
    this.images.set(id, image)
    return image
  }

  findChainHandle(versionId: VersionId, provider: Model3dProviderId, op: PostOp): TaskHandle | null {
    const provenance = this.versions.get(versionId)?.provenance
    if (provenance === null || provenance === undefined || provenance.handle === null || provenance.provider !== provider) return null
    const source = this.cloud.catalog().opCaps[op]?.source
    if (source === undefined || !source.taskOps.includes(provenance.op)) return null
    return provenance.handle
  }

  async beginVersion(assetId: AssetId | null): Promise<StagedVersion> {
    const versionId = newId('ver', this.time.now())
    const id = assetId ?? newId('ast', this.time.now())
    const dir = path.join(this.root, 'assets', id, versionId)
    mkdirSync(dir, { recursive: true })
    return { assetId: id, versionId, newAsset: assetId === null, dir }
  }

  async commitVersion(input: CommitVersionInput): Promise<AssetVersion> {
    const { staged } = input
    if (this.versions.has(staged.versionId)) throw new Error(`version ${staged.versionId} committed twice`)
    const files: AssetFile[] = input.files.map((f) => {
      const abs = path.join(staged.dir, f.name)
      const format = path.extname(f.name).slice(1).toLowerCase() as AssetFileFormat
      return { role: f.role, format, path: `assets/${staged.assetId}/${staged.versionId}/${f.name}`, bytes: statSync(abs).size, sha256: null, label: f.label }
    })
    const [model, second] = files.filter((f) => f.role === 'model')
    if (model === undefined || second !== undefined) throw new Error('a version needs exactly one model file')
    const at = new Date(this.time.now()).toISOString()
    const version: AssetVersion = {
      id: staged.versionId,
      assetId: staged.assetId,
      parentId: input.parentId,
      index: this.versionsOf(staged.assetId).length + 1,
      op: input.op,
      label: null,
      jobId: input.jobId,
      provenance: input.provenance,
      recipe: input.recipe,
      prompt: input.prompt,
      inputImageIds: input.inputImageIds,
      preset: input.preset,
      files,
      modelPath: model.path,
      modelFormat: model.format as AssetVersion['modelFormat'],
      kind: input.kind,
      flags: input.flags,
      stats: input.stats,
      quality: input.quality,
      acceptance: null,
      pipeline: input.pipeline,
      thumbnailUrl: null,
      rigSkipped: input.rigSkipped ?? null,
      createdAt: at
    }
    if (staged.newAsset) {
      if (input.asset === null) throw new Error('a new asset needs its asset fields')
      this.assets.set(staged.assetId, {
        id: staged.assetId,
        name: input.asset.name,
        slug: input.asset.slug,
        category: input.asset.category,
        assetType: input.asset.assetType,
        tags: input.asset.tags,
        favourite: false,
        folderId: null,
        origin: input.asset.origin,
        provider: input.asset.provider,
        prompt: input.asset.prompt,
        batchId: input.asset.batchId,
        currentVersionId: version.id,
        versionCount: 1,
        kind: version.kind,
        flags: version.flags,
        triangles: version.stats?.triangles ?? null,
        grade: version.quality?.grade ?? null,
        thumbnailUrl: null,
        turntableUrl: null,
        deliveryCount: 0,
        createdAt: at,
        updatedAt: at,
        deletedAt: null
      })
    }
    this.versions.set(version.id, version)
    this.commits.push(input)
    this.afterCommit?.()
    return version
  }

  async abortVersion(staged: StagedVersion): Promise<void> {
    rmSync(staged.dir, { recursive: true, force: true })
  }

  async setAnalysis(versionId: VersionId, analysis: Partial<AssetVersion>): Promise<AssetVersion> {
    const version = this.versions.get(versionId)
    if (version === undefined) throw new Error(`no version ${versionId}`)
    return Object.assign(version, analysis)
  }

  async readMotionsSnapshot(): Promise<{ file: null; sha256: null }> {
    return { file: null, sha256: null }
  }

  async setMotions(): Promise<never> {
    throw new Error('not faked')
  }

  async awaitThumbnail(versionId: VersionId, timeoutMs: number, signal?: AbortSignal): Promise<'stored' | 'failed' | 'timeout'> {
    const version = this.versions.get(versionId)
    if (version === undefined || this.thumbnails === 'failed') return 'failed'
    if (this.thumbnails === 'stored') {
      version.thumbnailUrl = `m3d-asset://lib/assets/${version.assetId}/${version.id}/thumb.webp?v=1`
      return 'stored'
    }
    await this.clock.sleep(timeoutMs, signal)
    return 'timeout'
  }
}

class FakeMesh {
  inspectCalls: string[] = []
  inspectFails = false
  postProcessCalls: PostProcessRequest[] = []
  mode: 'processed' | 'wrapper' = 'processed'
  maxActive = 0
  private active = 0
  private readonly time: FakeTime
  private readonly clock: ClockView

  constructor(time: FakeTime) {
    this.time = time
    this.clock = time.view()
  }

  async inspect(request: { path: string }): Promise<QualityReport> {
    this.inspectCalls.push(request.path)
    if (this.inspectFails) throw new AppFailure(appError('invalid_input', 'The model could not be read'))
    return quality(12_000)
  }

  async postProcess(request: PostProcessRequest, onProgress?: (p: PostProcessProgress) => void, options?: MeshCallOptions): Promise<PostProcessResult> {
    this.postProcessCalls.push(request)
    this.active += 1
    this.maxActive = Math.max(this.maxActive, this.active)
    try {
      onProgress?.({ step: 'read', fraction: 0.1 })
      await this.clock.sleep(500, options?.signal)
      const at = new Date(this.time.now()).toISOString()
      const name = request.options.name
      const modelPath = path.join(request.outputDir, `${name}.glb`)
      const manifestPath = path.join(request.outputDir, 'pipeline.modelwright.json')
      const manifest: PipelineManifest = {
        schema: PIPELINE_MANIFEST_SCHEMA,
        name,
        assetId: request.identity.assetId,
        versionId: request.identity.versionId,
        preset: request.identity.preset,
        coordinateSpace: 'gltf',
        unitsPerMetre: 1,
        bounds: { min: [0, 0, 0], max: [1, 1, 1] },
        transform: { scaleApplied: 1, yawDegrees: 0, pivot: 'bottom-center', baked: this.mode === 'processed' },
        triangles: 3000,
        vertices: 2000,
        lods:
          this.mode === 'processed'
            ? [
                { level: 0, nodes: [`${name}_LOD0`], triangles: 3000, screenHeight: 0.6 },
                { level: 1, nodes: [`${name}_LOD1`], triangles: 1500, screenHeight: 0.1 }
              ]
            : [{ level: 0, nodes: [name], triangles: 3000, screenHeight: 0 }],
        cullHeight: this.mode === 'processed' ? 0.1 : 0,
        colliders: [{ type: 'box', center: [0, 0.5, 0], size: [1, 1, 1], rotation: [0, 0, 0, 1] }],
        materials: [],
        rig: null,
        motions: null,
        quality: { grade: 'A', issues: [] },
        generator: { app: 'Modelwright', version: '0.1.0' },
        createdAt: at
      }
      writeFileSync(modelPath, `processed ${name}`)
      writeFileSync(manifestPath, JSON.stringify(manifest))
      return { mode: this.mode, modelPath, manifestPath, extraFiles: [], before: quality(12_000), after: quality(3000), manifest }
    } finally {
      this.active -= 1
    }
  }

  async convertLocal(): Promise<never> {
    throw new Error('not faked')
  }

  async skeleton(): Promise<null> {
    return null
  }
}

class FakeUnity {
  calls: DeliverInput[] = []
  maxActive = 0
  private active = 0
  private readonly time: FakeTime
  private readonly library: FakeLibrary
  private readonly clock: ClockView

  constructor(time: FakeTime, library: FakeLibrary) {
    this.time = time
    this.library = library
    this.clock = time.view()
  }

  getDelivery(): null {
    return null
  }

  cancelDelivery(): null {
    return null
  }

  async deliveryHome(): Promise<null> {
    return null
  }

  async deliver(input: DeliverInput, onProgress: (p: DeliveryProgress) => void, signal: AbortSignal): Promise<Delivery> {
    this.calls.push(structuredClone(input))
    this.active += 1
    this.maxActive = Math.max(this.maxActive, this.active)
    try {
      onProgress({ stage: 'planning', fraction: 0.1 })
      await this.clock.sleep(300, signal)
      const version = this.library.getVersion(input.versionId)!
      const asset = this.library.getAsset(version.assetId)!
      const at = new Date(this.time.now()).toISOString()
      onProgress({ stage: 'writing', fraction: 1 })
      return {
        id: input.deliveryId,
        assetId: version.assetId,
        versionId: version.id,
        assetName: asset.name,
        engine: 'unity',
        projectPath: input.projectPath,
        projectName: 'Demo',
        status: 'imported',
        serviceLevel: 'B',
        options: input.options,
        format: 'glb',
        decision: null,
        kind: version.kind,
        slug: asset.slug,
        targetDir: 'Assets/Modelwright/Asset_abc123',
        manifestPath: 'Assets/Modelwright/Asset_abc123/Asset.modelwright.json',
        revision: 1,
        files: [],
        ack: null,
        warnings: [],
        error: null,
        jobId: input.jobId as JobId,
        createdAt: at,
        updatedAt: at
      }
    } finally {
      this.active -= 1
    }
  }
}

class FakePreflight {
  rejectWith: AppError | null = null

  async assertSubmittable(): Promise<void> {
    if (this.rejectWith !== null) throw new AppFailure(this.rejectWith)
  }

  acceptance(input: AcceptanceInput): AcceptanceReport {
    return { versionId: input.version.id, grade: 'A', checks: [], gates: input.gates, createdAt: input.version.createdAt }
  }
}

const RESOLVED: ResolvedPreset = {
  assetType: 'prop_small',
  platform: 'pc_console',
  style: 'stylized',
  tris: { min: 1000, target: 3000, max: 5000 },
  topology: 'triangle',
  geometry: 'standard',
  texture: { px: 1024, pbr: true, normalMap: true, maps: ['baseColor', 'normal', 'mask'], delight: true },
  materialsMax: 2,
  rig: { apply: false, kind: null, pose: null, bonesMax: 75, influencesMax: 4 },
  parts: false,
  symmetry: 'unknown',
  shading: 'smooth',
  lod: { levels: 1, ratio: 0.5, screenHeights: [0.6, 0.1] },
  local: { weld: true, removeIslandsBelowAreaPct: 0, simplifyError: 0.02, pivot: 'bottom-center', collider: 'box', colliderMaxTris: 255, flattenBottom: false, maxVertsPerMesh: null },
  scale: { axis: 'longest', meters: 0.5, min: 0.05, max: 2, source: 'type_default', snapToGrid: null },
  naming: { categoryFolder: 'Props' },
  unity: {
    meshCompression: 'Off',
    animationType: 'None',
    generateLightmapUVs: false,
    importBlendShapes: false,
    textureMaxSize: 1024,
    collider: 'box',
    staticFlags: [],
    lodScreenHeights: [0.6, 0.1]
  }
}

class FakePresets {
  resolve(): ResolvedPreset {
    return RESOLVED
  }

  tables(): PresetTables {
    return builtinPresetTables()
  }

  postProcessOptions(resolved: ResolvedPreset | null, _overrides: unknown, name: string): PostProcessOptions {
    return {
      name,
      platform: resolved?.platform ?? null,
      triangleBudget: resolved === null ? null : { target: resolved.tris.target, max: resolved.tris.max },
      simplifyError: 0.02,
      clean: { weld: true, join: true, dropDegenerate: true, removeIslandsBelowAreaPct: 0, fixInverted: true },
      normalize: { pivot: 'bottom-center', pivotPoint: null, scale: null, snapToGrid: null, yawDegrees: 0, flattenBottom: false },
      textures: { maxSize: null, maskHalf: false, dropNormal: false },
      shading: 'smooth',
      face: 'off',
      neuronRig: null,
      motions: null,
      lods: { lod0ScreenHeight: 0.6, levels: [], cullHeight: 0.6 },
      collider: { mode: 'auto', capsuleDirection: 1, capsuleFit: 'bounds', maxHullVertices: 64, maxMeshTriangles: 255 },
      maxVertsPerMesh: null,
      maxInfluences: 4,
      limits: { materialsMax: 2, bonesMax: 75, minTexelDensityPxPerM: null },
      exports: []
    }
  }
}

/** Throws on every call once its app run has crashed. */
function mortal<T extends object>(target: T, instance: { dead: boolean }): T {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value: unknown = Reflect.get(obj, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]): unknown => {
        if (instance.dead) throw new Error(`${String(prop)} called after the crash`)
        return Reflect.apply(value, obj, args)
      }
    }
  })
}

export interface Run {
  engine: JobEngine
  instance: { dead: boolean }
  events: JobEvent[]
  logs: LogLine[]
  job(jobId: JobId): Job
  crash(): void
}

function memoryProvider(): Pick<ProviderContext, 'cache' | 'settings'> {
  const entries = new Map<string, unknown>()
  return {
    cache: {
      get: async <T>(key: string) => (entries.get(key) as T | undefined) ?? null,
      set: async (key, value) => void entries.set(key, value),
      delete: async (key) => void entries.delete(key)
    },
    settings: { region: 'auto', baseUrl: null, defaultModel: null, poolLimits: {} }
  }
}

export class World {
  readonly time = new FakeTime()
  readonly db = openDb(':memory:')
  readonly cloud = new FakeCloud()
  /** Cache and settings of the provider context. */
  readonly provider = memoryProvider()
  readonly library = new FakeLibrary(this.time, this.cloud)
  readonly mesh = new FakeMesh(this.time)
  readonly unity = new FakeUnity(this.time, this.library)
  readonly preflight = new FakePreflight()
  fetch: FetchLike = () => Promise.reject(new Error('not faked'))
  private readonly runs: Run[] = []

  dispose(): void {
    for (const run of this.runs) run.crash()
    this.library.dispose()
    this.db.close()
  }

  errorLogs(): LogLine[] {
    return this.runs.filter((run) => !run.instance.dead).flatMap((run) => run.logs.filter((l) => l.level === 'error'))
  }

  async boot(options: { start?: boolean } = {}): Promise<Run> {
    const instance = { dead: false }
    const clock = this.time.view()
    const log = testLogger()
    const events: JobEvent[] = []
    const engine = createJobEngine({
      db: mortal(this.db, instance),
      log,
      clock,
      ids: { next: (prefix) => newId(prefix, this.time.now()) },
      settings: {
        get: () => ({
          language: 'zh-CN' as const,
          defaults: { confirmCostAboveCredits: 1_000_000 },
          model3d: {
            providers: {
              tripo: { poolLimits: {} },
              meshy: { poolLimits: {} },
              hunyuan: { poolLimits: {} },
              demo: { poolLimits: {} }
            }
          }
        })
      },
      library: mortal(this.library, instance),
      providers: {
        model3d: (id) => {
          if (id !== this.cloud.id) throw new AppFailure(appError('unsupported', `Unknown provider ${id}`))
          return mortal(this.cloud.provider(), instance)
        },
        status: async () => [],
        context: (_id, signal) => ({ ...this.provider, clock, log, signal }) as unknown as ProviderContext
      },
      presets: new FakePresets(),
      mesh: mortal(this.mesh, instance),
      unity: mortal(this.unity, instance),
      preflight: mortal(this.preflight, instance),
      appInfo: () => ({ version: '0.1.0-test' }),
      jobFiles: path.join(this.library.root, '.job-files'),
      net: { fetch: (...args) => this.fetch(...args) },
      converter: { convert: () => Promise.reject(new Error('not faked')) }
    })
    const unsubscribe = engine.onEvent((event) => {
      if (!instance.dead) events.push(event)
    })
    const run: Run = {
      engine,
      instance,
      events,
      logs: log.lines,
      job: (jobId) => engine.get(jobId),
      crash: () => {
        instance.dead = true
        clock.kill()
        unsubscribe()
      }
    }
    this.runs.push(run)
    if (options.start !== false) {
      await engine.start()
      await settle()
    }
    return run
  }

  async advance(ms: number): Promise<void> {
    await this.time.advance(ms)
  }

  async untilStatus(run: Run, jobId: JobId, ...statuses: Job['status'][]): Promise<Job> {
    await this.time.until(
      () => statuses.includes(run.job(jobId).status),
      () => {
        const { status, currentStep, error } = run.job(jobId)
        return JSON.stringify({ status, currentStep, error })
      }
    )
    return run.job(jobId)
  }

  async until(done: () => boolean): Promise<void> {
    await this.time.until(done)
  }
}
