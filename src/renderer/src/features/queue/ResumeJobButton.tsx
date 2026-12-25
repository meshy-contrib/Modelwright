import type { Job } from '@shared/domain/job'
import { useFormat, useTranslation } from '@/i18n'
import { Button } from '@/ui'
import type { ButtonProps } from '@/ui'
import { useJobActions } from './actions'
import { canRun, runsOnInCloud } from './model'
import { nextStepsCost } from './retry'

export interface ResumeJobButtonProps extends Omit<ButtonProps, 'onClick' | 'loading' | 'children'> {
  job: Job
}

/** "继续等待" while the cloud task runs on, else "执行后续步骤", with the price of what is not ordered yet. */
export function ResumeJobButton({ job, variant = 'secondary', size = 'sm', ...props }: ResumeJobButtonProps) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const { run, pending } = useJobActions()
  if (!canRun(job, 'resume')) return null
  const cost = nextStepsCost(job)
  const word = t(runsOnInCloud(job) ? 'action.resume' : 'action.resumeSteps')
  return (
    <Button variant={variant} size={size} loading={pending[job.id] === 'resume'} onClick={() => run('resume', job)} {...props}>
      {cost !== null ? t('action.withCost', { action: word, cost: f.costEstimate(cost) }) : word}
    </Button>
  )
}
