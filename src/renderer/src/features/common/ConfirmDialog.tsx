import { useTranslation } from '@/i18n'
import { AlertDialog } from '@/ui'
import type { AlertDialogProps } from '@/ui'

export type ConfirmDialogProps = Omit<AlertDialogProps, 'className'>

/** Stays open until a promise from `onConfirm` resolves. */
export function ConfirmDialog({ confirmLabel, cancelLabel, ...props }: ConfirmDialogProps) {
  const { t } = useTranslation('common')
  return (
    <AlertDialog
      confirmLabel={confirmLabel ?? t('action.confirm')}
      cancelLabel={cancelLabel ?? t('action.cancel')}
      // the top 44 px of the window are a drag region
      className="app-no-drag"
      {...props}
    />
  )
}
