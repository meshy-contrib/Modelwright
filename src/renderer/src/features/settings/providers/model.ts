import type { DeepPartial } from '@shared/common'
import type { GenerateOp, Model3dDescriptor, Model3dProviderCatalog, Model3dProviderId, ProviderRegion } from '@shared/domain/provider'
import type { Model3dProviderSettings, SettingsPatch } from '@shared/domain/settings'

export function providerPatch(id: Model3dProviderId, partial: DeepPartial<Model3dProviderSettings>): SettingsPatch {
  const providers: NonNullable<NonNullable<SettingsPatch['model3d']>['providers']> = {}
  providers[id] = partial
  return { model3d: { providers } }
}

export function recommendedModel(catalog: Model3dProviderCatalog): Model3dDescriptor | undefined {
  return catalog.models.find((model) => model.default) ?? catalog.models[0]
}

export function needsKey(catalog: Model3dProviderCatalog): boolean {
  return catalog.credentials.some((mode) => mode.slots.length > 0)
}

/** Tripo's consoles: tripo3d.com for China, tripo3d.ai for the rest of the world. */
export function keyConsole(catalog: Model3dProviderCatalog, pinnedRegion: string | null, detectedRegion: string | null): string | null {
  return regionInUse(catalog, pinnedRegion, detectedRegion)?.console ?? catalog.homepage
}

/** undefined = unknown, or no regions */
export function regionInUse(catalog: Model3dProviderCatalog, pinnedRegion: string | null, detectedRegion: string | null): ProviderRegion | undefined {
  return catalog.regions.find((row) => row.id === pinnedRegion) ?? catalog.regions.find((row) => row.id === detectedRegion)
}

const GENERATE_OPS: readonly GenerateOp[] = ['text_to_3d', 'image_to_3d', 'multiview_to_3d']

/** Ops of the provider the model does not support (Meshy T2: no multi-view). */
export function missingGenerateOps(model: Model3dDescriptor, catalog: Model3dProviderCatalog): GenerateOp[] {
  return GENERATE_OPS.filter((op) => catalog.ops.includes(op) && !model.ops.includes(op))
}
