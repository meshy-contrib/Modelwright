import type { AssetId, DeliveryId, VersionId } from '@shared/common'
import type { ModelwrightManifest, SidecarModelFormat, SidecarTextureRole } from '@shared/bridge/sidecar'
import type { AssetKind } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import type {
  Delivery,
  DeliveryFormat,
  DeliveryOptions,
  DeliveryPlan,
  EditorVersion,
  FormatChoice,
  FormatDecision,
  ConnectProgress,
  PluginDependents,
  ConnectPurpose,
  GltfInstallResult,
  MissingProject,
  PluginInstallResult,
  ProjectSearch,
  UnityProject,
  UnityProjectPrefs
} from '@shared/domain/engine'

// pure helpers (signatures)

export interface FormatFacts {
  kind: AssetKind
  /** Library formats of this version, plus 'obj' for a static one with a GLB (exported on demand). */
  available: SidecarModelFormat[]
  canCloudConvertToFbx: boolean
  /** null = no conversion, or the provider names no price */
  cloudConvertCredits: number | null
  cloudConvertProvider: Model3dProviderId | null
  /** GLB with the materials and textures for an FBX: this version's own, else the nearest ancestor's. */
  materialSourceGlb: string | null
}

/**
 * Rigged or animated: FBX, or ask to convert it. Static: GLB with a glTF importer, else an FBX from the library, else
 * ask. A pinned `preference` wins when available, a missing 'fbx' asks for `cloud-fbx`, others end up in `dropped`.
 */
export type ChooseModelFormat = (
  facts: FormatFacts,
  project: Pick<UnityProject, 'gltfImporter' | 'plugin'>,
  preference: DeliveryFormat
) => FormatDecision

/**
 * `md5(["modelwright", assetId, copyKey, role].join("\0"))` as 32 lowercase hex, `role` = "<file role>:<file name>".
 * Folder metas: `unityGuid("folder", "<project-relative path>")`.
 */
export type UnityGuid = (assetId: string, role: string, copyKey?: string) => string

/** Unity writes 32 lowercase hex, Tuanjie 1.x may write an opaque Base64 token (~56 chars). null = no `guid:`. */
export type ReadMetaGuid = (metaText: string) => { kind: 'hex'; guid: string } | { kind: 'opaque'; token: string } | null

export type RecommendedGltfastVersion = (editor: EditorVersion) => string | null

// delivery writer

export interface DeliveryFileSpec {
  name: string
  /** Absolute path, null for the generated sidecar. */
  source: string | null
  role: 'model' | 'side' | 'animation' | 'sidecar' | SidecarTextureRole
  hasAlpha: boolean
}

export interface DeliveryWritePlan {
  deliveryId: DeliveryId
  assetId: AssetId
  projectDir: string
  slug: string
  /** Project-relative, e.g. "Assets/Modelwright/WoodenChair_3f9a2c". */
  targetDir: string
  /** "" for the first copy. Each key gives its own folder suffix and GUIDs. */
  copyKey: string
  /** Sidecar last. */
  files: DeliveryFileSpec[]
  sidecar: ModelwrightManifest
  /** Names of files of the previous revision, deleted with their `.meta` after the sidecar is in place. */
  removeFiles: string[]
  /** Files that may be replaced. When one has changed the writer refuses the plan (`folder_changed`). */
  owned: OwnedFile[]
}

export interface OwnedFile {
  name: string
  /** null = not recorded (older version) */
  sha256: string | null
  bytes: number | null
  /**
   * Without a digest: latest modification time (ms) of an unchanged file, taken from the sidecar, which is written
   * last. null = unknown.
   */
  notAfterMs: number | null
}

export interface DeliveryWriteResult {
  /** Old files with changes, left in place. */
  keptStale: string[]
}

/**
 * Stages into `<parent of targetDir>/.modelwright-staging-<8 hex>~` (Unity ignores a leading "." and a trailing "~").
 * Each `.meta` is written before its asset, the sidecar last. Renames retry on EBUSY / EPERM / EACCES.
 */
export type WriteDelivery = (plan: DeliveryWritePlan) => Promise<DeliveryWriteResult>

// service

export interface DeliveryProgress {
  stage: 'upgrading' | 'planning' | 'packing' | 'writing' | 'notifying' | 'importing'
  /** 0..1 */
  fraction: number
}

