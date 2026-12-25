import { FileWarning, Image as ImageIcon, SlidersHorizontal, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Thumb } from '@/features/common'
import { useWorkspace } from '@/features/workspace/store'
import { errorMessage, useLocale, useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { Button, IconButton, Progress, Spinner } from '@/ui'
import { baseName } from './naming'
import { dismissDrop, handoverImage, shownTarget } from './store'
import type { DropItem } from './store'

/** 前往工作台调整: opens the original picture in the generate panel, set up as the card was, and removes the item from Home. */
export function useHandover(): (item: DropItem) => void {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  return (item) => {
    const imageId = handoverImage(item)
    const name = item.name.trim()
    const given = item.fileName !== null ? baseName(item.fileName) : t('drop.pastedName')
    if (imageId !== null) useWorkspace.getState().seedGenerate({ kind: 'image', imageId, name: name === '' || name === given ? null : name, selection: item.selection, deliverTo: shownTarget(item) })
    dismissDrop(item.id, { keepImages: true })
    void navigate(workspacePath({ module: 'generate' }))
  }
}

export function DropPreparing({ item }: { item: DropItem }) {
  const { t } = useTranslation('home')
  const stage = item.progress?.stage ?? 'decode'
  const fraction = item.progress?.fraction ?? null
  return (
    <article className="flex items-center gap-4 rounded-lg border border-line bg-panel p-3.5" aria-busy>
      <div className="relative shrink-0">
        <Thumb src={item.previewUrl ?? item.prepared?.source.url} size={64} fit="cover" icon={<ImageIcon aria-hidden strokeWidth={1.5} />} className="rounded-md" />
        <span className="absolute inset-0 flex items-center justify-center rounded-md bg-surface/55">
          <Spinner className="text-accent-text" />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className="min-w-0 truncate text-base text-fg">{item.fileName ?? item.name}</h3>
          <span className="shrink-0 text-sm text-subtle">{t('prepare.title')}</span>
        </div>
        <Progress
          size="sm"
          value={fraction === null ? null : fraction * 100}
          variant={fraction === null ? 'indeterminate' : 'determinate'}
          label={t(`prepare.stage.${stage}`)}
        />
      </div>
      <Button size="sm" variant="ghost" onClick={() => dismissDrop(item.id)}>
        {t('common:action.cancel')}
      </Button>
    </article>
  )
}

export function DropRefused({ item }: { item: DropItem }) {
  const { t } = useTranslation('home')
  const locale = useLocale()
  const handover = useHandover()
  const error = item.error
  const canAdjust = handoverImage(item) !== null
  return (
    <article role="alert" className="flex items-center gap-4 rounded-lg border border-danger/35 bg-danger/8 p-3.5">
      <Thumb src={item.previewUrl} size={64} fit="cover" icon={<FileWarning aria-hidden strokeWidth={1.5} className="text-danger" />} className="rounded-md" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 className="truncate text-base font-semibold text-fg">{item.fileName !== null ? t('refused.title', { name: item.fileName }) : t('refused.titlePlain')}</h3>
        <p data-selectable className="text-sm text-muted">
          {error !== null ? errorMessage(error, locale) : t('refused.unknown')}
        </p>
      </div>
      {canAdjust && (
        <Button size="sm" variant="secondary" leadingIcon={<SlidersHorizontal aria-hidden />} onClick={() => handover(item)}>
          {t('strip.adjust')}
        </Button>
      )}
      <IconButton label={t('strip.dismiss')} size="sm" onClick={() => dismissDrop(item.id)}>
        <X aria-hidden />
      </IconButton>
    </article>
  )
}
