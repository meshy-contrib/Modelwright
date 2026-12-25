import type { Vec3 } from '@shared/common'
import type { ColliderSpec, PostProcessOptions, PostProcessOverrides } from '@shared/domain/postprocess'
import type {
  PlatformProfile,
  PresetInputMode,
  PresetSelection,
  PresetTables,
  ProviderPresetMapping,
  ResolvedPreset
} from '@shared/domain/preset'
import type { Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'
import type { ManifestImport } from '@shared/bridge/sidecar'
import type { AssetKind } from '@shared/domain/asset'
import type { DeliveryOptions } from '@shared/domain/engine'

export interface UnityImportFacts {
  kind: AssetKind
  format: 'glb' | 'fbx' | 'obj'
  hasLods: boolean
  lodScreenHeights: number[]
  colliders: ColliderSpec[]
  /** Target size in metres for models that were not baked locally (FBX / OBJ); null = no target. */
  targetSize: Vec3 | null
  skirtHelpers?: boolean
}

export interface PresetService {
  tables(): PresetTables
  builtinTables(): PresetTables
  /** Throws `AppFailure` `validation` on unknown ids. */
  resolve(selection: PresetSelection): ResolvedPreset
  mapToProvider(
    selection: PresetSelection,
    provider: Model3dProviderId,
    input: PresetInputMode,
    catalog: Model3dProviderCatalog
  ): { resolved: ResolvedPreset; mapping: ProviderPresetMapping }
  /** `resolved: null` = neutral clean-up, `name` = asset slug, `platform` = the row a job was created with. */
  postProcessOptions(resolved: ResolvedPreset | null, overrides: PostProcessOverrides, name: string, platform?: PlatformProfile | null): PostProcessOptions
  /** `collider: 'auto'` takes the first fitted collider, then the preset's rule, then `project`. */
  unityImport(resolved: ResolvedPreset | null, options: DeliveryOptions, facts: UnityImportFacts): ManifestImport
}
