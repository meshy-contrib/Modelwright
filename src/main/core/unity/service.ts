import fs from 'node:fs'
import path from 'node:path'
import { AppFailure, appError, detailsOf, errnoCode, failure, isId, shortId, toAppError, toSlug } from '@shared/common'
import type { AppError, Clock, DeliveryId, LocalizedText, Logger, Vec3 } from '@shared/common'
import { BRIDGE_COLLIDER_KINDS, BRIDGE_PACKAGE_NAME, SUPERSEDED_ACK, inSceneUpdate, isTerminalAck } from '@shared/bridge/protocol'
import type { AckRequest, BridgeAvatarKind } from '@shared/bridge/protocol'
import { DEFAULT_IMPORT_ROOT, SIDECAR_SCHEMA, SIDECAR_SUFFIX } from '@shared/bridge/sidecar'
import type { ModelwrightManifest, ManifestMaterial, ManifestTexture, SidecarFace, SidecarModelFormat } from '@shared/bridge/sidecar'
import type {
  ConnectedEditor,
  ConnectProgress,
  PluginDependents,
  Delivery,
  MissingProject,
  DeliveryAck,
  DeliveryColliderKind,
  DeliveryExpectation,
  DeliveryFileInfo,
  DeliveryFormat,
  DeliveryInspection,
  DeliveryOptions,
  DeliveryPlan,
  DeliveryPluginUpgrade,
  DeliveryWarning,
  FormatChoice,
  FormatDecision,
  GltfInstallResult,
  PluginInstallResult,
  PluginStatus,
  ProjectProblem,
  ServiceLevel,
  UnityProject,
  UnityProjectPrefs
} from '@shared/domain/engine'
import { DELIVERED_STATUSES, FORMAT_OF_CHOICE } from '@shared/domain/engine'
import type { AssetKind } from '@shared/domain/asset'
import { clipLoopsInUnity } from '@shared/motion/clipWords'
import { asciiSegment, suggestSlug, uniqueSlug } from '@shared/naming'
import { faceSmoothingFor } from '@shared/domain/preset'
import type { NamingConvention } from '@shared/domain/settings'
import type { BridgeServer } from '../../bridge/types'
import type { Db } from '../../db/types'
import type { ProviderRegistry } from '../../services'
import type { AppPaths, SettingsStore } from '../../settings/types'
import type { Library } from '../library/types'
import type { MeshService, UnityMaterialLimit, UnityPackResult } from '../mesh/types'
import type { PresetService } from '../presets/types'
import { formatFacts, gltfBoundsToUnity, resolveVersion, scaleToPreset } from './assets'
import type { VersionContext } from './assets'
import { FORMAT_LABEL, chooseModelFormat, noImporterQuestion, sentenceBody } from './format'
import { DEFAULT_RETRY } from './fs-retry'
import { unityGuid } from './guid'
import { defaultHubConfigDirs, readHubProjects } from './hub'
import { createStartGuard } from './startGuard'
import type { StartGuardDeps } from './startGuard'
import { createUnityCli, findUnityCli } from './unityCli'
import { countPluginDependents, runtimeScriptGuids } from './dependents'
import { searchFolderForProjects } from './find'
import { createConnector } from './connect'
import { pluginNoteWarnings, withoutWordedNotes } from './pluginNotes'
import { defaultInstallDirs, findEditorExecutable, findUnityHub, hubInstallDirs, launchEditor, openUnityHub } from './launch'
import type { HubProjectHint } from './hub'
import { addGltfastToManifest, installBridgePlugin, isLinkedPackage, keptReasonOf, readBundledPluginVersion, uninstallBridgePlugin } from './installer'
import type { PluginInstallMode } from './installer'
import { importRootFrom, isSafeFileName, normalizeAssetsRelative, normalizeProjectPath, physicalProjectKey, projectKey } from './paths'
import { createEditorProcessProbe, findEditorProcess, isSecondaryEditor } from './process'
import type { EditorProcessProbe } from './process'
import { PROJECT_MARKERS, detectOpenState, explainNotAProject, inspectProjectFiles, isProjectLockFree, isUnityProject, readEditorInstance } from './project'
import { MAX_COPIES, copyKeyAt, findExistingDeliveries, parseExistingSidecar } from './sidecar'
import type { ExistingDelivery } from './sidecar'
import { commandFolder, createImportLedger } from './importLedger'
import type { LedgerRow } from './importLedger'
import { createDeliveryStore } from './store'
import type { ScratchHolds } from '../storage/holds'
import type { DeliverInput, DeliveryFileSpec, DeliveryProgress, DeliveryWritePlan, FormatFacts, OwnedFile, UnityService } from './types'
import {
  FALLBACK_GLTFAST_VERSION,
  GLTFAST_PACKAGE,
  cleanupCopies,
  compareVersions,
  isSupportedEditor,
  oldCleanupMessage,
  oldCleanupRisk,
  parseEditorVersion,
  recommendedGltfastVersion
} from './version'
import { createDeliveryWriter, recoverInterruptedWrites, sha256File, stillHolds, undoKeyOf, writeStateOf } from './writer'
import { removeTree } from '@main/fsRemove'

/** Older plugins still import deliveries (level A1) but take no bridge commands. */
export const MIN_BRIDGE_PLUGIN_VERSION = '0.1.0'

const FINISH_WRITTEN_WITHIN_MS = 24 * 60 * 60 * 1000

/** First plugin that checks, before importing, that the folder still holds the command's delivery. */
const FINISH_WRITTEN_MIN_PLUGIN = '0.1.36'

const SUPERSEDED_WARNING: DeliveryWarning = {
  code: 'superseded',
  zh: '已被同一文件夹的后续发送取代。',
  en: 'Replaced by a later send to the same folder.',
  ja: '同じフォルダーへの後の送信に置き換えられました。'
}

const IMPORT_UNCONFIRMED_WARNING: DeliveryWarning = {
  code: 'import_unconfirmed',
  zh: 'Unity 在确认导入前已关闭，下次打开该项目时将继续导入。如场景中没有该模型，请重新发送。',
  en: 'Unity was closed before it confirmed the import, which continues the next time you open the project. If the model is not in the scene then, send it again.',
  ja: 'インポートを確認する前に Unity が閉じられました。次にプロジェクトを開いたときにインポートを続けます。シーンにモデルがない場合は、もう一度送信してください。'
}

/** Say that the import is outstanding, dropped once Unity has confirmed it. */
const WAITING_CODES: ReadonlySet<string | undefined> = new Set(['app_exited', 'editor_disconnected', 'editor_quit', 'wait_stopped', 'project_link_moved', 'import_not_done'])

export interface UnityServiceDeps {
  db: Db
  paths: Pick<AppPaths, 'unityPlugin' | 'temp'>
  log: Logger
  clock: Clock
  settings: SettingsStore
  library: Library
  providers: ProviderRegistry
  presets: PresetService
  mesh: MeshService
  bridge: BridgeServer
  /** Given in tests, which then use no `unity` CLI and no default install folders. */
  hubConfigDirs?: readonly string[]
  editorEnv?: Record<string, string>
  startGuard?: Pick<StartGuardDeps, 'ownFolders' | 'confirmed' | 'ask'>
  processes?: EditorProcessProbe
  scratch?: Pick<ScratchHolds, 'hold'>
}

const DEFAULT_PREFS: UnityProjectPrefs = { pinned: false, format: 'auto', importRoot: null }
const GLTF_INSTALL_TIMEOUT_MS = 5 * 60_000
const PLUGIN_RELOAD_WAIT_MS = 3 * 60_000
/** After this the editor is brought to the front. */
const PLUGIN_RELOAD_NUDGE_MS = 15_000
const FOLDER_BUSY_WAIT_MS = 20_000
const REVEAL_TIMEOUT_MS = 8_000
const REVEAL_PICKUP_MS = 3_000
const REGISTRY_UNREACHABLE =
  /connect|network|timed? ?out|unreachable|offline|proxy|socket|getaddrinfo|resolve host|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|certificate|\bssl\b|\btls\b|packages\.unity\.(com|cn)|\b50[234]\b/i
/** Keyed by `AckRequest.error` of a `deferred` ack. */
const BUSY_REASON: Record<string, LocalizedText> = {
  playing: { zh: '正处于播放模式', en: 'is in Play Mode', ja: 'は Play モードです' },
  compiling: { zh: '正在编译脚本', en: 'is compiling scripts', ja: 'はスクリプトをコンパイル中です' },
  importing: { zh: '正在导入资源', en: 'is importing assets', ja: 'はアセットをインポート中です' }
}
const TEXTURE_FALLBACK_SIZE = 2048
const FULL_SCAN_DEPTH = 8
/** `targetDir` alone does not count, it is set before writing starts. */
function wroteFiles(delivery: Delivery): boolean {
  return (
    DELIVERED_STATUSES.includes(delivery.status) ||
    (Array.isArray(delivery.files) && delivery.files.length > 0) ||
    delivery.warnings.some((w) => w.code === 'abandoned_files_kept')
  )
}

type Listener<T> = (value: T) => void

function cancelled(): AppFailure {
  return failure('cancelled', 'The send was canceled', '已取消发送', '送信をキャンセルしました')
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw cancelled()
}

/** Rejects on abort while `run` goes on in the background. */
function untilAborted<T>(run: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop = (): void => undefined
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(cancelled())
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
  return Promise.race([run, aborted]).finally(() => signal.removeEventListener('abort', stop))
}

function maxOf(v: readonly number[]): number {
  return v.reduce((a, b) => Math.max(a, b), 0)
}

function isZeroSize(v: readonly number[]): boolean {
  return maxOf(v) <= 0
}

/** Null for plugins without `boundsSize`. */
function measuredSize(ack: AckRequest): Vec3 | null {
  const [x, y, z] = ack.boundsSize
  if (ack.boundsSize.length !== 3 || x === undefined || y === undefined || z === undefined) return null
  return [x, y, z].every((n) => Number.isFinite(n)) && maxOf([x, y, z]) > 0 ? [x, y, z] : null
}

const AVATAR_KINDS: readonly BridgeAvatarKind[] = ['none', 'invalid', 'generic', 'humanoid']
const INSPECTION_NAME_MAX = 120
const INSPECTION_NAMES_MAX = 8
const INSPECTION_COLLIDERS_MAX = 64

function finiteVec3(v: readonly number[]): Vec3 | null {
  const [x, y, z] = v
  if (v.length !== 3 || x === undefined || y === undefined || z === undefined) return null
  return [x, y, z].every((n) => Number.isFinite(n)) ? [x, y, z] : null
}

