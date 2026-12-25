import type { DomainHandlers } from '../../services'

export const preflightHandlers: DomainHandlers<'preflight'> = {
  'preflight:run': (req, services) =>
    services.preflight.run({ request: req.request, imageFindings: req.imageFindings, director: req.director }),

  'preflight:acceptance': (req, services) => services.preflight.acceptanceFor(req.versionId, req.selection),

  'preflight:confirmAcceptance': (req, services) => services.preflight.confirmAcceptance(req.versionId, req.checkId, req.confirmed)
}
