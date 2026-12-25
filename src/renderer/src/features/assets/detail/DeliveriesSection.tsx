import { useState } from 'react'
import { Crosshair } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { AssetId, DeliveryId } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import type { Delivery, DeliveryStatus, DeliveryWarningCode } from '@shared/domain/engine'
import { ErrorCallout } from '@/features/common'
import { useInvoke, useIpcEvent } from '@/hooks'
import { describeError, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { enginePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { sameProject, useConnectedEditors } from '@/stores'
import { Button, Section, Skeleton, StatusDot, Tooltip, toast } from '@/ui'
import type { StatusTone } from '@/ui'

const SHOWN = 8

const TONE: Record<DeliveryStatus, StatusTone> = {
  pending: 'info',
  needs_choice: 'warning',
  preparing: 'accent',
  writing: 'accent',
  written: 'success',
  notified: 'accent',
  deferred: 'info',
  imported: 'success',
  failed: 'danger',
  cancelled: 'neutral'
}

const LIVE: ReadonlySet<DeliveryStatus> = new Set<DeliveryStatus>(['pending', 'preparing', 'writing', 'notified'])

const ENDINGS: ReadonlySet<DeliveryWarningCode> = new Set<DeliveryWarningCode>(['abandoned_files_kept', 'superseded'])

export interface DeliveriesSectionProps {
  assetId: AssetId
  versions: readonly AssetVersion[]
}

export function DeliveriesSection({ assetId, versions }: DeliveriesSectionProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const locale = useLocale()
  const navigate = useNavigate()
  const editors = useConnectedEditors()
  const [revealing, setRevealing] = useState<DeliveryId | null>(null)
  const history = useInvoke('engine:deliveries', { projectPath: null, assetId, offset: 0, limit: SHOWN }, { resetOnChange: true })
  useIpcEvent('engine:delivery', (delivery) => {
    if (delivery.assetId === assetId) history.retry()
  })

  const reveal = (delivery: Delivery): void => {
    setRevealing(delivery.id)
    invoke('engine:reveal', { deliveryId: delivery.id }).then(
      () => {
        setRevealing(null)
        toast.success(t('toast.revealed'), { description: delivery.ack?.prefabPath ?? undefined })
      },
      (thrown: unknown) => {
        setRevealing(null)
        presentError(thrown, { title: t('failed.reveal') })
      }
    )
  }

  /** null = delivered or under way */
  const reasonOf = (delivery: Delivery): string | null => {
    if (delivery.status === 'failed') return delivery.error !== null ? describeError(delivery.error, locale).message : null
    if (delivery.status === 'needs_choice') return delivery.decision !== null ? text(delivery.decision.reason) : null
    const ending = delivery.warnings.find((warning) => warning.code !== undefined && ENDINGS.has(warning.code))
    if (ending !== undefined) return text(ending)
    // `cancelled` with a decision = question left unanswered
    return delivery.status === 'cancelled' && delivery.decision !== null ? t('deliveries.gaveUp') : null
  }

  const deliveries = history.data?.deliveries ?? []
  const total = history.data?.total ?? 0

  return (
    <Section title={t('deliveries.title')} summary={total > 0 ? String(total) : undefined} defaultOpen={false} contentClassName="flex flex-col gap-2">
      {history.error !== null && history.data === undefined ? (
        <ErrorCallout compact error={history.error} title={t('failed.deliveries')} onRetry={history.retry} />
      ) : history.data === undefined ? (
        <Skeleton className="h-11 rounded-md" />
      ) : deliveries.length === 0 ? (
        <p className="text-sm text-subtle">
          {t('deliveries.empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {deliveries.map((delivery) => {
            const version = versions.find((entry) => entry.id === delivery.versionId)
            const online = editors.some((editor) => sameProject(editor.projectPath, delivery.projectPath))
            const canReveal = delivery.status === 'imported' && delivery.ack?.prefabPath != null && online
            const reason = reasonOf(delivery)
            const where = [
              delivery.targetDir,
              version !== undefined ? t('deliveries.version', { index: version.index }) : null,
              delivery.format !== null ? delivery.format.toUpperCase() : null
            ]
              .filter((part) => part !== null)
              .join(' · ')
            return (
              <li key={delivery.id} className="flex items-center gap-2.5 rounded-md border border-line bg-raised px-2.5 py-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-base text-fg" title={delivery.projectPath}>
                      {delivery.projectName}
                    </span>
                    <StatusDot tone={TONE[delivery.status]} pulse={LIVE.has(delivery.status)} className="shrink-0 text-xs">
                      {tc(`delivery.status.${delivery.status}`)}
                    </StatusDot>
                    <span className="ml-auto shrink-0 text-xs text-subtle tabular-nums">{f.relativeTime(delivery.createdAt)}</span>
                  </div>
                  {reason !== null ? (
                    <span className="truncate text-xs text-subtle" title={reason} data-selectable>
                      {reason}
                    </span>
                  ) : (
                    <span className="truncate text-xs text-subtle tabular-nums" title={delivery.targetDir ?? undefined} data-selectable>
                      {where}
                    </span>
                  )}
                </div>
                {delivery.status === 'imported' && (
                  <Tooltip content={canReveal ? null : t('deliveries.revealUnavailable')}>
                    <Button
                      size="sm"
                      variant="outline"
                      leadingIcon={<Crosshair aria-hidden />}
                      loading={revealing === delivery.id}
                      aria-disabled={!canReveal || undefined}
                      onClick={() => reveal(delivery)}
                    >
                      {t('deliveries.reveal')}
                    </Button>
                  </Tooltip>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {total > deliveries.length && deliveries.length > 0 && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle">
          <span>{t('deliveries.more', { count: total - deliveries.length })}</span>
          <button type="button" className="cursor-default rounded-xs text-accent-text hover:underline" onClick={() => void navigate(enginePath({ view: 'history' }))}>
            {t('deliveries.openHistory')}
          </button>
        </p>
      )}
    </Section>
  )
}
