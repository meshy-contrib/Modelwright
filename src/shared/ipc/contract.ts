// The IPC contract: requests from the renderer (IpcInvoke) and events from main (IpcEvents). Everything runs over
// one invoke channel (`m3d:invoke`) and one event channel (`m3d:event`).
//
//  - Each request has a zod schema with the same key in ./schemas.ts.
//  - Binary payloads are `Uint8Array`. The renderer loads model files from `m3d-asset://lib/...`.

import type { WeightFixProposal } from '../mesh/weightFixProposal'
import type { NeuronAnalysis } from '../mesh/neuronRig'
import type { PartMeshReport } from '../mesh/partsReport'
import type { AssemblyNominal, AssemblyResult, AssemblyMethod, AssemblyOpening, ManualPlacement, SlotPlacement } from '../mesh/assembly'
import type { PartsPlan } from '../domain/parts'
import type { MotionsFile } from '../motion/recipe'
import type { TextureEditOpened, TextureEditSaveRequest, TextureEditSaved } from '../domain/textureEdit'
import type { AppError, AssetId, BatchId, DeliveryId, FolderId, ImageId, JobId, LocalizedText, Result, Vec3, VersionId } from '../common'
import type {
  Asset,
  AssetCategory,
  AssetDetail,
  AssetFileFormat,
  AssetPage,
  AssetPatch,
  AssetQuery,
  AssetVersion,
  Folder,
  FolderList,
  FolderPatch,
  LibraryChangeReason,
  LibraryFacets,
  PostprocessPlanRequest,
  PostprocessPlanRow,
  TrashEntry
} from '../domain/asset'
import type {
  BridgeStatus,
  Delivery,
  DeliveryOptions,
  DeliveryPlan,
  EngineState,
  FormatChoice,
  GltfInstallResult,
  PluginInstallResult,
  ProjectSearch,
  MissingProject,
  ConnectProgress,
  PluginDependents,
  ConnectPurpose,
  UnityProject,
  UnityProjectPrefs
} from '../domain/engine'
import type {
  ConceptImageProgress,
  ConceptImageRequest,
  ConceptImageResult,
  ImageCost,
  ImageMime,
  ImageOrigin,
  ImagePrepSummary,
  ImageProviderCatalog,
  ImageTaskRecord,
  InputImage,
  InputImageKind
} from '../domain/image'
import type {
  BatchRequest,
  GenerateJobRequest,
  Job,
  JobEvent,
  JobRequest,
  JobResolution,
  JobSnapshot,
  ModelOpJobRequest
} from '../domain/job'
import type { PostProcessOptions, PostProcessOverrides } from '../domain/postprocess'
import type { AcceptanceReport, AcceptanceRuleId, PreflightAcks, PreflightImageFindings, PreflightReport } from '../domain/preflight'
import type { AssetTypeId, PresetInputMode, PresetSelection, PresetTables, ProviderPresetMapping, ResolvedPreset } from '../domain/preset'
import type { DirectorRequest, DirectorResult, DirectorWarning, ImageReview, PromptTemplateSet } from '../domain/prompt'
import type {
  AnimationPreset,
  Balance,
  CloudRequest,
  CostEstimate,
  LlmProviderCatalog,
  Model3dProviderCatalog,
  Model3dProviderId,
  ParamValidation,
  ProviderConfigStatus, RigCheckRecord } from '../domain/provider'
import type { AppSettings, KeySlot, LibraryLocationQuestion, SecretSlot, SecretStatus, SecretTestResult, SettingsPatch } from '../domain/settings'

// transport constants

export const IPC_INVOKE = 'm3d:invoke'
export const IPC_EVENT = 'm3d:event'

export type IpcResult<T> = Result<T>

// payload helper types

export type StorageKey = 'library' | 'data' | 'logs' | 'temp' | 'profile' | 'bridge'

export interface StorageLocation {
  key: StorageKey
  path: string
  exists: boolean
  bytes: number
  files: number
}

export interface StorageReport {
  locations: StorageLocation[]
  portable: boolean
}

export interface AppInfo {
  version: string
  versions: { electron: string; chrome: string; node: string }
  portable: boolean
  userDataDir: string
  logsDir: string
  firstRun: boolean
  bridge: BridgeStatus
  bundledPluginVersion: string
}

