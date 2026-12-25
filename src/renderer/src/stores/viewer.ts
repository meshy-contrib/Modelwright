// Viewer of the workspace's main pane, for panels that move parts of the model (组装台). null = nothing loaded.
import { create } from 'zustand'
import type { Viewer } from '@/viewer'

interface ActiveViewerState {
  viewer: Viewer | null
  versionId: string | null
  /** Changes with every publish, even when the viewer object stays. */
  serial: number
  set: (viewer: Viewer | null, versionId: string | null) => void
}

export const useActiveViewer = create<ActiveViewerState>()((set) => ({
  viewer: null,
  versionId: null,
  serial: 0,
  set: (viewer, versionId) => set((s) => ({ viewer, versionId: viewer === null ? null : versionId, serial: s.serial + 1 }))
}))
