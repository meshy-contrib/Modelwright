import { create } from 'zustand'
import type { DeliveryId, VersionId } from '@shared/common'
import { registerReset } from '@/stores/registry'

/** Target of a 重新发送. */
export interface SendTarget {
  /** Preselected. null = the dialog chooses. */
  projectPath: string | null
  /** For a project that has left the list. */
  projectName: string | null
  /** The folder moved away, `projectPath` is its old location. */
  projectMissing: boolean
  /** The project at `projectPath` has none of the model this record sent, `projectMissing` is set too. */
  deliveryNotFound: boolean
  fromDelivery: DeliveryId | null
}

const NO_TARGET: SendTarget = { projectPath: null, projectName: null, projectMissing: false, deliveryNotFound: false, fromDelivery: null }

interface DialogsState {
  sendToUnity: ({ versionIds: VersionId[] } & SendTarget) | null
  exportModels: { versionIds: VersionId[] } | null
  openSendToUnity: (versionIds: VersionId[], target?: SendTarget) => void
  openExport: (versionIds: VersionId[]) => void
  close: () => void
}

const initial = { sendToUnity: null, exportModels: null }

export const useDialogs = create<DialogsState>()((set) => ({
  ...initial,
  openSendToUnity: (versionIds, target = NO_TARGET) => set({ sendToUnity: versionIds.length > 0 ? { versionIds, ...target } : null, exportModels: null }),
  openExport: (versionIds) => set({ exportModels: versionIds.length > 0 ? { versionIds } : null, sendToUnity: null }),
  close: () => set(initial)
}))

registerReset(() => useDialogs.setState(initial))

export function openSendToUnity(versionIds: VersionId[], target?: SendTarget): void {
  useDialogs.getState().openSendToUnity(versionIds, target)
}

export function openExport(versionIds: VersionId[]): void {
  useDialogs.getState().openExport(versionIds)
}
