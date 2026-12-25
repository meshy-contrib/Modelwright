// Mode of the 贴图 panel: 局部修色 (local brushes) or 整体重贴图 (cloud).
import { create } from 'zustand'
import type { TextureEditSaved } from '@shared/domain/textureEdit'
import { registerReset } from '@/stores/registry'

export type TextureMode = 'cloud' | 'repair'

interface TextureModeState {
  mode: TextureMode
  setMode: (mode: TextureMode) => void
  saved: TextureEditSaved | null
  setSaved: (saved: TextureEditSaved | null) => void
  engaged: boolean
  setEngaged: (engaged: boolean) => void
}

export const useTextureMode = create<TextureModeState>()((set) => ({
  mode: 'repair',
  setMode: (mode) => set({ mode }),
  saved: null,
  setSaved: (saved) => set({ saved }),
  engaged: false,
  setEngaged: (engaged) => set((state) => (state.engaged === engaged ? state : { engaged }))
}))
registerReset(() => useTextureMode.setState({ mode: 'repair', saved: null, engaged: false }))
