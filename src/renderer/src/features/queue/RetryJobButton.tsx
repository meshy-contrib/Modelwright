import type { Job } from '@shared/domain/job'
import { useFormat, useTranslation } from '@/i18n'
import { Button } from '@/ui'
import type { ButtonProps } from '@/ui'
import { useJobActions } from './actions'
import { canRun } from './model'
import { retryQuote } from './retry'

export interface RetryJobButtonProps extends Omit<ButtonProps, 'onClick' | 'loading' | 'children'> {
  job: Job
  label?: string
}

/** "重试 · ≈ 40 积分" when the retry bills again, else "重试". Asks first above the user's limit. */
export function RetryJobButton({ job, label, variant = 'secondary', size = 'sm', ...props }: RetryJobButtonProps) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const { run, pending } = useJobActions()
  if (!canRun(job, 'retry')) return null
  const quote = retryQuote(job)
  const word = label ?? t('action.retry')
  return (
    <Button
      variant={variant}
      size={size}
      loading={pending[job.id] === 'retry'}
      onClick={() => run('retry', job)}
      {...props}
    >
      {quote.estimate !== null ? t('action.withCost', { action: word, cost: f.costEstimate(quote.estimate) }) : word}
    </Button>
  )
}
