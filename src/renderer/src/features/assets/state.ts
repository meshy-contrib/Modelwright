// View state that survives leaving the page. Layout and sort order are also kept in localStorage.

import { create } from 'zustand'
import { readStored, writeStored } from '@/lib/storage'
import { registerReset } from '@/stores/registry'
import { NO_FILTERS, VIEW_SORTS } from './model'
import type { AssetFilters, ViewMode, ViewSort } from './model'

const STORAGE_KEY = 'm3d.assets.view'

interface Remembered {
  mode: ViewMode
  sort: ViewSort
}

function readRemembered(): Remembered {
  const stored = readStored(STORAGE_KEY) as Partial<Remembered> | null
  return {
    mode: stored?.mode === 'list' ? 'list' : 'grid',
    sort: (VIEW_SORTS as readonly string[]).includes(stored?.sort ?? '') ? (stored?.sort as ViewSort) : 'created_desc'
  }
}

const remember = (value: Remembered): void => writeStored(STORAGE_KEY, value)

interface AssetsViewState {
  filters: AssetFilters
  sort: ViewSort
  mode: ViewMode
  trash: boolean
  setFilters: (next: AssetFilters | ((current: AssetFilters) => AssetFilters)) => void
  clearFilters: () => void
  setSort: (sort: ViewSort) => void
  setMode: (mode: ViewMode) => void
  setTrash: (trash: boolean) => void
}

function initial(): Pick<AssetsViewState, 'filters' | 'sort' | 'mode' | 'trash'> {
  return { filters: NO_FILTERS, trash: false, ...readRemembered() }
}

export const useAssetsView = create<AssetsViewState>()((set, get) => ({
  ...initial(),
  setFilters: (next) => set({ filters: typeof next === 'function' ? next(get().filters) : next }),
  clearFilters: () => set({ filters: NO_FILTERS }),
  setSort: (sort) => {
    set({ sort })
    remember({ mode: get().mode, sort })
  },
  setMode: (mode) => {
    set({ mode })
    remember({ mode, sort: get().sort })
  },
  setTrash: (trash) => set({ trash, filters: { ...get().filters, text: '' } })
}))

registerReset(() => useAssetsView.setState(initial()))
