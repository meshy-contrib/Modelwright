import { LocateFixed, Send, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { AssetId } from '@shared/common'
import type { Delivery, DeliveryStatus } from '@shared/domain/engine'
import { isDeliveryTerminal } from '@shared/domain/engine'
import type { AssetVersion } from '@shared/domain/asset'
import { ErrorCallout } from '@/features/common'
import { resendDelivery } from '@/features/dialogs'
import { useInvoke, useInvokeAction, useIpcEvent } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { enginePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useUnityProject } from '@/stores'
import { Button, Section, Skeleton, StatusDot, Tooltip, toast } from '@/ui'
import type { StatusTone } from '@/ui'

const LIMIT = 20

function toneOf(status: DeliveryStatus): StatusTone {
  if (status === 'imported') return 'success'
  if (status === 'written') return 'info'
  if (status === 'failed') return 'danger'
  if (status === 'cancelled') return 'neutral'
  return 'warning'
}

function DeliveryRow({ delivery, versions }: { delivery: Delivery; versions: readonly AssetVersion[] }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const text = useText()
  const f = useFormat()
  const prefab = delivery.ack?.prefabPath ?? null
  const online = (useUnityProject(delivery.projectPath)?.connectedEditorId ?? null) !== null
  const reveal = useInvokeAction('engine:reveal', {
    // the editor is usually hidden behind this window
    onSuccess: () =>
      toast.success(t('deliveries.revealed', { name: prefab === null ? delivery.projectName : (prefab.split('/').pop() ?? prefab) }), {
        id: `reveal-${delivery.id}`,
        description: t('deliveries.revealedHint')
      }),
    onError: (error) => presentError(error, { title: t('deliveries.revealFailed'), id: `reveal-${delivery.id}` })
  })
  const version = versions.find((candidate) => candidate.id === delivery.versionId)
  const imported = delivery.status === 'imported' && prefab !== null
  const canReveal = imported && online
  // cancelled while it asked for a format
  const gaveUp = delivery.status === 'cancelled' && delivery.decision !== null
  const ended = delivery.status === 'failed' || delivery.status === 'cancelled'
  // needs the prefab from Unity's receipt, which a running send may still get
  const locatable = delivery.status === 'imported' || !isDeliveryTerminal(delivery.status)
  const facts = [gaveUp ? t('deliveries.gaveUp') : tc(`delivery.status.${delivery.status}`)]
  // the A1 label announces an import that is still to come
  const awaited = delivery.serviceLevel === 'A1' && delivery.status === 'imported'
  if (delivery.serviceLevel !== null && isDeliveryTerminal(delivery.status) && !ended && !awaited) facts.push(tc(`delivery.level.${delivery.serviceLevel}`))
  facts.push(f.relativeTime(delivery.createdAt))
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-line bg-raised p-2">
      <div className="flex items-center gap-2">
        <StatusDot tone={toneOf(delivery.status)} pulse={!isDeliveryTerminal(delivery.status)} />
        <span className="min-w-0 flex-1 truncate text-sm text-fg" title={delivery.projectPath}>
          {delivery.projectName}
        </span>
        {version !== undefined && <span className="shrink-0 text-xs text-subtle tabular-nums">{t('actionBar.version', { index: version.index })}</span>}
      </div>
      <p className="text-xs text-subtle">{facts.join(' · ')}</p>
      {gaveUp && delivery.decision !== null && (
        <p className="text-xs text-muted">
          {t('deliveries.gaveUpAsked', { reason: text(delivery.decision.reason) })}
        </p>
      )}
      {delivery.targetDir !== null && (
        <p data-selectable className="truncate font-mono text-2xs text-subtle" title={delivery.targetDir}>
          {delivery.targetDir}
        </p>
      )}
      {delivery.warnings.length > 0 && (
        <ul className="flex flex-col gap-1">
          {delivery.warnings.map((warning, index) => (
            <li key={warning.code ?? index} className="flex items-start gap-1.5 text-xs text-muted">
              <span className="flex h-4 shrink-0 items-center">
                <TriangleAlert aria-hidden className="size-3 text-warning" />
              </span>
              <span>{text(warning)}</span>
            </li>
          ))}
        </ul>
      )}
      {delivery.status === 'failed' && delivery.error !== null && <ErrorCallout compact error={delivery.error} />}
      <div className="flex flex-wrap items-center gap-1.5">
        {locatable && (
          <Tooltip content={canReveal ? null : imported ? t('deliveries.revealOffline') : t('deliveries.revealUnavailable')}>
            <Button
              size="sm"
              variant="outline"
              leadingIcon={<LocateFixed aria-hidden />}
              aria-disabled={!canReveal || undefined}
              loading={reveal.loading}
              onClick={() => void reveal.run({ deliveryId: delivery.id })}
            >
              {t('deliveries.reveal')}
            </Button>
          </Tooltip>
        )}
        {ended && version !== undefined && (
          <Button size="sm" variant="outline" leadingIcon={<Send aria-hidden />} onClick={() => resendDelivery(delivery)}>
            {t('deliveries.resend')}
          </Button>
        )}
      </div>
    </li>
  )
}

export function DeliveriesSection({ assetId, versions }: { assetId: AssetId; versions: readonly AssetVersion[] }) {
  const { t } = useTranslation('workspace')
  const navigate = useNavigate()
  const list = useInvoke('engine:deliveries', { projectPath: null, assetId, offset: 0, limit: LIMIT })
  const retry = list.retry
  useIpcEvent('engine:delivery', (delivery) => {
    if (delivery.assetId === assetId) retry()
  })
  const deliveries = list.data?.deliveries ?? []
  const total = list.data?.total ?? 0
  return (
    <Section title={t('deliveries.title')} summary={total > 0 ? String(total) : undefined} defaultOpen>
      {list.error !== null && list.data === undefined ? (
        <ErrorCallout compact error={list.error} title={t('deliveries.loadFailed')} onRetry={list.retry} />
      ) : list.data === undefined ? (
        <Skeleton className="h-12" />
      ) : deliveries.length === 0 ? (
        <p className="text-sm text-subtle">{t('deliveries.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {deliveries.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} versions={versions} />
          ))}
          {total > deliveries.length && (
            <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle">
              <span>{t('deliveries.more', { count: total - deliveries.length })}</span>
              <button type="button" className="cursor-default rounded-xs text-accent-text hover:underline" onClick={() => void navigate(enginePath({ view: 'history' }))}>
                {t('deliveries.openHistory')}
              </button>
            </li>
          )}
        </ul>
      )}
    </Section>
  )
}
