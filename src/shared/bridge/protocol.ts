// Unity bridge wire protocol v1. Field names match the C# classes in unity/com.modelwright.bridge/Editor/Core/
// BridgeCore.cs. The plugin is an HTTP client of the app's loopback server: register, long-poll, ack.
//
// Unity's JsonUtility writes every public field ("" and [] when unset), ignores unknown fields, leaves absent ones at
// 0 / false / null, and has no dictionaries, nullables or top-level arrays. Fields added later have zod defaults.

import { z } from 'zod'

/** Checked on register, HTTP 426 when it differs. */
export const BRIDGE_PROTOCOL = 1
/** Below the Windows dynamic port range. Any free port is used when it is taken. */
export const DEFAULT_BRIDGE_PORT = 23610
export const BRIDGE_HOST = '127.0.0.1'
export const BRIDGE_PACKAGE_NAME = 'com.modelwright.bridge'
export const BRIDGE_DISCOVERY_FILE = 'bridge.json'
export const BRIDGE_DISCOVERY_DIR = '.modelwright'
export const BRIDGE_POLL_TIMEOUT_SEC = 25
export const BRIDGE_POLL_MAX_SEC = 55

export const BRIDGE_STATUS = {
  noCommands: 204,
  accepted: 202,
  unauthorized: 401,
  /** Origin header present, or Host not loopback. */
  forbidden: 403,
  /** Unknown editor id: register again. */
  gone: 410,
  upgradeRequired: 426
} as const

// Routes, all with `Authorization: Bearer <token>`. {id} = editorId.
//   POST /v1/editors/register             RegisterRequest → RegisterResponse
//   GET  /v1/editors/{id}/poll            ?wait=<seconds> → PollResponse or 204
//   POST /v1/editors/{id}/ack             AckRequest
//   POST /v1/editors/{id}/state           StateRequest
//   POST /v1/editors/{id}/bye             ByeRequest, once from `EditorApplication.quitting`, not on a domain reload
//   GET  /v1/library                      ?q=&offset=&limit=&editorId= → LibraryPage
//   GET  /v1/library/{assetId}/thumbnail  PNG
//   POST /v1/deliveries                   DeliveryRequest → 202 when the task was created

export interface DiscoveryFile {
  protocol: number
  base_url: string
  port: number
  /** 48 hex chars, new on every app start */
  token: string
  pid: number
  app_version: string
  started_at: string
}

// enumerations, strings on the wire

export type BridgeRenderPipeline = 'builtin' | 'urp' | 'hdrp' | 'custom'
export type BridgeGltfImporter = 'gltfast' | 'unitygltf' | 'none'
export type EditorStateName = 'ready' | 'compiling' | 'playing' | 'importing'
export type BridgeCommandType = 'import' | 'ping' | 'refresh' | 'installGltf' | 'select'
// `deferred` (compiling or in play mode) does not complete a command. An `import` answers `ok` when the command was
// already completed and its ack got lost. `installGltf` answers `ok` once the package is added, usually before the
// domain reload.
export type BridgeAckStatus = 'imported' | 'failed' | 'deferred' | 'needs_gltf_importer' | 'ok'
/** Prefix of a failed import ack's `error`: the sidecar already belongs to a later delivery. */
export const SUPERSEDED_ACK = 'superseded'
export type BridgeAssetKind = 'static' | 'rigged' | 'animated'

export function isTerminalAck(status: BridgeAckStatus): boolean {
  return status !== 'deferred'
}

// plugin → app

export interface RegisterRequest {
  /** Random, kept in SessionState: the same across domain reloads of one editor process. */
  sessionId: string
  projectPath: string
  projectName: string
  /** e.g. "2022.3.62f3", "6000.3.25f1", "2022.3.61t8" (Tuanjie) */
  unityVersion: string
  isTuanjie: boolean
  renderPipeline: BridgeRenderPipeline
  colorSpace: string
  buildTarget: string
  pluginVersion: string
  protocol: number
  pid: number
  gltfImporter: BridgeGltfImporter
  gltfImporterVersion: string
  importRoot: string
  state: EditorStateName
  /** Plugin setting "贴图最大尺寸" in pixels, 0 = unset or an older plugin. */
  maxTextureSize: number
}

