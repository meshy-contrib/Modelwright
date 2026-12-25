// Deadline for a result still at the provider: Tripo 7 days, Meshy 3 days, Hunyuan 24 h.

import { detailsOf } from '@shared/common'
import { expiryUrgency, pendingCloudResult } from '@shared/domain/retention'
import type { Job } from '@shared/domain/job'
import { useFormat, useText, useTranslation } from '@/i18n'
import { useProviderCatalogs } from '@/stores'
import { cn } from '@/ui'

export function CloudKeptLine({ job, className }: { job: Job; className?: string }) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const text = useText()
  const catalogs = useProviderCatalogs()
  const pending = pendingCloudResult(job)
  if (pending === null || pending.expiresAt === null) return null
  if (job.error?.kind === 'expired' && 'expiresAt' in detailsOf(job.error)) return null
  const label = catalogs?.model3d.find((entry) => entry.id === pending.provider)?.label
  const provider = label !== undefined ? text(label) : pending.provider
  const urgency = expiryUrgency(pending.expiresAt, Date.now())
  return (
    <p
      className={cn('text-sm', urgency === 'passed' ? 'text-danger' : urgency === 'soon' ? 'text-warning' : 'text-subtle', className)}
      data-selectable
    >
      {t(`kept.${pending.finished ? 'result' : 'task'}.${urgency}`, { provider, date: f.dateTime(pending.expiresAt) })}
    </p>
  )
}