export interface DemoModelInfo {
  slug: string
  name: LocalizedText
  category: AssetCategory
  assetType: AssetTypeId
  /** `highpoly` = the dense sculpt, about 250k triangles. */
  tier: 'lowpoly' | 'highpoly'
  triangles: number
  rigged: boolean
  animations: string[]
  /** Metres (x, y, z). */
  size: Vec3
  bytes: number
  filePath: string
  /** `m3d-asset://demo/<slug>.glb` */
  url: string
}

export interface ThirdPartyNotices {
  /** Text of `THIRD-PARTY-NOTICES.txt`, null before the first `npm run build`. */
  text: string | null
}

export interface PickedFile {
  path: string
  name: string
  bytes: number
}

export interface FileBytes {
  name: string
  /** From the magic bytes. HEIC, TIFF and PSD fail with kind `unsupported`. */
  mime: string
  bytes: Uint8Array
}

export interface NetProbeResult {
  url: string
  /** Chromium's answer: "DIRECT", "PROXY 127.0.0.1:7890", "PAC <script address>" when the script failed to load. */
  resolvedProxy: string
  ok: boolean
  httpStatus: number | null
  ms: number | null
  /** `details.code` = Chromium `ERR_*`, or `'pac_unavailable'` when the PAC script could not be loaded. */
  error: AppError | null
}

export interface ProviderCatalogs {
  model3d: Model3dProviderCatalog[]
  image: ImageProviderCatalog[]
  llm: LlmProviderCatalog[]
}

export interface StoreImageRequest {
  kind: Exclude<InputImageKind, 'concept'>
  bytes: Uint8Array
  mime: ImageMime
  width: number
  height: number
  hasAlpha: boolean
  origin: ImageOrigin
  prep: ImagePrepSummary | null
}

export interface ExportRequest {
  versionIds: VersionId[]
  /**
   * A format copies the version's file of that format. Without one, glb / obj / stl / ply are made locally from the
   * GLB (LOD0, no colliders), the others fail with `not_found`.
   */
  format: 'original' | Extract<AssetFileFormat, 'glb' | 'obj' | 'stl' | 'ply' | 'fbx' | 'usdz' | '3mf'>
  /** null = the asset slug. A bad name fails with kind `validation` and a `details.reason`. */
  fileName: string | null
  units: 'm' | 'mm'
  /** `z` rotates locally produced files +90° about X, for slicers and CAD. */
  upAxis: 'y' | 'z'
  destDir: string
  folderPerAsset: boolean
  includeTextures: boolean
  includeThumbnail: boolean
}

export interface ExportResult {
  files: string[]
  failed: Array<{ versionId: VersionId; error: AppError }>
}

/** Measured by the renderer on FBX / OBJ files, which the mesh worker cannot read. */
export interface RendererModelFacts {
  triangles: number
  vertices: number
  meshes: number
  materials: number
  /** From FBX PolygonVertexIndex, null for OBJ. */
  polygons: { triangles: number; quads: number; ngons: number } | null
  /** Metres, glTF space (+Y up). */
  bboxMin: Vec3
  bboxMax: Vec3
  hasSkin: boolean
  bones: number
  animations: number
  textures?: number
}

/** A model conversion that a job step hands to the app window, which has the loaders and the GLB writer. */
export interface ConvertTask {
  token: string
  modelUrl: string
  format: 'fbx' | 'glb'
}

export interface ConvertReport {
  failedResources: string[]
  skinnedMeshes: number
}

export interface ThumbnailRequest {
  assetId: AssetId
  versionId: VersionId
  modelUrl: string
  format: 'glb' | 'fbx' | 'obj'
  size: number
  turntable: boolean
  wantFacts: boolean
}

export interface AvailableSlug {
  slug: string
  heldBy: 'asset' | 'job' | 'wish' | null
}

// invoke map

