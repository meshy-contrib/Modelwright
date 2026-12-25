// Plugin and glTFast installs, kept in a store to survive leaving the page.

import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { GltfInstallResult, PluginInstallResult, UnityProject } from '@shared/domain/engine'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { projectKey, useEngineStore } from '@/stores'
import { registerReset } from '@/stores/registry'

export type GltfOp =
  /** `live` = through the connected editor (minutes), else a manifest edit. */
  | { status: 'pending'; startedAt: number; live: boolean; version: string }
  | { status: 'done'; result: GltfInstallResult; version: string }
  | { status: 'failed'; error: AppError }

export type PluginOp =
  | { status: 'pending' }
  | { status: 'done'; action: 'install' | 'uninstall'; result: PluginInstallResult }
  | { status: 'failed'; action: 'install' | 'uninstall'; error: AppError }

interface EngineOpsState {
  /** Key: `projectKey(path)`. */
  gltf: Record<string, GltfOp>
  plugin: Record<string, PluginOp>
  installGltf: (project: UnityProject, live: boolean) => Promise<void>
  installPlugin: (projectPath: string) => Promise<void>
  uninstallPlugin: (projectPath: string) => Promise<void>
  confirmGltf: (projectPath: string) => void
  dismiss: (kind: 'gltf' | 'plugin', projectPath: string) => void
}

const initial = { gltf: {} as Record<string, GltfOp>, plugin: {} as Record<string, PluginOp> }

export const useEngineOps = create<EngineOpsState>()((set, get) => {
  const putGltf = (key: string, op: GltfOp): void => set({ gltf: { ...get().gltf, [key]: op } })
  const putPlugin = (key: string, op: PluginOp): void => set({ plugin: { ...get().plugin, [key]: op } })

  const runPlugin = async (projectPath: string, action: 'install' | 'uninstall'): Promise<void> => {
    const key = projectKey(projectPath)
    if (get().plugin[key]?.status === 'pending') return
    putPlugin(key, { status: 'pending' })
    try {
      const answer = await invoke(action === 'install' ? 'engine:installPlugin' : 'engine:uninstallPlugin', { projectPath })
      useEngineStore.getState().applyProject(answer.project)
      putPlugin(key, { status: 'done', action, result: answer.result })
    } catch (thrown) {
      putPlugin(key, { status: 'failed', action, error: asAppError(thrown) })
    }
  }

  return {
    ...initial,
    installGltf: async (project, live) => {
      const key = projectKey(project.path)
      if (get().gltf[key]?.status === 'pending') return
      const version = project.gltfImporter.recommendedGltfast
      if (version === null) return
      putGltf(key, { status: 'pending', startedAt: Date.now(), live, version })
      try {
        const result = await invoke('engine:installGltfImporter', { projectPath: project.path })
        putGltf(key, { status: 'done', result, version })
      } catch (thrown) {
        putGltf(key, { status: 'failed', error: asAppError(thrown) })
      }
    },
    installPlugin: (projectPath) => runPlugin(projectPath, 'install'),
    uninstallPlugin: (projectPath) => runPlugin(projectPath, 'uninstall'),
    confirmGltf: (projectPath) => {
      const key = projectKey(projectPath)
      const op = get().gltf[key]
      if (op === undefined || op.status !== 'done' || op.result.state === 'installed') return
      putGltf(key, { ...op, result: { ...op.result, state: 'installed' } })
    },
    dismiss: (kind, projectPath) => {
      const key = projectKey(projectPath)
      const current = get()[kind]
      const op = current[key]
      if (op === undefined || op.status === 'pending') return
      const { [key]: _gone, ...rest } = current
      set(kind === 'gltf' ? { gltf: rest as Record<string, GltfOp> } : { plugin: rest as Record<string, PluginOp> })
    }
  }
})

registerReset(() => useEngineOps.setState(initial))
