import { useTranslation } from '@/i18n'
import { DropConfirmDialog } from './DropConfirm'
import { DropJob } from './DropJob'
import { DropPreparing, DropRefused } from './DropPending'
import { DropStrip } from './DropStrip'
import { useQuickDrop } from './store'

/** Newest first. */
export function DropList() {
  const { t } = useTranslation('home')
  const items = useQuickDrop((state) => state.items)
  if (items.length === 0) return null
  return (
    <section className="flex flex-col gap-2.5" aria-label={t('drop.listLabel')}>
      {items.map((item) => {
        switch (item.phase) {
          case 'preparing':
            return <DropPreparing key={item.id} item={item} />
          case 'refused':
            return <DropRefused key={item.id} item={item} />
          case 'job':
            return <DropJob key={item.id} item={item} />
          case 'ready':
          case 'submitting':
            return (
              <div key={item.id} className="contents">
                <DropStrip item={item} />
                {item.confirm !== null && <DropConfirmDialog item={item} />}
              </div>
            )
        }
      })}
    </section>
  )
}