export interface IpcInvoke {
  // app
  'app:info': { req: void; res: AppInfo }
  'app:demoModels': { req: void; res: { models: DemoModelInfo[] } }
  'app:pickFiles': { req: { kind: 'image' | 'model'; multiple: boolean }; res: { files: PickedFile[] } }
  'app:pickFolder': { req: { title: string | null; defaultPath: string | null }; res: { path: string | null } }
  'app:saveBytes': { req: { name: string; kind: 'glb'; bytes: ArrayBuffer }; res: { path: string | null } }
  'app:openExternal': { req: { url: string }; res: void }
  /** Allowed: the library, the logs folder, known engine projects and files exported in this session. */
  'app:showInFolder': { req: { path: string }; res: void }
  'app:storage': { req: void; res: StorageReport }
  'app:clearScratch': { req: void; res: { freedBytes: number } }
  /** Quits, then deletes library entries, data folder, logs, caches and bridge folder. */
  'app:eraseAllData': { req: { confirm: 'ERASE' }; res: void }
  'app:log': { req: { level: 'debug' | 'info' | 'warn' | 'error'; scope: string; message: string }; res: void }
  'app:thirdPartyNotices': { req: void; res: ThirdPartyNotices }

  // settings
  'settings:get': { req: void; res: AppSettings }
  /** Deep-merge patch. Unknown keys fail with `validation` (`details.unknownKeys`). */
  'settings:patch': { req: SettingsPatch; res: AppSettings }
  /** Keys, library location, engine projects, finished onboarding and the rights statement stay. */
  'settings:reset': { req: void; res: AppSettings }

  // secrets
  'secrets:status': { req: void; res: SecretStatus[] }
  'secrets:set': { req: { slot: SecretSlot; value: string; region: string | null }; res: SecretStatus }
  'secrets:delete': { req: { slot: SecretSlot }; res: void }
  'secrets:test': { req: { slot: KeySlot }; res: SecretTestResult }

  // net
  /** Every configured provider, or every 3D provider region when none is configured. */
  'net:probe': { req: void; res: { results: NetProbeResult[] } }

  // providers
  'providers:catalog': { req: void; res: ProviderCatalogs }
  'providers:status': { req: void; res: ProviderConfigStatus[] }
  /** null = no balance API. `force` bypasses the 60 s cache. */
  'providers:balance': { req: { provider: Model3dProviderId; force: boolean }; res: Balance | null }
  /** Free rig pre-check: `run: false` reads the stored verdict, `run: true` asks the provider. */
  'providers:rigCheck': { req: { provider: Model3dProviderId; versionId: VersionId; run: boolean }; res: RigCheckRecord | null }
  'providers:validate': { req: { requests: CloudRequest[] }; res: { validations: ParamValidation[] } }
  'providers:estimateCost': { req: { requests: CloudRequest[] }; res: CostEstimate }
  'providers:animations': { req: { provider: Model3dProviderId; search: string | null }; res: { presets: AnimationPreset[] } }

  // presets
  'presets:tables': { req: void; res: { effective: PresetTables; builtin: PresetTables } }
  'presets:resolve': { req: { selection: PresetSelection }; res: ResolvedPreset }
  'presets:map': {
    req: { selection: PresetSelection; provider: Model3dProviderId; input: PresetInputMode }
    res: { resolved: ResolvedPreset; mapping: ProviderPresetMapping }
  }
  'presets:postprocessOptions': {
    req: { selection: PresetSelection | null; overrides: PostProcessOverrides; name: string }
    res: PostProcessOptions
  }

  // preflight
  /**
   * `director` = warnings and image reviews of the last `prompt:direct`, null = none (its rows are `skipped`).
   * With source `offline` the vision rows and PF-TXT-02 are skipped as `not_evaluated`.
   */
  'preflight:run': {
    req: {
      request: GenerateJobRequest | ModelOpJobRequest
      imageFindings: PreflightImageFindings
      director: { warnings: DirectorWarning[]; imageReviews: ImageReview[]; source?: 'llm' | 'offline' | null } | null
    }
    res: PreflightReport
  }
  'preflight:acceptance': { req: { versionId: VersionId; selection: PresetSelection | null }; res: AcceptanceReport }
  'preflight:confirmAcceptance': { req: { versionId: VersionId; checkId: AcceptanceRuleId; confirmed: boolean }; res: AcceptanceReport }

