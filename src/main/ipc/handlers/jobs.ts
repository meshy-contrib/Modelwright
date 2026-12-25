import type { DomainHandlers } from '../../services'

export const jobsHandlers: DomainHandlers<'jobs'> = {
  'jobs:create': async (req, services) => ({ job: await services.jobs.create(req.request) }),
  'jobs:createBatch': (req, services) => services.jobs.createBatch(req),
  'jobs:snapshot': (_req, services) => services.jobs.snapshot(),
  'jobs:get': (req, services) => services.jobs.get(req.jobId),
  'jobs:stop': async (req, services) => ({ job: await services.jobs.stopJob(req.jobId) }),
  'jobs:resume': async (req, services) => ({ job: await services.jobs.resume(req.jobId) }),
  'jobs:abandon': async (req, services) => ({ job: await services.jobs.abandon(req.jobId) }),
  'jobs:retry': async (req, services) => ({ job: await services.jobs.retry(req.jobId, req.acks ?? null) }),
  'jobs:resolve': async (req, services) => ({ job: await services.jobs.resolve(req.jobId, req.resolution) }),
  'jobs:remove': (req, services) => services.jobs.removeJobs(req.jobIds, { discardUnsaved: req.discardUnsaved === true }),
  'jobs:stopBatch': (req, services) => services.jobs.stopBatch(req.batchId),
  'jobs:resumeBatch': (req, services) => services.jobs.resumeBatch(req.batchId, req.budgetCapCredits),
  'jobs:convertPending': (_req, services) => ({ tokens: services.converter.pending() }),
  'jobs:convertClaim': (req, services, ctx) => services.converter.claim(req.token, ctx.senderId),
  'jobs:convertRenew': (req, services, ctx) => ({ live: services.converter.renew(req.token, ctx.senderId) }),
  'jobs:convertDone': (req, services, ctx) => services.converter.done(req.token, ctx.senderId, { glb: req.glb, report: req.report }),
  'jobs:convertFailed': (req, services, ctx) => services.converter.failed(req.token, ctx.senderId, req.message)
}
