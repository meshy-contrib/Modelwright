import type { Job } from '@shared/domain/job'
import { useTranslation } from '@/i18n'
import { Button } from '@/ui'
import type { ButtonProps } from '@/ui'
import { useJobActions } from './actions'
import { canRun, stopKind } from './model'

export interface StopJobButtonProps extends Omit<ButtonProps, 'onClick' | 'loading' | 'children'> {
  job: Job
}

/** "取消", or "停止等待" when the provider has no cancel (`Job.stopMode`). */
export function StopJobButton({ job, variant = 'ghost', size = 'sm', ...props }: StopJobButtonProps) {
  const { t } = useTranslation('queue')
  const { run, pending } = useJobActions()
  if (!canRun(job, 'stop')) return null
  const kind = stopKind(job)
  return (
    <Button variant={variant} size={size} loading={pending[job.id] === 'stop'} onClick={() => run('stop', job)} {...props}>
      {t(kind === 'stop_waiting' ? 'action.stopWaiting' : 'action.cancel')}
    </Button>
  )
}
