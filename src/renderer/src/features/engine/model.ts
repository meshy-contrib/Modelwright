// The service level mirrors `UnityService.prepare` in main.

import { inSceneUpdate } from '@shared/bridge/protocol'
import type { AppError } from '@shared/common'
import type {
  ConnectedEditor,
  Delivery,
  DeliveryOptions,
  DeliveryStatus,
  DeliveryWarning,
  DeliveryWarningCode,
  FormatChoice,
  FormatDecision,
  ProjectProblem,
  ServiceLevel,
  UnityProject
} from '@shared/domain/engine'
import { sameProject } from '@/stores'

export function editorOf(project: UnityProject, editors: readonly ConnectedEditor[]): ConnectedEditor | null {
  return (
    editors.find((editor) => project.connectedEditorId !== null && editor.editorId === project.connectedEditorId) ??
    editors.find((editor) => sameProject(editor.projectPath, project.path)) ??
    null
  )
}

export function projectLevel(project: UnityProject, editor: ConnectedEditor | null): ServiceLevel {
  if (editor !== null && !editor.needsUpgrade) return 'B'
  return project.plugin.installed ? 'A1' : 'A0'
}

/** Default target, connected, most recently used, name. Same order as main. */
export function sortProjects(projects: readonly UnityProject[]): UnityProject[] {
  const stamp = (p: UnityProject): number => Math.max(p.lastDeliveryAt === null ? 0 : Date.parse(p.lastDeliveryAt) || 0, p.hub?.lastModified ?? 0)
  return [...projects].sort((a, b) => {
    if (a.prefs.pinned !== b.prefs.pinned) return a.prefs.pinned ? -1 : 1
    const connected = Number(b.connectedEditorId !== null) - Number(a.connectedEditorId !== null)
    if (connected !== 0) return connected
    const recent = stamp(b) - stamp(a)
    return recent !== 0 ? recent : a.name.localeCompare(b.name)
  })
}

export type DisconnectReason =
  | 'unsupported' // editor older than 2022.3
  | 'bridge_off' // the app's own server is not listening
  | 'no_plugin'
  | 'plugin_too_old'
  | 'closed'
  | 'stale_lock' // closed, lock file left by a crash
  | 'open_waiting' // plugin not registered yet

export function disconnectReason(project: UnityProject, bridgeRunning: boolean): DisconnectReason {
  if (project.editor !== null && !project.supported) return 'unsupported'
  if (!project.plugin.installed) return 'no_plugin'
  if (project.plugin.state === 'too_old') return 'plugin_too_old'
  if (!bridgeRunning) return 'bridge_off'
  if (project.openState === 'open') return 'open_waiting'
  return project.openState === 'stale-lock' ? 'stale_lock' : 'closed'
}

/**
 * Plugin files on disk the running editor has not loaded yet. `reload`: another version. `unload`: files removed, the
 * plugin still runs.
 */
export type PluginPending = { kind: 'reload'; version: string } | { kind: 'unload' } | null

export function pluginPending(project: UnityProject): PluginPending {
  const { pendingReload, fileVersion } = project.plugin
  if (pendingReload !== true) return null
  return fileVersion === null || fileVersion === undefined ? { kind: 'unload' } : { kind: 'reload', version: fileVersion }
}

export type PluginAction = 'install' | 'upgrade' | 'must_upgrade' | null

/** `plugin.state` is the version Unity runs, files on disk count too. */
export function pluginAction(project: UnityProject): PluginAction {
  const pending = pluginPending(project)
  if (pending?.kind === 'unload') return null
  if (pending?.kind === 'reload' && pending.version === project.plugin.bundledVersion) return null
  switch (project.plugin.state) {
    case 'not_installed':
      return 'install'
    case 'outdated':
      return 'upgrade'
    case 'too_old':
      return 'must_upgrade'
    case 'up_to_date':
    case 'newer':
      return null
  }
}

/** `plugin_pending_reload` has its own lines on the card. */
export function listedProblems(project: UnityProject): ProjectProblem[] {
  return project.problems.filter((problem) => problem.code !== 'plugin_pending_reload')
}

// deliveries

export type DeliveryPhase =
  | 'active'
  | 'question'
  | 'imported'
  | 'written' // files in place, Unity imports them later (levels A0 / A1)
  | 'failed'
  | 'cancelled'

