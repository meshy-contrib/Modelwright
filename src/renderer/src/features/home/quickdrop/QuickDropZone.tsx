import { ImageUp, KeyRound, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { Model3dProviderId } from '@shared/domain/provider'
import { importModelFiles } from '@/features/assets/actions'
import { isModelFile } from '@/features/assets/model'
import { usePresetLabel } from '@/features/common'
import { translate, useText, useTranslation } from '@/i18n'
import { settingsPath } from '@/lib/paths'
import { PICTURE_ACCEPT, isPictureFile } from '@/lib/pictures'
import { presentError } from '@/lib/present-error'
import { useActiveProviderId, useAutomaticDelivery, useModel3dCatalog, useModel3dStatus, useSetting, useSettingsStore } from '@/stores'
import { Button, Callout, DropZone, Kbd, cn, toast } from '@/ui'
import { addDrop } from './store'
import { DeliveryLine, TargetLabel, useTargetView } from './target'

const DEMO: Model3dProviderId = 'demo'

/** An undefined status is still loading and counts as yes. */
export function useCanQuickDrop(): boolean {
  const provider = useActiveProviderId()
  const status = useModel3dStatus(provider)
  return provider !== null && (status === undefined || status.configured)
}

function rejectFiles(files: readonly File[]): void {
  if (files.length === 0) return
  const first = files[0]
  toast.error(translate('home:drop.rejected'), {
    id: 'quick-drop-rejected',
    description: files.length === 1 && first !== undefined ? translate('home:drop.rejectedOne', { name: first.name }) : translate('home:drop.rejectedMany', { count: files.length })
  })
}

/** A model is imported together with the files dropped beside it, pictures become drops. */
export function takeFiles(files: readonly File[], options: { pasted?: boolean } = {}): void {
  if (files.some((file) => isModelFile(file.name))) {
    void importModelFiles(files)
    return
  }
  rejectFiles(files.filter((file) => !isPictureFile(file)))
  for (const file of files.filter(isPictureFile)) {
    // Chromium names clipboard bitmaps "image.png"
    addDrop(file, { pasted: options.pasted === true && file.name === 'image.png' })
  }
}

export interface QuickDropZoneProps {
  dragging: boolean
  className?: string
}

export function QuickDropZone({ dragging, className }: QuickDropZoneProps) {
  const { t } = useTranslation('home')
  const text = useText()
  const navigate = useNavigate()
  const provider = useActiveProviderId()
  const catalog = useModel3dCatalog(provider)
  const canDrop = useCanQuickDrop()
  const preset = useSetting((settings) => settings.defaults.preset)
  const presetLabel = usePresetLabel()
  const target = useTargetView(useAutomaticDelivery().path)
  const providerName = catalog !== undefined ? text(catalog.label) : provider !== null ? t(`common:provider.model3d.${provider}`) : ''

  const switchToDemo = (): void => {
    useSettingsStore
      .getState()
      .patch({ model3d: { defaultProvider: DEMO } })
      .catch((thrown: unknown) => presentError(thrown, { title: t('drop.unconfigured.switchFailed') }))
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-3', className)}>
      {!canDrop && provider !== null && (
        <Callout
          tone="warning"
          icon={<KeyRound aria-hidden />}
          title={t('drop.unconfigured.title', { provider: providerName })}
          action={
            <>
              <Button size="sm" variant="ghost" onClick={switchToDemo}>
                {t('drop.unconfigured.useDemo')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => void navigate(settingsPath('providers', provider))}>
                {t('drop.unconfigured.settings')}
              </Button>
            </>
          }
        >
          {t('drop.unconfigured.body')}
        </Callout>
      )}
      <DropZone
        accept={PICTURE_ACCEPT}
        multiple
        disabled={!canDrop}
        dragActive={dragging && canDrop ? true : undefined}
        onFiles={(files) => takeFiles(files)}
        onReject={(files) => takeFiles(files)}
        onDropped={(files) => takeFiles(files)}
        aria-label={t(target.path === null ? 'drop.labelLibrary' : 'drop.label')}
        className={cn(
          'min-h-[150px] flex-1 flex-col gap-3 px-6 py-5',
          'border-accent/45 bg-[radial-gradient(130%_100%_at_50%_0%,color-mix(in_srgb,var(--color-accent)_14%,transparent),transparent_72%)]',
          'data-[drop-state=idle]:hover:border-accent/80 data-[drop-state=idle]:hover:bg-[radial-gradient(130%_100%_at_50%_0%,color-mix(in_srgb,var(--color-accent)_20%,transparent),transparent_72%)]',
          'data-[drop-state=over]:border-solid data-[drop-state=over]:bg-accent/16'
        )}
      >
        {(state) => (
          <>
            <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg bg-brand-gradient text-accent-fg shadow-glow transition-transform duration-150', state === 'over' && 'scale-110')}>
              <ImageUp aria-hidden className="size-[22px]" />
            </span>
            <span className="flex min-w-0 flex-col items-center gap-1">
              <span className="text-lg font-semibold text-balance text-fg">{state === 'over' ? t('drop.over') : t(target.path === null ? 'drop.titleLibrary' : 'drop.title')}</span>
              <span className="flex flex-wrap items-center justify-center gap-x-1.5 text-sm text-muted">
                {t('drop.hintPaste')}
                <Kbd keys={['Ctrl', 'V']} />
                {t('drop.hintPick')}
              </span>
            </span>
            {provider !== null && (
              <span className="flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-subtle">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <SlidersHorizontal aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{presetLabel(preset)}</span>
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Sparkles aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{providerName}</span>
                </span>
                <TargetLabel view={target} />
              </span>
            )}
          </>
        )}
      </DropZone>
      {canDrop && <DeliveryLine />}
    </div>
  )
}
