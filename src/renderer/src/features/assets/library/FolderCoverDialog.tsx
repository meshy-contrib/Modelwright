// 更换封面 with an input image of the folder's assets or a file from disk.
import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCcw } from 'lucide-react'
import type { ImageId } from '@shared/common'
import type { Folder } from '@shared/domain/asset'
import type { ImageMime, InputImage } from '@shared/domain/image'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { userFailure } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { assetQuery } from '@/stores'
import { Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Spinner, cn } from '@/ui'

export interface FolderCoverDialogProps {
  open: boolean
  folder: Folder | null
  onClose: () => void
  /** null = default: picture of the seed asset, else of the newest one. */
  onSubmit: (imageId: ImageId | null) => Promise<boolean>
}

const ACCEPT: readonly ImageMime[] = ['image/png', 'image/jpeg', 'image/webp']
const ASSETS_SCANNED = 40

async function candidatesOf(folder: Folder): Promise<InputImage[]> {
  const page = await invoke('library:query', assetQuery({ folderId: folder.id, limit: ASSETS_SCANNED }))
  const details = await Promise.all(page.items.map((asset) => invoke('library:get', { assetId: asset.id })))
  const ids: ImageId[] = []
  const seen = new Set<ImageId>()
  for (const detail of details) {
    for (const version of detail.versions) {
      for (const id of version.inputImageIds) {
        if (seen.has(id)) continue
        seen.add(id)
        ids.push(id)
      }
    }
  }
  if (folder.coverImageId !== null && !seen.has(folder.coverImageId)) ids.unshift(folder.coverImageId)
  if (ids.length === 0) return []
  const { images } = await invoke('images:get', { ids: ids.slice(0, 60) })
  return images
}

export function FolderCoverDialog({ open, folder, onClose, onSubmit }: FolderCoverDialogProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const [images, setImages] = useState<InputImage[] | null>(null)
  const [picked, setPicked] = useState<ImageId | null>(null)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderId = folder?.id ?? null

  useEffect(() => {
    if (!open || folder === null) return
    setPicked(folder.coverImageId)
    setImages(null)
    let alive = true
    candidatesOf(folder).then(
      (found) => alive && setImages(found),
      (thrown: unknown) => {
        if (!alive) return
        setImages([])
        presentError(thrown, { title: t('folders.failed.cover') })
      }
    )
    return () => {
      alive = false
    }
    // re-read when another folder is opened
  }, [open, folderId])

  const finish = (imageId: ImageId | null): void => {
    if (busy) return
    setBusy(true)
    void onSubmit(imageId).then((ok) => {
      setBusy(false)
      if (ok) onClose()
    })
  }

  const upload = async (file: File): Promise<void> => {
    if (!ACCEPT.includes(file.type as ImageMime)) {
      presentError(userFailure(file.name), { title: t('folders.cover.unsupported') })
      return
    }
    setBusy(true)
    try {
      const bitmap = await createImageBitmap(file)
      const { width, height } = bitmap
      bitmap.close()
      const bytes = new Uint8Array(await file.arrayBuffer())
      const stored = await invoke('images:store', {
        kind: 'source',
        bytes,
        mime: file.type as ImageMime,
        width,
        height,
        hasAlpha: file.type !== 'image/jpeg',
        origin: { type: 'file', name: file.name },
        prep: null
      })
      setImages((current) => (current === null || current.some((image) => image.id === stored.id) ? current : [stored, ...current]))
      setPicked(stored.id)
      setBusy(false)
      finish(stored.id)
    } catch (thrown) {
      setBusy(false)
      presentError(thrown, { title: t('folders.failed.cover') })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent size="md" className="app-no-drag">
        <DialogHeader>
          <DialogTitle>{t('folders.cover.title')}</DialogTitle>
          <DialogDescription>{t('folders.cover.hint')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {images === null ? (
            <div className="flex h-24 items-center justify-center text-subtle">
              <Spinner size="sm" />
            </div>
          ) : images.length === 0 ? (
            <p className="rounded-md border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">
              {t('folders.cover.none')}
            </p>
          ) : (
            <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={t('folders.cover.pick')}>
              {images.map((image) => (
                <button
                  key={image.id}
                  type="button"
                  role="radio"
                  aria-checked={picked === image.id}
                  className={cn(
                    'aspect-square cursor-default overflow-hidden rounded-md border outline-none',
                    'focus-visible:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-accent)]',
                    picked === image.id ? 'border-accent shadow-[0_0_0_1px_var(--color-accent)]' : 'border-line hover:border-line-strong'
                  )}
                  onClick={() => setPicked(image.id)}
                  onDoubleClick={() => finish(image.id)}
                >
                  <img src={image.url} alt="" className="size-full object-cover" draggable={false} />
                </button>
              ))}
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            hidden
            tabIndex={-1}
            accept={ACCEPT.join(',')}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file !== undefined) void upload(file)
            }}
          />
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" leadingIcon={<ImagePlus aria-hidden />} aria-disabled={busy || undefined} onClick={() => !busy && fileInput.current?.click()}>
              {t('folders.cover.upload')}
            </Button>
            {folder?.coverImageId !== null && (
              <Button variant="ghost" size="sm" leadingIcon={<RotateCcw aria-hidden />} aria-disabled={busy || undefined} onClick={() => finish(null)}>
                {t('folders.cover.reset')}
              </Button>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={() => !busy && onClose()}>
            {tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} aria-disabled={picked === null || picked === folder?.coverImageId || undefined} onClick={() => picked !== null && finish(picked)}>
            {t('folders.cover.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
