// 第三方许可: shows THIRD-PARTY-NOTICES.txt, written by build/vite/third-party-notices.ts.

import { FileText } from 'lucide-react'
import { ErrorCallout } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ScrollArea, Spinner, cn } from '@/ui'

export interface NoticesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function componentCount(text: string): number | null {
  const match = /^CONTENTS \((\d+) components\)$/m.exec(text)
  return match?.[1] !== undefined ? Number(match[1]) : null
}

export function NoticesDialog({ open, onOpenChange }: NoticesDialogProps) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const format = useFormat()
  const notices = useInvoke('app:thirdPartyNotices', undefined, { enabled: open, resetOnChange: true })
  const text = notices.data?.text ?? null
  const count = text !== null ? componentCount(text) : null
  const tall = notices.error === null && (notices.data === undefined || text !== null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className={cn('app-no-drag', tall ? 'h-[min(840px,calc(100vh-64px))]' : 'min-h-[320px]')}>
        <DialogHeader>
          <DialogTitle>{t('about.notices.dialog.title')}</DialogTitle>
          <DialogDescription>{t('about.notices.dialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col px-5 py-2">
          {notices.error !== null ? (
            <ErrorCallout error={notices.error} title={t('about.notices.dialog.failed')} onRetry={notices.retry} />
          ) : notices.data === undefined ? (
            <div className="flex flex-1 items-center justify-center text-subtle">
              <Spinner size="lg" label={t('about.notices.dialog.loading')} />
            </div>
          ) : text === null ? (
            <EmptyState
              className="flex-1"
              icon={<FileText aria-hidden />}
              title={t('about.notices.dialog.missing.title')}
              description={t('about.notices.dialog.missing.description')}
            />
          ) : (
            <ScrollArea
              type="auto"
              className="flex-1 rounded-md border border-line bg-surface has-[:focus-visible]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/35"
              viewportClassName="px-4 py-3"
            >
              <pre data-selectable tabIndex={0} className="font-mono text-xs leading-5 break-words whitespace-pre-wrap text-muted outline-none">
                {text}
              </pre>
            </ScrollArea>
          )}
        </div>
        <DialogFooter>
          {count !== null && (
            <span className="mr-auto text-sm text-subtle tabular-nums">
              {t('about.notices.dialog.count', { total: format.number(count) })}
            </span>
          )}
          <DialogClose asChild>
            <Button variant="secondary">{tc('action.close')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