export const BRIDGE_COLLIDER_KINDS = ['box', 'sphere', 'capsule', 'mesh', 'convex', 'other'] as const
export type BridgeColliderKind = (typeof BRIDGE_COLLIDER_KINDS)[number]
/** `none`: no Avatar asset (static models, GLB). `invalid`: Unity cannot use the one it built. */
export type BridgeAvatarKind = 'none' | 'invalid' | 'generic' | 'humanoid'

export interface AckInspection {
  /** 1 = measured, 0 = not measured (all fields zero) */
  version: number
  rootPosition: number[]
  /** Local rotation, Euler degrees [x, y, z] */
  rootRotation: number[]
  rootScale: number[]
  materialSlots: number
  emptySlots: number
  /** Materials without a usable shader (missing, error shader, other render pipeline), at most 8 names. */
  brokenMaterials: string[]
  lodLevels: number
  colliders: string[]
  staticFlags: boolean
  avatar: string
  animatorController: boolean
  animationClips: number
  /** 0 = none, or an older plugin */
  clothVertices: number
  /** Rest-pose size / bound size: 1 = sound, above 1.3 = torn, 0 = not skinned, or an older plugin. */
  skinStretch: number
  /** 0 = none, or an older plugin */
  faceVertices: number
}

export interface AckRequest {
  commandId: string
  deliveryId: string
  status: BridgeAckStatus
  error: string
  prefabPath: string
  modelPath: string
  warnings: string[]
  durationMs: number
  triangles: number
  vertices: number
  materials: number
  placed: boolean
  playground?: boolean
  updatedInScene?: boolean
  /** Renderer bounds [x, y, z] in metres after import, [] = not measured. */
  boundsSize: number[]
  inspection: AckInspection | null
  notes?: AckNote[]
}

/** `legacy_material_kept`, `legacy_controller_kept`: assets generated by an older plugin, left unchanged. */
export interface AckNote {
  code: string
  paths: string[]
  text: string
}

export interface StateRequest {
  state: EditorStateName
  /** `Scene.name`, "" when untitled */
  activeScene: string
  gltfImporter: BridgeGltfImporter
  gltfImporterVersion: string
  renderPipeline: BridgeRenderPipeline
}

export interface DeliveryRequest {
  editorId: string
  assetId: string
  placeInScene: boolean
}

export interface ByeRequest {
  reason: string
}

// app → plugin

export interface RegisterResponse {
  editorId: string
  pollTimeoutSec: number
  appVersion: string
  minPluginVersion: string
  latestPluginVersion: string
}

/** Delivered at least once, the plugin de-duplicates on the last 64 ids. */
export interface BridgeCommand {
  id: string
  type: BridgeCommandType
  deliveryId?: string
  /** `import`: the sidecar, project-relative. `select`: the asset to select, i.e. the prefab path from the ack. */
  manifestPath?: string
  placeInScene?: boolean
  select?: boolean
  ping?: boolean
  frame?: boolean
  /** `installGltf`: e.g. "com.unity.cloud.gltfast@6.14.1" */
  packageId?: string
}

export interface PollResponse {
  commands: BridgeCommand[]
}

export interface LibraryItem {
  id: string
  name: string
  kind: BridgeAssetKind
  thumbnailPath: string
  createdAt: string
  triangles: number
  delivered: boolean
}

export interface LibraryPage {
  items: LibraryItem[]
  total: number
}

// validation of plugin bodies

const renderPipeline = z.enum(['builtin', 'urp', 'hdrp', 'custom'])
const gltfImporter = z.enum(['gltfast', 'unitygltf', 'none'])
const editorState = z.enum(['ready', 'compiling', 'playing', 'importing'])

