import { useMemo } from 'react'
import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { BridgeStatus, ConnectedEditor, Delivery, EngineState, MissingProject, UnityProject } from '@shared/domain/engine'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import type { LoadStatus } from './registry'
import { registerReset } from './registry'
import { useSettingsStore } from './settings'

export const RECENT_DELIVERIES = 50

// Windows spells one folder in several ways (case, slashes, trailing separator), so projects match by `projectKey`.
// The spelling known first is kept.

export function projectKey(path: string): string {
  const key = path.replace(/\\/g, '/').toLowerCase()
  // "d:/" is a drive root and keeps its slash
  return key.length > 3 ? key.replace(/\/+$/, '') : key
}

export function sameProject(a: string | null | undefined, b: string | null | undefined): boolean {
  return a !== null && a !== undefined && b !== null && b !== undefined && projectKey(a) === projectKey(b)
}

export function findProject<T extends { path: string }>(projects: readonly T[], path: string | null | undefined): T | undefined {
  if (path === null || path === undefined || path === '') return undefined
  const key = projectKey(path)
  return projects.find((project) => project.path === path) ?? projects.find((project) => projectKey(project.path) === key)
}

function sameFolder(known: UnityProject, news: UnityProject): UnityProject {
  if (known.path === news.path) return news
  // a name that differs only in case comes from the other spelling
  return { ...news, path: known.path, name: news.name.toLowerCase() === known.name.toLowerCase() ? known.name : news.name }
}

/** One entry per folder: the first spelling, the latest facts; connected or pinned when either entry is. */
export function mergeProjects(known: readonly UnityProject[], listed: readonly UnityProject[]): UnityProject[] {
  const spelling = new Map(known.map((project) => [projectKey(project.path), project]))
  const out = new Map<string, UnityProject>()
  for (const project of listed) {
    const key = projectKey(project.path)
    const twin = out.get(key)
    if (twin === undefined) {
      const before = spelling.get(key)
      out.set(key, before === undefined ? project : sameFolder(before, project))
      continue
    }
    const merged = sameFolder(twin, project)
    out.set(key, {
      ...merged,
      connectedEditorId: merged.connectedEditorId ?? twin.connectedEditorId,
      lastDeliveryAt: (merged.lastDeliveryAt ?? '') >= (twin.lastDeliveryAt ?? '') ? merged.lastDeliveryAt : twin.lastDeliveryAt,
      prefs: merged.prefs.pinned === twin.prefs.pinned ? merged.prefs : { ...merged.prefs, pinned: true }
    })
  }
  return [...out.values()]
}

interface EngineStoreState {
  engine: EngineState | null
  status: LoadStatus
  error: AppError | null
  projects: UnityProject[]
  /** Remembered in the settings, but the folder is no project any more. */
  missingProjects: MissingProject[]
  projectsStatus: LoadStatus
  projectsError: AppError | null
  /** Newest first. */
  deliveries: Delivery[]
  deliveriesStatus: LoadStatus
  load: () => Promise<void>
  refreshProjects: (rescan?: boolean) => Promise<void>
  refreshDeliveries: () => Promise<void>
  applyState: (state: EngineState) => void
  applyProject: (project: UnityProject) => void
  applyDelivery: (delivery: Delivery) => void
}

const initial = {
  engine: null,
  status: 'idle' as LoadStatus,
  error: null,
  projects: [] as UnityProject[],
  missingProjects: [] as MissingProject[],
  projectsStatus: 'idle' as LoadStatus,
  projectsError: null,
  deliveries: [] as Delivery[],
  deliveriesStatus: 'idle' as LoadStatus
}

let projectsRequest = 0
let deliveriesRequest = 0

export const useEngineStore = create<EngineStoreState>()((set, get) => ({
  ...initial,
  load: async () => {
    set({ status: get().engine === null ? 'loading' : 'ready', error: null })
    void get().refreshProjects(false)
    void get().refreshDeliveries()
    try {
      const engine = await invoke('engine:state')
      if (get().engine === null) set({ engine, status: 'ready' })
      else set({ status: 'ready' })
    } catch (thrown) {
      set({ status: 'error', error: asAppError(thrown) })
    }
  },
  refreshProjects: async (rescan = false) => {
    const request = ++projectsRequest
    set({ projectsStatus: 'loading', projectsError: null })
    try {
      const { projects, missing } = await invoke('engine:projects', { refresh: rescan })
      if (request === projectsRequest) set({ projects: mergeProjects(get().projects, projects), missingProjects: missing, projectsStatus: 'ready' })
    } catch (thrown) {
      if (request === projectsRequest) set({ projectsStatus: 'error', projectsError: asAppError(thrown) })
    }
  },
  refreshDeliveries: async () => {
    const request = ++deliveriesRequest
    try {
      const page = await invoke('engine:deliveries', { projectPath: null, assetId: null, offset: 0, limit: RECENT_DELIVERIES })
      if (request !== deliveriesRequest) return
      set({ deliveries: page.deliveries, deliveriesStatus: 'ready' })
    } catch {
      if (request === deliveriesRequest) set({ deliveriesStatus: 'error' })
    }
  },
  applyState: (engine) => set({ engine, status: 'ready', error: null }),
  applyProject: (project) => {
    const { projects } = get()
    const known = findProject(projects, project.path)
    set({ projects: known === undefined ? [...projects, project] : projects.map((p) => (p === known ? sameFolder(known, project) : p)) })
  },
  applyDelivery: (delivery) => {
    const { deliveries } = get()
    const known = deliveries.some((d) => d.id === delivery.id)
    set({ deliveries: known ? deliveries.map((d) => (d.id === delivery.id ? delivery : d)) : [delivery, ...deliveries].slice(0, RECENT_DELIVERIES) })
  }
}))

