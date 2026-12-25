import type { SkirtPolicy } from '@/viewer/skirtUpright'
import { useMemo } from 'react'
import { create } from 'zustand'
import { isRecord } from '@shared/common'
import { readStored, writeStored } from '@/lib/storage'
import { registerReset } from '@/stores/registry'
import { RENDER_MODES } from '@/viewer'
import type { RenderMode } from '@/viewer'

export interface ViewSettings {
  renderMode: RenderMode
  wireframe: boolean
  triangulated: boolean
  flatShading: boolean
  grid: boolean
  shadow: boolean
  autoRotate: boolean
  /** degrees around the vertical axis, 0..360 */
  envRotation: number
  /** 1 = studio default */
  envIntensity: number
  skeleton: boolean
  skirt: SkirtPolicy
  colliders: boolean
  /** null = no choice yet: unfolded where there is room. */
  statsOpen: boolean | null
}

interface ViewStore extends ViewSettings {
  patch: (patch: Partial<ViewSettings>) => void
  resetLighting: () => void
}

export const DEFAULT_VIEW: ViewSettings = {
  renderMode: 'pbr',
  wireframe: false,
  triangulated: false,
  flatShading: false,
  grid: true,
  shadow: true,
  autoRotate: false,
  envRotation: 0,
  envIntensity: 1,
  skeleton: false,
  skirt: 'auto',
  colliders: false,
  statsOpen: null
}

const STORAGE_KEY = 'modelwright.workspace.view'

const REMEMBERED = ['renderMode', 'wireframe', 'triangulated', 'flatShading', 'grid', 'shadow', 'envRotation', 'envIntensity', 'skeleton', 'colliders', 'statsOpen'] as const satisfies ReadonlyArray<keyof ViewSettings>

function remembered(): Partial<ViewSettings> {
  const stored = readStored(STORAGE_KEY)
  if (!isRecord(stored)) return {}
  const out: Partial<ViewSettings> = {}
  const mode = RENDER_MODES.find((id) => id === stored['renderMode'])
  if (mode !== undefined) out.renderMode = mode
  for (const key of ['wireframe', 'triangulated', 'flatShading', 'grid', 'shadow', 'skeleton', 'colliders'] as const) {
    const value = stored[key]
    if (typeof value === 'boolean') out[key] = value
  }
  const rotation = stored['envRotation']
  if (typeof rotation === 'number' && rotation >= 0 && rotation <= 360) out.envRotation = rotation
  const intensity = stored['envIntensity']
  if (typeof intensity === 'number' && intensity >= 0 && intensity <= 4) out.envIntensity = intensity
  const stats = stored['statsOpen']
  if (stats === null || typeof stats === 'boolean') out.statsOpen = stats
  return out
}

export const useViewStore = create<ViewStore>()((set) => ({
  ...DEFAULT_VIEW,
  ...remembered(),
  patch: (patch) => set(patch),
  resetLighting: () => set({ envRotation: DEFAULT_VIEW.envRotation, envIntensity: DEFAULT_VIEW.envIntensity })
}))

useViewStore.subscribe((state, previous) => {
  if (REMEMBERED.every((key) => state[key] === previous[key])) return
  writeStored(STORAGE_KEY, Object.fromEntries(REMEMBERED.map((key) => [key, state[key]])))
})

registerReset(() => useViewStore.setState(DEFAULT_VIEW))

export function useViewSettings(): ViewSettings {
  const renderMode = useViewStore((s) => s.renderMode)
  const wireframe = useViewStore((s) => s.wireframe)
  const triangulated = useViewStore((s) => s.triangulated)
  const flatShading = useViewStore((s) => s.flatShading)
  const grid = useViewStore((s) => s.grid)
  const shadow = useViewStore((s) => s.shadow)
  const autoRotate = useViewStore((s) => s.autoRotate)
  const envRotation = useViewStore((s) => s.envRotation)
  const envIntensity = useViewStore((s) => s.envIntensity)
  const skeleton = useViewStore((s) => s.skeleton)
  const skirt = useViewStore((s) => s.skirt)
  const colliders = useViewStore((s) => s.colliders)
  const statsOpen = useViewStore((s) => s.statsOpen)
  return useMemo(
    () => ({ renderMode, wireframe, triangulated, flatShading, grid, shadow, autoRotate, envRotation, envIntensity, skeleton, skirt, colliders, statsOpen }),
    [renderMode, wireframe, triangulated, flatShading, grid, shadow, autoRotate, envRotation, envIntensity, skeleton, skirt, colliders, statsOpen]
  )
}
