import type { DomainHandlers } from '../../services'

export const presetsHandlers: DomainHandlers<'presets'> = {
  'presets:tables': (_req, services) => ({ effective: services.presets.tables(), builtin: services.presets.builtinTables() }),

  'presets:resolve': (req, services) => services.presets.resolve(req.selection),

  'presets:map': (req, services) =>
    services.presets.mapToProvider(req.selection, req.provider, req.input, services.providers.catalog(req.provider)),

  'presets:postprocessOptions': (req, services) =>
    services.presets.postProcessOptions(
      req.selection !== null ? services.presets.resolve(req.selection) : null,
      req.overrides,
      req.name
    )
}
