import type { Job } from '@shared/domain/job'
import { focusStep, useStepLabel } from '@/features/queue'
import { useTranslation } from '@/i18n'

/** What the unfinished job of an asset is doing. `waiting` = for the user. */
export function useAssetJobLabel(): (job: Job) => { label: string; waiting: boolean } {
  const { t } = useTranslation('common')
  const stepLabel = useStepLabel()
  return (job) => {
    const step = focusStep(job)
    return {
      label: job.status === 'running' && step !== null ? stepLabel(step) : t(`job.status.${job.status === 'queued' && job.held ? 'held' : job.status}`),
      waiting: job.status === 'needs_attention' || job.status === 'waiting_stopped'
    }
  }
}
