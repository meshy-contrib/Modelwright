import type { Job, JobStatus } from '@shared/domain/job'
import { useTranslation } from '@/i18n'
import { StatusDot } from '@/ui'
import type { StatusTone } from '@/ui'

const TONE: Record<JobStatus, StatusTone> = {
  queued: 'info',
  running: 'accent',
  waiting_stopped: 'warning',
  needs_attention: 'warning',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral'
}

export interface JobStatusBadgeProps {
  job: Pick<Job, 'status' | 'held'>
  className?: string
}

/** "● 进行中", or "已暂缓" for a held job. */
export function JobStatusBadge({ job, className }: JobStatusBadgeProps) {
  const { t } = useTranslation('common')
  const held = job.status === 'queued' && job.held
  return (
    <StatusDot tone={held ? 'neutral' : TONE[job.status]} pulse={job.status === 'running'} className={className}>
      {t(held ? 'job.status.held' : `job.status.${job.status}`)}
    </StatusDot>
  )
}
