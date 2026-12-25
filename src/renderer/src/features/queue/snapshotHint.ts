// Line on the result card that compares the baked motions with the ones the source version has now.

import type { JobStatus, JobStepStatus } from '@shared/domain/job'

type SnapshotSend = 'none' | 'sent' | 'retry' | 'cancelled' | 'skipped'

export type SnapshotHintKey =
  | 'outcome.snapshotDiffers'
  | 'outcome.snapshotSent'
  | 'outcome.snapshotRetry'
  | 'outcome.snapshotCancelled'
  | 'outcome.snapshotSkipped'
  | 'outcome.snapshotUnknown'
  | 'outcome.snapshotUnknownRetry'

function snapshotSend(deliverStatus: JobStepStatus | undefined, jobStatus: JobStatus): SnapshotSend {
  if (deliverStatus === undefined) return 'none'
  if (deliverStatus === 'succeeded') return 'sent'
  if (deliverStatus === 'skipped') return 'skipped'
  if (jobStatus === 'failed') return 'retry'
  if (jobStatus === 'cancelled' || deliverStatus === 'cancelled') return 'cancelled'
  return 'none'
}

/**
 * Motion hashes: `bakedSha` null = none recorded, undefined = no succeeded bake;
 * `currentSha` null = no motions saved, undefined = not read yet. `deliverStatus` undefined = no deliver step.
 */
export function snapshotHint(
  bakedSha: string | null | undefined,
  currentSha: string | null | undefined,
  deliverStatus: JobStepStatus | undefined,
  jobStatus: JobStatus
): SnapshotHintKey | null {
  if (bakedSha === undefined || currentSha === undefined) return null
  const send = snapshotSend(deliverStatus, jobStatus)
  if (bakedSha === null) return send === 'retry' ? 'outcome.snapshotUnknownRetry' : 'outcome.snapshotUnknown'
  if (currentSha === bakedSha) return null
  const key: Record<SnapshotSend, SnapshotHintKey> = {
    none: 'outcome.snapshotDiffers',
    sent: 'outcome.snapshotSent',
    retry: 'outcome.snapshotRetry',
    cancelled: 'outcome.snapshotCancelled',
    skipped: 'outcome.snapshotSkipped'
  }
  return key[send]
}
