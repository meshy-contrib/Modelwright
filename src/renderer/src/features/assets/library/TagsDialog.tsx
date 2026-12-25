import { useEffect, useState } from 'react'
import { useTranslation } from '@/i18n'
import { Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui'
import { TagEditor } from '../components/TagEditor'

export interface TagsDialogProps {
  open: boolean
  count: number
  onClose: () => void
  onSubmit: (tags: string[]) => Promise<boolean>
}

export function TagsDialog({ open, count, onClose, onSubmit }: TagsDialogProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const [tags, setTags] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setTags([])
  }, [open])

  const submit = (): void => {
    if (tags.length === 0 || busy) return
    setBusy(true)
    void onSubmit(tags).then((ok) => {
      setBusy(false)
      if (ok) onClose()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent size="sm" className="app-no-drag">
        <DialogHeader>
          <DialogTitle>{t('tagsDialog.title', { count })}</DialogTitle>
          <DialogDescription>{t('tagsDialog.hint')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-1.5">
          <TagEditor tags={tags} onChange={setTags} label={t('tagsDialog.label')} placeholder={t('tagsDialog.placeholder')} />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={() => !busy && onClose()}>
            {tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} aria-disabled={tags.length === 0 || undefined} onClick={submit}>
            {t('tagsDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
