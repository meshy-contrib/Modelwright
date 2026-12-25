import type { DomainHandlers } from '../../services'

export const promptHandlers: DomainHandlers<'prompt'> = {
  'prompt:direct': (req, services) => services.director.direct(req),

  'prompt:templates': (_req, services) => services.director.templates()
}
