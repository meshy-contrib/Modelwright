import { CloudOff } from 'lucide-react'
import type { Job } from '@shared/domain/job'
import { ConfirmDialog } from '@/features/common'
import { useText, useTranslation } from '@/i18n'
import { useModel3dCatalog } from '@/stores'
import { focusStep, stopKind } from './model'

interface ConfirmProps {
  onClose: () => void
  onConfirm: () => Promise<void>
}

/** `Job.stopMode`: a real cancel, or "stop waiting" while the cloud task goes on and may bill. */
export function StopDialog({ job, onClose, onConfirm }: ConfirmProps & { job: Job }) {
  const { t } = useTranslation('queue')
  const text = useText()
  const catalog = useModel3dCatalog(job.provider)
  const onOpenChange = (open: boolean): void => {
    if (!open) onClose()
  }
  if (stopKind(job) === 'stop_waiting') {
    const provider = catalog !== undefined ? text(catalog.label) : t('stop.thisProvider')
    return (
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        icon={<CloudOff aria-hidden />}
        title={t('stop.waitingTitle')}
        description={t('stop.waitingBody', { provider })}
        confirmLabel={t('stop.waitingConfirm')}
        cancelLabel={t('stop.waitingKeep')}
        onConfirm={onConfirm}
      >
        <p className="text-sm text-subtle">{t(focusStep(job)?.cost.ahead === undefined ? 'stop.waitingNote' : 'stop.waitingNoteStage')}</p>
      </ConfirmDialog>
    )
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      tone="danger"
      title={t('stop.cancelTitle')}
      description={t('stop.cancelBody')}
      confirmLabel={t('stop.cancelConfirm')}
      cancelLabel={t('stop.cancelKeep')}
      onConfirm={onConfirm}
    >
      {catalog?.cancel === 'pending_only' && job.status === 'running' && focusStep(job)?.handle != null ? <p className="text-sm text-subtle">{t('stop.cancelRefund')}</p> : null}
    </ConfirmDialog>
  )
}

export function AbandonDialog({ onClose, onConfirm }: ConfirmProps) {
  const { t } = useTranslation('queue')
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      tone="danger"
      title={t('abandon.title')}
      description={t('abandon.body')}
      confirmLabel={t('abandon.confirm')}
      cancelLabel={t('abandon.keep')}
      onConfirm={onConfirm}
    />
  )
}

/** 移除 of a failed job whose downloaded result is not in the library yet. */
export function RemoveUnsavedDialog({ onClose, onConfirm }: ConfirmProps) {
  const { t } = useTranslation('queue')
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      tone="danger"
      title={t('removeUnsaved.title')}
      description={t('removeUnsaved.body')}
      confirmLabel={t('removeUnsaved.confirm')}
      cancelLabel={t('removeUnsaved.keep')}
      onConfirm={onConfirm}
    />
  )
}