export const registerRequestSchema: z.ZodType<RegisterRequest> = z.object({
  sessionId: z.string().min(1),
  projectPath: z.string().min(1),
  projectName: z.string(),
  unityVersion: z.string(),
  isTuanjie: z.boolean(),
  renderPipeline,
  colorSpace: z.string(),
  buildTarget: z.string(),
  pluginVersion: z.string(),
  protocol: z.number().int(),
  pid: z.number().int(),
  gltfImporter,
  gltfImporterVersion: z.string(),
  importRoot: z.string(),
  state: editorState,
  maxTextureSize: z.number().int().nonnegative().default(0)
})

/** Unreadable fields fall back to zero values and an unreadable block to null, the ack stays valid. */
const ackInspectionSchema: z.ZodType<AckInspection | null> = z
  .object({
    version: z.number().catch(0),
    rootPosition: z.array(z.number()).catch([]),
    rootRotation: z.array(z.number()).catch([]),
    rootScale: z.array(z.number()).catch([]),
    materialSlots: z.number().catch(0),
    emptySlots: z.number().catch(0),
    brokenMaterials: z.array(z.string()).catch([]),
    lodLevels: z.number().catch(0),
    colliders: z.array(z.string()).catch([]),
    staticFlags: z.boolean().catch(false),
    avatar: z.string().catch(''),
    animatorController: z.boolean().catch(false),
    animationClips: z.number().catch(0),
    clothVertices: z.number().catch(0),
    skinStretch: z.number().catch(0),
    faceVertices: z.number().catch(0)
  })
  .nullable()
  .catch(null)

const ackNotesSchema: z.ZodType<AckNote[] | undefined> = z
  .array(z.unknown())
  .optional()
  .catch(undefined)
  .transform((raw) => {
    if (raw === undefined) return undefined
    const notes: AckNote[] = []
    for (const item of raw) {
      const parsed = z.object({ code: z.string().min(1), paths: z.array(z.string()).catch([]), text: z.string().catch('') }).safeParse(item)
      if (parsed.success) notes.push(parsed.data)
    }
    return notes
  })

/** Sent by older plugins as a warning when an instance in the scene was updated. */
const IN_SCENE_UPDATE_WARNINGS: readonly string[] = ['场景里已有该预制体实例，未重复放置', 'An instance of this prefab is already in the scene; not placed again']

export function inSceneUpdate(ack: { warnings: readonly string[]; updatedInScene?: boolean }): { warnings: string[]; updatedInScene: boolean } {
  const warnings = ack.warnings.filter((warning) => !IN_SCENE_UPDATE_WARNINGS.includes(warning.trim()))
  return { warnings, updatedInScene: ack.updatedInScene === true || warnings.length < ack.warnings.length }
}

export const ackRequestSchema: z.ZodType<AckRequest> = z.object({
  commandId: z.string().min(1),
  deliveryId: z.string().default(''),
  status: z.enum(['imported', 'failed', 'deferred', 'needs_gltf_importer', 'ok']),
  error: z.string().default(''),
  prefabPath: z.string().default(''),
  modelPath: z.string().default(''),
  warnings: z.array(z.string()).default([]),
  durationMs: z.number().default(0),
  triangles: z.number().default(0),
  vertices: z.number().default(0),
  materials: z.number().default(0),
  placed: z.boolean().default(false),
  playground: z.boolean().optional(),
  updatedInScene: z.boolean().optional(),
  boundsSize: z.array(z.number()).default([]),
  inspection: ackInspectionSchema.default(null),
  notes: ackNotesSchema
})

export const stateRequestSchema: z.ZodType<StateRequest> = z.object({
  state: editorState,
  activeScene: z.string(),
  gltfImporter,
  gltfImporterVersion: z.string(),
  renderPipeline
})

export const deliveryRequestSchema: z.ZodType<DeliveryRequest> = z.object({
  editorId: z.string().min(1),
  assetId: z.string().min(1),
  placeInScene: z.boolean()
})

export const byeRequestSchema: z.ZodType<ByeRequest> = z.object({
  reason: z.string().max(64).default('quit')
})
