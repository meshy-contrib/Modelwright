import { ConfirmSpendDialog } from '@/features/queue'
import { useTranslation } from '@/i18n'
import { cancelConfirm, confirmDrop, readReport } from './store'
import type { DropItem } from './store'

export function DropConfirmDialog({ item }: { item: DropItem }) {
  const { t } = useTranslation('home')
  const asked = item.confirm
  if (asked === null) return null
  const reading = readReport(asked.report)
  return (
    <ConfirmSpendDialog
      intent="generate"
      subject={item.name.trim() !== '' ? item.name : t('drop.untitled')}
      provider={item.provider}
      cost={asked.cost ? { estimate: asked.report.cost, detail: reading.cost?.detail ?? null } : null}
      rights={asked.rights ? { detail: reading.rights?.detail ?? null } : null}
      onConfirm={({ remember }) => void confirmDrop(item.id, remember)}
      onClose={() => cancelConfirm(item.id)}
    />
  )
}