  // images
  'images:readClipboard': { req: void; res: FileBytes | null }
  'images:fetchRemote': { req: { url: string }; res: FileBytes }
  'images:store': { req: StoreImageRequest; res: InputImage }
  'images:get': { req: { ids: ImageId[] }; res: { images: InputImage[] } }
  'images:list': { req: { kind: InputImageKind | null; offset: number; limit: number }; res: { images: InputImage[]; total: number } }
  /** Images used by a version or an unfinished job stay and are listed in `kept`. */
  'images:delete': { req: { ids: ImageId[] }; res: { deleted: ImageId[]; kept: ImageId[] } }
  'images:generate': { req: ConceptImageRequest; res: ConceptImageResult }
  'images:estimate': { req: ConceptImageRequest; res: ImageCost | null }
  'images:cancel': { req: { requestId: string }; res: void }
  'images:tasks': { req: void; res: { tasks: ImageTaskRecord[] } }
  'images:task': { req: { requestId: string }; res: { record: ImageTaskRecord | null; active: boolean } }
  'images:resume': { req: { requestId: string }; res: ConceptImageResult }
  'images:dismissTask': { req: { requestId: string }; res: void }

  // prompt director
  'prompt:direct': { req: DirectorRequest; res: DirectorResult }
  'prompt:templates': { req: void; res: PromptTemplateSet }

  // jobs
  /**
   * Fails with kind `validation` on a blocking row, a cost above the confirmation limit (PF-ACC-03) or a missing
   * rights statement (PF-ACC-04), and with `auth` for ops without a key. `details.checks` lists the failing rows.
   */
  'jobs:create': { req: { request: JobRequest }; res: { job: Job } }
  'jobs:createBatch': { req: BatchRequest; res: { batchId: BatchId; jobIds: JobId[] } }
  'jobs:snapshot': { req: void; res: JobSnapshot }
  'jobs:get': { req: { jobId: JobId }; res: Job }
  /** Cancels, or only stops waiting while the cloud task runs on (see `Job.stopMode`). */
  'jobs:stop': { req: { jobId: JobId }; res: { job: Job } }
  'jobs:resume': { req: { jobId: JobId }; res: { job: Job } }
  'jobs:abandon': { req: { jobId: JobId }; res: { job: Job } }
  /** A retry that bills again above the confirmation limit needs `acks.costAmount` (PF-ACC-03). */
  'jobs:retry': { req: { jobId: JobId; acks?: PreflightAcks | null }; res: { job: Job } }
  'jobs:resolve': { req: { jobId: JobId; resolution: JobResolution }; res: { job: Job } }
  /** null = all settled jobs. Failed jobs with a downloaded result need `discardUnsaved`. */
  'jobs:remove': { req: { jobIds: JobId[] | null; discardUnsaved?: boolean }; res: { removed: JobId[]; unsaved: JobId[] } }
  'jobs:stopBatch': { req: { batchId: BatchId }; res: void }
  'jobs:resumeBatch': { req: { batchId: BatchId; budgetCapCredits: number | null }; res: void }
  /** `ConvertTask` hand-over: a window claims a token and renews the claim, which expires after two minutes. */
  'jobs:convertPending': { req: void; res: { tokens: string[] } }
  'jobs:convertClaim': { req: { token: string }; res: ConvertTask | null }
  'jobs:convertRenew': { req: { token: string }; res: { live: boolean } }
  'jobs:convertDone': { req: { token: string; glb: Uint8Array; report: ConvertReport }; res: void }
  'jobs:convertFailed': { req: { token: string; message: string }; res: void }

