import type { Job, JobWait } from '@shared/domain/job'
import { useFormat, useText, useTranslation } from '@/i18n'

export function waitCountsDown(job: Pick<Job, 'wait'>): boolean {
  const reason = job.wait?.reason
  return reason === 'rate_limited' || reason === 'concurrency_limited'
}

export function useWaitText(): (job: Pick<Job, 'status' | 'held' | 'wait'> & Partial<Pick<Job, 'kind'>>, nowMs: number) => string | null {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const text = useText()

  const held = (kind: Job['kind'] | undefined): string => t(kind === 'postprocess' || kind === 'deliver' ? 'row.heldRun' : 'row.held')

  const backoff = (key: 'rateLimited' | 'concurrencyLimited', until: string, nowMs: number): string => {
    const left = Date.parse(until) - nowMs
    return Number.isFinite(left) && left >= 1000 ? t(`row.wait.${key}`, { time: f.duration(Math.ceil(left / 1000) * 1000) }) : t(`row.wait.${key}Soon`)
  }

  const describe = (wait: JobWait, nowMs: number, kind: Job['kind'] | undefined): string => {
    switch (wait.reason) {
      case 'held':
        return held(kind)
      case 'rate_limited':
        return backoff('rateLimited', wait.until, nowMs)
      case 'concurrency_limited':
        return backoff('concurrencyLimited', wait.until, nowMs)
      case 'slot': {
        if (wait.blockedBy !== null) return t('row.wait.blockedBy', { title: wait.blockedBy.title })
        const values = { position: f.number(wait.position), limit: f.number(wait.limit) }
        if (wait.pool !== 'provider') return t(`row.wait.slot.${wait.pool}`, values)
        const pool = text(wait.poolLabel)
        return pool !== '' ? t('row.wait.slot.provider', { ...values, pool }) : t('row.wait.slot.providerPlain', values)
      }
    }
  }

  return (job, nowMs) => {
    if (job.status === 'queued') {
      if (job.held) return held(job.kind)
      return job.wait != null ? describe(job.wait, nowMs, job.kind) : t('row.wait.starting')
    }
    // between two steps, or backing off after the provider refused a creation
    if (job.status === 'running' && job.wait != null) return describe(job.wait, nowMs, job.kind)
    return null
  }
}
