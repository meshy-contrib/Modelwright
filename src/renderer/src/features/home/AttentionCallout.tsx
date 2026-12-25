// Jobs that need a decision from the user, derived from the queue.

import { TriangleAlert } from 'lucide-react'
import type { Job, JobAttention } from '@shared/domain/job'
import { focusStep, refusedDespiteBalance, useJobActions } from '@/features/queue'
import { useTranslation } from '@/i18n'
import { openQueue, useJobList, useJobsStore } from '@/stores'
import { Button, Callout, cn } from '@/ui'

const MAX_LINES = 4

/** Longer names are truncated first. */
const LONG_NAME = 12

type AskingJob = Job & { attention: JobAttention }

function asks(job: Job): job is AskingJob {
  return job.status === 'needs_attention' && job.attention !== null
}

export function AttentionCallout() {
  const { t } = useTranslation('home')
  const { run } = useJobActions()
  const asking = useJobList().filter(asks).reverse()
  if (asking.length === 0) return null

  const resolve = (job: Job): void => {
    openQueue(job.id)
    const current = useJobsStore.getState().jobs[job.id]
    if (current !== undefined) run('resolve', current)
  }

  const reasonOf = (job: AskingJob): string => {
    if (job.attention.type !== 'insufficient_credits') return t(`attention.reason.${job.attention.type}`)
    const step = focusStep(job)
    const key = refusedDespiteBalance(job.attention) ? 'insufficient_credits_refused' : 'insufficient_credits'
    return step !== null ? t(`attention.reason.${key}`, { step: t(`common:job.step.${step.kind}`) }) : t(`attention.reason.${key}_plain`)
  }

  const shown = asking.slice(0, MAX_LINES)
  const more = asking.length - shown.length
  const only = asking.length === 1 ? asking[0] : undefined
  // quotation marks around the name, visible even when it is cut
  const [nameOpen = '', nameClose = ''] = t('attention.name', { title: '\n' }).split('\n')

  return (
    <Callout
      tone="warning"
      icon={<TriangleAlert aria-hidden />}
      title={t('attention.title', { count: asking.length })}
      action={
        only !== undefined ? (
          <Button size="sm" variant="primary" onClick={() => resolve(only)}>
            {t('attention.resolve')}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => openQueue(asking[0]?.id ?? null)}>
            {t('attention.openQueue')}
          </Button>
        )
      }
    >
      <ul className="flex min-w-0 flex-col gap-1">
        {shown.map((job) => (
          <li key={job.id} className="flex min-w-0 items-center gap-2">
            {/* the name is cut before the reason */}
            <span
              className={cn(
                'grid min-w-0 items-baseline whitespace-nowrap',
                job.title.length > LONG_NAME ? 'grid-cols-[minmax(5em,1fr)_auto_minmax(0,max-content)]' : 'grid-cols-[max-content_auto_minmax(0,max-content)]'
              )}
            >
              <span className="flex min-w-0 text-fg" title={job.title}>
                <span className="shrink-0">{nameOpen}</span>
                <span className="min-w-0 truncate">{job.title}</span>
                <span className="shrink-0">{nameClose}</span>
              </span>
              <span className="whitespace-pre text-muted">{' · '}</span>
              <span className="min-w-0 truncate text-muted" title={reasonOf(job)}>
                {reasonOf(job)}
              </span>
            </span>
            {only === undefined && (
              <Button size="sm" variant="ghost" className="-my-1 shrink-0" onClick={() => resolve(job)}>
                {t('attention.resolve')}
              </Button>
            )}
          </li>
        ))}
        {more > 0 && (
          <li className="text-subtle">
            {t('attention.more', { count: more })}
          </li>
        )}
      </ul>
    </Callout>
  )
}
