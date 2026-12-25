import type { AppError, AssetId, DeliveryId, IsoDateTime, JobId, LocalizedText, Vec3, VersionId } from '../common'
import type { AssetKind } from './asset'
import type { Model3dProviderId } from './provider'
import type {
  BridgeAvatarKind,
  BridgeColliderKind,
  BridgeGltfImporter,
  BridgeRenderPipeline,
  EditorStateName
} from '../bridge/protocol'
import type { SidecarAnimationType, SidecarCollider, SidecarModelFormat } from '../bridge/sidecar'

// engines

/** Only `unity` (incl. Tuanjie) is implemented. */
export type EngineKind = 'unity' | 'godot' | 'unreal' | 'cocos'

export const ENGINES: ReadonlyArray<{ kind: EngineKind; label: LocalizedText; implemented: boolean }> = [
  { kind: 'unity', label: { zh: 'Unity / 团结引擎', en: 'Unity / Tuanjie', ja: 'Unity / Tuanjie' }, implemented: true },
  { kind: 'godot', label: { zh: 'Godot', en: 'Godot', ja: 'Godot' }, implemented: false },
  { kind: 'unreal', label: { zh: 'Unreal Engine', en: 'Unreal Engine', ja: 'Unreal Engine' }, implemented: false },
  { kind: 'cocos', label: { zh: 'Cocos Creator', en: 'Cocos Creator', ja: 'Cocos Creator' }, implemented: false }
]

// Unity projects on disk

export type RenderPipeline = BridgeRenderPipeline
/** `unity-china` has a trailing "c1", `tuanjie` = 团结引擎 (type letter "t"). */
export type EditorFlavor = 'unity' | 'unity-china' | 'tuanjie'
/** `stale-lock` = Temp/UnityLockfile exists without being held, left by a crashed editor. */
export type OpenState = 'open' | 'closed' | 'stale-lock'

/** From `ProjectSettings/ProjectVersion.txt`: `^(\d+)\.(\d+)\.(\d+)([abfpxt])(\d+)(c\d+)?$`. */
export interface EditorVersion {
  /** "2022.3.62f3", "6000.3.25f1", "2022.3.61t8", "2022.3.62f1c1" */
  raw: string
  major: number
  minor: number
  patch: number
  /** a | b | f | p | x | t (Tuanjie) */
  type: string
  build: number
  china: boolean
  revision: string | null
  /** m_TuanjieEditorVersion, e.g. "1.6.7"; null on Unity. */
  tuanjieVersion: string | null
  flavor: EditorFlavor
}

/** `installed`, `version` and `state` describe what a connected editor has loaded, else the package files. */
export interface PluginStatus {
  installed: boolean
  version: string | null
  /** `embedded` = folder under Packages/, `manifest` = `file:` reference in manifest.json (developer mode). */
  mode: 'embedded' | 'manifest' | null
  bundledVersion: string
  state: 'not_installed' | 'up_to_date' | 'outdated' | 'too_old' | 'newer'
  fileVersion?: string | null
  pendingReload?: boolean
}

export type ProjectProblemCode =
  | 'editor_version_unreadable'
  /** older than 2022.3 */
  | 'editor_unsupported'
  | 'stale_lock'
  | 'plugin_too_old'
  | 'plugin_pending_reload'

export interface ProjectProblem extends LocalizedText {
  code?: ProjectProblemCode
}

export interface GltfImporterInfo {
  id: BridgeGltfImporter
  version: string | null
  /** glTFast version for this editor: 6.14.1 / 6.18.0 / 6.20.0; null = the editor is too old for all of them. */
  recommendedGltfast: string | null
}

/** DOS device names; Windows resolves them in any folder and with any extension. */
const DOS_DEVICE_NAMES: ReadonlySet<string> = new Set(['con', 'prn', 'aux', 'nul', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])])

/**
 * Absolute Windows path: `D:\Unity\MyGame`, `D:/Unity/MyGame`, `\\server\share\Game`, `\\?\D:\…`,
 * `\\?\UNC\server\share\…`. Relative and drive-relative paths, `\\.\` devices, DOS device names and NUL characters
 * are out; `\\?\` paths take names as written.
 */