export function deliveryPhase(status: DeliveryStatus): DeliveryPhase {
  switch (status) {
    case 'pending':
    case 'preparing':
    case 'writing':
    case 'notified':
    case 'deferred':
      return 'active'
    case 'needs_choice':
      return 'question'
    case 'imported':
      return 'imported'
    case 'written':
      return 'written'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
  }
}

/** An abandoned delivery is cancelled and keeps its `decision`. */
export function givenUpQuestion(delivery: Pick<Delivery, 'status' | 'decision'>): FormatDecision | null {
  return delivery.status === 'cancelled' ? delivery.decision : null
}

export function warningOf(warnings: readonly DeliveryWarning[], code: DeliveryWarningCode): DeliveryWarning | null {
  return warnings.find((warning) => warning.code === code) ?? null
}

/** Absolute; null before the target is planned. */
export function deliveryFolder(delivery: Pick<Delivery, 'projectPath' | 'targetDir' | 'home' | 'movedAway' | 'status' | 'files' | 'revision'>): string | null {
  if (delivery.targetDir === null) return null
  // stopped before a new folder was written; a failed update has no files either, but its folder exists
  if ((delivery.status === 'failed' || delivery.status === 'cancelled') && delivery.files.length === 0 && delivery.revision <= 1) return null
  // the old path may hold another project
  if (delivery.home === null && delivery.movedAway === true) return null
  const projectPath = delivery.home?.path ?? delivery.projectPath
  const separator = projectPath.includes('\\') ? '\\' : '/'
  const root = projectPath.replace(/[\\/]+$/, '')
  return `${root}${separator}${delivery.targetDir.split('/').join(separator)}`
}

/** A busy editor answers `unsupported` + `retryable` and selects the prefab later. */
export function isRevealDeferred(error: AppError): boolean {
  return error.kind === 'unsupported' && error.retryable
}

export function rememberedFormat(choice: FormatChoice): 'fbx' | 'obj' | 'glb' | null {
  switch (choice) {
    case 'cloud-fbx':
      return 'fbx'
    case 'local-obj':
      return 'obj'
    case 'glb-generic':
      return 'glb'
    case 'install-gltfast':
      return null
  }
}

/** Texture importer sizes, px. */
export const TEXTURE_SIZES = [512, 1024, 2048, 4096] as const

export const COLLIDER_MODES = ['auto', 'none', 'box', 'capsule', 'convex', 'mesh', 'project'] as const satisfies ReadonlyArray<DeliveryOptions['collider']>

export const DELIVERY_FORMATS = ['auto', 'glb', 'fbx', 'obj'] as const satisfies ReadonlyArray<DeliveryOptions['format']>

/** Plugins before 0.1.28 do not report whether the playground opened. */
export function playgroundNextKey(
  ack: { playground?: boolean },
  askedPlayground: boolean
): 'receipt.playgroundNext' | 'receipt.playgroundRecover' | null {
  if (!askedPlayground) return null
  if (ack.playground === true) return 'receipt.playgroundNext'
  if (ack.playground === false) return 'receipt.playgroundRecover'
  return null
}

/** Playground, open scene (`placed`) or neither, as reported by the plugin. */
export function sceneReceiptKey(
  ack: { placed: boolean; playground?: boolean; updatedInScene?: boolean; warnings?: readonly string[] },
  askedPlayground = false
): 'receipt.playground' | 'receipt.playgroundNot' | 'receipt.placed' | 'receipt.updatedInScene' | 'receipt.notPlaced' {
  if (ack.playground === true) return 'receipt.playground'
  // unsaved scene, Play Mode or an error; absent before plugin 0.1.28
  if (askedPlayground && ack.playground === false) return 'receipt.playgroundNot'
  if (ack.placed) return 'receipt.placed'
  return inSceneUpdate({ warnings: ack.warnings ?? [], updatedInScene: ack.updatedInScene }).updatedInScene ? 'receipt.updatedInScene' : 'receipt.notPlaced'
}

export function pluginWarningsOf(ack: { warnings: readonly string[] } | null): string[] {
  return ack === null ? [] : inSceneUpdate(ack).warnings
}