  // library
  'library:query': { req: AssetQuery; res: AssetPage }
  'library:get': { req: { assetId: AssetId }; res: AssetDetail }
  'library:versions': { req: { versionIds: VersionId[] }; res: { versions: Array<{ asset: Asset; version: AssetVersion }> } }
  'library:postprocessPlan': { req: PostprocessPlanRequest; res: { rows: PostprocessPlanRow[] } }
  'library:facets': { req: void; res: LibraryFacets }
  /** Names for 1–256 wishes, numbered like `uniqueSlug` against the library, running jobs and earlier wishes. */
  'library:availableSlugs': { req: { wishes: string[] }; res: { slugs: AvailableSlug[] } }
  'library:update': { req: { assetId: AssetId; patch: AssetPatch }; res: AssetDetail }
  'library:setCurrentVersion': { req: { assetId: AssetId; versionId: VersionId }; res: AssetDetail }
  'library:labelVersion': { req: { versionId: VersionId; label: string | null }; res: AssetDetail }
  'library:neuronAnalyze': { req: { versionId: VersionId; resolution: number }; res: NeuronAnalysis }
  'library:partGeometry': { req: { versionId: VersionId }; res: PartMeshReport }
  'library:assembleParts': { req: { baseVersionId: VersionId; parts: Array<{ partId: string; versionId: VersionId; nominal: AssemblyNominal; nests: string[]; wraps: string[]; method: AssemblyMethod; opening: AssemblyOpening | null; manual: ManualPlacement | null; slot?: SlotPlacement | null; expectSha256?: string | null }>; expectBaseSha256?: string | null }; res: { filePath: string; result: AssemblyResult } }
  /** 权重整理: fix proposed from the part roles, null unless the version is a rigged GLB from an assembled product. */
  'library:weightFixProposal': { req: { versionId: VersionId }; res: WeightFixProposal | null }
  'library:motions': { req: { versionId: VersionId }; res: MotionsFile | null }
  /** Motions file and hash of what is on disk. `recordedSha256` is set when it differs from the library's record. */
  'library:motionsSnapshot': { req: { versionId: VersionId }; res: { file: MotionsFile | null; sha256: string | null; recordedSha256?: string } }
  /** An empty file removes the saved one. Wrong `expectedSha256`: `validation` with reason `motions_changed`. */
  'library:setMotions': { req: { versionId: VersionId; file: MotionsFile; expectedSha256?: string | null; backup?: boolean }; res: AssetDetail }
  /** 局部修色 session on one GLB version. Pixels are straight RGBA, a save adds a `texture_edit` version. */
  'library:textureEditOpen': { req: { versionId: VersionId }; res: TextureEditOpened }
  'library:textureEditPixels': { req: { sessionId: string; imageIndex: number }; res: { width: number; height: number; rgba: Uint8Array } }
  'library:textureEditSave': { req: TextureEditSaveRequest; res: TextureEditSaved }
  'library:textureEditClose': { req: { sessionId: string }; res: void }
  'library:partsPlan': { req: { assetId: AssetId }; res: PartsPlan | null }
  'library:setPartsPlan': { req: { plan: PartsPlan }; res: PartsPlan }
  'library:deletePartsPlan': { req: { assetId: AssetId }; res: void }
  'library:attachAnimations': { req: { versionId: VersionId; paths: string[] }; res: AssetDetail }
  'library:detachFile': { req: { versionId: VersionId; path: string }; res: AssetDetail }
  'library:deleteVersion': { req: { versionId: VersionId }; res: AssetDetail }
  /** `permanent: false` = move to the app's trash. */
  'library:delete': { req: { assetIds: AssetId[]; permanent: boolean }; res: void }
  /** Deletes entries still in the trash under the same `deletedAt`. */
  'library:deleteFromTrash': { req: { entries: TrashEntry[] }; res: { deleted: AssetId[] } }
  'library:restore': { req: { assetIds: AssetId[] }; res: void }
  // folders are database rows, assets stay where they are on disk
  'library:folders': { req: void; res: FolderList }
  'library:createFolder': { req: { name: string; coverImageId?: ImageId | null }; res: Folder }
  'library:updateFolder': { req: { folderId: FolderId; patch: FolderPatch }; res: Folder }
  'library:deleteFolder': { req: { folderId: FolderId }; res: void }
  'library:moveToFolder': { req: { assetIds: AssetId[]; folderId: FolderId | null }; res: { moved: AssetId[] } }
  'library:reorderFolders': { req: { folderIds: FolderId[] }; res: void }
  'library:export': { req: ExportRequest; res: ExportResult }
  'library:setThumbnail': {
    req: { versionId: VersionId; thumbnail: Uint8Array; turntable: Uint8Array | null; facts: RendererModelFacts | null }
    res: void
  }
  'library:thumbnailFailed': { req: { versionId: VersionId; message: string }; res: void }
  'library:requestThumbnails': { req: { versionIds: VersionId[] | null }; res: { requested: number } }
  /** `move` copies all files, then switches. Emits `settings:changed` and `library:changed`. */
  'library:relocate': { req: { path: string; mode: 'move' | 'switch' }; res: AppSettings }
  'library:location': { req: void; res: LibraryLocationQuestion | null }
  'library:keepLocation': { req: void; res: AppSettings }