export function isAbsoluteFsPath(path: string): boolean {
  if (path.length === 0 || path.includes('\0')) return false
  const p = path.replace(/\//g, '\\')
  if (p.startsWith('\\\\?\\')) return /^\\\\\?\\(?:[A-Za-z]:\\|UNC\\[^\\]+\\[^\\]+)/.test(p)
  if (p.startsWith('\\\\.\\')) return false
  let rest: string
  if (/^[A-Za-z]:\\/.test(p)) rest = p.slice(3)
  else {
    const share = /^\\\\[^\\]+\\[^\\]+(?:\\|$)/.exec(p)
    if (share === null) return false
    rest = p.slice(share[0].length)
  }
  // Windows ignores trailing dots and spaces and everything after the first dot of a device name
  return !rest.split('\\').some((segment) => DOS_DEVICE_NAMES.has((segment.split('.')[0] ?? '').trim().toLowerCase()))
}

/** 「连接此项目」: `default` also makes it the default target, `once` is for a single send. */
export type ConnectPurpose = 'default' | 'once'

export type ConnectStep = 'preparing' | 'opening' | 'waiting' | 'importer' | 'ready' | 'failed' | 'cancelled'

export type ConnectProblemCode = 'not_a_project' | 'unsupported' | 'not_confirmed' | 'not_allowed' | 'plugin_failed' | 'no_editor' | 'launch_failed' | 'editor_exited' | 'timeout' | 'importer_failed'
  /** connected, the project keeps its own newer, changed or referenced plugin */
  | 'plugin_kept'
  | 'plugin_too_old'

export interface ConnectProgress {
  projectPath: string
  projectName: string
  purpose: ConnectPurpose
  step: ConnectStep
  slow: boolean
  launched: boolean
  connected: boolean
  savedAsDefault: boolean
  editorVersion: string | null
  problem: { code: ConnectProblemCode; message: LocalizedText } | null
  startedAt: IsoDateTime
}

export interface MissingProject {
  path: string
  name: string
  pinned: boolean
  oneClick: boolean
}

export interface ProjectSearch {
  folder: string
  found: UnityProject[]
  complete: boolean
  insideProject: string | null
  registered: UnityProject[]
}

export interface UnityProject {
  /** Canonical: absolute, upper-case drive letter, no trailing separator, letter case as on disk. */
  path: string
  name: string
  editor: EditorVersion | null
  renderPipeline: RenderPipeline
  openState: OpenState
  gltfImporter: GltfImporterInfo
  plugin: PluginStatus
  connectedEditorId: string | null
  hub: { title: string | null; lastModified: number | null } | null
  source: 'hub' | 'manual' | 'editor'
  /** Editor 2022.3 or newer. */
  supported: boolean
  problems: ProjectProblem[]
  prefs: UnityProjectPrefs
  lastDeliveryAt: IsoDateTime | null
}

export interface UnityProjectPrefs {
  pinned: boolean
  /** `auto` = decided per send. `fbx` costs credits and is confirmed per asset. */
  format: DeliveryFormat
  /** Project-relative; null = "Assets/Modelwright". */
  importRoot: string | null
}

// live editors (bridge)

export interface ConnectedEditor {
  /** "ed_…", assigned by the server */
  editorId: string
  sessionId: string
  projectPath: string
  projectName: string
  unityVersion: string
  isTuanjie: boolean
  renderPipeline: RenderPipeline
  colorSpace: string
  buildTarget: string
  pluginVersion: string
  pid: number
  gltfImporter: BridgeGltfImporter
  gltfImporterVersion: string
  importRoot: string
  /** Plugin setting "贴图最大尺寸" in pixels, 0 = unset or an older plugin. */
  maxTextureSize: number
  state: EditorStateName
  activeScene: string
  connectedAt: IsoDateTime
  /** Older than the app's minimum; deliveries run at level A1. */
  needsUpgrade: boolean
}

export interface BridgeStatus {
  running: boolean
  port: number | null
  error: AppError | null
}

export interface EngineState {
  bridge: BridgeStatus
  editors: ConnectedEditor[]
}

// delivery

export type DeliveryFormat = 'auto' | SidecarModelFormat

/** `glb-generic` arrives as a Generic rig. A Humanoid avatar needs Unity's FBX importer, so `cloud-fbx`. */
export type FormatChoice = 'install-gltfast' | 'cloud-fbx' | 'local-obj' | 'glb-generic'

export const FORMAT_OF_CHOICE: Record<FormatChoice, SidecarModelFormat> = { 'install-gltfast': 'glb', 'cloud-fbx': 'fbx', 'local-obj': 'obj', 'glb-generic': 'glb' }

export type FormatDropCode =
  | 'no_fbx'
  | 'rigged_obj'
  | 'no_obj'
  | 'no_importer'
  | 'no_glb'

export interface DroppedFormat {
  format: DeliveryFormat
  reason: LocalizedText
  code?: FormatDropCode
}

export type FormatDecision =
  | { action: 'deliver'; format: SidecarModelFormat; reason: LocalizedText; dropped?: DroppedFormat }
  | { action: 'ask'; options: FormatChoice[]; recommended: FormatChoice; reason: LocalizedText; dropped?: DroppedFormat }

export type AskDecision = Extract<FormatDecision, { action: 'ask' }>

export interface DeliveryOptions {
  format: DeliveryFormat
  placeInScene: boolean
  select: boolean
  ping: boolean
  frame: boolean
  /** `auto` = first of `pipeline.colliders`, else the preset's rule, else `project`, the plugin's own default. */
  collider: SidecarCollider | 'auto'
  lodGroup: boolean
  createPrefab: boolean
  staticFlags: boolean
  /** New folder suffix and GUIDs instead of an update in place. */
  asNewCopy: boolean
  focusEditor: boolean
  /** Pixels; null = the preset's cap, else the project setting in the editor, else 2048. */
  textureMaxSize: number | null
  /** 试机场: open the playground scene with the prefab after the import; needs the bridge. */
  playground?: boolean
}

export type ServiceLevel =
  | 'A0' // no plugin: files written, Unity's own import, no prefab, no ack
  | 'A1' // plugin installed, bridge offline: full import on next refresh, no placement, no ack
  | 'B' // bridge online: import, prefab, placement, ack

/**
 * pending -> preparing -> writing -> written                                      (A0 / A1)
 *                                 -> notified -> [deferred] -> imported | failed  (B)
 * pending -> needs_choice -> preparing …, or cancelled with its job or when answered with a cloud FBX conversion,
 *   which is sent as a new delivery
 * any non-terminal -> failed | cancelled
 *
 * A `needs_gltf_importer` ack becomes `needs_choice` with the files already written. A late ack can turn a timed-out
 * `failed` into `imported`.
 */
export type DeliveryStatus =
  | 'pending'
  | 'needs_choice'
  | 'preparing'
  | 'writing'
  | 'written'
  | 'notified'
  | 'deferred'
  | 'imported'
  | 'failed'
  | 'cancelled'

/** the files are in the project */
export const DELIVERED_STATUSES: readonly DeliveryStatus[] = ['written', 'notified', 'deferred', 'imported']

export function isDeliveryTerminal(status: DeliveryStatus): boolean {
  return status === 'written' || status === 'imported' || status === 'failed' || status === 'cancelled'
}

export type DeliveryColliderKind = BridgeColliderKind

export interface DeliveryInspection {
  /** Prefab root: metres, Euler degrees, scale. */
  rootPosition: Vec3
  rootRotation: Vec3
  rootScale: Vec3
  materialSlots: number
  /** Slots without a material, drawn magenta by Unity. */
  emptySlots: number
  /** Materials without a usable shader (missing, error shader, other render pipeline), at most 8 names. */
  brokenMaterials: string[]
  lodLevels: number
  colliders: DeliveryColliderKind[]
  staticFlags: boolean
  avatar: BridgeAvatarKind
  animationClips: number
  /** Vertices the skirt stabiliser re-skinned; 0 = no skirt, or an older plugin. */
  clothVertices: number
  /** Rest-pose size / bound size: 1 = sound, above 1.3 = torn, 0 = not skinned, or an older plugin. */
  skinStretch: number
  /** Vertices the face smoother moved; 0 = no painted feature found, or an older plugin. */
  faceVertices: number
}

export interface DeliveryExpectation {
  boundsSize: Vec3 | null
  /** `boundsSize` is a target: the plugin rescales an FBX / OBJ import that is off by more than ×1.5 (unit mix-up). */
  fitToBounds: boolean
  /** 0 = the importer's own materials are kept */
  materials: number
  lodLevels: number
  collider: SidecarCollider
  staticFlags: boolean
  animationType: SidecarAnimationType
  createPrefab: boolean
}

export interface DeliveryAck {
  prefabPath: string | null
  modelPath: string | null
  warnings: string[]
  durationMs: number
  triangles: number
  vertices: number
  materials: number
  placed: boolean
  playground?: boolean
  updatedInScene?: boolean
  /** Renderer bounds after import, metres; null = not reported. */
  measuredSize: Vec3 | null
  inspection?: DeliveryInspection | null
  at: IsoDateTime
}

export type DeliveryWarningCode =
  | 'plugin_too_old'
  | 'plugin_pending_reload'
  | 'editor_unsupported'
  | 'no_plugin'
  | 'import_root_invalid'
  | 'no_material_source'
  | 'path_length'
  | 'format_pin_dropped'
  | 'size_mismatch'
  | 'editor_quit'
  | 'editor_disconnected'
  | 'wait_stopped'
  | 'app_exited'
  /** a later delivery took over the folder, or a cloud conversion is sent as a new delivery */
  | 'superseded'
  | 'import_unconfirmed'
  /** the project path led to another folder after writing, Unity was not told */
  | 'project_link_moved'
  | 'abandoned_files_kept'
  | 'plugin_upgrade_failed'
  /** a changed or added file in the delivery folder was kept, the new one went beside it or into a new copy */
  | 'user_file_kept'
  | 'legacy_material_kept'
  | 'legacy_controller_kept'
  | 'folder_occupied'
  | 'resend_copy_missing'
  /** the model file name differs from the existing copies, so a new copy is made */
  | 'copy_name_differs'
  /** written while Unity was closed, and the import failed when it connected */
  | 'import_not_done'
  /** the Unity material cannot show vertex colours, a second UV set or a texture transform of an FBX / OBJ */
  | 'material_limits'

export interface DeliveryWarning extends LocalizedText {
  code?: DeliveryWarningCode
}

/**
 * Plugin upgrade made before a send.
 *  - `reloaded`: Unity loaded the new plugin before the model went in
 *  - `next_open`: Unity was closed
 *  - `pending`: files are in place, Unity has not reloaded yet
 *  - `playing`: Play mode, nothing changed, the next send upgrades
 */
export interface DeliveryPluginUpgrade {
  from: string
  to: string
  outcome: 'reloaded' | 'next_open' | 'pending' | 'playing'
}

export interface DeliveryFileInfo {
  name: string
  role: 'model' | 'side' | 'animation' | 'sidecar' | 'baseColor' | 'normal' | 'mask' | 'emission'
  bytes: number
}

export interface Delivery {
  id: DeliveryId
  assetId: AssetId
  versionId: VersionId
  assetName: string
  engine: EngineKind
  projectPath: string
  projectName: string
  /** Listed project that now holds the delivery's folder; null = none, absent = not known. */
  home?: { path: string; name: string } | null
  /** With `home` null: the folder is gone from `projectPath`. false = still there, only off the list. */
  movedAway?: boolean
  status: DeliveryStatus
  serviceLevel: ServiceLevel | null
  options: DeliveryOptions
  format: SidecarModelFormat | null
  /** Set while `needs_choice`, and kept on a record cancelled at that question. */
  decision: FormatDecision | null
  kind: AssetKind
  slug: string
  /** Project-relative, e.g. "Assets/Modelwright/WoodenChair_3f9a2c"; null until planned. */
  targetDir: string | null
  manifestPath: string | null
  revision: number
  files: DeliveryFileInfo[]
  expected?: DeliveryExpectation | null
  replaced?: DeliveryId | null
  ack: DeliveryAck | null
  warnings: DeliveryWarning[]
  pluginUpgrade?: DeliveryPluginUpgrade | null
  error: AppError | null
  jobId: JobId | null
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export interface DeliveryPlan {
  decision: FormatDecision
  serviceLevel: ServiceLevel
  targetDir: string
  /** Updates an existing copy. */
  redelivery: boolean
  sentBefore: boolean
  cloudConvertCredits: number | null
  /** Provider that made the asset, else the default one if it converts uploaded models; null = none can. */
  cloudConvertProvider?: Model3dProviderId | null
  warnings: DeliveryWarning[]
}

// plugin installation

/** `unreadable` = binary-serialized or very large files. `complete` false = the walk hit its limits. */
export interface PluginDependents {
  prefabs: number
  scenes: number
  unreadable: number
  complete: boolean
}

export interface PluginInstallResult {
  action: 'installed' | 'upgraded' | 'up-to-date' | 'removed' | 'not-installed'
  /** Version now in the project, null after a removal. */
  to: string | null
  editorWasOpen: boolean
}

export interface GltfInstallResult {
  state: 'installed' | 'installing' | 'pending_restart'
}
