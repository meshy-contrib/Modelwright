// Remove button of a motion file attached to a version.
import { Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/features/common'
import { useTranslation } from '@/i18n'
import { IconButton } from '@/ui'

export function RemoveMotionFile({ name, disabled, onRemove }: { name: string; disabled: boolean; onRemove: () => Promise<unknown> }) {
  const { t } = useTranslation('workspace')
  return (
    <ConfirmDialog
      tone="danger"
      trigger={
        <IconButton label={t('animate.external.remove')} size="sm" variant="ghost" disabled={disabled}>
          <Trash2 aria-hidden />
        </IconButton>
      }
      title={t('animate.external.removeTitle', { name })}
      description={t('animate.external.removeBody')}
      confirmLabel={t('animate.external.remove')}
      onConfirm={async () => {
        await onRemove()
      }}
    />
  )
}