export interface DeliverInput {
  deliveryId: DeliveryId
  versionId: VersionId
  projectPath: string
  options: DeliveryOptions
  /** Answer to a `needs_choice`, null = decide now. `cloud-fbx` runs as job steps before this call. */
  formatChoice: Exclude<FormatChoice, 'cloud-fbx'> | null
  jobId: string | null
  /** 重新发送 of this record: updates the copy it wrote. null = the newest copy. */
  resendOf?: DeliveryId | null
}

export interface UnityService {
  // projects
  /** From Unity Hub / Tuanjie Hub files, added folders and live editors. `refresh: false` returns the cached list. */
  listProjects(refresh: boolean): Promise<UnityProject[]>
  inspectProject(path: string): Promise<UnityProject | null>
  /**
   * `details.code` of a refusal: `not_found`, `not_a_folder`, `not_a_project` (+ `missing`) or `inside_project`
   * (+ `projectPath`).
   */
  addProject(path: string): Promise<UnityProject>
  findProjects(folder: string): Promise<ProjectSearch>
  missingProjects(): MissingProject[]
  relocateProject(from: string, to: string): Promise<UnityProject>
  removeProject(path: string): Promise<void>
  setProjectPrefs(path: string, prefs: Partial<UnityProjectPrefs>): Promise<UnityProject>
  /** Call for every explicit choice of the delivery target, even an unchanged one. */
  noteTargetChoice(): void

  // plugin
  installPlugin(projectPath: string): Promise<PluginInstallResult>
  uninstallPlugin(projectPath: string): Promise<PluginInstallResult>
  pluginDependents(projectPath: string): Promise<PluginDependents>
  /** Bridge online: `installGltf` and wait for re-registration (5 min). Offline: edits Packages/manifest.json. */
  installGltfImporter(projectPath: string): Promise<GltfInstallResult>
  focusEditor(projectPath: string): Promise<boolean>

  // delivery
  planDelivery(versionId: VersionId, projectPath: string, options: DeliveryOptions, resendOf?: DeliveryId | null, formatChoice?: FormatChoice): Promise<DeliveryPlan>
  /**
   * Throws only `cancelled`, other failures end as `status: 'failed'`. An FBX is copied as is, with textures and
   * materials from `FormatFacts.materialSourceGlb` matched by slot name, then slot order.
   */
  deliver(input: DeliverInput, onProgress: (p: DeliveryProgress) => void, signal: AbortSignal): Promise<Delivery>
  /**
   * `needs_choice` -> `cancelled`, other records are returned unchanged. null = unknown id. `abandoned` keeps
   * `decision`, `answered` (by `cloud-fbx`) clears it.
   */
  cancelDelivery(deliveryId: DeliveryId, why?: 'abandoned' | 'answered'): Delivery | null
  getDelivery(deliveryId: DeliveryId): Delivery | null
  listDeliveries(filter: { projectPath: string | null; assetId: AssetId | null; offset: number; limit: number }): {
    deliveries: Delivery[]
    total: number
  }
  deliveriesOfVersion(versionId: VersionId): Delivery[]
  /**
   * Current project of a delivery by folder identity. `home: null` = listed nowhere, `movedAway` = another folder is at
   * the old path, `notFound` = the project holds no sidecar that continues this delivery, `lostPath` = last path of a
   * project in `missingProjects`.
   */
  deliveryHome(deliveryId: DeliveryId): Promise<{ home: { path: string; name: string } | null; movedAway: boolean; notFound?: boolean; lostPath?: string } | null>
  /** Selects and pings the prefab. Throws `unsupported` when offline, `not_found` without an acked prefab path. */
  reveal(deliveryId: DeliveryId): Promise<void>
  deliveredAssetIds(projectPath: string): Set<string>

  // events
  onDelivery(listener: (delivery: Delivery) => void): () => void
  onProjectChanged(listener: (project: UnityProject) => void): () => void

  // 「连接此项目」(connect.ts)
  connectProject(path: string, purpose: ConnectPurpose): Promise<ConnectProgress>
  connectState(path: string): ConnectProgress | null
  cancelConnect(path: string): void
  openHub(): Promise<void>
  onConnectProgress(listener: (progress: ConnectProgress) => void): () => void
}
