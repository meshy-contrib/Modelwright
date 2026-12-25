import { useEffect, useState } from 'react'
import { useTranslation } from '@/i18n'
import { Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input } from '@/ui'
import { FOLDER_NAME_MAX } from '../model'

export interface FolderDialogProps {
  open: boolean
  mode: 'create' | 'rename'
  initialName: string
  withAssets: number
  onClose: () => void
  onSubmit: (name: string) => Promise<boolean>
}

export function FolderDialog({ open, mode, initialName, withAssets, onClose, onSubmit }: FolderDialogProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setName(initialName)
  }, [open, initialName])
  const trimmed = name.trim()
  const valid = trimmed.length > 0 && trimmed.length <= FOLDER_NAME_MAX
  const submit = (): void => {
    if (!valid || busy) return
    setBusy(true)
    void onSubmit(trimmed).then((ok) => {
      setBusy(false)
      if (ok) onClose()
    })
  }
  const described = mode === 'create' && withAssets > 0
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent size="sm" className="app-no-drag" {...(described ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{t(mode === 'create' ? 'folders.dialog.createTitle' : 'folders.dialog.renameTitle')}</DialogTitle>
          {described && <DialogDescription>{t('folders.dialog.withAssets', { count: withAssets })}</DialogDescription>}
        </DialogHeader>
        <DialogBody className="flex flex-col gap-1.5">
          <Field label={t('folders.dialog.name')}>
            <Input
              value={name}
              maxLength={FOLDER_NAME_MAX}
              placeholder={t('folders.dialog.placeholder')}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) submit()
              }}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={() => !busy && onClose()}>
            {tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} aria-disabled={!valid || undefined} onClick={submit}>
            {t(mode === 'create' ? 'folders.dialog.create' : 'folders.dialog.rename')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
