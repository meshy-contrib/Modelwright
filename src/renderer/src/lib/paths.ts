import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import type { AssetId, FolderId, VersionId } from '@shared/common'
import { isId } from '@shared/common'
import type { Model3dProviderId } from '@shared/domain/provider'

export const ROUTES = {
  home: '/home',
  workspace: '/workspace',
  assets: '/assets',
  engine: '/engine',
  settings: '/settings',
  onboarding: '/onboarding'
} as const

export type RouteName = keyof typeof ROUTES

export const PRIMARY_ROUTES = ['home', 'workspace', 'assets', 'engine'] as const satisfies readonly RouteName[]

export const WORKSPACE_MODULES = ['generate', 'parts', 'assemble', 'texture', 'remesh', 'rig', 'motion', 'postprocess', 'playground', 'range'] as const
export type WorkspaceModule = (typeof WORKSPACE_MODULES)[number]

export interface WorkspaceTarget {
  assetId?: AssetId | null
  versionId?: VersionId | null
  module?: WorkspaceModule | null
}

function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, value)
  }
  const text = query.toString()
  return text === '' ? path : `${path}?${text}`
}

/** `/workspace?asset=…&version=…&module=…` */
export function workspacePath(target: WorkspaceTarget = {}): string {
  return withQuery(ROUTES.workspace, { asset: target.assetId, version: target.versionId, module: target.module })
}

/** `inbox` = 未归类 */
export function assetsPath(target: { assetId?: AssetId | null; folder?: FolderId | 'inbox' | null } = {}): string {
  return withQuery(ROUTES.assets, { asset: target.assetId, folder: target.folder })
}

const ENGINE_VIEWS = ['history'] as const
export type EngineView = (typeof ENGINE_VIEWS)[number]

export interface EngineTarget {
  projectPath?: string | null
  view?: EngineView | null
}

export function enginePath(target: EngineTarget = {}): string {
  return withQuery(ROUTES.engine, { project: target.projectPath, view: target.view })
}

const SETTINGS_SECTIONS = ['providers', 'image', 'llm', 'network', 'library', 'defaults', 'naming', 'presets', 'general', 'about'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/** `provider`: the card of 生成服务 to scroll to. */
export function settingsPath(section?: SettingsSection | null, provider?: Model3dProviderId): string {
  return withQuery(ROUTES.settings, { section, provider })
}

function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : null
}

export interface WorkspaceLocation {
  assetId: AssetId | null
  versionId: VersionId | null
  module: WorkspaceModule | null
}

/**
 *   setWhere({ versionId })        // merges: keeps asset and module
 *   setWhere({ assetId: null })    // null clears a parameter
 *
 * Replaces the history entry by default.
 */
export function useWorkspaceLocation(): [WorkspaceLocation, (next: WorkspaceTarget, options?: { replace?: boolean }) => void] {
  const [params, setParams] = useSearchParams()
  const asset = params.get('asset')
  const version = params.get('version')
  const moduleParam = params.get('module')
  const location = useMemo<WorkspaceLocation>(
    () => ({
      assetId: isId('ast', asset) ? asset : null,
      versionId: isId('ver', version) ? version : null,
      module: oneOf(WORKSPACE_MODULES, moduleParam)
    }),
    [asset, version, moduleParam]
  )
  const update = useCallback(
    (next: WorkspaceTarget, options?: { replace?: boolean }) => {
      setParams(
        (previous) => {
          const merged = new URLSearchParams(previous)
          const put = (key: string, value: string | null | undefined): void => {
            if (value === undefined) return
            if (value === null || value === '') merged.delete(key)
            else merged.set(key, value)
          }
          put('asset', next.assetId)
          put('version', next.versionId)
          put('module', next.module)
          return merged
        },
        { replace: options?.replace ?? true }
      )
    },
    [setParams]
  )
  return [location, update]
}

export function useAssetsLocation(): [AssetId | null, (assetId: AssetId | null) => void] {
  const [params, setParams] = useSearchParams()
  const asset = params.get('asset')
  const assetId = isId('ast', asset) ? asset : null
  const update = useCallback(
    (next: AssetId | null) => {
      setParams(
        (previous) => {
          const merged = new URLSearchParams(previous)
          if (next === null) merged.delete('asset')
          else merged.set('asset', next)
          return merged
        },
        { replace: true }
      )
    },
    [setParams]
  )
  return [assetId, update]
}

/** `?folder=`, a folder id or `inbox`; absent = the whole library. Replaces the history entry. */
export function useAssetsFolder(): [FolderId | 'inbox' | null, (folder: FolderId | 'inbox' | null) => void] {
  const [params, setParams] = useSearchParams()
  const raw = params.get('folder')
  const folder: FolderId | 'inbox' | null = raw === 'inbox' ? 'inbox' : isId('fld', raw) ? raw : null
  const update = useCallback(
    (next: FolderId | 'inbox' | null) => {
      setParams(
        (previous) => {
          const merged = new URLSearchParams(previous)
          if (next === null) merged.delete('folder')
          else merged.set('folder', next)
          return merged
        },
        { replace: true }
      )
    },
    [setParams]
  )
  return [folder, update]
}

export function useSettingsSection(): [SettingsSection | null, (section: SettingsSection) => void] {
  const [params, setParams] = useSearchParams()
  const section = oneOf(SETTINGS_SECTIONS, params.get('section'))
  const update = useCallback(
    (next: SettingsSection) => {
      setParams({ section: next }, { replace: true })
    },
    [setParams]
  )
  return [section, update]
}

export function useEngineLocation(): string | null {
  const [params] = useSearchParams()
  const project = params.get('project')
  return project !== null && project !== '' ? project : null
}

export function useEngineView(): [EngineView | null, (view: EngineView | null) => void] {
  const [params, setParams] = useSearchParams()
  const view = oneOf(ENGINE_VIEWS, params.get('view'))
  const update = useCallback(
    (next: EngineView | null) => {
      setParams(
        (previous) => {
          const merged = new URLSearchParams(previous)
          if (next === null) merged.delete('view')
          else merged.set('view', next)
          return merged
        },
        { replace: true }
      )
    },
    [setParams]
  )
  return [view, update]
}
