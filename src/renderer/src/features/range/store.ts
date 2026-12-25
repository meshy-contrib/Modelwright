import { create } from 'zustand'
import type { AppError } from '@shared/common'
import type { PlaygroundPick } from '../playground/store'
import type { RangeGame, RangeStats } from './game'
import type { WeaponId } from './logic'

interface RangeState {
  /** null = the version shown in the workspace */
  pick: PlaygroundPick | null
  setPick: (pick: PlaygroundPick | null) => void
  stats: RangeStats | null
  setStats: (stats: RangeStats | null) => void
  resetToken: number
  requestReset: () => void
  /** Set by the panel, cleared by the stage. */
  wantedWeapon: WeaponId | null
  requestWeapon: (id: WeaponId | null) => void
  game: RangeGame | null
  setGame: (game: RangeGame | null) => void
  motionsError: AppError | null
  setMotionsError: (error: AppError | null) => void
}

export const useRange = create<RangeState>()((set, get) => ({
  pick: null,
  setPick: (pick) => set({ pick }),
  stats: null,
  setStats: (stats) => set({ stats }),
  resetToken: 0,
  requestReset: () => set({ resetToken: get().resetToken + 1 }),
  wantedWeapon: null,
  requestWeapon: (id) => set({ wantedWeapon: id }),
  game: null,
  setGame: (game) => set({ game }),
  motionsError: null,
  setMotionsError: (error) => set({ motionsError: error })
}))