  // engine (Unity)
  'engine:state': { req: void; res: EngineState }
  'engine:projects': { req: { refresh: boolean }; res: { projects: UnityProject[]; missing: MissingProject[] } }
  /** `details.code` on failure: `not_found`, `not_a_folder`, `not_a_project`, `inside_project`. */
  'engine:addProject': { req: { path: string }; res: UnityProject }
  'engine:findProjects': { req: { folder: string }; res: ProjectSearch }
  'engine:relocateProject': { req: { from: string; to: string }; res: UnityProject }
  /** 「连接此项目」: plugin, Unity, registration, glTF importer. Steps arrive as `engine:connectProgress`. */
  'engine:connectProject': { req: { path: string; purpose: ConnectPurpose }; res: ConnectProgress }
  'engine:connectState': { req: { path: string }; res: ConnectProgress | null }
  'engine:cancelConnect': { req: { path: string }; res: void }
  'engine:openHub': { req: void; res: void }
  'engine:removeProject': { req: { path: string }; res: void }
  'engine:setProjectPrefs': { req: { path: string; prefs: Partial<UnityProjectPrefs> }; res: UnityProject }
  'engine:installPlugin': { req: { projectPath: string }; res: { result: PluginInstallResult; project: UnityProject } }
  'engine:uninstallPlugin': { req: { projectPath: string }; res: { result: PluginInstallResult; project: UnityProject } }
  'engine:pluginDependents': { req: { projectPath: string }; res: PluginDependents }
  /** Bridge command when online, else a manifest edit. `details.unityError` = the Package Manager's message. */
  'engine:installGltfImporter': { req: { projectPath: string }; res: GltfInstallResult }
  'engine:planDelivery': {
    /** `formatChoice`: answer to the plan's format question, the recommended one if absent. */
    req: { versionId: VersionId; projectPath: string; options: DeliveryOptions; resendOf?: DeliveryId; formatChoice?: FormatChoice }
    res: DeliveryPlan
  }
  'engine:deliveries': {
    req: { projectPath: string | null; assetId: AssetId | null; offset: number; limit: number }
    res: { deliveries: Delivery[]; total: number }
  }
  /** `unsupported` = offline or busy, `timeout` = not picked up within 3 s or no answer for 8 s. */
  'engine:reveal': { req: { deliveryId: DeliveryId }; res: void }
  /** `movedAway` = another folder is at the old path, `notFound` = none of the delivered files are left there. */
  'engine:deliveryHome': { req: { deliveryId: DeliveryId }; res: { home: { path: string; name: string } | null; movedAway: boolean; notFound?: boolean; lostPath?: string } | null }
  'engine:focusEditor': { req: { projectPath: string }; res: { focused: boolean } }
  'engine:restartBridge': { req: void; res: BridgeStatus }
}

// event map

export interface IpcEvents {
  'jobs:event': JobEvent
  'jobs:convertNeeded': { token: string }
  'library:changed': { assetIds: AssetId[]; versionIds: VersionId[]; reason: LibraryChangeReason }
  'library:thumbnailNeeded': ThumbnailRequest
  'engine:changed': EngineState
  'engine:delivery': Delivery
  'engine:projectChanged': UnityProject
  'engine:connectProgress': ConnectProgress
  'settings:changed': AppSettings
  'secrets:changed': SecretStatus[]
  'images:progress': ConceptImageProgress
  'app:notice': { level: 'info' | 'warn' | 'error'; message: LocalizedText }
  /** Back button of the mouse (`app-command` browser-backward). */
  'shell:command': { command: 'back' }
  /** With `backgroundThrottling: false` the page stays "visible" when minimised. */
  'window:state': { minimized: boolean }
}

export type InvokeChannel = keyof IpcInvoke
export type EventChannel = keyof IpcEvents
export type IpcReq<C extends InvokeChannel> = IpcInvoke[C]['req']
export type IpcRes<C extends InvokeChannel> = IpcInvoke[C]['res']
export type IpcDomain = InvokeChannel extends `${infer D}:${string}` ? D : never
export type ChannelsOf<D extends IpcDomain> = Extract<InvokeChannel, `${D}:${string}`>
