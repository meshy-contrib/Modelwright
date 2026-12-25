import { create } from 'zustand'
import type { InputImage } from '@shared/domain/image'

interface ConceptOpenState {
  open: boolean
  /** Taken and cleared by the dialog when it mounts. */
  seed: InputImage | null
  openConcept: (seed?: InputImage | null) => void
  closeConcept: () => void
  takeSeed: () => InputImage | null
}

export const useConceptOpen = create<ConceptOpenState>((set, get) => ({
  open: false,
  seed: null,
  openConcept: (seed = null) => set({ open: true, seed }),
  closeConcept: () => set({ open: false, seed: null }),
  takeSeed: () => {
    const seed = get().seed
    if (seed !== null) set({ seed: null })
    return seed
  }
}))