registerReset(() => {
  projectsRequest++
  deliveriesRequest++
  useEngineStore.setState(initial)
})

// hooks

const NO_EDITORS: ConnectedEditor[] = []

export function useBridgeStatus(): BridgeStatus | null {
  return useEngineStore((s) => s.engine?.bridge ?? null)
}

export function useConnectedEditors(): ConnectedEditor[] {
  return useEngineStore((s) => s.engine?.editors ?? NO_EDITORS)
}

export function useUnityProjects(): UnityProject[] {
  return useEngineStore((s) => s.projects)
}

export function useUnityProject(path: string | null | undefined): UnityProject | undefined {
  return useEngineStore((s) => findProject(s.projects, path))
}

/**
 * `preferredPath`, then the pinned project. After that a preselection takes a project with a live editor, then the
 * one delivered to last, while an automatic delivery takes the project of the only connected editor.
 * An unknown `preferredPath` is skipped for a preselection and gives none for an automatic delivery.
 */
export function pickDefaultProject(projects: readonly UnityProject[], preferredPath: string | null, options: { forAutomaticDelivery?: boolean } = {}): UnityProject | undefined {
  const automatic = options.forAutomaticDelivery === true
  if (preferredPath !== null) {
    const preferred = findProject(projects, preferredPath)
    if (preferred !== undefined || automatic) return preferred
  }
  const usable = projects.filter((p) => p.supported)
  const pinned = usable.find((p) => p.prefs.pinned)
  if (pinned !== undefined) return pinned
  const live = usable.filter((p, index) => p.connectedEditorId !== null && usable.findIndex((q) => q.connectedEditorId !== null && sameProject(q.path, p.path)) === index)
  if (automatic) return live.length === 1 ? live[0] : undefined
  return live[0] ?? [...usable].sort((a, b) => (b.lastDeliveryAt ?? '').localeCompare(a.lastDeliveryAt ?? ''))[0]
}

/** The default project while its folder is missing and no listed project is the default. */
function lostDefaultProject(projects: readonly UnityProject[], preferredPath: string | null, missing: readonly MissingProject[]): MissingProject | undefined {
  if (findProject(projects, preferredPath) !== undefined || projects.some((p) => p.supported && p.prefs.pinned)) return undefined
  return findProject(missing, preferredPath) ?? missing.find((m) => m.pinned)
}

/** `onlyOpen` = the only project open in Unity, `missing` = the default project's folder is gone. */
export type DeliveryReason = 'default' | 'onlyOpen' | 'missing' | 'none'

/** `path` null = library only. A one-click project missing from the list keeps its path, for pre-flight to report. */
export function automaticDelivery(projects: readonly UnityProject[], preferredPath: string | null, missing: readonly MissingProject[]): { path: string | null; reason: DeliveryReason } {
  if (preferredPath !== null) {
    const preferred = findProject(projects, preferredPath)
    return preferred === undefined ? { path: preferredPath, reason: 'missing' } : { path: preferred.path, reason: 'default' }
  }
  const lost = lostDefaultProject(projects, null, missing)
  if (lost !== undefined) return { path: lost.path, reason: 'missing' }
  const picked = pickDefaultProject(projects, null, { forAutomaticDelivery: true })
  if (picked === undefined) return { path: null, reason: 'none' }
  return { path: picked.path, reason: picked.prefs.pinned ? 'default' : 'onlyOpen' }
}

export interface AutomaticDelivery {
  path: string | null
  reason: DeliveryReason | 'off'
  known: boolean
}

export function useAutomaticDelivery(): AutomaticDelivery {
  const projects = useEngineStore((s) => s.projects)
  const missing = useEngineStore((s) => s.missingProjects)
  const status = useEngineStore((s) => s.projectsStatus)
  const deliver = useSettingsStore((s) => s.settings?.defaults.oneClick.deliver ?? false)
  const preferred = useSettingsStore((s) => s.settings?.defaults.oneClick.projectPath ?? null)
  return useMemo(() => {
    const known = status === 'ready'
    if (!deliver) return { path: null, reason: 'off', known }
    return { ...automaticDelivery(projects, preferred, missing), known }
  }, [projects, missing, status, deliver, preferred])
}

/** Undefined also while the folder of the default project is missing, see `useLostDefaultProject`. */
export function useDefaultProject(): UnityProject | undefined {
  const projects = useEngineStore((s) => s.projects)
  const missing = useEngineStore((s) => s.missingProjects)
  const preferred = useSettingsStore((s) => s.settings?.defaults.oneClick.projectPath ?? null)
  return useMemo(() => (lostDefaultProject(projects, preferred, missing) === undefined ? pickDefaultProject(projects, preferred) : undefined), [projects, missing, preferred])
}

export function useLostDefaultProject(): MissingProject | undefined {
  const projects = useEngineStore((s) => s.projects)
  const missing = useEngineStore((s) => s.missingProjects)
  const preferred = useSettingsStore((s) => s.settings?.defaults.oneClick.projectPath ?? null)
  return useMemo(() => lostDefaultProject(projects, preferred, missing), [projects, missing, preferred])
}
