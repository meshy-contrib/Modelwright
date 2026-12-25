import { create } from 'zustand'
import type { AppError, AssetId, VersionId } from '@shared/common'
import type { ModelFormat } from '@/viewer'
import type { PlaygroundGame, PlaygroundStats } from './engine'

export interface PlaygroundPick {
  /** The workspace asset it was picked for. Another asset shows its own model. */
  forAsset: AssetId
  assetId: AssetId
  versionId: VersionId
  url: string
  format: ModelFormat
  name: string
  faceSmoothing: boolean
  rigged: boolean
}

export function pickFor(pick: PlaygroundPick | null, assetId: AssetId | undefined): PlaygroundPick | null {
  return pick !== null && pick.forAsset === assetId ? pick : null
}

interface PlaygroundState {
  /** null = the workspace's version */
  pick: PlaygroundPick | null
  setPick: (pick: PlaygroundPick | null) => void
  stats: PlaygroundStats | null
  setStats: (stats: PlaygroundStats | null) => void
  resetToken: number
  requestReset: () => void
  game: PlaygroundGame | null
  setGame: (game: PlaygroundGame | null) => void
  motionsError: AppError | null
  setMotionsError: (error: AppError | null) => void
}

export const usePlayground = create<PlaygroundState>()((set, get) => ({
  pick: null,
  setPick: (pick) => set({ pick }),
  stats: null,
  setStats: (stats) => set({ stats }),
  resetToken: 0,
  requestReset: () => set({ resetToken: get().resetToken + 1 }),
  game: null,
  setGame: (game) => set({ game }),
  motionsError: null,
  setMotionsError: (error) => set({ motionsError: error })
}))
