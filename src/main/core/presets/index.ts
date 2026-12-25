import { builtinPresetTables } from '@shared/data/presets'
import type { PresetTableOverrides, PresetTables } from '@shared/domain/preset'
import type { Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'
import type { ProviderRegistry } from '../../services'
import type { SettingsStore } from '../../settings/types'
import { conformMapping } from './conform'
import type { MapFn, ValidateFn } from './conform'
import { glbKeepingTopology, mapPresetWithRoute } from './mapper'
import { buildPostProcessOptions } from './postprocess'
import { resolvePreset } from './resolve'
import { effectivePresetTables } from './tables'
import type { PresetService } from './types'
import { buildUnityImport } from './unity'

export interface PresetServiceDeps {
  settings: Pick<SettingsStore, 'get'>
  providers: Pick<ProviderRegistry, 'model3d'>
}

export function createPresetService(deps: PresetServiceDeps): PresetService {
  const builtin = builtinPresetTables()
  // the settings store replaces its objects on a change
  let cached: { overrides: PresetTableOverrides; tables: PresetTables } | null = null

  const effective = (): PresetTables => {
    const overrides = deps.settings.get().presetOverrides
    if (cached === null || cached.overrides !== overrides) cached = { overrides, tables: effectivePresetTables(overrides) }
    return cached.tables
  }

  const resolve: PresetService['resolve'] = (selection) => resolvePreset(effective(), selection)

  return {
    tables: effective,
    builtinTables: () => builtin,
    resolve,

    mapToProvider(selection, provider: Model3dProviderId, input, catalog: Model3dProviderCatalog) {
      // Tripo delivers quads as FBX only: a preset's own quad preference falls back to triangles
      const kept = glbKeepingTopology(resolve(selection), selection.overrides.quad !== null && selection.overrides.quad !== undefined, catalog)
      const resolved = kept.resolved
      const preferredModel = deps.settings.get().model3d.providers[provider]?.defaultModel ?? null
      const mapFor: MapFn = (target, avoidRoutes) => {
        const routed = mapPresetWithRoute(target, input, catalog, { preferredModel, avoidRoutes })
        const notes = kept.note === null ? routed.mapping.notes : [kept.note, ...routed.mapping.notes]
        return { route: routed.route, mapping: { ...routed.mapping, notes, provider } }
      }
      const mapped = mapFor(resolved, []).mapping
      if (!mapped.supported) return { resolved, mapping: mapped }
      const adapter = deps.providers.model3d(provider)
      const validate: ValidateFn = (request, upstream) => adapter.validate(request, upstream)
      return { resolved, mapping: conformMapping(resolved, input, mapFor, validate) }
    },

    postProcessOptions: (resolved, overrides, name, platform) => buildPostProcessOptions(effective(), resolved, overrides, name, platform ?? null),

    unityImport: (resolved, options, facts) => buildUnityImport(resolved, options, facts)
  }
}
