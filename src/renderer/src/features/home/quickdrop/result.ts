import type { Delivery } from '@shared/domain/engine'
import type { Job } from '@shared/domain/job'

export type DropResult =
  | { kind: 'library' }
  /** Delivery step skipped. */
  | { kind: 'not_sent' }
  | { kind: 'record'; delivery: Delivery }
  | { kind: 'checking' }
  /** Record older than the loaded ones, or the list could not be read. */
  | { kind: 'unread' }

export function dropResult(job: Pick<Job, 'steps'>, deliveries: readonly Delivery[], loaded: boolean): DropResult {
  const deliver = job.steps.find((step) => step.kind === 'deliver')
  if (deliver === undefined) return { kind: 'library' }
  if (deliver.status === 'skipped') return { kind: deliver.stage === 'not_requested' ? 'library' : 'not_sent' }
  const delivery = deliver.deliveryId === null ? undefined : deliveries.find((row) => row.id === deliver.deliveryId)
  if (delivery !== undefined) return { kind: 'record', delivery }
  return loaded ? { kind: 'unread' } : { kind: 'checking' }
}