function countOf(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

/** Null when the ack has no block (older plugin), `version: 0` (nothing measured) or malformed vectors. */
function inspectionOf(ack: AckRequest): DeliveryInspection | null {
  const raw = ack.inspection
  if (raw === null || !(raw.version >= 1)) return null
  const rootPosition = finiteVec3(raw.rootPosition)
  const rootRotation = finiteVec3(raw.rootRotation)
  const rootScale = finiteVec3(raw.rootScale)
  if (rootPosition === null || rootRotation === null || rootScale === null) return null
  const kinds: readonly string[] = BRIDGE_COLLIDER_KINDS
  return {
    rootPosition,
    rootRotation,
    rootScale,
    materialSlots: countOf(raw.materialSlots),
    emptySlots: countOf(raw.emptySlots),
    brokenMaterials: raw.brokenMaterials.slice(0, INSPECTION_NAMES_MAX).map((name) => name.slice(0, INSPECTION_NAME_MAX)),
    lodLevels: countOf(raw.lodLevels),
    colliders: raw.colliders.slice(0, INSPECTION_COLLIDERS_MAX).map((kind): DeliveryColliderKind => (kinds.includes(kind) ? (kind as DeliveryColliderKind) : 'other')),
    staticFlags: raw.staticFlags,
    avatar: AVATAR_KINDS.find((kind) => kind === raw.avatar) ?? 'none',
    animationClips: countOf(raw.animationClips),
    clothVertices: countOf(raw.clothVertices),
    skinStretch: Number.isFinite(raw.skinStretch) && raw.skinStretch >= 0 ? Math.round(raw.skinStretch * 1000) / 1000 : 0,
    faceVertices: countOf(raw.faceVertices)
  }
}

function expectationOf(sidecar: ModelwrightManifest): DeliveryExpectation {
  const [x, y, z] = sidecar.model.boundsSize
  return {
    boundsSize: isZeroSize(sidecar.model.boundsSize) ? null : [x, y, z],
    fitToBounds: sidecar.import.fitToBounds,
    materials: sidecar.materials.length,
    lodLevels: sidecar.import.lodScreenHeights.length,
    collider: sidecar.import.collider,
    staticFlags: sidecar.import.staticFlags,
    animationType: sidecar.import.animationType,
    createPrefab: sidecar.import.createPrefab
  }
}

function saysWritten(warning: DeliveryWarning): boolean {
  return (
    warning.code === 'plugin_too_old' ||
    warning.code === 'plugin_pending_reload' ||
    warning.code === 'format_pin_dropped' ||
    warning.code === 'user_file_kept' ||
    warning.code === 'folder_occupied' ||
    warning.code === 'resend_copy_missing' ||
    warning.code === 'copy_name_differs'
  )
}

function alternativeName(name: string, n: number): string {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? `${name}_${n}` : `${name.slice(0, dot)}_${n}${name.slice(dot)}`
}
const MAX_ALTERNATIVES = 32

type Tense = 'plan' | 'record'

/** `unconfirmed`: the file comes from an older version, whose sidecar has no digests. */
function userFileKept(name: string, written: string, tense: Tense, unconfirmed = false): DeliveryWarning {
  if (unconfirmed) {
    return tense === 'plan'
      ? {
          code: 'user_file_kept',
          zh: `「${name}」可能已被修改，新文件将写入「${written}」。`,
          en: `"${name}" may have been changed; the new file will be written as "${written}".`,
          ja: `「${name}」は変更されている可能性があるため、新しいファイルを「${written}」として書き込みます。`
        }
      : {
          code: 'user_file_kept',
          zh: `「${name}」可能已被修改，新文件已写入「${written}」。`,
          en: `"${name}" may have been changed; the new file was written as "${written}".`,
          ja: `「${name}」は変更されている可能性があるため、新しいファイルを「${written}」として書き込みました。`
        }
  }
  return tense === 'plan'
    ? {
        code: 'user_file_kept',
        zh: `「${name}」已被修改或不是模匠生成的文件，新文件将写入「${written}」。`,
        en: `"${name}" was changed or was not written by Modelwright; the new file will be written as "${written}".`,
        ja: `「${name}」は変更されているか、Modelwright が書き込んだファイルではないため、新しいファイルを「${written}」として書き込みます。`
      }
    : {
        code: 'user_file_kept',
        zh: `「${name}」已被修改或不是模匠生成的文件，新文件已写入「${written}」。`,
        en: `"${name}" was changed or was not written by Modelwright; the new file was written as "${written}".`,
        ja: `「${name}」は変更されているか、Modelwright が書き込んだファイルではないため、新しいファイルを「${written}」として書き込みました。`
      }
}

const LIMIT_LABEL: Record<Exclude<UnityMaterialLimit, 'doubleSided'>, LocalizedText> = {
  vertexColors: { zh: '顶点色', en: 'vertex colors', ja: '頂点カラー' },
  uvSet: { zh: '第二套 UV', en: 'a second UV set', ja: '第 2 UV セット' },
  uvTransform: { zh: '贴图偏移、缩放或旋转', en: 'a texture offset, scale or rotation', ja: 'テクスチャのオフセット・スケール・回転' }
}

function materialLimitWarning(material: string, limits: readonly UnityMaterialLimit[], format: SidecarModelFormat): DeliveryWarning {
  const labels = limits.filter((l): l is Exclude<UnityMaterialLimit, 'doubleSided'> => l !== 'doubleSided').map((l) => LIMIT_LABEL[l])
  const label = FORMAT_LABEL[format]
  return {
    code: 'material_limits',
    zh: `材质「${material}」使用了${labels.map((l) => l.zh).join('、')}，以 ${label} 发送时无法在 Unity 中还原。请改用 GLB 发送。`,
    en: `Material "${material}" uses ${labels.map((l) => l.en).join(', ')}, which Unity cannot show when the model is sent as ${label}. Send it as GLB instead.`,
    ja: `マテリアル「${material}」は${labels.map((l) => l.ja).join('・')}を使っているため、${label} で送信すると Unity で再現できません。GLB で送信してください。`
  }
}

function staleFileKept(name: string, unconfirmed = false): DeliveryWarning {
  if (unconfirmed) {
    return {
      code: 'user_file_kept',
      zh: `新版本不再使用「${name}」。该文件可能已被修改，仍保留在文件夹中。`,
      en: `The new version no longer uses "${name}". The file may have been changed, so it is still in the folder.`,
      ja: `新しいバージョンでは「${name}」を使いません。変更されている可能性があるため、フォルダーに残しています。`
    }
  }
  return {
    code: 'user_file_kept',
    zh: `新版本不再使用「${name}」。该文件已被修改，仍保留在文件夹中。`,
    en: `The new version no longer uses "${name}". The file was changed, so it is still in the folder.`,
    ja: `新しいバージョンでは「${name}」を使いません。変更されているため、フォルダーに残しています。`
  }
}

interface Target {
  targetDir: string
  copyKey: string
  revision: number
  existing: ExistingDelivery | null
  /** Copy skipped because its model was changed. `unconfirmed`: from an older version, without a digest. */
  blocked: { dir: string; file: string; unconfirmed: boolean } | null
  occupied: string[]
  /** 重新发送 of a record whose copy is gone from the project. */
  resendMissing: boolean
  /** Folder of the copy that would have been updated under the same model file name. */
  otherName: string | null
  sentBefore: boolean
}

function targetNotes(target: Target, tense: Tense): DeliveryWarning[] {
  const out: DeliveryWarning[] = []
  const to = target.targetDir
  const plan = tense === 'plan'
  if (target.resendMissing) {
    out.push({
      code: 'resend_copy_missing',
      zh: plan ? `该发送记录对应的副本已不在项目中，将作为新副本发送到「${to}」。` : `该发送记录对应的副本已不在项目中，已作为新副本发送到「${to}」。`,
      en: plan ? `The copy from this delivery is no longer in the project. It will be sent as a new copy to "${to}".` : `The copy from this delivery is no longer in the project. It was sent as a new copy to "${to}".`,
      ja: plan ? `この送信履歴のコピーはプロジェクトにないため、新しいコピーとして「${to}」に送信します。` : `この送信履歴のコピーはプロジェクトにないため、新しいコピーとして「${to}」に送信しました。`
    })
  }
  if (target.blocked !== null && target.blocked.unconfirmed) {
    const { dir, file } = target.blocked
    out.push({
      code: 'user_file_kept',
      zh: plan ? `「${dir}」中的「${file}」可能已被修改，将作为新副本发送到「${to}」。` : `「${dir}」中的「${file}」可能已被修改，已作为新副本发送到「${to}」。`,
      en: plan ? `"${file}" in "${dir}" may have been changed; it will be sent as a new copy to "${to}".` : `"${file}" in "${dir}" may have been changed; it was sent as a new copy to "${to}".`,
      ja: plan ? `「${dir}」の「${file}」は変更されている可能性があるため、新しいコピーとして「${to}」に送信します。` : `「${dir}」の「${file}」は変更されている可能性があるため、新しいコピーとして「${to}」に送信しました。`
    })
  } else if (target.blocked !== null) {
    const { dir, file } = target.blocked
    out.push({
      code: 'user_file_kept',
      zh: plan ? `「${dir}」中的「${file}」已被修改或不是模匠生成的文件，将作为新副本发送到「${to}」。` : `「${dir}」中的「${file}」已被修改或不是模匠生成的文件，已作为新副本发送到「${to}」。`,
      en: plan ? `"${file}" in "${dir}" was changed or was not written by Modelwright; it will be sent as a new copy to "${to}".` : `"${file}" in "${dir}" was changed or was not written by Modelwright; it was sent as a new copy to "${to}".`,
      ja: plan
        ? `「${dir}」の「${file}」は変更されているか、Modelwright が書き込んだファイルではないため、新しいコピーとして「${to}」に送信します。`
        : `「${dir}」の「${file}」は変更されているか、Modelwright が書き込んだファイルではないため、新しいコピーとして「${to}」に送信しました。`
    })
  }
  if (target.otherName !== null) {
    const dir = target.otherName
    out.push({
      code: 'copy_name_differs',
      zh: plan ? `名称或格式与原有副本「${dir}」不同，将作为新副本发送，原有副本不会更新。` : `名称或格式与原有副本「${dir}」不同，已作为新副本发送，原有副本未更新。`,
      en: plan ? `The name or format differs from the existing copy "${dir}". It will be sent as a new copy, and the existing one stays as it is.` : `The name or format differs from the existing copy "${dir}". It was sent as a new copy, and the existing one stays as it is.`,
      ja: plan ? `名前または形式が既存のコピー「${dir}」と異なるため、新しいコピーとして送信します。既存のコピーは更新されません。` : `名前または形式が既存のコピー「${dir}」と異なるため、新しいコピーとして送信しました。既存のコピーは更新されていません。`
    })
  }
  const occupied = target.occupied[0]
  if (occupied !== undefined) {
    out.push({
      code: 'folder_occupied',
      zh: plan ? `「${occupied}」中已有其他文件，将发送到「${to}」。` : `「${occupied}」中已有其他文件，已发送到「${to}」。`,
      en: plan ? `"${occupied}" already contains other files. It will be sent to "${to}".` : `"${occupied}" already contains other files. It was sent to "${to}".`,
      ja: plan ? `「${occupied}」には既に他のファイルがあるため、「${to}」に送信します。` : `「${occupied}」には既に他のファイルがあったため、「${to}」に送信しました。`
    })
  }
  return out
}

export function createUnityService(deps: UnityServiceDeps): UnityService {
  const log = deps.log.child('unity')
  const writer = createDeliveryWriter()
  const processes = deps.processes ?? createEditorProcessProbe()
  const hubConfigDirs = deps.hubConfigDirs ?? defaultHubConfigDirs()
  const unityCliExe = deps.hubConfigDirs === undefined ? findUnityCli() : null
  const unityCli = unityCliExe === null ? null : createUnityCli(unityCliExe)
  const editorInstallDirs = [...(deps.hubConfigDirs === undefined ? defaultInstallDirs() : []), ...hubInstallDirs(hubConfigDirs)]

  const nowIso = (): string => new Date(deps.clock.now()).toISOString()

  const deliveryListeners = new Set<Listener<Delivery>>()
  const projectListeners = new Set<Listener<UnityProject>>()
  const notify = <T>(listeners: Set<Listener<T>>, value: T): void => {
    for (const listener of [...listeners]) {
      try {
        listener(value)
      } catch (e) {
        log.error('listener failed', toAppError(e))
      }
    }
  }

  // projects

  const projectCache = new Map<string, UnityProject>()
  /** projectKey → spelling used in this run. For a path through a junction the first one seen stays. */
  const spellings = new Map<string, string>()
  let hubHints = new Map<string, HubProjectHint>()
  let missing: MissingProject[] = []
  let listedOnce = false
  let bundledVersion: Promise<string> | null = null

  const listedByFolder = (): Map<string, UnityProject> => {
    const byFolder = new Map<string, UnityProject>()
    for (const project of projectCache.values()) byFolder.set(physicalProjectKey(project.path), project)
    return byFolder
  }
  /** undefined = record of an earlier build, `movedAway` = another folder is at the old path. */
  const homeIn = (byFolder: Map<string, UnityProject>, delivery: Delivery): { home: { path: string; name: string } | null; movedAway: boolean } | undefined => {
    const recorded = store.physicalKeyOf(delivery.id)
    if (recorded === null) return undefined
    const project = byFolder.get(recorded)
    if (project !== undefined) return { home: { path: project.path, name: project.name }, movedAway: false }
    return { home: null, movedAway: physicalProjectKey(delivery.projectPath) !== recorded }
  }

  const withHome = (byFolder: Map<string, UnityProject>, delivery: Delivery): Delivery => ({ ...delivery, ...homeIn(byFolder, delivery) })

  /** By folder on disk, records of earlier builds by path. */
  const isIn = (delivery: Delivery, projectPath: string): boolean => {
    const recorded = store.physicalKeyOf(delivery.id)
    return recorded === null ? projectKey(delivery.projectPath) === projectKey(projectPath) : recorded === physicalProjectKey(projectPath)
  }

  const continues = (deliveryId: string, anchors: ReadonlySet<string>): boolean => {
    let id: string | null | undefined = deliveryId
    for (let step = 0; id !== '' && id !== null && id !== undefined && step < 1000; step++) {
      if (anchors.has(id)) return true
      id = store.get(id as DeliveryId)?.replaced
    }
    return false
  }

  /** Looks for a sidecar that continues one of `anchors`, in the recorded folder, then in all of Assets/. */
  const holdsAsset = async (projectPath: string, delivery: Delivery, anchors: ReadonlySet<string>): Promise<boolean> => {
    const traced = (found: ExistingDelivery): boolean => continues(found.sidecar.deliveryId, anchors)
    if (delivery.targetDir !== null && (await findExistingDeliveries(projectPath, delivery.assetId, delivery.targetDir, 0)).some(traced)) return true
    return (await findExistingDeliveries(projectPath, delivery.assetId, 'Assets', FULL_SCAN_DEPTH)).some(traced)
  }

  const spell = (p: string): string => (path.isAbsolute(p) ? (spellings.get(projectKey(p)) ?? normalizeProjectPath(p)) : p)
  const store = createDeliveryStore(deps.db, spell)
  const ledger = createImportLedger(deps.db)
  deps.bridge.useImportLedger({
    handing: (command, editor) => ledger.handed(command, editor.projectPath, editor.sessionId),
    answered: (ack) => {
      ledger.answered(ack)
    }
  })

  const bundledPluginVersion = (): Promise<string> => {
    bundledVersion ??= readBundledPluginVersion(deps.paths.unityPlugin).catch((e: unknown) => {
      log.warn('bundled Unity plugin not readable', toAppError(e))
      return ''
    })
    return bundledVersion
  }

  const settingsEntry = (key: string): { path: string; manual: boolean; prefs: UnityProjectPrefs } | null =>
    deps.settings.get().unity.projects.find((p) => projectKey(p.path) === key) ?? null

  /** Preferences can change during a slow inspection. */
  const withCurrentPrefs = (project: UnityProject): UnityProject => ({
    ...project,
    prefs: { ...(settingsEntry(projectKey(project.path))?.prefs ?? DEFAULT_PREFS) }
  })

  const pluginState = (installed: boolean, version: string | null, bundled: string): PluginStatus['state'] => {
    if (!installed) return 'not_installed'
    if (version === null) return 'outdated'
    if (compareVersions(version, MIN_BRIDGE_PLUGIN_VERSION) < 0) return 'too_old'
    if (bundled.length === 0) return 'up_to_date'
    const d = compareVersions(version, bundled)
    return d === 0 ? 'up_to_date' : d < 0 ? 'outdated' : 'newer'
  }

  const buildProject = async (dir: string): Promise<UnityProject | null> => {
    const facts = await inspectProjectFiles(dir)
    if (facts === null) return null
    const key = projectKey(facts.path)
    const projectPath = spellings.get(key) ?? facts.path
    spellings.set(key, projectPath)
    const entry = settingsEntry(key)
    const hub = hubHints.get(key) ?? null
    const editor = deps.bridge.findEditorForProject(facts.path)
    const bundled = await bundledPluginVersion()

    const editorVersion = facts.editor ?? (editor === null ? null : parseEditorVersion(editor.unityVersion))
    const pluginVersion = editor?.pluginVersion ?? facts.plugin.version
    const pluginInstalled = editor !== null || facts.plugin.installed
    // version on disk, differs from the running plugin until Unity's next script reload
    const fileVersion = facts.plugin.installed && facts.plugin.version !== null && facts.plugin.version.trim().length > 0 ? facts.plugin.version : null
    const pendingReload = editor !== null && (!facts.plugin.installed || (fileVersion !== null && fileVersion !== editor.pluginVersion))
    const problems: ProjectProblem[] = [...facts.problems]
    if (editor?.needsUpgrade === true) {
      const upgradeOnDisk = pendingReload && fileVersion !== null && compareVersions(fileVersion, MIN_BRIDGE_PLUGIN_VERSION) >= 0
      problems.push(
        upgradeOnDisk
          ? {
              code: 'plugin_pending_reload',
              zh: `Unity 仍在运行旧版插件（${editor.pluginVersion}）。请切回 Unity，重新编译完成后即可放入场景`,
              en: `Unity still runs the old plugin (${editor.pluginVersion}). Switch to Unity and let it recompile to place models in the scene`,
              ja: `Unity はまだ古いプラグイン（${editor.pluginVersion}）で動作しています。Unity に切り替えて再コンパイルが終わると、シーンに配置できます`
            }
          : {
              code: 'plugin_too_old',
              zh: `项目中的模匠插件版本过旧（${editor.pluginVersion}），升级后才能放入场景`,
              en: `The Modelwright plugin in this project is too old (${editor.pluginVersion}). Upgrade it to place models in the scene`,
              ja: `このプロジェクトの Modelwright プラグイン（${editor.pluginVersion}）は古いバージョンです。更新するとシーンに配置できます`
            }
      )
    }

    return {
      path: projectPath,
      name: editor?.projectName ?? facts.name,
      editor: editorVersion,
      renderPipeline: editor?.renderPipeline ?? facts.renderPipeline,
      openState: editor !== null ? 'open' : facts.openState,
      gltfImporter: {
        id: editor?.gltfImporter ?? facts.gltfImporter.id,
        version: editor !== null ? (editor.gltfImporterVersion.length > 0 ? editor.gltfImporterVersion : null) : facts.gltfImporter.version,
        recommendedGltfast: editorVersion === null ? FALLBACK_GLTFAST_VERSION : recommendedGltfastVersion(editorVersion)
      },
      plugin: {
        installed: pluginInstalled,
        version: pluginInstalled ? pluginVersion : null,
        mode: pluginInstalled ? (facts.plugin.mode ?? 'embedded') : null,
        bundledVersion: bundled,
        state: pluginState(pluginInstalled, pluginVersion, bundled),
        fileVersion,
        pendingReload
      },
      connectedEditorId: editor?.editorId ?? null,
      hub: hub === null ? null : { title: hub.title, lastModified: hub.lastModified },
      source: entry?.manual === true ? 'manual' : hub !== null ? 'hub' : editor !== null ? 'editor' : 'manual',
      supported: editorVersion !== null && isSupportedEditor(editorVersion),
      problems,
      prefs: entry?.prefs ?? { ...DEFAULT_PREFS },
      lastDeliveryAt: store.lastDeliveryAt(projectPath)
    }
  }

  const remember = (inspected: UnityProject, announceNew: boolean): void => {
    const project = withCurrentPrefs(inspected)
    const key = projectKey(project.path)
    const before = projectCache.get(key)
    projectCache.set(key, project)
    if (before === undefined ? announceNew : JSON.stringify(before) !== JSON.stringify(project)) notify(projectListeners, project)
  }

  const refreshProject = async (projectPath: string): Promise<UnityProject | null> => {
    const act = projectAct
    const project = await buildProject(projectPath)
    if (project !== null && !voidedByRemoval(project.path, act)) remember(project, true)
    return project
  }

  const refreshQuietly = (projectPath: string): void => {
    refreshProject(projectPath).catch((e: unknown) => log.warn('project refresh failed', toAppError(e)))
  }

  const sortProjects = (projects: UnityProject[]): UnityProject[] => {
    const stamp = (p: UnityProject): number => Math.max(p.lastDeliveryAt === null ? 0 : Date.parse(p.lastDeliveryAt), p.hub?.lastModified ?? 0)
    return projects.sort((a, b) => {
      if (a.prefs.pinned !== b.prefs.pinned) return a.prefs.pinned ? -1 : 1
      const connected = Number(b.connectedEditorId !== null) - Number(a.connectedEditorId !== null)
      if (connected !== 0) return connected
      const recent = stamp(b) - stamp(a)
      return recent !== 0 ? recent : a.name.localeCompare(b.name)
    })
  }

  /** `details.code`: `not_found` | `not_a_folder` | `not_a_project` | `inside_project` (+ `details.projectPath`). */
  const notAProject = async (projectPath: string): Promise<AppFailure> => {
    const shown = normalizeProjectPath(projectPath)
    const why = await explainNotAProject(projectPath)
    if (why.enclosingProject !== null) {
      const root = why.enclosingProject
      return failure(
        'validation',
        `This path is inside the Unity project "${path.basename(root)}". Choose the project folder itself: ${root}`,
        `该路径位于 Unity 项目「${path.basename(root)}」内部，请选择项目本身的文件夹：${root}`,
        `このパスは Unity プロジェクト「${path.basename(root)}」の中にあります。プロジェクトのフォルダーそのものを選んでください：${root}`,
        { details: { path: shown, code: 'inside_project', projectPath: root } }
      )
    }
    switch (why.kind) {
      case 'missing':
        return failure('not_found', `The folder does not exist: ${shown}`, `文件夹不存在：${shown}`, `フォルダーが存在しません：${shown}`, { details: { path: shown, code: 'not_found' } })
      case 'file':
        return failure(
          'validation',
          `This is a file, not a folder. Choose the root folder of the Unity project: ${shown}`,
          `所选路径是文件而非文件夹，请选择 Unity 项目的根目录：${shown}`,
          `選択したパスはフォルダーではなくファイルです。Unity プロジェクトのルートフォルダーを選んでください：${shown}`,
          { details: { path: shown, code: 'not_a_folder' } }
        )
      case 'not_project': {
        const missing = why.missing.length > 0 ? why.missing : [...PROJECT_MARKERS]
        return failure(
          'validation',
          `This folder is not a Unity / Tuanjie project (missing ${missing.join(', ')}): ${shown}`,
          `所选文件夹不是 Unity / 团结引擎项目（缺少 ${missing.join('、')}）：${shown}`,
          `選択したフォルダーは Unity / Tuanjie のプロジェクトではありません（${missing.join('、')} がありません）：${shown}`,
          { details: { path: shown, code: 'not_a_project', missing } }
        )
      }
    }
  }

  const requireProject = async (projectPath: string): Promise<UnityProject> => {
    const project = await buildProject(projectPath)
    if (project === null) throw await notAProject(projectPath)
    return project
  }

  type StoredProject = { path: string; manual: boolean; prefs: UnityProjectPrefs }

  const saveSettingsProjects = async (mutate: (projects: StoredProject[]) => StoredProject[]): Promise<void> => {
    await deps.settings.patchWith((settings) => {
      const current = settings.unity.projects.map((p) => ({ ...p, prefs: { ...p.prefs } }))
      return { unity: { projects: mutate(current).map((p) => ({ ...p, path: spell(p.path) })) } }
    })
  }

  /** Paths stored by earlier versions. Other code compares stored paths as plain strings. */
  const respellStoredPaths = async (): Promise<void> => {
    let projectsChanged = false
    let targetChanged = false
    await deps.settings.patchWith((settings) => {
      const stored = settings.unity.projects
      const projects = stored.map((p) => ({ ...p, prefs: { ...p.prefs }, path: spell(p.path) }))
      const oneClick = settings.defaults.oneClick.projectPath
      const target = oneClick === null ? null : spell(oneClick)
      projectsChanged = projects.some((p, i) => p.path !== stored[i]?.path)
      targetChanged = target !== oneClick
      if (!projectsChanged && !targetChanged) return null
      return {
        ...(projectsChanged ? { unity: { projects } } : {}),
        ...(targetChanged ? { defaults: { oneClick: { projectPath: target } } } : {})
      }
    })
    if (!projectsChanged && !targetChanged) return
    log.info('stored project paths rewritten in the canonical spelling', { projects: projectsChanged, oneClick: targetChanged })
  }

  // editor window

  const resolveEditorPid = async (projectPath: string): Promise<number | null> => {
    const editor = deps.bridge.findEditorForProject(projectPath)
    if (editor !== null && editor.pid > 0) return editor.pid
    const list = await processes.list().catch(() => [])
    const started = findEditorProcess(list, projectPath)
    if (started !== null) return started.pid
    // after a crash the pid may belong to another program
    if ((await detectOpenState(projectPath)) !== 'open') return null
    const instance = await readEditorInstance(projectPath)
    if (instance === null) return null
    const row = list.find((p) => p.pid === instance.pid)
    if (row !== undefined) return isSecondaryEditor(row.commandLine) ? null : instance.pid
    // an empty list means PowerShell was blocked
    return list.length === 0 ? instance.pid : null
  }

  const focusEditor = async (projectPath: string): Promise<boolean> => {
    try {
      const pid = await resolveEditorPid(normalizeProjectPath(projectPath))
      return pid === null ? false : await processes.activate(pid)
    } catch (e) {
      log.warn('could not bring the editor to the front', toAppError(e))
      return false
    }
  }

  // deliveries: records

  /** Acks a running `deliver()` waits for. All others are "late". */
  const activeDeliveries = new Map<string, (ack: AckRequest) => void>()
  const projectLocks = new Map<string, Promise<unknown>>()

  const withProjectLock = async <T>(projectPath: string, run: () => Promise<T>): Promise<T> => {
    const key = physicalProjectKey(projectPath)
    const previous = projectLocks.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(run)
    projectLocks.set(key, next)
    try {
      return await next
    } finally {
      if (projectLocks.get(key) === next) projectLocks.delete(key)
    }
  }

  const persist = (delivery: Delivery, copyKey: string): Delivery => {
    store.save(delivery, copyKey)
    notify(deliveryListeners, listedOnce ? withHome(listedByFolder(), delivery) : delivery)
    return delivery
  }

  const toDeliveryAck = (ack: AckRequest): DeliveryAck => {
    const { warnings, updatedInScene } = inSceneUpdate(ack)
    return {
      prefabPath: ack.prefabPath.length > 0 ? ack.prefabPath : null,
      modelPath: ack.modelPath.length > 0 ? ack.modelPath : null,
      warnings: withoutWordedNotes(warnings, ack.notes),
      updatedInScene,
      durationMs: ack.durationMs,
      triangles: ack.triangles,
      vertices: ack.vertices,
      materials: ack.materials,
      placed: ack.placed,
      playground: ack.playground,
      measuredSize: measuredSize(ack),
      inspection: inspectionOf(ack),
      at: nowIso()
    }
  }

  /** Skinned meshes are measured in bind pose and get a looser threshold, as in the plugin. */
  const boundsWarning = (expected: readonly number[], ack: AckRequest, rigged: boolean): DeliveryWarning | null => {
    const measured = measuredSize(ack)
    if (measured === null || isZeroSize(expected)) return null
    const ratio = maxOf(measured) / maxOf(expected)
    const [high, low] = rigged ? [10, 0.1] : [1.5, 0.67]
    if (ratio <= high && ratio >= low) return null
    const shown = ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(2)
    return {
      code: 'size_mismatch',
      zh: `Unity 中的实际尺寸是预期的 ${shown} 倍（实测最长边 ${maxOf(measured).toFixed(2)} 米，预期 ${maxOf(expected).toFixed(2)} 米），请检查单位与缩放。`,
      en: `The size in Unity is ${shown}× what was expected (longest side ${maxOf(measured).toFixed(2)} m, expected ${maxOf(expected).toFixed(2)} m). Check the units and scale.`,
      ja: `Unity で測定したサイズは想定の ${shown} 倍です（最長辺は実測 ${maxOf(measured).toFixed(2)} m、想定 ${maxOf(expected).toFixed(2)} m）。単位とスケールを確認してください。`
    }
  }

  const expectedBounds = async (delivery: Delivery, root: string = delivery.projectPath): Promise<number[]> => {
    if (delivery.manifestPath === null) return []
    try {
      const json: unknown = JSON.parse(await fs.promises.readFile(path.join(root, delivery.manifestPath), 'utf8'))
      const size = (json as { model?: { boundsSize?: unknown } }).model?.boundsSize
      return Array.isArray(size) && size.every((n) => typeof n === 'number') ? (size as number[]) : []
    } catch {
      return []
    }
  }

  const applyImported = async (delivery: Delivery, ack: AckRequest, root: string = delivery.projectPath): Promise<Delivery> => {
    // `ok`: the plugin had already finished this command and lost its result
    const stored = ack.status === 'ok' ? delivery.ack : toDeliveryAck(ack)
    let warnings = [...delivery.warnings]
    const mismatch = boundsWarning(await expectedBounds(delivery, root), ack, delivery.kind !== 'static')
    if (mismatch !== null && !warnings.some((w) => w.en === mismatch.en)) warnings.push(mismatch)
    if (ack.status !== 'ok') {
      const folder = delivery.manifestPath !== null ? path.posix.dirname(delivery.manifestPath.replace(/\\/g, '/')) : null
      warnings = [...warnings.filter((w) => w.code !== 'legacy_material_kept' && w.code !== 'legacy_controller_kept'), ...pluginNoteWarnings(ack.notes, folder)]
    }
    return { ...delivery, status: 'imported', ack: stored, warnings, error: null, updatedAt: nowIso() }
  }

  /** Imports finishWritten asked for in this run. A receipt can arrive after the command timed out. */
  const finishSent = new Set<string>()

  const isSupersededAck = (ack: AckRequest): boolean => ack.status === 'failed' && ack.error.startsWith(SUPERSEDED_ACK)

  const noteNotImported = (delivery: Delivery, ack: AckRequest): void => {
    const reason = ack.error.replace(/[.。\s]+$/, '') || 'unknown'
    const warning: DeliveryWarning =
      ack.status === 'needs_gltf_importer'
        ? {
            code: 'import_not_done',
            zh: '该项目没有 glTF 导入器（glTFast），模型尚未导入。请在「引擎」页安装 glTFast 后重新打开 Unity，或点击「重新发送」改用其他格式。',
            en: 'This project has no glTF importer (glTFast), so the model was not imported. Install glTFast on the Engine page and reopen Unity, or press “Send again” to use another format.',
            ja: 'このプロジェクトには glTF インポーター（glTFast）がないため、モデルはインポートされていません。「エンジン」ページで glTFast をインストールして Unity を開き直すか、「再送信」で別の形式を選んでください。'
          }
        : {
            code: 'import_not_done',
            zh: `Unity 导入失败：${reason}。文件仍在项目中，可点击「重新发送」重试。`,
            en: `Unity could not import the model: ${reason}. The files are still in the project; press “Send again” to retry.`,
            ja: `Unity でインポートできませんでした：${reason}。ファイルはプロジェクトに残っています。「再送信」で再試行してください。`
          }
    persist({ ...delivery, warnings: [...delivery.warnings.filter((w) => w.code !== 'import_not_done'), warning], updatedAt: nowIso() }, store.copyKeyOf(delivery.id))
  }

  const markSuperseded = (delivery: Delivery): void => {
    finishSent.delete(delivery.id)
    if (delivery.warnings.some((w) => w.code === 'superseded')) return
    persist({ ...delivery, warnings: [...delivery.warnings, SUPERSEDED_WARNING], updatedAt: nowIso() }, store.copyKeyOf(delivery.id))
  }

  const onLateAck = async (ack: AckRequest, from: ConnectedEditor | null = null): Promise<void> => {
    if (!isId('dlv', ack.deliveryId)) return
    const delivery = store.get(ack.deliveryId)
    if (delivery === null) return
    const recorded = store.physicalKeyOf(delivery.id)
    if (from !== null && recorded !== null && recorded !== physicalProjectKey(from.projectPath)) return
    // A1 records count only when finishWritten asked for the import, in this run or an earlier one (ledger)
    const finishing = delivery.serviceLevel === 'A1' && delivery.status === 'written' && (finishSent.has(delivery.id) || ledger.knows(ack.commandId))
    if (delivery.serviceLevel !== 'B' && !finishing) return
    if (delivery.status !== 'failed' && delivery.status !== 'written' && delivery.status !== 'notified' && delivery.status !== 'deferred') return
    if (isSupersededAck(ack)) {
      markSuperseded(delivery)
      refreshQuietly(delivery.projectPath)
      return
    }
    if ((ack.status === 'failed' || ack.status === 'needs_gltf_importer') && finishing) {
      finishSent.delete(delivery.id)
      noteNotImported(delivery, ack)
      refreshQuietly(delivery.projectPath)
      return
    }
    if (ack.status === 'failed' || ack.status === 'needs_gltf_importer') {
      finishSent.delete(delivery.id)
      const message = ack.error.length > 0 ? ack.error : 'The import failed in Unity'
      persist(
        {
          ...delivery,
          status: 'failed',
          error: appError('io', `Unity could not import the model: ${message}`, { messageZh: `Unity 导入失败：${message}`, messageJa: `Unity でインポートできませんでした：${message}`, retryable: true }),
          updatedAt: nowIso()
        },
        store.copyKeyOf(delivery.id)
      )
      refreshQuietly(delivery.projectPath)
      return
    }
    if (ack.status !== 'imported') return
    finishSent.delete(delivery.id)
    const known = { ...delivery, warnings: delivery.warnings.filter((w) => !WAITING_CODES.has(w.code)) }
    persist(await applyImported(known, ack), store.copyKeyOf(delivery.id))
    refreshQuietly(delivery.projectPath)
  }

  /** Numbered on arrival: a star is checked on disk first, so a later choice can be saved before it. */
  let targetIntent = 0
  let lastStar = 0
  let lastTargetChoice = 0
  /** Numbers changes to the project list on arrival. A removal voids earlier unsaved ones of that project. */
  let projectAct = 0
  const removedAt = new Map<string, number>()
  const voidedByRemoval = (project: string, act: number): boolean => (removedAt.get(physicalProjectKey(project)) ?? 0) > act
  const defaultClaims = new Map<string, number>()

  /** Ends ledger rows whose editor is gone: another session is connected, or the project lock is free. */
  const releaseProven = async (projectPath: string, canWait = true): Promise<void> => {
    if (ledger.openIn(projectPath).length === 0) return
    await reviewEarlierRows(projectPath)
    const physical = physicalProjectKey(projectPath)
    const liveNow = (): ConnectedEditor | null => deps.bridge.editors().find((editor) => physicalProjectKey(editor.projectPath) === physical) ?? null
    const queued = (): string[] => deps.bridge.pendingImports(projectPath).map((p) => p.commandId)
    const live = liveNow()
    if (live === null) {
      if (!(await isProjectLockFree(projectPath))) return
      if (liveNow() === null) noteUnconfirmed(ledger.releaseOtherSessions(projectPath, null, queued()))
      return
    }
    // command of an earlier build: this editor may have it, unless its process started later
    ledger.adoptEarlierVersion(projectPath, live.sessionId)
    const earlier = ledger.openIn(projectPath).filter((row) => row.commandId.startsWith('legacy:') && row.sessionId === live.sessionId)
    if (earlier.length > 0) {
      const asking = editorStartedAt(live)
      const started = canWait ? await asking : (editorStarts.get(live.sessionId) ?? null)
      if (liveNow()?.sessionId !== live.sessionId) return
      if (started !== null) ledger.release(earlier.filter((row) => started > Date.parse(row.since)))
    }
    noteUnconfirmed(ledger.releaseOtherSessions(projectPath, live.sessionId, queued()))
  }

  const reviewEarlierRows = async (projectPath: string): Promise<void> => {
    for (const row of ledger.openIn(projectPath)) {
      if (!row.commandId.startsWith('legacy:') || ledger.isChecked(row.deliveryId)) continue
      const delivery = store.get(row.deliveryId as Delivery['id'])
      if (delivery === null || delivery.manifestPath === null) {
        ledger.release([row])
        continue
      }
      const seen = await readSidecarOwner(path.join(delivery.projectPath, delivery.manifestPath))
      if (seen === 'unknown') continue
      if (seen === null || seen === delivery.id) ledger.markChecked(delivery.id, 'held')
      else ledger.release([row])
    }
  }

  /** Delivery id in the sidecar. null = no file, 'unknown' = unreadable right now. */
  const readSidecarOwner = async (file: string): Promise<string | null> => {
    try {
      return parseExistingSidecar(await fs.promises.readFile(file, 'utf8'))?.deliveryId ?? 'unknown'
    } catch (e) {
      const code = errnoCode(e)
      return code === 'ENOENT' || code === 'ENOTDIR' ? null : 'unknown'
    }
  }

  const editorStarts = new Map<string, number>()
  const editorStartQueries = new Map<string, Promise<number | null>>()
  const editorStartedAt = async (editor: ConnectedEditor): Promise<number | null> => {
    const known = editorStarts.get(editor.sessionId)
    if (known !== undefined) return known
    const running = editorStartQueries.get(editor.sessionId)
    if (running !== undefined) return running
    const query = (async () => {
      const at = (await processes.startedAt?.(editor.pid).catch(() => null)) ?? null
      if (at !== null) editorStarts.set(editor.sessionId, at)
      editorStartQueries.delete(editor.sessionId)
      return at
    })()
    editorStartQueries.set(editor.sessionId, query)
    return query
  }

  const noteUnconfirmed = (rows: readonly LedgerRow[]): void => {
    for (const row of rows) {
      const delivery = store.get(row.deliveryId as Delivery['id'])
      if (delivery === null || delivery.status !== 'written' || delivery.serviceLevel !== 'A1') continue
      finishSent.delete(delivery.id)
      if (delivery.warnings.some((w) => w.code === 'import_unconfirmed')) continue
      persist({ ...delivery, warnings: [...delivery.warnings, IMPORT_UNCONFIRMED_WARNING], updatedAt: nowIso() }, store.copyKeyOf(delivery.id))
    }
  }
  deps.bridge.on('editorDisconnected', (editor, reason) => {
    if (reason === 'quit') noteUnconfirmed(ledger.releaseSession(editor.projectPath, editor.sessionId))
  })

  const folderHeld = (projectPath: string, folder: string, own: string | null): boolean =>
    ledger.heldIn(projectPath, folder).some((row) => row.deliveryId !== own) ||
    deps.bridge.pendingImports(projectPath).some((p) => p.handed && p.deliveryId !== own && commandFolder(p.manifestPath) === folder)

  const folderHasCommand = (projectPath: string, folder: string): boolean =>
    ledger.heldIn(projectPath, folder).length > 0 || deps.bridge.pendingImports(projectPath).some((p) => commandFolder(p.manifestPath) === folder)

  /**
   * Call inside the project lock. 'busy' = Unity may have a command for this folder. Commands no editor has fetched are
   * held back and returned (see `settleQueued`).
   */
  const claimFolder = async (projectPath: string, manifestPath: string, own: string): Promise<'busy' | string[]> => {
    await releaseProven(projectPath, false)
    const folder = commandFolder(manifestPath)
    if (folderHeld(projectPath, folder, own)) return 'busy'
    const queued: string[] = []
    for (const pending of deps.bridge.pendingImports(projectPath)) {
      if (pending.deliveryId === own || commandFolder(pending.manifestPath) !== folder) continue
      if (deps.bridge.suspend(pending.commandId)) queued.push(pending.commandId)
    }
    return queued
  }

  /** `wrote`: new files in place. `undone`: folder restored. `unsure`: neither is certain. */
  const settleQueued = async (projectPath: string, queued: readonly string[], outcome: 'wrote' | 'undone' | 'unsure'): Promise<void> => {
    if (queued.length === 0) return
    const pendingNow = deps.bridge.pendingImports(projectPath)
    for (const commandId of queued) {
      const pending = pendingNow.find((p) => p.commandId === commandId)
      if (pending === undefined) continue
      const earlier = store.get(pending.deliveryId as Delivery['id'])
      if (outcome === 'wrote') {
        if (deps.bridge.withdraw(commandId) && earlier !== null && earlier.status !== 'imported') markSuperseded(earlier)
      } else if (outcome === 'undone' && earlier !== null && (await sidecarDeliveryId(earlier, projectPath)) === earlier.id) {
        deps.bridge.resume(commandId)
      } else {
        deps.bridge.withdraw(commandId, 'folder_unsure')
      }
    }
  }

  const folderBusyError = (): AppFailure =>
    failure(
      'io',
      'Unity has not finished importing the last model sent to this folder. Leave Play Mode and wait until it shows “Imported”, then send again, or choose “Send as a new copy”.',
      'Unity 尚未导入上一次发送到该文件夹的模型。请退出播放模式，待其显示「已导入」后再发送，或选择「作为新副本发送」。',
      'このフォルダーに前回送信したモデルを、Unity がまだインポートし終えていません。Play モードを終了し、「インポート済み」と表示されてからもう一度送信するか、「新しいコピーとして送信」を選んでください。',
      {
        retryable: true,
        details: { code: 'folder_busy' }
      }
    )

  const waitForFolder = async (projectPath: string, manifestPath: string, own: string, deadline: number, signal: AbortSignal): Promise<void> => {
    const folder = commandFolder(manifestPath)
    for (;;) {
      throwIfAborted(signal)
      await releaseProven(projectPath)
      if (!folderHeld(projectPath, folder, own)) return
      if (Date.now() >= deadline) throw folderBusyError()
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  deps.bridge.on('ack', (from, ack) => {
    const active = activeDeliveries.get(ack.deliveryId)
    if (active !== undefined) active(ack)
    else {
      onLateAck(ack, from)
        .then(() => {
          if (isTerminalAck(ack.status)) ledger.forgetAnswered(ack.deliveryId)
        })
        .catch((e: unknown) => log.warn('late ack could not be applied', toAppError(e)))
    }
  })

  const sidecarDeliveryId = async (delivery: Delivery, root: string = delivery.projectPath): Promise<string | null> => {
    if (delivery.manifestPath === null) return null
    try {
      const sidecar = parseExistingSidecar(await fs.promises.readFile(path.join(root, delivery.manifestPath), 'utf8'))
      return sidecar === null ? null : sidecar.deliveryId
    } catch {
      return null
    }
  }

  /** One pass at a time per project, `again` runs another one afterwards (a domain reload registers twice). */
  const finishRuns = new Map<string, { again: boolean }>()
  const scheduleFinish = (projectPath: string): void => {
    const key = projectKey(projectPath)
    const running = finishRuns.get(key)
    if (running !== undefined) {
      running.again = true
      return
    }
    const run = { again: true }
    finishRuns.set(key, run)
    void (async () => {
      try {
        while (run.again) {
          run.again = false
          const editor = deps.bridge.findEditorForProject(projectPath)
          if (editor === null) break
          await finishWritten(editor)
        }
      } catch (e) {
        log.warn('written deliveries could not be finished', toAppError(e))
      } finally {
        finishRuns.delete(key)
      }
    })()
  }

  /**
   * The plugin imports deliveries written while Unity was closed (level A1) when the project opens, without scene
   * actions or receipt. On connect the import command goes out for recent ones, the newest per folder.
   */
  const finishWritten = async (editor: ConnectedEditor): Promise<void> => {
    await releaseProven(editor.projectPath)
    if (editor.needsUpgrade) return
    // after an upgrade the old plugin runs until Unity has compiled the new one, which registers again
    if (compareVersions(editor.pluginVersion, FINISH_WRITTEN_MIN_PLUGIN) < 0) return
    // plugins 0.1.29–0.1.31 can delete skirt and face copies while importing
    const files = await inspectProjectFiles(editor.projectPath)
    const disk = files?.plugin ?? { installed: false, version: null }
    if ((['cloth', 'cloth_copy', 'face'] as const).some((hazard) => oldCleanupRisk(editor.pluginVersion, disk, hazard) !== null)) return
    const since = deps.clock.now() - FINISH_WRITTEN_WITHIN_MS
    // Matched by folder identity: a junction may point elsewhere now. Older records have only a path.
    const deliveries = store
      .since(editor.projectPath, new Date(since).toISOString())
      .filter((d) => store.physicalKeyOf(d.id) !== null || physicalProjectKey(d.projectPath) === projectKey(d.projectPath))
    const byFolder = new Map<string, Delivery[]>()
    for (const delivery of deliveries) {
      if (delivery.manifestPath === null) continue
      const folder = delivery.manifestPath.toLowerCase()
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), delivery])
    }
    const due: Delivery[] = []
    for (const records of byFolder.values()) {
      const first = records[0]
      if (first === undefined || first.targetDir === null) continue
      const parent = path.dirname(path.join(editor.projectPath, ...first.targetDir.split('/')))
      const blocked = await withProjectLock(editor.projectPath, () => recoverInterruptedWrites(editor.projectPath, parent)).catch(() => null)
      if (blocked === null || blocked.has(undoKeyOf(first.targetDir))) {
        log.warn('could not undo an unfinished write in a delivery folder', { folder: first.targetDir })
        continue
      }
      const onDisk = await sidecarDeliveryId(first, editor.projectPath)
      if (onDisk === null) continue
      for (const delivery of records) {
        if (delivery.id === onDisk) {
          if (delivery.status === 'written' && delivery.serviceLevel === 'A1' && !delivery.warnings.some((w) => w.code === 'import_unconfirmed')) due.push(delivery)
        } else if (delivery.status === 'written' && !delivery.warnings.some((w) => w.code === 'superseded')) {
          markSuperseded(delivery)
        }
      }
    }
    due.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    let first = true
    for (const delivery of due) {
      const onDisk = await sidecarDeliveryId(delivery, editor.projectPath)
      if (onDisk !== delivery.id) {
        if (onDisk !== null) markSuperseded(store.get(delivery.id) ?? delivery)
        continue
      }
      const current0 = store.get(delivery.id)
      if (current0 === null || current0.status !== 'written' || activeDeliveries.has(delivery.id)) continue
      if (current0.warnings.some((w) => w.code === 'import_unconfirmed')) continue
      if (folderHasCommand(editor.projectPath, commandFolder(delivery.manifestPath ?? ''))) continue
      const newest = first
      first = false
      finishSent.add(delivery.id)
      activeDeliveries.set(delivery.id, () => undefined)
      try {
        const options = delivery.options
        const ack = await deps.bridge.sendCommand(
          editor.editorId,
          {
            type: 'import',
            deliveryId: delivery.id,
            manifestPath: delivery.manifestPath ?? '',
            placeInScene: options.placeInScene,
            select: newest && options.select,
            ping: newest && options.ping,
            frame: newest && options.frame
          }
        )
        const current = store.get(delivery.id)
        if (current === null || current.status !== 'written') continue
        if (isSupersededAck(ack)) markSuperseded(current)
        else if (ack.status === 'imported' || ack.status === 'ok') {
          finishSent.delete(current.id)
          const finished = { ...current, warnings: current.warnings.filter((w) => !WAITING_CODES.has(w.code)) }
          persist(await applyImported(finished, ack, editor.projectPath), store.copyKeyOf(current.id))
        } else {
          finishSent.delete(current.id)
          log.info('a delivery written while Unity was closed was not confirmed', { deliveryId: delivery.id, status: ack.status, error: ack.error })
          if (ack.status === 'needs_gltf_importer' || ack.status === 'failed') noteNotImported(current, ack)
        }
      } catch (e) {
        log.info('a delivery written while Unity was closed could not be finished', { deliveryId: delivery.id, error: toAppError(e).message })
      } finally {
        activeDeliveries.delete(delivery.id)
        ledger.forgetAnswered(delivery.id)
      }
    }
    if (due.length > 0) refreshQuietly(editor.projectPath)
  }

  deps.bridge.on('editorConnected', (editor) => {
    refreshQuietly(editor.projectPath)
    scheduleFinish(editor.projectPath)
  })
  deps.bridge.on('editorDisconnected', (editor) => {
    refreshQuietly(editor.projectPath)
    // Unity releases its lock file a moment after disconnecting. After a domain reload it is connected again by then.
    for (const delay of [3_000, 10_000]) setTimeout(() => {
      if (deps.bridge.findEditorForProject(editor.projectPath) === null) refreshQuietly(editor.projectPath)
    }, delay).unref()
  })
  deps.bridge.on('editorState', (editor) => refreshQuietly(editor.projectPath))

  // Records of builds without the ledger: the editor may still have the command, so the folder stays held until
  // `releaseProven` ends the row or another delivery's files are in it.
  {
    const firstStart = new Date(deps.clock.now()).toISOString()
    for (const waiting of store.possiblyHeldByEarlierBuild()) {
      if (waiting.manifestPath === null) {
        ledger.markChecked(waiting.id, 'no_folder')
        continue
      }
      let owner: string | null
      try {
        owner = parseExistingSidecar(fs.readFileSync(path.join(waiting.projectPath, waiting.manifestPath), 'utf8'))?.deliveryId ?? 'unknown'
      } catch (e) {
        const code = errnoCode(e)
        owner = code === 'ENOENT' || code === 'ENOTDIR' ? null : 'unknown'
      }
      if (owner !== null && owner !== waiting.id && owner !== 'unknown') {
        ledger.markChecked(waiting.id, 'replaced')
        continue
      }
      const stillQueued = waiting.status === 'notified' || waiting.status === 'deferred' || waiting.warnings.some((w) => w.code === 'wait_stopped')
      deps.db.transaction(() => {
        ledger.heldByEarlierVersion(waiting.id, waiting.projectPath, waiting.manifestPath as string, stillQueued ? firstStart : waiting.updatedAt)
        if (owner !== 'unknown') ledger.markChecked(waiting.id, 'held')
      })
    }
  }

  for (const stale of store.unfinished()) {
    const filesInPlace = stale.status === 'notified' || stale.status === 'deferred'
    store.save(
      filesInPlace
        ? {
            ...stale,
            status: 'written',
            warnings: [
              ...stale.warnings,
              { code: 'app_exited', zh: '模匠在 Unity 确认导入前退出，请在 Unity 中查看导入结果。', en: 'Modelwright was closed before Unity confirmed the import. Check the result in Unity.', ja: 'Unity がインポートを確認する前に Modelwright が終了しました。インポート結果は Unity で確認してください。' }
            ],
            updatedAt: nowIso()
          }
        : {
            ...stale,
            status: 'failed',
            error: appError('internal', 'Modelwright was closed before the send finished', { messageZh: '模匠在发送完成前退出', messageJa: '送信が完了する前に Modelwright が終了しました', retryable: true }),
            updatedAt: nowIso()
          },
      store.copyKeyOf(stale.id)
    )
  }
  // answers received right before the app stopped, already cleared in the plugin
  for (const { commandId, ack } of ledger.answers()) {
    onLateAck(ack)
      .then(() => ledger.forget(commandId))
      .catch((e: unknown) => log.warn('stored answer could not be applied', toAppError(e)))
  }

  // deliveries: planning

  interface Prepared {
    project: UnityProject
    ctx: VersionContext
    facts: FormatFacts
    level: ServiceLevel
    editor: ConnectedEditor | null
    importRoot: string
    slug: string
    warnings: DeliveryWarning[]
  }

  const prepare = async (versionId: DeliverInput['versionId'], projectPath: string, tense: Tense): Promise<Prepared> => {
    const ctx = await resolveVersion(deps.library, versionId)
    const project = await requireProject(projectPath)
    const facts = await formatFacts(ctx, deps.library, deps.providers, deps.settings.get().model3d.defaultProvider)
    const warnings: DeliveryWarning[] = []

    const live = deps.bridge.findEditorForProject(project.path)
    const editor = live !== null && !live.needsUpgrade ? live : null
    const level: ServiceLevel = editor !== null ? 'B' : project.plugin.installed ? 'A1' : 'A0'
    if (live !== null && live.needsUpgrade) {
      const upgraded = project.problems.some((problem) => problem.code === 'plugin_pending_reload')
      const why: LocalizedText = upgraded
        ? { zh: 'Unity 仍在运行旧版插件', en: 'Unity still runs the old plugin', ja: 'Unity はまだ古いプラグインで動作しています' }
        : { zh: '项目中的插件版本过旧', en: 'The plugin in this project is too old', ja: 'プロジェクトのプラグインが古いバージョンです' }
      if (upgraded) {
        warnings.push(
          tense === 'plan'
            ? {
                code: 'plugin_pending_reload',
                zh: `${why.zh}。文件将先写入项目，Unity 加载新版插件后继续导入。`,
                en: `${why.en}. The files will be written first, and the import continues once Unity runs the new plugin.`,
                ja: `${why.ja}。ファイルを先にプロジェクトへ書き込み、Unity が新しいプラグインを読み込んだ後にインポートを続けます。`
              }
            : {
                code: 'plugin_pending_reload',
                zh: `${why.zh}。文件已写入项目，Unity 加载新版插件后继续导入。`,
                en: `${why.en}. The files were written, and the import continues once Unity runs the new plugin.`,
                ja: `${why.ja}。ファイルはプロジェクトに書き込み済みで、Unity が新しいプラグインを読み込んだ後にインポートを続けます。`
              }
        )
      } else warnings.push(
        tense === 'plan'
          ? {
              code: 'plugin_too_old',
              zh: `${why.zh}。文件将写入项目，在 Unity 下次刷新时导入，不放入场景。`,
              en: `${why.en}. The files will be written and imported the next time Unity refreshes, without being placed in the scene.`,
              ja: `${why.ja}。ファイルをプロジェクトに書き込み、Unity の次回の再読み込み時にインポートします。シーンには配置しません。`
            }
          : {
              code: 'plugin_too_old',
              zh: `${why.zh}。文件已写入项目，将在 Unity 下次刷新时导入，未放入场景。`,
              en: `${why.en}. The files were written and are imported the next time Unity refreshes, without being placed in the scene.`,
              ja: `${why.ja}。ファイルはプロジェクトに書き込み済みで、Unity の次回の再読み込み時にインポートされます。シーンには配置していません。`
            }
      )
    }
    if (!project.supported) {
      warnings.push({
        code: 'editor_unsupported',
        zh: '该项目的编辑器版本低于 2022.3，插件无法使用，仅写入文件。',
        en: 'This project’s editor is older than 2022.3, so the plugin cannot be used. Only the files are written.',
        ja: 'このプロジェクトのエディターは 2022.3 より古いため、プラグインを使えません。ファイルの書き込みのみ行います。'
      })
    }
    if (level === 'A0' && project.supported) {
      warnings.push({
        code: 'no_plugin',
        zh: '项目未安装模匠插件，仅进行基础导入（无材质配置、无预制体）。',
        en: 'The Modelwright plugin is not installed in the project, so only a basic import is done (no material setup, no prefab).',
        ja: 'プロジェクトに Modelwright プラグインがインストールされていないため、基本的なインポートのみ行います（マテリアルの設定とプレハブはありません）。'
      })
    }

    const candidates = [project.prefs.importRoot, live?.importRoot ?? null, DEFAULT_IMPORT_ROOT]
    let importRoot = DEFAULT_IMPORT_ROOT
    for (const candidate of candidates) {
      if (candidate === null || candidate.length === 0) continue
      const normalized = normalizeAssetsRelative(candidate)
      if (normalized !== null) {
        importRoot = normalized
        break
      }
      warnings.push({
        code: 'import_root_invalid',
        zh: `导入目录「${candidate}」无效，已跳过。`,
        en: `The import folder "${candidate}" is not valid, so it was skipped.`,
        ja: `インポート先フォルダー「${candidate}」は無効なため、スキップしました。`
      })
    }

    const slug = /^[A-Za-z][A-Za-z0-9]{0,47}$/.test(ctx.asset.slug) ? ctx.asset.slug : toSlug(ctx.asset.name)
    return { project, ctx, facts, level, editor, importRoot, slug, warnings }
  }

  const folderName = (naming: NamingConvention, p: Prepared): string => {
    const category = (p.ctx.preset?.naming.categoryFolder ?? toSlug(p.ctx.asset.category, 'Props'))
      .split('/')
      .map((s) => asciiSegment(s, 'Assets'))
      .join('/')
    const pattern = naming.folderPattern.trim().length > 0 ? naming.folderPattern : '{Slug}_{id6}'
    const folderSlug = p.ctx.asset.folderId === null ? '' : (deps.library.getFolder(p.ctx.asset.folderId)?.slug ?? '')
    const name = pattern
      .replace(/\{Slug\}/g, p.slug)
      .replace(/\{id6\}/g, shortId(p.ctx.asset.id))
      .replace(/\{Category\}/g, category)
      .replace(/\{Folder\}/g, folderSlug)
      .split('/')
      .filter((s, _index, all) => s.length > 0 || all.length === 1)
      .map((s) => asciiSegment(s, p.slug))
      .join('/')
    return name
  }

  const modelFileName = (naming: NamingConvention, p: Prepared, format: SidecarModelFormat): string => {
    const prefix = asciiSegment(p.ctx.version.kind === 'static' ? naming.staticMeshPrefix : naming.skeletalMeshPrefix, '')
    return `${prefix}${p.slug}.${format}`
  }

  /**
   * 1. The folder this delivery wrote before (resumed after the format question).
   * 2. An abandoned copy: no prefab, record at `needs_choice`, `failed` or `cancelled`.
   * 3. Unless a new copy is asked for: the copy of `resendOf`, else the latest one with the same model file name.
   * 4. A new copy under the first free copy key.
   * The revision is the sidecar's + 1, the plugin skips an `<assetId>:<revision>` it has built.
   */
  const chooseTarget = async (
    p: Prepared,
    modelFile: string,
    asNewCopy: boolean,
    deliveryId: string | null,
    resendOf: DeliveryId | null,
    proof: LegacyProof | null
  ): Promise<Target> => {
    const naming = deps.settings.get().naming
    const folder = folderName(naming, p)
    const base = `${p.importRoot}/${folder}`
    await releaseProven(p.project.path, false)
    let found = await findExistingDeliveries(p.project.path, p.ctx.asset.id, p.importRoot, Math.max(3, folder.split('/').length + 1))
    // not in the recorded folder: it was moved inside Unity, so search all of Assets/ once
    const record = resendOf !== null && !asNewCopy ? store.get(resendOf) : null
    const bindsCopy = record !== null && record.assetId === p.ctx.asset.id && record.targetDir !== null && wroteFiles(record)
    const recordLost = resendOf !== null && !asNewCopy && (record === null || record.assetId !== p.ctx.asset.id)
    const lastKnown = store.targetDirs(p.project.path, p.ctx.asset.id)[0]
    const expected = [...(lastKnown === undefined ? [] : [lastKnown]), ...(bindsCopy && record.targetDir !== null ? [record.targetDir] : [])]
    if (expected.some((dir) => !found.some((f) => f.dir.toLowerCase() === dir.toLowerCase()))) {
      found = await findExistingDeliveries(p.project.path, p.ctx.asset.id, 'Assets', FULL_SCAN_DEPTH)
    }
    const copies = found.filter((f) => f.copyKey !== null).sort((a, b) => b.mtimeMs - a.mtimeMs)
    const update = (copy: ExistingDelivery): Target => ({
      targetDir: copy.dir,
      copyKey: copy.copyKey ?? '',
      revision: Math.max(1, Math.round(copy.sidecar.revision) + 1),
      existing: copy,
      blocked: null,
      occupied: [],
      resendMissing: false,
      otherName: null,
      sentBefore: true
    })

    const sameModel = (c: ExistingDelivery): boolean => c.sidecar.model.file.toLowerCase() === modelFile.toLowerCase()
    const own = (c: ExistingDelivery): boolean => deliveryId !== null && c.sidecar.deliveryId === deliveryId && (!c.hasPrefab || sameModel(c))
    const abandoned = (c: ExistingDelivery): boolean => {
      if (c.hasPrefab || !isId('dlv', c.sidecar.deliveryId)) return false
      if (folderHasCommand(p.project.path, c.dir.toLowerCase())) return false
      const record = store.get(c.sidecar.deliveryId)
      return (
        record !== null &&
        (record.status === 'needs_choice' || record.status === 'failed' || record.status === 'cancelled') &&
        record.assetId === p.ctx.asset.id &&
        isIn(record, p.project.path)
      )
    }

    const fits = new Map<ExistingDelivery, boolean>()
    for (const c of copies) fits.set(c, await modelStillOurs(p.project.path, c, modelFile, proof))
    const fit = (c: ExistingDelivery): boolean => fits.get(c) === true

    let wanted: ExistingDelivery | undefined
    let otherName: ExistingDelivery | undefined
    let resendMissing = false
    if (bindsCopy) {
      const key = store.copyKeyOf(record.id)
      const recordDir = (record.targetDir ?? '').toLowerCase()
      const bound = copies.find((c) => c.dir.toLowerCase() === recordDir && c.copyKey === key) ?? copies.find((c) => c.copyKey === key)
      const mine = copies.find(own)
      if (mine !== undefined) wanted = mine
      else if (bound === undefined) resendMissing = true
      else if (sameModel(bound) || abandoned(bound)) wanted = bound
      else otherName = bound
    } else if (recordLost) {
      wanted = copies.find(own)
      if (wanted === undefined) resendMissing = true
    } else {
      wanted = copies.find(own) ?? (asNewCopy ? copies.find(abandoned) : copies.find((c) => sameModel(c) || abandoned(c)))
      if (wanted === undefined && !asNewCopy) otherName = copies[0]
    }
    if (wanted !== undefined && fit(wanted)) return update(wanted)
    const blocked = wanted !== undefined ? { dir: wanted.dir, file: modelFile, unconfirmed: proof !== null && !recordsDigest(wanted, modelFile) } : null

    const used = new Set(copies.map((c) => c.copyKey ?? ''))
    const occupied: string[] = []
    for (let i = 1; i <= MAX_COPIES; i++) {
      const copyKey = copyKeyAt(i)
      if (used.has(copyKey)) continue
      const targetDir = copyKey.length > 0 ? `${base}_${copyKey}` : base
      const abs = path.join(p.project.path, targetDir)
      if (!(await isFreeFolder(abs))) {
        if (!(await holdsSidecar(abs))) occupied.push(targetDir)
        continue
      }
      return { targetDir, copyKey, revision: 1, existing: null, blocked, occupied, resendMissing, otherName: otherName?.dir ?? null, sentBefore: copies.length > 0 || resendMissing }
    }
    throw failure('validation', `This asset already has ${MAX_COPIES} copies in the project. Remove some of them first`, `该资产在项目中的副本过多（${MAX_COPIES} 个），请先清理`, `プロジェクト内にこのアセットのコピーが多すぎます（${MAX_COPIES} 個）。先に整理してください`)
  }

  /** Missing, or holding only hidden entries. */
  const isFreeFolder = async (absDir: string): Promise<boolean> => {
    try {
      return (await fs.promises.readdir(absDir)).every((name) => name.startsWith('.') || name.endsWith('~'))
    } catch (e) {
      return errnoCode(e) === 'ENOENT'
    }
  }

  const deliveredNames = (existing: ExistingDelivery): string[] => {
    const s = existing.sidecar
    const out: string[] = []
    const seen = new Set<string>()
    for (const name of [s.model.file, ...s.textures.map((t) => t.file), ...s.animations.map((a) => a.file), ...s.files.map((f) => f.name)]) {
      const key = name.toLowerCase()
      // the sidecar is a user-editable file
      if (!isSafeFileName(name) || /\.(meta|prefab)$/i.test(name) || key.endsWith(SIDECAR_SUFFIX) || seen.has(key)) continue
      seen.add(key)
      out.push(name)
    }
    return out
  }

  const recordsDigest = (existing: ExistingDelivery, name: string): boolean => existing.sidecar.files.some((f) => f.name.toLowerCase() === name.toLowerCase())

  /**
   * Files this delivery may replace. Older sidecars have no digests: `proven` supplies them, null (dry run) estimates
   * from size and time. Explorer and Copy-Item keep a file's times when overwriting.
   */
  const ownedOf = (existing: ExistingDelivery, proven: ReadonlyMap<string, string> | null = null): OwnedFile[] => {
    const s = existing.sidecar
    const digests = new Map(s.files.map((f) => [f.name.toLowerCase(), f.sha256]))
    const record = proven === null && isId('dlv', s.deliveryId) ? store.get(s.deliveryId) : null
    const sizes = new Map((record?.files ?? []).filter((f) => f.bytes > 0).map((f) => [f.name.toLowerCase(), f.bytes]))
    const notAfterMs = existing.mtimeMs
    const out: OwnedFile[] = []
    for (const name of deliveredNames(existing)) {
      const key = name.toLowerCase()
      const sha256 = digests.get(key) ?? null
      if (sha256 !== null) out.push({ name, sha256, bytes: null, notAfterMs: null })
      else if (proven === null) out.push({ name, sha256: null, bytes: sizes.get(key) ?? null, notAfterMs })
      else {
        const shown = proven.get(key)
        if (shown !== undefined) out.push({ name, sha256: shown, bytes: null, notAfterMs: null })
      }
    }
    if (isSafeFileName(existing.sidecarFile)) out.push({ name: existing.sidecarFile, sha256: null, bytes: null, notAfterMs })
    return out
  }

  type LegacyProof = (existing: ExistingDelivery) => Promise<ReadonlyMap<string, string>>

  /**
   * Lower-case name → digest of files whose bytes match what this send writes, or what the earlier delivery's version
   * packs to today.
   */
  const legacyProof = (
    projectDir: string,
    current: ReadonlyMap<string, string>,
    earlier: (existing: ExistingDelivery) => Promise<ReadonlyMap<string, string> | null>,
    signal: AbortSignal
  ): LegacyProof => {
    const digests = new Map<string, Promise<string | null>>()
    const digestOf = (file: string): Promise<string | null> => {
      let d = digests.get(file)
      if (d === undefined) {
        d = sha256File(file).catch(() => null)
        digests.set(file, d)
      }
      return d
    }
    const prove = async (existing: ExistingDelivery): Promise<ReadonlyMap<string, string>> => {
      const out = new Map<string, string>()
      const pending: Array<{ key: string; onDisk: string }> = []
      for (const name of deliveredNames(existing)) {
        if (recordsDigest(existing, name)) continue
        const key = name.toLowerCase()
        const abs = path.join(projectDir, existing.dir, name)
        const stat = await fs.promises.lstat(abs).catch(() => null)
        if (stat === null || !stat.isFile()) continue
        const onDisk = await digestOf(abs)
        if (onDisk === null) continue
        const source = current.get(key)
        if (source !== undefined && (await digestOf(source)) === onDisk) out.set(key, onDisk)
        else pending.push({ key, onDisk })
      }
      if (pending.length > 0) {
        const before = await earlier(existing).catch((e: unknown) => {
          if (signal.aborted) throw e
          log.warn('could not repack an earlier delivery for comparison', { dir: existing.dir, error: toAppError(e) })
          return null
        })
        for (const { key, onDisk } of pending) {
          const source = before?.get(key)
          if (source !== undefined && (await digestOf(source)) === onDisk) out.set(key, onDisk)
        }
      }
      return out
    }
    const memo = new Map<string, Promise<ReadonlyMap<string, string>>>()
    return (existing) => {
      const key = existing.dir.toLowerCase()
      let shown = memo.get(key)
      if (shown === undefined) {
        shown = prove(existing)
        memo.set(key, shown)
      }
      return shown
    }
  }

  const modelStillOurs = async (projectDir: string, c: ExistingDelivery, modelFile: string, proof: LegacyProof | null): Promise<boolean> => {
    const owned = ownedOf(c, proof === null ? null : await proof(c))
    return fileIsOurs(path.join(projectDir, c.dir, modelFile), owned.find((o) => o.name.toLowerCase() === modelFile.toLowerCase()), true)
  }

  const fileIsOurs = async (abs: string, owned: OwnedFile | undefined, absent: boolean): Promise<boolean> => {
    try {
      await fs.promises.lstat(abs)
      return await stillHolds(abs, owned)
    } catch (e) {
      return errnoCode(e) === 'ENOENT' ? absent : false
    }
  }

  const holdsSidecar = async (absDir: string): Promise<boolean> => {
    try {
      return (await fs.promises.readdir(absDir)).some((name) => name.endsWith(SIDECAR_SUFFIX))
    } catch {
      return false
    }
  }

  /** The record whose files a later send has just replaced. */
  const retireReplaced = (supersededId: string, assetId: string, projectPath: string): void => {
    if (!isId('dlv', supersededId)) return
    const old = store.get(supersededId)
    if (old === null || old.assetId !== assetId || !isIn(old, projectPath)) return
    if (old.status === 'written') markSuperseded(old)
    if (old.status !== 'needs_choice') return
    persist(
      {
        ...old,
        status: 'cancelled',
        decision: null,
        warnings: [...old.warnings, SUPERSEDED_WARNING],
        updatedAt: nowIso()
      },
      store.copyKeyOf(old.id)
    )
  }

  /** The "cloud FBX" answer arrives as a new delivery: closes the question the job's earlier one left open. */
  const retireAnsweredQuestions = (current: Delivery): void => {
    if (current.jobId === null) return
    for (const old of store.waitingOfJob(current.jobId)) {
      if (old.id === current.id || old.assetId !== current.assetId || !isIn(old, current.projectPath)) continue
      persist(
        {
          ...old,
          status: 'cancelled',
          decision: null,
          warnings: [
            ...old.warnings,
            { code: 'superseded', zh: '已选择格式并重新发送。', en: 'A format was chosen and the model was sent again.', ja: '形式を選択して送信し直しました。' }
          ],
          updatedAt: nowIso()
        },
        store.copyKeyOf(old.id)
      )
    }
  }

  const fallbackQuestion = (facts: FormatFacts, reason: LocalizedText, withInstall: boolean): FormatDecision | null => {
    const question = noImporterQuestion(facts, reason, withInstall)
    return question.options.length > 0 ? question : null
  }

  // deliveries: building the folder

  interface Built {
    plan: DeliveryWritePlan
    warnings: DeliveryWarning[]
    supersedes: string | null
    unconfirmed: ReadonlySet<string>
  }

  interface PackBase {
    slug: string
    textureSuffixes: NamingConvention['textureSuffixes']
    texturePrefix: string
    textureMaxSize: number | null
    nativeDoubleSided: boolean
    keepTextures: boolean
  }

  /** `pack` null: an FBX / OBJ file without a GLB counterpart for textures and materials. */
  const packVersion = async (
    ctx: VersionContext,
    format: SidecarModelFormat,
    dir: string,
    base: PackBase,
    keepLods: boolean,
    signal: AbortSignal
  ): Promise<{ pack: UnityPackResult | null; modelSource: string }> => {
    if ((format === 'glb' || format === 'obj') && ctx.glb !== null) {
      const pack = await deps.mesh.packForUnity({ ...base, outputDir: dir, inputPath: ctx.glb, format, keepLods: keepLods && format === 'glb' }, { signal })
      if (pack.modelFile === null) throw failure('internal', 'The model could not be packed: no model file was created', '模型打包失败：未生成模型文件', 'モデルをパッケージ化できませんでした。モデルファイルが作成されていません')
      return { pack, modelSource: path.join(dir, pack.modelFile) }
    }
    const file = format === 'fbx' ? ctx.fbx : format === 'obj' ? ctx.obj : null
    if (file === null) {
      throw failure('validation', `This asset version has no ${format.toUpperCase()} file`, `该资产版本没有 ${format.toUpperCase()} 文件`, `このアセットのバージョンには ${format.toUpperCase()} ファイルがありません`)
    }
    const pack = ctx.materialSourceGlb === null ? null : await deps.mesh.packForUnity({ ...base, outputDir: dir, inputPath: ctx.materialSourceGlb, format: 'none', keepLods: false }, { signal })
    return { pack, modelSource: file }
  }

  /** `<slug>@<clip>.fbx` beside the model, names made unique. */
  const clipFilesOf = (ctx: VersionContext, slug: string): Array<{ file: string; source: string; name: string; loop: boolean }> => {
    const usedNames = new Set<string>()
    return ctx.animations.map((clip, index) => {
      const fallback = `Clip${index + 1}`
      // an ASCII name keeps the file of earlier versions, any other is named by its reading
      const ascii = asciiSegment(toSlug(clip.name, fallback), fallback)
      const name = uniqueSlug(ascii === fallback ? suggestSlug({ name: clip.name }, fallback) : ascii, (wanted) => usedNames.has(wanted.toLowerCase()))
      usedNames.add(name.toLowerCase())
      return { file: `${slug}@${name}.fbx`, source: clip.path, name: clip.name.length > 0 ? clip.name : name, loop: clipLoopsInUnity(clip.name) }
    })
  }

  const outputsOf = (p: Prepared, ctx: VersionContext, format: SidecarModelFormat, packed: { pack: UnityPackResult | null; modelSource: string }, dir: string): Map<string, string> => {
    const out = new Map<string, string>()
    out.set(modelFileName(deps.settings.get().naming, { ...p, ctx }, format).toLowerCase(), packed.modelSource)
    for (const t of packed.pack?.textures ?? []) out.set(t.file.toLowerCase(), path.join(dir, t.file))
    if (format === 'fbx') for (const clip of clipFilesOf(ctx, p.slug)) out.set(clip.file.toLowerCase(), clip.source)
    return out
  }

  const packDirOf = (deliveryId: string): string => path.join(deps.paths.temp, 'unity-delivery', deliveryId)

  const build = async (
    input: DeliverInput,
    p: Prepared,
    format: SidecarModelFormat,
    onProgress: (progress: DeliveryProgress) => void,
    signal: AbortSignal
  ): Promise<Built> => {
    const { ctx } = p
    const settings = deps.settings.get()
    const naming = settings.naming
    const options = input.options
    const warnings: DeliveryWarning[] = []
    const canonicalModel = modelFileName(naming, p, format)

    const packDir = packDirOf(input.deliveryId)
    await removeTree(packDir)
    await fs.promises.mkdir(packDir, { recursive: true })

    // model and textures first, `legacyProof` compares their bytes
    const presetCap = ctx.preset?.unity.textureMaxSize ?? null
    // Lit is double-sided in URP and HDRP only, elsewhere a double-sided GLB material stays a glTF material
    const pipeline = p.editor?.renderPipeline ?? p.project.renderPipeline
    const packBase: PackBase = {
      slug: p.slug,
      textureSuffixes: naming.textureSuffixes,
      texturePrefix: naming.texturePrefix,
      textureMaxSize: options.textureMaxSize ?? presetCap,
      nativeDoubleSided: pipeline === 'urp' || pipeline === 'hdrp',
      keepTextures: p.level === 'A0'
    }
    // the plugin builds the LODGroup (level A1 and up)
    const keepLods = p.level !== 'A0' && options.lodGroup
    onProgress({ stage: 'packing', fraction: 0.15 })
    const packed = await packVersion(ctx, format, packDir, packBase, keepLods, signal)
    const { pack, modelSource } = packed
    if (pack === null) {
      warnings.push({
        code: 'no_material_source',
        zh: '该资产没有对应的 GLB，将使用模型文件自带的材质。',
        en: 'This asset has no matching GLB, so the materials in the model file are used.',
        ja: 'このアセットに対応する GLB がないため、モデルファイルのマテリアルを使います。'
      })
    }
    throwIfAborted(signal)

    // where it goes
    let earlierPacks = 0
    const earlierOutputs = async (existing: ExistingDelivery): Promise<ReadonlyMap<string, string> | null> => {
      const record = isId('dlv', existing.sidecar.deliveryId) ? store.get(existing.sidecar.deliveryId) : null
      if (record === null || record.assetId !== ctx.asset.id) return null
      const ext = path.extname(existing.sidecar.model.file).slice(1).toLowerCase()
      const earlierFormat: SidecarModelFormat | null = ext === 'glb' || ext === 'fbx' || ext === 'obj' ? ext : null
      if (earlierFormat === null || (record.versionId === ctx.version.id && earlierFormat === format && !packBase.keepTextures)) return null
      const earlierCtx = await resolveVersion(deps.library, record.versionId)
      const dir = path.join(packDir, `earlier-${++earlierPacks}`)
      await fs.promises.mkdir(dir, { recursive: true })
      // a sidecar without digests belongs to a GLB without its textures
      const earlierPacked = await packVersion(earlierCtx, earlierFormat, dir, { ...packBase, keepTextures: false }, keepLods, signal)
      return outputsOf(p, earlierCtx, earlierFormat, earlierPacked, dir)
    }
    const proof = legacyProof(p.project.path, outputsOf(p, ctx, format, packed, packDir), earlierOutputs, signal)
    const target = await chooseTarget(p, canonicalModel, options.asNewCopy, input.deliveryId, input.resendOf ?? null, proof)
    warnings.unshift(...targetNotes(target, 'record'))
    throwIfAborted(signal)
    onProgress({ stage: 'packing', fraction: 0.45 })

    // materials: unique names, also used as file names
    const usedMaterialNames = new Set<string>()
    const packMaterials = pack?.materials ?? []
    const materials: ManifestMaterial[] = packMaterials.map((m, index) => {
      let name = packMaterials.length === 1 ? `${p.slug}_Mat` : `${p.slug}_${asciiSegment(m.sourceName, `Mat${index + 1}`)}`
      while (usedMaterialNames.has(name.toLowerCase())) name = `${name}_${index + 1}`
      usedMaterialNames.add(name.toLowerCase())
      return {
        name,
        sourceName: m.sourceName,
        baseColor: m.baseColor ?? '',
        normal: m.normal ?? '',
        mask: m.mask ?? '',
        // a zero factor means no emission
        emission: isZeroSize(m.emissiveFactor) ? '' : (m.emission ?? ''),
        baseColorFactor: m.baseColorFactor,
        metallicFactor: m.metallicFactor,
        roughnessFactor: m.roughnessFactor,
        emissiveFactor: m.emissiveFactor,
        normalScale: m.normalScale,
        occlusionStrength: m.occlusionStrength,
        maskHasOcclusion: m.maskHasOcclusion,
        alphaMode: m.alphaMode,
        alphaCutoff: m.alphaCutoff,
        doubleSided: m.doubleSided,
        keepImported: m.keepImported === true
      }
    })
    for (const m of packMaterials) {
      const lost = (m.limits ?? []).filter((limit) => limit !== 'doubleSided')
      if (m.keepImported === true || lost.length === 0) continue
      warnings.push(materialLimitWarning(m.sourceName, lost, format))
    }
    const referenced = new Set(materials.flatMap((m) => [m.baseColor, m.normal, m.mask, m.emission]).filter((f) => f.length > 0))

    // files
    const files: DeliveryFileSpec[] = [{ name: canonicalModel, source: modelSource, role: 'model', hasAlpha: false }]
    // before the model, which Unity imports together with them
    if (pack === null) files.unshift(...ctx.sides.map((side): DeliveryFileSpec => ({ name: path.basename(side), source: side, role: 'side', hasAlpha: false })))
    const textureMaxSize =
      options.textureMaxSize ?? presetCap ?? (p.editor !== null && p.editor.maxTextureSize > 0 ? p.editor.maxTextureSize : TEXTURE_FALLBACK_SIZE)
    const textures: ManifestTexture[] = []
    for (const t of pack?.textures ?? []) {
      if (!referenced.has(t.file)) continue
      files.push({ name: t.file, source: path.join(packDir, t.file), role: t.role, hasAlpha: t.hasAlpha })
      textures.push({
        file: t.file,
        guid: unityGuid(ctx.asset.id, `${t.role}:${t.file}`, target.copyKey),
        role: t.role,
        sRGB: t.role === 'baseColor' || t.role === 'emission',
        hasAlpha: t.hasAlpha,
        flipGreen: false,
        maxSize: textureMaxSize
      })
    }
    const animations: ModelwrightManifest['animations'] = []
    if (format === 'fbx') {
      for (const clip of clipFilesOf(ctx, p.slug)) {
        files.push({ name: clip.file, source: clip.source, role: 'animation', hasAlpha: false })
        animations.push({ file: clip.file, guid: unityGuid(ctx.asset.id, `animation:${clip.file}`, target.copyKey), name: clip.name, loop: clip.loop })
      }
    }
    const sidecarFile = `${p.slug}${SIDECAR_SUFFIX}`
    files.push({ name: sidecarFile, source: null, role: 'sidecar', hasAlpha: false })

    // changed or added files stay, the new file takes the first free alternative name
    const existing = target.existing
    const owned = existing === null ? [] : ownedOf(existing, await proof(existing))
    const unconfirmed = new Set(existing === null ? [] : deliveredNames(existing).filter((name) => !recordsDigest(existing, name)).map((name) => name.toLowerCase()))
    const renames = await placeFiles(path.join(p.project.path, target.targetDir), files, owned)
    for (const [from, to] of renames) warnings.push(userFileKept(from, to, 'record', unconfirmed.has(from.toLowerCase())))
    const nameOf = (file: string): string => (file.length > 0 ? (renames.get(file) ?? file) : file)
    for (const t of textures) {
      t.file = nameOf(t.file)
      t.guid = unityGuid(ctx.asset.id, `${t.role}:${t.file}`, target.copyKey)
    }
    for (const m of materials) {
      m.baseColor = nameOf(m.baseColor)
      m.normal = nameOf(m.normal)
      m.mask = nameOf(m.mask)
      m.emission = nameOf(m.emission)
    }
    for (const a of animations) {
      a.file = nameOf(a.file)
      a.guid = unityGuid(ctx.asset.id, `animation:${a.file}`, target.copyKey)
    }
    const modelFile = nameOf(canonicalModel)

    // bounds, counts and the import block
    const stats = ctx.version.stats
    let center: Vec3 = [0, 0, 0]
    let measured: Vec3 | null = null
    let triangles = stats?.triangles ?? 0
    let vertices = stats?.vertices ?? 0
    if (pack !== null) {
      const unity = gltfBoundsToUnity(pack.boundsMin, pack.boundsMax)
      center = unity.center
      measured = isZeroSize(unity.size) ? null : unity.size
      triangles = pack.triangles
      vertices = pack.vertices
    } else if (stats !== null) {
      const unity = gltfBoundsToUnity(stats.bboxMin, stats.bboxMax)
      center = unity.center
      measured = isZeroSize(unity.size) ? null : unity.size
    }

    // Target size for a model that was not baked to it. A provider FBX has unknown units and is fitted to its GLB, an
    // unprocessed GLB / OBJ to the preset.
    const baked = ctx.pipeline?.transform.baked === true
    const copied = pack === null || pack.modelFile === null
    let targetSize: Vec3 | null = null
    if (measured !== null) {
      if (!baked && ctx.preset !== null) targetSize = scaleToPreset(measured, ctx.preset.scale)
      else if (copied && pack !== null) targetSize = measured
    }

    const deliveredLods = pack?.lodNodes.length ?? 0
    const hasLods = keepLods && deliveredLods > 1
    const lodScreenHeights = hasLods ? (ctx.pipeline?.lods ?? []).slice(0, deliveredLods).map((l) => l.screenHeight) : []
    const importBlock = deps.presets.unityImport(ctx.preset, options, {
      kind: ctx.version.kind,
      format,
      hasLods,
      lodScreenHeights,
      colliders: ctx.pipeline?.colliders ?? [],
      targetSize,
      skirtHelpers: (ctx.pipeline?.weightFix?.skirt ?? null) !== null
    })
    const boundsSize: Vec3 = (importBlock.fitToBounds ? targetSize : measured) ?? [0, 0, 0]

    const sidecar: ModelwrightManifest = {
      schema: SIDECAR_SCHEMA,
      assetId: ctx.asset.id,
      deliveryId: input.deliveryId,
      revision: target.revision,
      name: ctx.asset.name,
      slug: p.slug,
      kind: ctx.version.kind,
      provider: ctx.version.provenance?.provider ?? ctx.asset.provider ?? '',
      prompt: ctx.version.prompt ?? ctx.asset.prompt ?? '',
      model: {
        file: modelFile,
        format,
        guid: unityGuid(ctx.asset.id, `model:${modelFile}`, target.copyKey),
        boundsCenter: center,
        boundsSize,
        triangles,
        vertices
      },
      materials,
      textures,
      animations,
      import: importBlock,
      files: []
    }

    // stale files of the previous revision
    const removeFiles: string[] = []
    if (target.existing !== null) {
      const now = new Set(files.map((f) => f.name.toLowerCase()))
      for (const name of [...deliveredNames(target.existing), target.existing.sidecarFile]) {
        if (!now.has(name.toLowerCase())) removeFiles.push(name)
      }
    }

    // path length inside the project
    const longest = [
      ...files.map((f) => `${target.targetDir}/${f.name}.meta`),
      ...materials.map((m) => `${target.targetDir}/Materials/${m.name}.mat.meta`),
      `${target.targetDir}/${p.slug}.prefab.meta`
    ].reduce((a, b) => (b.length > a.length ? b : a), '')
    if (longest.length > naming.maxPathLength) {
      throw failure(
        'validation',
        `The path inside the project is too long (${longest.length} > ${naming.maxPathLength} characters): ${longest}. Shorten the asset name or the import folder.`,
        `项目内路径过长（${longest.length} > ${naming.maxPathLength} 个字符）：${longest}。请缩短资产名称或导入目录。`,
        `プロジェクト内のパスが長すぎます（${longest.length} > ${naming.maxPathLength} 文字）：${longest}。アセット名またはインポート先フォルダーを短くしてください。`,
        { details: { path: longest, length: longest.length, limit: naming.maxPathLength } }
      )
    }

    return {
      plan: {
        deliveryId: input.deliveryId,
        assetId: ctx.asset.id,
        projectDir: p.project.path,
        slug: p.slug,
        targetDir: target.targetDir,
        copyKey: target.copyKey,
        files,
        sidecar,
        removeFiles,
        owned
      },
      warnings,
      supersedes: target.existing !== null && target.existing.sidecar.deliveryId !== input.deliveryId ? target.existing.sidecar.deliveryId : null,
      unconfirmed
    }
  }

  /**
   * Own name while free or still the app's (`owned`), else "X_2.png", "X_3.png", … reusing one from an earlier send to
   * keep its GUID. A leftover `.meta` counts as taken. Renames `files` in place, returns canonical name → name used.
   */
  const placeFiles = async (targetAbs: string, files: DeliveryFileSpec[], owned: OwnedFile[]): Promise<Map<string, string>> => {
    const ownedByName = new Map(owned.map((o) => [o.name.toLowerCase(), o]))
    const taken = new Set(files.map((f) => f.name.toLowerCase()))
    const renames = new Map<string, string>()
    for (const f of files) {
      if (f.role === 'sidecar') continue
      const own = f.name.toLowerCase()
      const candidates = [f.name, ...Array.from({ length: MAX_ALTERNATIVES }, (_, i) => alternativeName(f.name, i + 2))].filter((c) => c.toLowerCase() === own || !taken.has(c.toLowerCase()))
      let chosen: string | null = null
      for (const c of candidates) {
        const o = ownedByName.get(c.toLowerCase())
        if (o !== undefined && (await fileIsOurs(path.join(targetAbs, c), o, true))) {
          chosen = c
          break
        }
      }
      if (chosen === null) {
        for (const c of candidates) {
          if ((await presentPath(path.join(targetAbs, c))) || ((await presentPath(path.join(targetAbs, c + '.meta'))) && !ownedByName.has(c.toLowerCase()))) continue
          chosen = c
          break
        }
      }
      if (chosen === null) {
        throw failure(
          'validation',
          `Other files in the folder already use the name "${f.name}" and its alternatives. Clean up the folder, or send as a new copy.`,
          `文件夹中「${f.name}」及其备用名称均已被其他文件占用。请清理该文件夹，或作为新副本发送。`,
          `フォルダー内で「${f.name}」とその代わりの名前がすべて別のファイルに使われています。フォルダーを整理するか、新しいコピーとして送信してください。`
        )
      }
      taken.add(chosen.toLowerCase())
      if (chosen !== f.name) {
        renames.set(f.name, chosen)
        f.name = chosen
      }
    }
    return renames
  }

  const presentPath = async (abs: string): Promise<boolean> => {
    try {
      await fs.promises.lstat(abs)
      return true
    } catch (e) {
      return errnoCode(e) !== 'ENOENT'
    }
  }

  const fileInfos = async (plan: DeliveryWritePlan): Promise<DeliveryFileInfo[]> => {
    const out: DeliveryFileInfo[] = []
    for (const f of plan.files) {
      let bytes = 0
      try {
        bytes = (await fs.promises.stat(path.join(plan.projectDir, plan.targetDir, f.name))).size
      } catch {
        bytes = 0
      }
      out.push({ name: f.name, role: f.role, bytes })
    }
    return out
  }

  // deliveries: the whole send

  const awaitImport = async (
    delivery: Delivery,
    copyKey: string,
    p: Prepared,
    editor: ConnectedEditor,
    onProgress: (progress: DeliveryProgress) => void,
    signal: AbortSignal
  ): Promise<Delivery> => {
    let current = persist({ ...delivery, status: 'notified', updatedAt: nowIso() }, copyKey)
    onProgress({ stage: 'notifying', fraction: 0.85 })

    activeDeliveries.set(delivery.id, (ack) => {
      if (ack.status === 'deferred' && current.status === 'notified') {
        current = persist({ ...current, status: 'deferred', updatedAt: nowIso() }, copyKey)
      }
    })
    const options = delivery.options
    const command = deps.bridge.sendCommand(
      editor.editorId,
      {
        type: 'import',
        deliveryId: delivery.id,
        manifestPath: delivery.manifestPath ?? '',
        placeInScene: options.placeInScene,
        select: options.select,
        ping: options.ping,
        frame: options.frame
      }
    )
    // focus also wakes a throttled, unfocused editor
    if (options.focusEditor) void focusEditor(delivery.projectPath)
    onProgress({ stage: 'importing', fraction: 0.9 })

    const abort: { hit: boolean; listener: (() => void) | null } = { hit: false, listener: null }
    try {
      const ack = await new Promise<AckRequest>((resolve, reject) => {
        const listener = (): void => {
          abort.hit = true
          reject(cancelled())
        }
        abort.listener = listener
        if (signal.aborted) listener()
        else signal.addEventListener('abort', listener, { once: true })
        command.then(resolve, reject)
      })
      if (ack.status === 'imported' || ack.status === 'ok') {
        return persist(await applyImported(current, ack), copyKey)
      }
      if (isSupersededAck(ack)) {
        const warnings = current.warnings.some((w) => w.code === 'superseded') ? current.warnings : [...current.warnings, SUPERSEDED_WARNING]
        return persist({ ...current, status: 'written', warnings, updatedAt: nowIso() }, copyKey)
      }
      if (ack.status === 'needs_gltf_importer') {
        const reason: LocalizedText = {
          zh: '文件已写入，但项目中没有 glTF 导入器，Unity 无法导入 GLB',
          en: 'The files were written, but the project has no glTF importer, so Unity cannot import the GLB',
          ja: 'ファイルは書き込まれましたが、プロジェクトに glTF インポーターがないため、Unity は GLB をインポートできません'
        }
        const decision = fallbackQuestion(p.facts, reason, true)
        if (decision !== null) return persist({ ...current, status: 'needs_choice', decision, updatedAt: nowIso() }, copyKey)
      }
      const message = ack.error.length > 0 ? ack.error : 'The import failed in Unity'
      return persist(
        {
          ...current,
          status: 'failed',
          error: appError('io', `Unity could not import the model: ${message}`, { messageZh: `Unity 导入失败：${message}`, messageJa: `Unity でインポートできませんでした：${message}`, retryable: true }),
          updatedAt: nowIso()
        },
        copyKey
      )
    } catch (e) {
      const error = toAppError(e)
      if (abort.hit) {
        persist(
          {
            ...current,
            status: 'written',
            warnings: [...current.warnings, { code: 'wait_stopped', zh: '已停止等待 Unity 的导入结果。', en: 'Stopped waiting for the import result from Unity.', ja: 'Unity からのインポート結果の待機を中止しました。' }],
            updatedAt: nowIso()
          },
          copyKey
        )
        throw cancelled()
      }
      if (error.kind === 'timeout') {
        return persist({ ...current, status: 'failed', error, updatedAt: nowIso() }, copyKey)
      }
      if (error.kind === 'cancelled' && detailsOf(error)['reason'] === 'withdrawn') {
        const warnings = current.warnings.some((w) => w.code === 'superseded') ? current.warnings : [...current.warnings, SUPERSEDED_WARNING]
        return persist({ ...current, status: 'written', warnings, updatedAt: nowIso() }, copyKey)
      }
      if (error.kind === 'cancelled' && detailsOf(error)['reason'] === 'folder_unsure') {
        return persist(
          {
            ...current,
            status: 'failed',
            error: appError('io', 'A later send to this folder did not finish, so this model was not imported. Send it again.', {
              messageZh: '后续发送到该文件夹的写入未完成，本次模型未导入。请重新发送。',
              messageJa: 'このフォルダーへの後の送信が完了しなかったため、今回のモデルはインポートされていません。もう一度送信してください。',
              retryable: true
            }),
            updatedAt: nowIso()
          },
          copyKey
        )
      }
      if (error.kind === 'cancelled' && detailsOf(error)['reason'] === 'quit') {
        return persist(
          {
            ...current,
            status: 'written',
            serviceLevel: 'A1',
            warnings: [
              ...current.warnings,
              ...(detailsOf(error)['handed'] === true ? [IMPORT_UNCONFIRMED_WARNING] : [{
                code: 'editor_quit' as const,
                zh: 'Unity 在确认导入前已关闭，下次打开该项目时将继续导入。',
                en: 'Unity was closed before it confirmed the import, which continues the next time you open the project.',
                ja: 'インポートを確認する前に Unity が閉じられました。次にプロジェクトを開いたときにインポートを続けます。'
              }]),
            ],
            updatedAt: nowIso()
          },
          copyKey
        )
      }
      return persist(
        {
          ...current,
          status: 'written',
          warnings: [
            ...current.warnings,
            {
              code: 'editor_disconnected',
              zh: 'Unity 在确认导入前断开连接，将在下次刷新时导入。',
              en: 'Unity disconnected before it confirmed the import. The files are imported the next time Unity refreshes.',
              ja: 'インポートを確認する前に Unity との接続が切れました。Unity の次回の再読み込み時にインポートされます。'
            }
          ],
          updatedAt: nowIso()
        },
        copyKey
      )
    } finally {
      if (abort.listener !== null) signal.removeEventListener('abort', abort.listener)
      activeDeliveries.delete(delivery.id)
      ledger.forgetAnswered(delivery.id)
    }
  }

  const projectMovedError = (projectPath: string): AppFailure =>
    failure(
      'validation',
      `This project path now leads to another folder, so the model was not sent. Choose the project again and send: ${projectPath}`,
      `该项目路径已指向其他文件夹，本次未发送模型。请重新选择项目后再发送：${projectPath}`,
      `このプロジェクトのパスは別のフォルダーを指すようになったため、モデルは送信していません。プロジェクトを選び直してから送信してください：${projectPath}`,
      {
        details: { code: 'project_moved' }
      }
    )

  const PROJECT_LINK_MOVED_WARNING: DeliveryWarning = {
    code: 'project_link_moved',
    zh: '文件已写入原项目，但该项目路径现已指向其他文件夹。打开原项目后将继续导入。',
    en: 'The files are in the original project, but the project path now leads to another folder. The import continues when you open the original project.',
    ja: 'ファイルは元のプロジェクトに書き込まれましたが、プロジェクトのパスは別のフォルダーを指すようになりました。元のプロジェクトを開くとインポートを続けます。'
  }

  const deliver = async (input: DeliverInput, onProgress: (progress: DeliveryProgress) => void, signal: AbortSignal): Promise<Delivery> => {
    const earlier = store.get(input.deliveryId)
    const createdAt = earlier?.createdAt ?? nowIso()
    const projectPath = spell(input.projectPath)
    let copyKey = store.copyKeyOf(input.deliveryId)

    const stillItsFolder = (): boolean => {
      const recorded = store.physicalKeyOf(input.deliveryId)
      if (recorded !== null) return recorded === physicalProjectKey(projectPath)
      return earlier === null || physicalProjectKey(projectPath) === projectKey(projectPath)
    }
    const editorOfItsFolder = (): ConnectedEditor | null => {
      const recorded = store.physicalKeyOf(input.deliveryId)
      if (recorded === null) return deps.bridge.findEditorForProject(projectPath)
      return deps.bridge.editors().find((editor) => physicalProjectKey(editor.projectPath) === recorded) ?? null
    }

    const orphan = (error: AppError): Delivery => ({
      id: input.deliveryId,
      assetId: 'ast_00000000000000000000',
      versionId: input.versionId,
      assetName: '',
      engine: 'unity',
      projectPath,
      projectName: path.basename(projectPath),
      status: 'failed',
      serviceLevel: null,
      options: input.options,
      format: null,
      decision: null,
      kind: 'static',
      slug: '',
      targetDir: null,
      manifestPath: null,
      revision: 0,
      files: [],
      expected: null,
      ack: null,
      warnings: [],
      error,
      jobId: isId('job', input.jobId) ? input.jobId : null,
      createdAt,
      updatedAt: nowIso()
    })

    throwIfAborted(signal)
    onProgress({ stage: 'planning', fraction: 0.02 })

    let ctx: VersionContext
    try {
      ctx = await resolveVersion(deps.library, input.versionId)
    } catch (e) {
      const error = toAppError(e)
      if (earlier !== null && earlier.status === 'needs_choice') {
        return persist({ ...earlier, status: 'failed', decision: null, error, updatedAt: nowIso() }, copyKey)
      }
      return orphan(error)
    }

    if (earlier !== null && !stillItsFolder()) {
      const error = projectMovedError(projectPath).error
      return earlier.status === 'needs_choice' ? persist({ ...earlier, status: 'failed', decision: null, error, updatedAt: nowIso() }, copyKey) : orphan(error)
    }

    let record: Delivery = {
      ...orphan(appError('internal', 'pending')),
      assetId: ctx.asset.id,
      assetName: ctx.asset.name,
      kind: ctx.version.kind,
      slug: ctx.asset.slug,
      status: 'preparing',
      // files written before the question was asked are still in the project
      targetDir: earlier?.targetDir ?? null,
      manifestPath: earlier?.manifestPath ?? null,
      revision: earlier?.revision ?? 0,
      files: earlier?.files ?? [],
      replaced: earlier?.replaced ?? null,
      error: null
    }
    const stopWith = (patch: Partial<Delivery>): Delivery => {
      record = persist({ ...record, ...patch, updatedAt: nowIso() }, copyKey)
      return record
    }
    const fail = (error: AppError): Delivery => stopWith({ status: 'failed', error })
    const stopIfMoved = (): void => {
      if (!stillItsFolder()) throw projectMovedError(projectPath)
    }

    const releasePack = (await deps.scratch?.hold(packDirOf(input.deliveryId))) ?? (() => undefined)
    try {
      record = persist(record, copyKey)
      retireAnsweredQuestions(record)

      const upgraded = await upgradeBeforeSend(projectPath, input.options.focusEditor, () => onProgress({ stage: 'upgrading', fraction: 0.04 }), signal)
      const upgradeNotes: DeliveryWarning[] = upgraded.warning === null ? [] : [upgraded.warning]
      if (upgraded.upgrade !== null || upgraded.warning !== null) {
        record = persist({ ...record, pluginUpgrade: upgraded.upgrade, warnings: [...record.warnings, ...upgradeNotes], updatedAt: nowIso() }, copyKey)
      }
      throwIfAborted(signal)
      stopIfMoved()

      // decide the format (or stop with a question)
      let p = await prepare(input.versionId, projectPath, 'record')
      record = { ...record, projectPath: p.project.path, projectName: p.project.name, slug: p.slug, serviceLevel: p.level }
      const preference: DeliveryFormat = input.options.format !== 'auto' ? input.options.format : p.project.prefs.format
      const pinNotes: DeliveryWarning[] = []
      let format: SidecarModelFormat
      if (input.formatChoice === 'local-obj') {
        if (!p.facts.available.includes('obj')) {
          return fail(appError('validation', 'This asset cannot be exported as OBJ (static meshes only)', { messageZh: '该资产无法导出为 OBJ（仅支持静态网格）', messageJa: 'このアセットは OBJ で書き出せません（静的メッシュのみ対応）' }))
        }
        format = 'obj'
      } else if (input.formatChoice === 'install-gltfast') {
        if (!p.facts.available.includes('glb')) {
          return fail(appError('validation', 'This asset version has no GLB file', { messageZh: '该资产版本没有 GLB 文件', messageJa: 'このアセットのバージョンには GLB ファイルがありません' }))
        }
        stopIfMoved()
        try {
          await untilAborted(installGltfImporter(projectPath), signal)
        } catch (e) {
          throwIfAborted(signal)
          const error = toAppError(e)
          const decision = fallbackQuestion(
            p.facts,
            { zh: `glTFast 安装失败：${error.messageZh ?? error.message}`, en: `glTFast could not be installed: ${error.message}`, ja: `glTFast をインストールできませんでした：${error.messageJa ?? error.message}` },
            error.retryable
          )
          return decision === null ? fail(error) : stopWith({ status: 'needs_choice', decision })
        }
        throwIfAborted(signal)
        p = await prepare(input.versionId, projectPath, 'record')
        format = 'glb'
      } else {
        // 'glb-generic' answers the question for a rigged asset: a GLB pinned for this send
        const decision = chooseModelFormat(p.facts, p.project, input.formatChoice === 'glb-generic' ? 'glb' : preference)
        if (decision.action === 'ask') return stopWith({ status: 'needs_choice', decision })
        format = decision.format
        if (decision.dropped !== undefined) {
          const why = sentenceBody(decision.dropped.reason)
          pinNotes.push({
            code: 'format_pin_dropped',
            zh: `${why.zh}，已改用 ${FORMAT_LABEL[format]}。`,
            en: `${why.en}; ${FORMAT_LABEL[format]} was used instead.`,
            ja: `${why.ja}。代わりに ${FORMAT_LABEL[format]} を使いました。`
          })
        }
      }
      record = persist({ ...record, format, decision: null, serviceLevel: p.level, updatedAt: nowIso() }, copyKey)
      throwIfAborted(signal)
      onProgress({ stage: 'planning', fraction: 0.1 })

      // pack and write, one delivery at a time per project
      const prepared = p
      const folderDeadline = Date.now() + FOLDER_BUSY_WAIT_MS
      const writeOnce = (): Promise<Delivery | null> => withProjectLock(projectPath, async () => {
        const built = await build(input, prepared, format, onProgress, signal)
        // the project can be gone after packing
        if (!(await isUnityProject(projectPath))) {
          throw failure('not_found', `The project was deleted or moved while sending: ${projectPath}`, `发送过程中项目已被删除或移动：${projectPath}`, `送信中にプロジェクトが削除または移動されました：${projectPath}`, { details: { code: 'not_found' } })
        }
        await assertNoOldCleanup(projectPath, built.plan.sidecar.kind, built.plan.sidecar.import.createPrefab)
        await assertNoOldCopyCleanup(projectPath, built.plan.sidecar.kind, built.plan.sidecar.import.createPrefab, built.plan.sidecar.import.face, built.plan.targetDir, prepared.slug)
        copyKey = built.plan.copyKey
        const manifestPath = `${built.plan.targetDir}/${prepared.slug}${SIDECAR_SUFFIX}`
        const warnings = [...upgradeNotes, ...prepared.warnings, ...pinNotes, ...built.warnings]
        record = persist(
          {
            ...record,
            status: 'writing',
            targetDir: built.plan.targetDir,
            manifestPath,
            revision: built.plan.sidecar.revision,
            warnings: warnings.filter((warning) => !saysWritten(warning)),
            updatedAt: nowIso()
          },
          copyKey
        )
        throwIfAborted(signal)
        stopIfMoved()
        onProgress({ stage: 'writing', fraction: 0.55 })
        const claimed = await claimFolder(projectPath, manifestPath, record.id)
        if (claimed === 'busy') return null
        try {
          const wrote = await writer(built.plan)
          for (const kept of wrote.keptStale) {
            const name = kept.slice(kept.lastIndexOf('/') + 1)
            warnings.push(staleFileKept(name, built.unconfirmed.has(name.toLowerCase())))
          }
        } catch (e) {
          const state = writeStateOf(e)
          await settleQueued(projectPath, claimed, state === 'untouched' || state === 'restored' ? 'undone' : 'unsure')
          throw e
        }
        await settleQueued(projectPath, claimed, 'wrote')
        if (built.supersedes !== null) retireReplaced(built.supersedes, record.assetId, projectPath)
        onProgress({ stage: 'writing', fraction: 0.8 })
        const replaced = (built.supersedes as DeliveryId | null) ?? record.replaced ?? null
        return persist({ ...record, status: 'written', warnings, files: await fileInfos(built.plan), expected: expectationOf(built.plan.sidecar), replaced, updatedAt: nowIso() }, copyKey)
      })
      let written = await writeOnce()
      while (written === null) {
        await waitForFolder(projectPath, record.manifestPath ?? '', record.id, folderDeadline, signal)
        written = await writeOnce()
        if (written === null && Date.now() >= folderDeadline) throw folderBusyError()
      }
      record = written

      // announce it to the live editor
      const pathStillLeadsThere = stillItsFolder()
      const editor = prepared.level === 'B' ? editorOfItsFolder() : null
      if (editor !== null && !editor.needsUpgrade) {
        record = await awaitImport(record, copyKey, prepared, editor, onProgress, signal)
      } else {
        if (prepared.level === 'B') {
          record = persist({ ...record, serviceLevel: 'A1', updatedAt: nowIso() }, copyKey)
        }
        if (!pathStillLeadsThere) record = persist({ ...record, warnings: [...record.warnings, PROJECT_LINK_MOVED_WARNING], updatedAt: nowIso() }, copyKey)
        // focus triggers Unity's auto-refresh
        if (input.options.focusEditor && prepared.project.openState === 'open' && pathStillLeadsThere) void focusEditor(projectPath)
        // an editor that connected during packing has already had its pass
        const connected = editorOfItsFolder()
        if (record.serviceLevel === 'A1' && connected !== null) scheduleFinish(connected.projectPath)
      }
      onProgress({ stage: record.serviceLevel === 'B' ? 'importing' : 'writing', fraction: 1 })
      refreshQuietly(projectPath)
      return record
    } catch (e) {
      const error = toAppError(e)
      if (error.kind === 'cancelled') {
        if (record.status !== 'written') stopWith({ status: 'cancelled' })
        throw e instanceof AppFailure ? e : cancelled()
      }
      log.warn('delivery failed', { deliveryId: input.deliveryId, error })
      return fail(error)
    } finally {
      await removeTree(packDirOf(input.deliveryId)).catch(() => undefined)
      releasePack()
    }
  }

  const assertNoOldCleanup = async (projectPath: string, kind: AssetKind, createPrefab: boolean): Promise<void> => {
    if (kind === 'static' || !createPrefab) return
    const live = deps.bridge.findEditorForProject(projectPath)
    const files = await inspectProjectFiles(projectPath)
    const risk = oldCleanupRisk(live?.pluginVersion ?? null, files?.plugin ?? { installed: false, version: null })
    if (risk === null) return
    const text = oldCleanupMessage(risk)
    throw failure('validation', text.en, text.zh, text.ja, {
      retryable: false,
      details: { code: 'plugin_cleanup_unsafe', state: risk.state, running: risk.running, onDisk: risk.onDisk }
    })
  }

  /**
   * Plugins up to 0.1.31 can delete `_Face` copies, 0.1.29–0.1.31 also `_Cloth` copies in the delivery folder. An
   * unreadable folder counts as holding one.
   */
  const assertNoOldCopyCleanup = async (
    projectPath: string,
    kind: AssetKind,
    createPrefab: boolean,
    face: SidecarFace,
    targetDir: string | null,
    slug: string
  ): Promise<void> => {
    if (kind === 'static' || !createPrefab || targetDir === null) return
    let names: string[] | null
    try {
      names = await fs.promises.readdir(path.join(projectPath, targetDir))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      names = null
    }
    const copiesOf = (kind: 'Face' | 'Cloth'): string[] => (names === null ? [targetDir] : cleanupCopies(names, slug, kind))
    if (face !== 'auto') await refuseOldCopyCleanup(projectPath, 'face', copiesOf('Face'))
    await refuseOldCopyCleanup(projectPath, 'cloth_copy', copiesOf('Cloth'))
  }

  const refuseOldCopyCleanup = async (projectPath: string, hazard: 'face' | 'cloth_copy', copies: string[]): Promise<void> => {
    if (copies.length === 0) return
    const live = deps.bridge.findEditorForProject(projectPath)
    const files = await inspectProjectFiles(projectPath)
    const risk = oldCleanupRisk(live?.pluginVersion ?? null, files?.plugin ?? { installed: false, version: null }, hazard)
    if (risk === null) return
    const text = oldCleanupMessage(risk, copies)
    throw failure('validation', text.en, text.zh, text.ja, {
      retryable: false,
      details: {
        code: 'plugin_cleanup_unsafe',
        hazard,
        state: risk.state,
        running: risk.running,
        onDisk: risk.onDisk,
        ...(hazard === 'face' ? { faceCopies: copies } : { clothCopies: copies })
      }
    })
  }

  const planDelivery = async (versionId: DeliverInput['versionId'], projectPath: string, options: DeliveryOptions, resendOf: DeliveryId | null = null, formatChoice?: FormatChoice): Promise<DeliveryPlan> => {
    const p = await prepare(versionId, projectPath, 'plan')
    await assertNoOldCleanup(p.project.path, p.ctx.version.kind, options.createPrefab)
    const preference: DeliveryFormat = options.format !== 'auto' ? options.format : p.project.prefs.format
    const decision = chooseModelFormat(p.facts, p.project, preference)
    const naming = deps.settings.get().naming
    const format = decision.action === 'deliver' ? decision.format : FORMAT_OF_CHOICE[formatChoice ?? decision.recommended]
    const target = await chooseTarget(p, modelFileName(naming, p, format), options.asNewCopy, null, resendOf, null)
    await assertNoOldCopyCleanup(p.project.path, p.ctx.version.kind, options.createPrefab, faceSmoothingFor(p.ctx.preset), target.targetDir, p.slug)
    const warnings = [...p.warnings, ...targetNotes(target, 'plan')]
    if (target.existing !== null) {
      const model = target.existing.sidecar.model.file
      const earlier: DeliveryFileSpec[] = deliveredNames(target.existing)
        .filter((name) => name !== model)
        .map((name) => ({ name, source: null, role: 'animation', hasAlpha: false }))
      for (const [from, to] of await placeFiles(path.join(p.project.path, target.targetDir), earlier, ownedOf(target.existing))) warnings.push(userFileKept(from, to, 'plan'))
    }
    if (p.facts.materialSourceGlb === null) {
      warnings.push({ code: 'no_material_source', zh: '该资产没有对应的 GLB，将使用模型文件自带的材质。', en: 'This asset has no matching GLB, so the materials in the model file are used.', ja: 'このアセットに対応する GLB がないため、モデルファイルのマテリアルを使います。' })
    }
    const longest = `${target.targetDir}/${p.slug}_BaseColor.png.meta`
    if (longest.length > naming.maxPathLength) {
      warnings.push({
        code: 'path_length',
        zh: `项目内路径可能过长（约 ${longest.length} 个字符，上限 ${naming.maxPathLength} 个）。`,
        en: `Paths inside the project may be too long (about ${longest.length} characters; the limit is ${naming.maxPathLength}).`,
        ja: `プロジェクト内のパスが長すぎる可能性があります（約 ${longest.length} 文字、上限 ${naming.maxPathLength} 文字）。`
      })
    }
    return {
      decision,
      serviceLevel: p.level,
      targetDir: target.targetDir,
      redelivery: target.existing !== null,
      sentBefore: target.sentBefore,
      cloudConvertCredits: p.facts.cloudConvertCredits,
      cloudConvertProvider: p.facts.cloudConvertProvider,
      warnings
    }
  }

  // plugin, glTF importer

  const installPlugin = async (projectPath: string, mode: PluginInstallMode = 'manual'): Promise<PluginInstallResult> => {
    const project = await requireProject(projectPath)
    if (project.editor !== null && !project.supported) {
      throw failure(
        'validation',
        `The plugin needs Unity 2022.3 or newer; this project uses ${project.editor.raw}`,
        `插件需要 Unity 2022.3 及以上版本，该项目使用的是 ${project.editor.raw}`,
        `プラグインには Unity 2022.3 以降が必要です。このプロジェクトは ${project.editor.raw} を使っています`
      )
    }
    const editorWasOpen = project.openState === 'open'
    const result = await installBridgePlugin(project.path, deps.paths.unityPlugin, DEFAULT_RETRY, mode)
    // Unity notices a new package at its next refresh, which focus triggers
    if (editorWasOpen && result.action !== 'up-to-date') await focusEditor(project.path)
    await refreshProject(project.path)
    log.info('plugin install', { project: project.path, ...result })
    return { action: result.action, to: result.to, editorWasOpen }
  }

  type AutoUpgrade = { upgrade: DeliveryPluginUpgrade | null; warning: DeliveryWarning | null }
  const NO_UPGRADE: AutoUpgrade = { upgrade: null, warning: null }
  const autoUpgrades = new Map<string, Promise<AutoUpgrade>>()

  const upgradeCandidate = async (projectPath: string): Promise<{ project: UnityProject; from: string; to: string } | null> => {
    const project = await buildProject(projectPath)
    if (project === null || !project.supported) return null
    const to = project.plugin.bundledVersion
    const from = project.plugin.fileVersion ?? null
    if (to.length === 0 || from === null || from.length === 0 || project.plugin.mode !== 'embedded') return null
    if (compareVersions(from, to) >= 0) return null
    if (await isLinkedPackage(path.join(project.path, 'Packages', BRIDGE_PACKAGE_NAME))) return null
    return { project, from, to }
  }

  const runAutoUpgrade = async (project: UnityProject, from: string, to: string, focus: boolean): Promise<AutoUpgrade> => {
    const live = deps.bridge.findEditorForProject(project.path)
    // no recompile in Play Mode
    if (live !== null && live.state === 'playing') return { upgrade: { from, to, outcome: 'playing' }, warning: null }
    try {
      await installBridgePlugin(project.path, deps.paths.unityPlugin, DEFAULT_RETRY, 'auto')
    } catch (e) {
      const error = toAppError(e)
      if (keptReasonOf(e) !== null) {
        log.info('automatic plugin upgrade skipped', { project: project.path, from, to, kept: keptReasonOf(e) })
        return {
          upgrade: null,
          warning: {
            code: 'plugin_upgrade_failed',
            zh: error.messageZh ?? error.message,
            en: error.message,
            ja: error.messageJa ?? error.message
          }
        }
      }
      log.warn('automatic plugin upgrade failed', { project: project.path, from, to, error })
      return {
        upgrade: null,
        warning: {
          code: 'plugin_upgrade_failed',
          zh: `项目中的模匠插件（${from}）无法自动升级到 ${to}：${error.messageZh ?? error.message}。可在「引擎」页点击「升级」重试。`,
          en: `The Modelwright plugin in the project (${from}) could not be upgraded to ${to}: ${error.message}. Press “Upgrade” on the Engine page to try again.`,
          ja: `プロジェクトの Modelwright プラグイン（${from}）を ${to} に自動更新できませんでした：${error.messageJa ?? error.message}。「エンジン」ページの「更新」でもう一度お試しください。`
        }
      }
    }
    log.info('plugin upgraded before a send', { project: project.path, from, to, editor: live === null ? 'none' : live.state })
    if (live === null) {
      const open = project.openState === 'open'
      if (open) await focusEditor(project.path)
      await refreshProject(project.path)
      return { upgrade: { from, to, outcome: open ? 'pending' : 'next_open' }, warning: null }
    }
    // in the background the refresh takes about 30 s, or waits until the editor is in front
    if (focus || live.needsUpgrade) void focusEditor(project.path)
    else deps.bridge.sendCommand(live.editorId, { type: 'refresh' }, 10_000).catch(() => undefined)
    const nudge = setTimeout(() => {
      const now = deps.bridge.findEditorForProject(project.path)
      if (now !== null && now.state === 'ready' && now.pluginVersion === live.pluginVersion) void focusEditor(project.path)
    }, PLUGIN_RELOAD_NUDGE_MS)
    nudge.unref()
    try {
      await deps.bridge.waitForEditor(project.path, (editor) => editor.pluginVersion === to, PLUGIN_RELOAD_WAIT_MS)
      return { upgrade: { from, to, outcome: 'reloaded' }, warning: null }
    } catch {
      log.warn('upgraded plugin not loaded in time, sending through the running one', { project: project.path, from, to })
      return { upgrade: { from, to, outcome: 'pending' }, warning: null }
    } finally {
      clearTimeout(nudge)
      refreshQuietly(project.path)
    }
  }

  /** `onStart` runs only when there is an upgrade to wait for. */
  const upgradeBeforeSend = async (projectPath: string, focus: boolean, onStart: () => void, signal: AbortSignal): Promise<AutoUpgrade> => {
    const key = projectKey(projectPath)
    let run = autoUpgrades.get(key)
    if (run === undefined) {
      const candidate = await upgradeCandidate(projectPath)
      if (candidate === null) return NO_UPGRADE
      run = autoUpgrades.get(key)
      if (run === undefined) {
        const started = runAutoUpgrade(candidate.project, candidate.from, candidate.to, focus).finally(() => autoUpgrades.delete(key))
        autoUpgrades.set(key, started)
        run = started
      }
    }
    onStart()
    return untilAborted(run, signal)
  }

  const uninstallPlugin = async (projectPath: string): Promise<PluginInstallResult> => {
    const project = await requireProject(projectPath)
    const editorWasOpen = project.openState === 'open'
    const result = await uninstallBridgePlugin(project.path, DEFAULT_RETRY, deps.paths.unityPlugin)
    await refreshProject(project.path)
    log.info('plugin uninstall', { project: project.path, ...result })
    return { action: result.action, to: result.to, editorWasOpen }
  }

  let runtimeGuids: Promise<Set<string>> | null = null
  const pluginDependents = async (projectPath: string): Promise<PluginDependents> => {
    const project = await requireProject(projectPath)
    runtimeGuids ??= runtimeScriptGuids(deps.paths.unityPlugin)
    return countPluginDependents(project.path, await runtimeGuids)
  }

  const installGltfImporter = async (projectPath: string): Promise<GltfInstallResult> => {
    const project = await requireProject(projectPath)
    if (project.gltfImporter.id !== 'none') return { state: 'installed' }
    const version = project.gltfImporter.recommendedGltfast
    if (version === null) {
      throw failure(
        'unsupported',
        'glTFast needs Unity 2021.3.46 or newer, so it cannot be installed in this project.',
        'glTFast 需要 Unity 2021.3.46 或更高版本，无法安装到此项目。',
        'glTFast には Unity 2021.3.46 以降が必要です。このプロジェクトにはインストールできません。'
      )
    }
    const packageId = `${GLTFAST_PACKAGE}@${version}`

    const editor = deps.bridge.findEditorForProject(project.path)
    if (editor !== null && !editor.needsUpgrade) {
      // The plugin sends `ok` from the Package Manager callback, before scripts compile and the domain reloads. The
      // importer is there once the editor reports it.
      type Outcome = { installed: true } | { installed: false; error: string } | null
      const viaEditor: Promise<Outcome> = deps.bridge
        .waitForEditor(project.path, (e) => e.gltfImporter !== 'none', GLTF_INSTALL_TIMEOUT_MS)
        .then(
          (): Outcome => ({ installed: true }),
          (): Outcome => null
        )
      const viaCommand: Promise<Outcome> = deps.bridge.sendCommand(editor.editorId, { type: 'installGltf', packageId }, GLTF_INSTALL_TIMEOUT_MS).then(
        (ack): Outcome | Promise<Outcome> =>
          ack.status === 'failed' ? { installed: false, error: ack.error.length > 0 ? ack.error : 'unknown error' } : viaEditor,
        (): Promise<Outcome> => viaEditor
      )
      let stopWatching: () => void = () => undefined
      const quit = new Promise<'quit'>((resolve) => {
        stopWatching = deps.bridge.on('editorDisconnected', (gone, reason) => {
          if (reason === 'quit' && gone.editorId === editor.editorId) resolve('quit')
        })
      })
      const outcome = await Promise.race([viaEditor, viaCommand, quit]).finally(() => stopWatching())
      if (outcome !== 'quit') {
        if (outcome === null) return { state: 'installing' }
        if (!outcome.installed) {
          if (REGISTRY_UNREACHABLE.test(outcome.error)) {
            throw failure(
              'network',
              `Unity could not reach its package server. Check the network or proxy and try again, or send as FBX or OBJ. Unity said: ${outcome.error}`,
              `Unity 无法连接包服务器。请检查网络或代理后重试，或改用 FBX / OBJ 发送。Unity 返回的信息：${outcome.error}`,
              `Unity がパッケージサーバーに接続できません。ネットワークまたはプロキシを確認してもう一度試すか、FBX / OBJ で送信してください。Unity からのメッセージ：${outcome.error}`,
              { retryable: true, details: { packageId, unityError: outcome.error } }
            )
          }
          throw failure('io', `Unity could not install the glTF importer (${packageId}): ${outcome.error}`, `Unity 无法安装 glTF 导入器（${packageId}）：${outcome.error}`, `Unity で glTF インポーター（${packageId}）をインストールできませんでした：${outcome.error}`, {
            retryable: true,
            details: { packageId, unityError: outcome.error }
          })
        }
        await refreshProject(project.path)
        return { state: 'installed' }
      }
    }

    await addGltfastToManifest(project.path, version)
    await refreshProject(project.path)
    return { state: 'pending_restart' }
  }

  // the service

  const service: UnityService = {
    async listProjects(refresh) {
      if (!refresh && listedOnce) return sortProjects([...projectCache.values()].map(withCurrentPrefs))
      const act = projectAct
      const hints = await readHubProjects(hubConfigDirs, { cli: unityCli === null ? null : () => unityCli.projects() })
      hubHints = new Map(hints.map((h) => [projectKey(h.path), h]))
      // projects added during the scan are not in `cached` and `paths`, and stay
      const cached = [...projectCache.keys()]
      const paths = new Map<string, string>()
      for (const h of hints) paths.set(projectKey(h.path), h.path)
      for (const s of deps.settings.get().unity.projects) paths.set(projectKey(s.path), s.path)
      for (const e of deps.bridge.editors()) paths.set(projectKey(e.projectPath), e.projectPath)
      const oneClickPath = deps.settings.get().defaults.oneClick.projectPath
      if (oneClickPath !== null && path.isAbsolute(oneClickPath)) paths.set(projectKey(oneClickPath), oneClickPath)

      // one card per folder on disk, under the spelling the user stored
      const stored = new Set(deps.settings.get().unity.projects.map((s) => projectKey(s.path)))
      const byFolder = new Map<string, string>()
      for (const [key, p] of paths) {
        const folder = physicalProjectKey(p)
        const kept = byFolder.get(folder)
        if (kept === undefined || (stored.has(key) && !stored.has(projectKey(kept)))) byFolder.set(folder, p)
      }
      const results = await Promise.all(
        [...byFolder.values()].map((p) =>
          buildProject(p).catch((e: unknown) => {
            log.warn('project inspection failed', { path: p, error: toAppError(e) })
            return null
          })
        )
      )
      const listed = new Set<string>()
      for (const read of results) {
        if (read === null) continue
        let project: UnityProject | null = read
        const key = projectKey(read.path)
        if (voidedByRemoval(read.path, act)) {
          const known = hubHints.has(key) || deps.bridge.findEditorForProject(read.path) !== null || deps.settings.get().unity.projects.some((s) => projectKey(s.path) === key)
          project = known ? await buildProject(read.path).catch(() => null) : null
        }
        if (project === null) continue
        listed.add(key)
        remember(project, listedOnce)
      }
      const seen = new Set(listed)
      for (const [key, p] of paths) {
        const shown = byFolder.get(physicalProjectKey(p))
        if (shown !== undefined && listed.has(projectKey(shown))) seen.add(key)
      }
      for (const key of cached) if (!listed.has(key)) projectCache.delete(key)
      const rows = deps.settings.get().unity.projects
      missing = rows
        .filter((s) => paths.has(projectKey(s.path)) && !seen.has(projectKey(s.path)))
        .map((s) => ({ path: s.path, name: path.basename(s.path), pinned: s.prefs.pinned, oneClick: oneClickPath !== null && projectKey(oneClickPath) === projectKey(s.path) }))
      if (oneClickPath !== null && !seen.has(projectKey(oneClickPath)) && !rows.some((s) => projectKey(s.path) === projectKey(oneClickPath))) {
        missing.push({ path: oneClickPath, name: path.basename(oneClickPath), pinned: false, oneClick: true })
      }
      listedOnce = true
      await respellStoredPaths().catch((e: unknown) => log.warn('stored project paths could not be rewritten', toAppError(e)))
      return sortProjects([...projectCache.values()].map(withCurrentPrefs))
    },

    missingProjects() {
      const { unity, defaults } = deps.settings.get()
      const named = defaults.oneClick.projectPath === null ? null : projectKey(defaults.oneClick.projectPath)
      return missing.flatMap((m) => {
        const key = projectKey(m.path)
        const row = unity.projects.find((s) => projectKey(s.path) === key)
        if (row === undefined && named !== key) return []
        return [{ ...m, pinned: row?.prefs.pinned ?? false, oneClick: named === key }]
      })
    },

    noteTargetChoice() {
      lastTargetChoice = ++targetIntent
    },

    async relocateProject(from, to) {
      const act = ++projectAct
      lastTargetChoice = ++targetIntent
      const project = await requireProject(to)
      const fromKey = projectKey(from)
      const toKey = projectKey(project.path)
      const voided = (): boolean => voidedByRemoval(project.path, act) || voidedByRemoval(from, act)
      await saveSettingsProjects((projects) => {
        if (voided()) return projects
        const old = projects.find((p) => projectKey(p.path) === fromKey)
        const rest = projects.filter((p) => projectKey(p.path) !== fromKey && projectKey(p.path) !== toKey)
        const prefs = old?.prefs ?? projects.find((p) => projectKey(p.path) === toKey)?.prefs ?? { ...DEFAULT_PREFS }
        return [...rest, { path: project.path, manual: true, prefs: { ...prefs } }]
      })
      if (voided()) return project
      await deps.settings.patchWith((current) => {
        const named = current.defaults.oneClick.projectPath
        return !voided() && named !== null && projectKey(named) === fromKey ? { defaults: { oneClick: { projectPath: spell(project.path) } } } : null
      })
      store.moveIdentity(from, project.path)
      missing = missing.filter((m) => projectKey(m.path) !== fromKey)
      const moved = (await buildProject(project.path)) ?? project
      if (!voided()) remember(moved, true)
      return moved
    },

    inspectProject(projectPath) {
      return buildProject(projectPath)
    },

    async addProject(projectPath) {
      const act = ++projectAct
      const project = await requireProject(projectPath)
      const key = projectKey(project.path)
      const folder = physicalProjectKey(project.path)
      let voided = false
      let shownAs = project.path
      await saveSettingsProjects((projects) => {
        voided = voidedByRemoval(project.path, act)
        if (voided) return projects
        const existing = projects.find((p) => projectKey(p.path) === key) ?? projects.find((p) => physicalProjectKey(p.path) === folder)
        if (existing !== undefined) {
          existing.manual = true
          shownAs = existing.path
          return projects
        }
        return [...projects, { path: project.path, manual: true, prefs: { ...DEFAULT_PREFS } }]
      })
      const added = (await buildProject(shownAs)) ?? project
      if (!voidedByRemoval(project.path, act)) remember(added, true)
      return added
    },

    async findProjects(folder) {
      const abs = path.resolve(folder)
      const stat = await fs.promises.stat(abs).catch(() => null)
      if (stat === null) throw failure('not_found', `The folder does not exist: ${abs}`, `文件夹不存在：${abs}`, `フォルダーが存在しません：${abs}`, { details: { code: 'not_found' } })
      if (!stat.isDirectory()) throw failure('validation', `This is a file, not a folder: ${abs}`, `所选路径是文件而非文件夹：${abs}`, `選択したパスはフォルダーではなくファイルです：${abs}`, { details: { code: 'not_a_folder' } })
      const search = await searchFolderForProjects(abs)
      const found = (await Promise.all(search.found.map((dir) => buildProject(dir)))).filter((p): p is UnityProject => p !== null)
      const foundKeys = new Set(found.map((p) => projectKey(p.path)))
      const known = await service.listProjects(false)
      const registered = known.filter((p) => p.hub !== null && !foundKeys.has(projectKey(p.path)))
      return { folder: abs, found, complete: search.complete, insideProject: search.insideProject, registered }
    },

    async removeProject(projectPath) {
      const key = projectKey(projectPath)
      const folder = physicalProjectKey(projectPath)
      removedAt.set(folder, ++projectAct)
      connector.cancel(projectPath)
      const before = deps.settings.get()
      if (before.unity.projects.some((p) => p.prefs.pinned && projectKey(p.path) === key) || (before.defaults.oneClick.projectPath !== null && projectKey(before.defaults.oneClick.projectPath) === key)) targetIntent++
      await saveSettingsProjects((projects) => projects.filter((p) => projectKey(p.path) !== key && physicalProjectKey(p.path) !== folder))
      missing = missing.filter((m) => projectKey(m.path) !== key)
      await deps.settings.patchWith((current) => {
        const named = current.defaults.oneClick.projectPath
        return named !== null && (projectKey(named) === key || physicalProjectKey(named) === folder) ? { defaults: { oneClick: { projectPath: null } } } : null
      })
      const still = hubHints.has(key) || deps.bridge.findEditorForProject(projectPath) !== null
      if (!still) projectCache.delete(key)
      else await refreshProject(projectPath)
    },

    async setProjectPrefs(projectPath, prefs) {
      const act = ++projectAct
      const starred = prefs.pinned !== undefined
      const seq = starred ? ++targetIntent : 0
      if (starred) lastStar = seq
      const project = await requireProject(projectPath)
      const importRoot = typeof prefs.importRoot === 'string' ? importRootFrom(prefs.importRoot, project.path) : prefs.importRoot
      if (importRoot === null && prefs.importRoot !== null) {
        throw failure(
          'validation',
          `The import folder must be inside Assets/, and folder names cannot contain : * ? " < > |, start with a dot, or end with a dot, a space or ~: ${prefs.importRoot}`,
          `导入目录须位于 Assets/ 内，文件夹名不能包含 : * ? " < > |，不能以 . 开头，也不能以 .、空格或 ~ 结尾：${prefs.importRoot}`,
          `インポート先は Assets/ 内にし、フォルダー名には : * ? " < > |、先頭の「.」、末尾の「.」・スペース・「~」を使わないでください：${prefs.importRoot}`
        )
      }
      const key = projectKey(project.path)
      // only a call that names `pinned` changes the default
      let clean: UnityProjectPrefs = { ...DEFAULT_PREFS }
      let unpinned: string[] = []
      let voided = false
      await deps.settings.patchWith((current) => {
        voided = voidedByRemoval(project.path, act)
        if (voided) return null
        const projects = current.unity.projects.map((p) => ({ ...p, prefs: { ...p.prefs } }))
        const existing = projects.find((p) => projectKey(p.path) === key)
        const base = existing?.prefs ?? DEFAULT_PREFS
        const starStands = starred && seq === lastStar
        const movesTarget = starStands && seq > lastTargetChoice
        clean = {
          pinned: starStands ? (prefs.pinned ?? base.pinned) : base.pinned,
          format: prefs.format ?? base.format,
          importRoot: importRoot === undefined ? base.importRoot : importRoot
        }
        unpinned = []
        if (starStands && clean.pinned) {
          for (const other of projects) {
            if (projectKey(other.path) !== key && other.prefs.pinned) {
              other.prefs = { ...other.prefs, pinned: false }
              unpinned.push(other.path)
            }
          }
        }
        if (existing !== undefined) existing.prefs = clean
        else projects.push({ path: project.path, manual: false, prefs: clean })
        // pinning moves a one-click target that names another project, unpinning its project clears it, null stays null
        const oneClick = current.defaults.oneClick
        const named = oneClick.projectPath === null ? null : projectKey(oneClick.projectPath)
        const nextTarget = !movesTarget || named === null ? oneClick.projectPath : clean.pinned ? spell(project.path) : named === key ? null : oneClick.projectPath
        return {
          unity: { projects: projects.map((p) => ({ ...p, path: spell(p.path) })) },
          ...(nextTarget !== oneClick.projectPath ? { defaults: { oneClick: { projectPath: nextTarget } } } : {})
        }
      })
      for (const other of unpinned) await refreshProject(other).catch(() => undefined)
      const updated = (await buildProject(project.path)) ?? { ...project, prefs: clean }
      if (!voidedByRemoval(project.path, act)) remember(updated, true)
      return withCurrentPrefs(updated)
    },

    installPlugin,
    uninstallPlugin,
    pluginDependents,
    installGltfImporter,
    focusEditor,
    planDelivery,
    deliver,

    cancelDelivery(deliveryId, why = 'abandoned') {
      const delivery = store.get(deliveryId)
      if (delivery === null || delivery.status !== 'needs_choice') return delivery
      if (why === 'answered') {
        return persist(
          {
            ...delivery,
            status: 'cancelled',
            decision: null,
            warnings: [
              ...delivery.warnings,
              {
                code: 'superseded',
                zh: '先在云端转换为 FBX，完成后自动重新发送。',
                en: 'The model is converted to FBX in the cloud first, then sent again automatically.',
                ja: 'まずクラウドで FBX に変換し、完了後に自動で送信し直します。'
              }
            ],
            updatedAt: nowIso()
          },
          store.copyKeyOf(delivery.id)
        )
      }
      // files written before the question stay in the project, `decision` marks the question as given up
      const filesKept = delivery.targetDir !== null
      return persist(
        {
          ...delivery,
          status: 'cancelled',
          warnings: filesKept
            ? [
                ...delivery.warnings,
                {
                  code: 'abandoned_files_kept',
                  zh: `已放弃本次发送。已写入的文件仍在项目的 ${delivery.targetDir ?? ''} 中，可重新发送，或在 Unity 中删除该文件夹。`,
                  en: `This send was abandoned. The files already written are still in ${delivery.targetDir ?? ''} in the project. Send again, or delete that folder in Unity.`,
                  ja: `今回の送信は取りやめました。書き込み済みのファイルはプロジェクトの ${delivery.targetDir ?? ''} に残っています。もう一度送信するか、Unity でこのフォルダーを削除してください。`
                }
              ]
            : delivery.warnings,
          updatedAt: nowIso()
        },
        store.copyKeyOf(delivery.id)
      )
    },

    getDelivery(deliveryId) {
      return store.get(deliveryId)
    },

    listDeliveries(filter) {
      const page = store.list(filter)
      if (!listedOnce) return page
      const byFolder = listedByFolder()
      return { ...page, deliveries: page.deliveries.map((delivery) => withHome(byFolder, delivery)) }
    },

    async deliveryHome(deliveryId) {
      const delivery = store.get(deliveryId)
      if (delivery === null) return null
      if (!listedOnce) await service.listProjects(false).catch(() => undefined)
      let now = homeIn(listedByFolder(), delivery)
      if (now === undefined) {
        const project = [...projectCache.values()].find((p) => projectKey(p.path) === projectKey(delivery.projectPath))
        now = { home: project === undefined ? null : { path: project.path, name: project.name }, movedAway: false }
      }
      if (now.home === null) {
        const recorded = store.physicalKeyOf(delivery.id)
        const lost = missing.find((m) => physicalProjectKey(m.path) === recorded)
        if (lost !== undefined) return { home: null, movedAway: false, lostPath: lost.path }
      }
      // The path may hold another project by now. With files written, a sidecar there has to continue this record.
      // Without, the user picks when other deliveries of the asset reached that path.
      if (now.home !== null) {
        if (wroteFiles(delivery)) {
          if (!(await holdsAsset(now.home.path, delivery, new Set([delivery.id])))) return { ...now, notFound: true }
        } else if (store.ofProjectAsset(now.home.path, delivery.assetId).some((d) => d.id !== delivery.id && wroteFiles(d))) {
          return { ...now, notFound: true }
        }
      }
      return now
    },

    deliveriesOfVersion(versionId) {
      return store.ofVersion(versionId)
    },

    async reveal(deliveryId) {
      const delivery = store.get(deliveryId)
      if (delivery === null) throw failure('not_found', `This delivery was not found (${deliveryId})`, '找不到该发送记录', 'この送信履歴が見つかりません')
      const recorded = store.physicalKeyOf(delivery.id)
      const editor =
        recorded === null
          ? deps.bridge.findEditorForProject(delivery.projectPath)
          : (deps.bridge.editors().find((candidate) => physicalProjectKey(candidate.projectPath) === recorded) ??
            (() => {
              const home = listedByFolder().get(recorded)
              return home === undefined ? null : deps.bridge.findEditorForProject(home.path)
            })())
      if (editor === null) {
        throw failure('unsupported', 'The Unity editor of this project is not connected, so the prefab cannot be located', '该项目的 Unity 编辑器未连接，无法在编辑器中定位', 'このプロジェクトの Unity エディターが接続されていないため、エディターで表示できません')
      }
      const prefabPath = delivery.ack?.prefabPath ?? null
      if (prefabPath === null) {
        throw failure('not_found', 'Unity has not returned a prefab for this delivery yet, so it cannot be located', 'Unity 尚未返回该次发送的预制体，无法定位', 'この送信のプレハブがまだ Unity から返されていないため、表示できません')
      }
      // Gone or reloading: the command is not fetched (REVEAL_PICKUP_MS). Busy: a `deferred` ack. Blocked by a modal
      // dialog: silence (REVEAL_TIMEOUT_MS).
      const projectId = physicalProjectKey(editor.projectPath)
      const explain = (thrown: unknown): unknown => {
        const error = toAppError(thrown)
        if (error.kind === 'timeout' && detailsOf(error)['reason'] === 'not_picked_up') {
          return failure(
            'timeout',
            'The Unity editor is not responding. It may be closed or recompiling scripts. Try again later',
            'Unity 编辑器无响应，可能已关闭或正在重新编译脚本，请稍后重试',
            'Unity エディターが応答しません。閉じられたか、スクリプトを再コンパイル中の可能性があります。しばらくしてからもう一度お試しください',
            { retryable: true, details: { reason: 'not_picked_up' } }
          )
        }
        if (error.kind === 'cancelled' && detailsOf(error)['reason'] === 'quit') {
          return failure('unsupported', 'The Unity editor was closed, so the prefab cannot be located', 'Unity 编辑器已关闭，无法在编辑器中定位', 'Unity エディターが閉じられたため、エディターで表示できません', { details: { reason: 'quit' } })
        }
        if (error.kind === 'timeout') {
          return failure('timeout', 'The Unity editor did not answer in time. Check it for an open dialog or a long operation', 'Unity 编辑器响应超时，请检查是否有未关闭的对话框或正在进行的操作', 'Unity エディターの応答がタイムアウトしました。ダイアログが開いていないか、時間のかかる処理が実行中でないか確認してください', { retryable: true })
        }
        return thrown
      }
      const command = deps.bridge.sendCommand(editor.editorId, { type: 'select', deliveryId, manifestPath: prefabPath }, REVEAL_TIMEOUT_MS, { pickupTimeoutMs: REVEAL_PICKUP_MS })
      let stopListening: () => void = () => undefined
      let ack: AckRequest
      try {
        ack = await new Promise<AckRequest>((resolve, reject) => {
          stopListening = deps.bridge.on('ack', (from, a) => {
            // this delivery is already imported, so its `deferred` ack belongs to a `select`
            if (a.status !== 'deferred' || a.deliveryId !== deliveryId || physicalProjectKey(from.projectPath) !== projectId) return
            const reason = (Object.hasOwn(BUSY_REASON, a.error) ? BUSY_REASON[a.error] : undefined) ?? { zh: '正忙', en: 'is busy', ja: 'は使用中です' }
            reject(
              failure(
                'unsupported',
                `The Unity editor ${reason.en}. The prefab will be selected once the editor is ready`,
                `Unity 编辑器${reason.zh}，暂时无法定位，空闲后将自动选中该预制体`,
                `Unity エディター${reason.ja}。まだ表示できませんが、準備ができると、このプレハブが自動的に選択されます`,
                { retryable: true, details: { reason: a.error } }
              )
            )
          })
          command.then(resolve, (thrown: unknown) => reject(explain(thrown)))
        })
      } finally {
        stopListening()
      }
      if (ack.status === 'failed') {
        throw failure('not_found', `The prefab was not found in Unity: ${ack.error}`, `Unity 中找不到该预制体：${ack.error}`, `Unity でこのプレハブが見つかりませんでした：${ack.error}`)
      }
    },

    deliveredAssetIds(projectPath) {
      return store.deliveredAssetIds(projectPath)
    },

    onDelivery(listener) {
      deliveryListeners.add(listener)
      return () => {
        deliveryListeners.delete(listener)
      }
    },

    onProjectChanged(listener) {
      projectListeners.add(listener)
      return () => {
        projectListeners.delete(listener)
      }
    },

    async openHub() {
      const exe = findUnityHub(hubConfigDirs)
      if (exe === null || !openUnityHub(exe)) {
        throw failure('not_found', 'Unity Hub was not found on this computer. Download it from unity.com.', '未在本机找到 Unity Hub，请从 unity.com 下载安装。', 'この PC に Unity Hub が見つかりませんでした。unity.com からダウンロードしてインストールしてください。')
      }
    },

    connectProject: (projectPath, purpose) => connector.connect(projectPath, purpose),
    connectState: (projectPath) => connector.state(projectPath),
    cancelConnect: (projectPath) => connector.cancel(projectPath),
    onConnectProgress(listener) {
      connectListeners.add(listener)
      return () => {
        connectListeners.delete(listener)
      }
    }
  }

  // 「连接此项目」(connect.ts)
  const connectListeners = new Set<Listener<ConnectProgress>>()
  /** Number of target choices received so far. */
  const targetChoice = (): string => String(targetIntent)
  const saveAsDefault = async (projectPath: string, choice: string): Promise<boolean> => {
    const key = projectKey(projectPath)
    let unpinned: string[] = []
    let saved = false
    await deps.settings.patchWith((current) => {
      const claimedAt = defaultClaims.get(choice)
      saved = targetChoice() === choice && (claimedAt === undefined || !voidedByRemoval(projectPath, claimedAt))
      if (!saved) return null
      lastStar = Math.max(lastStar, Number(choice))
      lastTargetChoice = Math.max(lastTargetChoice, Number(choice))
      const projects = current.unity.projects.map((p) => ({ ...p, prefs: { ...p.prefs, pinned: projectKey(p.path) === key } }))
      if (!projects.some((p) => projectKey(p.path) === key)) projects.push({ path: projectPath, manual: true, prefs: { ...DEFAULT_PREFS, pinned: true } })
      unpinned = current.unity.projects.filter((p) => p.prefs.pinned && projectKey(p.path) !== key).map((p) => p.path)
      return {
        unity: { projects: projects.map((p) => ({ ...p, path: spell(p.path) })) },
        defaults: { oneClick: { enabled: true, deliver: true, projectPath: spell(projectPath) } }
      }
    })
    if (!saved) return false
    for (const other of unpinned) await refreshProject(other).catch(() => undefined)
    await refreshProject(projectPath).catch(() => undefined)
    return true
  }
  const connector = createConnector({
    inspect: (projectPath) => buildProject(projectPath),
    installPlugin: (projectPath) => installPlugin(projectPath, 'auto'),
    installGltf: (projectPath) => installGltfImporter(projectPath),
    focusEditor: (projectPath) => focusEditor(projectPath),
    findEditor: (projectPath) => deps.bridge.findEditorForProject(projectPath),
    waitForEditor: (projectPath, predicate, timeoutMs) => deps.bridge.waitForEditor(projectPath, predicate, timeoutMs),
    async findExecutable(project) {
      if (project.editor === null) return null
      const instance = await readEditorInstance(project.path).catch(() => null)
      return findEditorExecutable(project.editor, {
        lastUsed: instance?.appPath ? { exe: instance.appPath, version: instance.version } : null,
        cliEditors: () => (unityCli === null ? Promise.resolve([]) : unityCli.editors()),
        installDirs: editorInstallDirs
      })
    },
    ...(deps.startGuard === undefined
      ? {}
      : {
          mayStart: createStartGuard({
            ...deps.startGuard,
            hubProjects: async () => (await readHubProjects(hubConfigDirs, { cli: unityCli === null ? null : () => unityCli.projects() })).map((hint) => hint.path)
          })
        }),
    launch: (exe, projectPath) => {
      log.info('connect: starting the editor', { project: projectPath, exe })
      return launchEditor(exe, projectPath, deps.editorEnv ?? {})
    },
    saveAsDefault,
    remember: async (projectPath) => {
      await service.addProject(projectPath)
    },
    choice: targetChoice,
    claim: () => {
      const seq = String(++targetIntent)
      defaultClaims.set(seq, ++projectAct)
      return seq
    },
    now: () => deps.clock.now(),
    emit: (progress) => {
      for (const listener of [...connectListeners]) listener(progress)
    },
    log
  })
  return service
}
