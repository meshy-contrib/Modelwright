import { useEffect } from 'react'
import type { JobId } from '@shared/common'
import type { Job } from '@shared/domain/job'
import { useTranslation } from '@/i18n'
import { useJobsStore } from '@/stores'
import { ConfirmSpendDialog } from './ConfirmSpend'
import { canRun } from './model'
import { retryQuote, retryQuoteOf } from './retry'

export interface RetryDialogProps {
  jobIds: readonly JobId[]
  asked: Readonly<Record<string, number>>
  onClose: () => void
  onConfirm: (jobs: Job[]) => void
}

/** Cost of 重试 for one job or the failed items of a batch. Content rights were confirmed at creation. */
export function RetryDialog({ jobIds, asked, onClose, onConfirm }: RetryDialogProps) {
  const { t } = useTranslation('queue')
  const all = useJobsStore((s) => s.jobs)
  const jobs = jobIds.map((id) => all[id]).filter((job): job is Job => job !== undefined && canRun(job, 'retry'))
  const stale = jobs.length === 0
  useEffect(() => {
    if (stale) onClose()
  }, [stale, onClose])
  const first = jobs[0]
  if (first === undefined) return null

  const quote = retryQuoteOf(jobs)
  const amount = jobs.reduce((sum, job) => sum + Math.max(retryQuote(job).amount, asked[job.id] ?? 0), 0)
  const estimate = amount > 0 ? { provider: first.provider ?? '', unit: quote.unit, amount, min: amount, max: amount, money: null, lines: [], basis: 'list_price' as const } : null

  return (
    <ConfirmSpendDialog
      intent="retry"
      subject={jobs.length === 1 ? first.title : t('retry.subject', { count: jobs.length })}
      provider={first.provider}
      cost={{ estimate }}
      rights={null}
      onConfirm={() => onConfirm(jobs)}
      onClose={onClose}
    />
  )
}
